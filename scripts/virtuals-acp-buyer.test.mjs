import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const agent = "11111111-2222-3333-4444-555555555555";
const wallet = "0x" + "11".repeat(20);
const ownerWallet = "0x" + "99".repeat(20);
const key = Buffer.from("fixture-public-key").toString("base64");
const fingerprint = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex");
const walletId = "fixturewallet123";
const script = readFileSync(new URL("setup-virtuals-acp-buyer.sh", import.meta.url), "utf8");
const program = script.split("<<'NODE'\n")[1].split("\nNODE")[0];

function fixture(t, settings = {}) {
  const home = mkdtempSync(join(tmpdir(), "test-acp-buyer-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pkg = join(home, "cli", "node_modules", "@virtuals-protocol", "acp-cli");
  const settingsFile = join(home, "settings.json");
  const callsFile = join(home, "calls.jsonl");
  const localConfig = join(home, "acp", "config.json");
  const keyFile = join(home, "mock-keyring");
  mkdirSync(join(pkg, "dist", "bin"), { recursive: true });
  mkdirSync(join(pkg, "bin"), { recursive: true });
  mkdirSync(join(home, "acp"));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ version: "1.0.40" }));
  writeFileSync(settingsFile, JSON.stringify(settings));
  if (settings.savedLogin) writeFileSync(localConfig, JSON.stringify({ ownerWallet }));
  writeFileSync(join(pkg, "dist", "bin", "acp.js"), `
const fs = require("node:fs");
const config = ${JSON.stringify(localConfig)};
const auth = ${JSON.stringify(join(home, "auth"))};
const keyFile = ${JSON.stringify(keyFile)};
const settings = JSON.parse(fs.readFileSync(${JSON.stringify(settingsFile)}, "utf8"));
const agentId = ${JSON.stringify(agent)};
const walletAddress = ${JSON.stringify(wallet)};
const ownerWallet = ${JSON.stringify(ownerWallet)};
const publicKey = ${JSON.stringify(key)};
const walletId = ${JSON.stringify(walletId)};
const [group, cmd, ...flags] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify([group, cmd, ...flags]) + "\\n");
function print(value, exitCode = 0) { console.log(JSON.stringify(value)); process.exit(exitCode); }
const current = () => fs.existsSync(config) ? JSON.parse(fs.readFileSync(config, "utf8")) : {};
const save = (patch) => fs.writeFileSync(config, JSON.stringify({ ...current(), ...patch }));
const registered = () => current().agents?.[walletAddress]?.publicKey === publicKey;
const flag = (name) => flags[flags.indexOf(name) + 1];
if (group === "configure" && cmd === "start") {
  print({ url: settings.loginUrl || "https://app.virtuals.io/acp/auth/v2?requestId=testing", requestId: "testing" });
}
if (group === "configure" && cmd === "complete") {
  save({ ownerWallet });
  fs.writeFileSync(auth, "fixture");
  print({ message: "authenticated" });
}
if (group === "agent" && cmd === "use") {
  if (settings.startupError) throw new SyntaxError("The requested module 'fixture' does not provide an export named 'fixture'");
  if (!fs.existsSync(auth)) {
    throw Object.assign(new Error("Session expired."), { name: "CliError", code: "NOT_AUTHENTICATED" });
  }
  save({ activeWallet: walletAddress });
  print({ success: true, walletAddress });
}
if (group === "agent" && cmd === "whoami") {
  print({ id: settings.agentId || agentId, walletAddress: settings.walletAddress || walletAddress,
    walletProviders: [{ chainType: "EVM", metadata: { walletId } }] });
}
if (group === "agent" && cmd === "signer-policy") {
  if (!settings.foreignSigner && !settings.dashboardApproved && !registered()) print({ matched: false, signers: [] });
  print({ signerId: "fixture", policy: settings.policy || "Deny All", policyIds: settings.policyIds || ["fixture"] });
}
if (group === "agent" && cmd === "add-signer") {
  if (flag("--agent-id") !== agentId || flag("--policy") !== "deny-all" || !flags.includes("--no-wait")) process.exit(2);
  fs.writeFileSync(keyFile, publicKey);
  print({ agentId, publicKey, requestId: "fixture", signerUrl: "https://app.virtuals.io/acp/agents/fixture" });
}
if (group === "agent" && cmd === "signer-status") {
  if (!flags.includes("--wait") && !settings.alreadyApproved) print({ status: "pending" });
  if (settings.pauseApproval) print({ error: "Signer registration timed out. Please try again." }, 1);
  save({ agents: { [walletAddress]: { publicKey, walletId } } });
  print({ status: "completed", agentId });
}
if (group === "agent" && cmd === "link") {
  if (!settings.dashboardApproved || flag("--agent-id") !== agentId || flag("--wallet") !== walletAddress ||
      flag("--wallet-id") !== walletId || flag("--signer-public-key") !== publicKey || !flags.includes("--make-active")) process.exit(2);
  save({ agents: { [walletAddress]: { publicKey, walletId } }, activeWallet: walletAddress });
  print({ success: true });
}
process.exit(2);
`);
  writeFileSync(join(pkg, "bin", "acp-cli-signer-linux"), `#!/usr/bin/env node
const { existsSync, readFileSync } = require("node:fs");
if (process.argv[2] !== "list") process.exit(1);
const path = ${JSON.stringify(keyFile)};
const key = existsSync(path) ? readFileSync(path, "utf8") : null;
console.log(JSON.stringify({ keys: key ? [key] : [] }));
`, { mode: 0o700 });
  return {
    home,
    settings(next) { writeFileSync(settingsFile, JSON.stringify(next)); },
    calls() { return readFileSync(callsFile, "utf8").trim().split("\n").map(JSON.parse); },
    run(...args) {
      return spawnSync(process.execPath, ["--input-type=module", "-", agent, wallet, ...args], {
        input: program.replaceAll("/buyer", home), encoding: "utf8", timeout: 10000,
      });
    },
  };
}

test("registers a Deny All buyer key once without wallet or job calls", (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ACP_BUYER_LOGIN_URL=/m);
  assert.match(result.stdout, /^ACP_BUYER_SIGNER_URL=/m);
  assert.match(result.stdout, /^ACP_BUYER_SIGNER_READY \| DENY_ALL/m);
  assert(!result.stdout.includes(key));
  assert.deepEqual(f.calls().slice(0, 3).map((call) => call.slice(0, 2)), [
    ["configure", "start"], ["configure", "complete"], ["agent", "use"],
  ]);
  assert.equal(f.run().status, 0);
  assert.equal(f.calls().filter(([, cmd]) => cmd === "add-signer").length, 1);
  assert(f.calls().every(([group]) => group === "agent" || group === "configure"));
});

test("wrong buyer ID or wallet cannot reach signer setup", (t) => {
  for (const settings of [{ walletAddress: "0x" + "22".repeat(20) }, { agentId: "wrong-agent" }]) {
    const f = fixture(t, settings);
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /buyer identity mismatch/);
    assert(!f.calls().some(([, cmd]) => cmd === "add-signer"));
  }
});

test("renews a saved login when the CLI throws NOT_AUTHENTICATED outside JSON", (t) => {
  const f = fixture(t, { savedLogin: true });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ACP_BUYER_LOGIN_URL=/m);
  assert.match(result.stdout, /^ACP_BUYER_SIGNER_READY \| DENY_ALL/m);
  assert.deepEqual(f.calls().slice(0, 4).map((call) => call.slice(0, 2)), [
    ["agent", "use"], ["configure", "start"], ["configure", "complete"], ["agent", "use"],
  ]);
});

test("reports a CLI dependency error without printing raw details or restarting login", (t) => {
  const f = fixture(t, { savedLogin: true, startupError: true });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /agent use failed \(INCOMPATIBLE_DEPENDENCY\)/);
  assert.doesNotMatch(result.stderr, /fixture/);
  assert.equal(result.stdout, "");
  assert.deepEqual(f.calls().map((call) => call.slice(0, 2)), [["agent", "use"]]);
});

test("an interrupted approval resumes without generating a replacement", (t) => {
  const f = fixture(t, { pauseApproval: true });
  const interrupted = f.run();
  assert.equal(interrupted.status, 1);
  assert.match(interrupted.stderr, /SIGNER_APPROVAL_TIMEOUT/);
  const pending = join(f.home, "signer-pending.json");
  assert(existsSync(pending));
  f.settings({ alreadyApproved: true });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert(!existsSync(pending));
  assert.equal(f.calls().filter(([, cmd]) => cmd === "add-signer").length, 1);
});

test("recovers an approved key locally without prompting or starting another registration", (t) => {
  const f = fixture(t, { pauseApproval: true });
  assert.equal(f.run().status, 1);
  const before = f.calls().length;
  f.settings({ dashboardApproved: true, policy: "Deny All, DENY_ALL", policyIds: ["evm-policy", "sol-policy"] });
  const recovery = ["--recover-approved", walletId, fingerprint];
  const result = f.run(...recovery);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "ACP_BUYER_SIGNER_READY | DENY_ALL | " + wallet);
  assert.deepEqual(f.calls().slice(before).map(([, cmd]) => cmd), [
    "use", "whoami", "signer-policy", "link", "signer-policy",
  ]);
  assert(!existsSync(join(f.home, "signer-pending.json")));
  assert.equal(f.run(...recovery).status, 0);
  assert.equal(f.calls().filter(([, cmd]) => cmd === "link").length, 1);
});

test("recovery refuses a wrong fingerprint, wallet ID, or remote policy before linking", (t) => {
  const f = fixture(t, { pauseApproval: true });
  assert.equal(f.run().status, 1);
  f.settings({ dashboardApproved: true, policy: "Deny All, ACP_ONLY", policyIds: ["evm-policy", "sol-policy"] });
  const wrongKey = f.run("--recover-approved", walletId, "0".repeat(64));
  assert.equal(wrongKey.status, 1);
  assert.match(wrongKey.stderr, /does not match the approved dashboard key/);
  const wrongWallet = f.run("--recover-approved", "anotherwallet123", fingerprint);
  assert.equal(wrongWallet.status, 1);
  assert.match(wrongWallet.stderr, /EVM wallet ID does not match/);
  const wrongPolicy = f.run("--recover-approved", walletId, fingerprint);
  assert.equal(wrongPolicy.status, 1);
  assert.match(wrongPolicy.stderr, /does not have the Deny All policy/);
  assert(!f.calls().some(([, cmd]) => cmd === "link"));
  assert(existsSync(join(f.home, "signer-pending.json")));
});

test("refuses an existing remote signer on a fresh profile", (t) => {
  const f = fixture(t, { foreignSigner: true });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing signer needs review/);
  assert(!f.calls().some(([, cmd]) => cmd === "add-signer"));
});

test("refuses to advertise readiness without Deny All", (t) => {
  const f = fixture(t, { policy: "ACP_ONLY" });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /ACP_BUYER_SIGNER_READY/);
  assert.match(result.stderr, /does not have the Deny All policy/);
});

test("does not print or complete an untrusted authentication URL", (t) => {
  const f = fixture(t, { loginUrl: "https://app.virtuals.io.attacker.invalid/auth" });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /unexpected Virtuals approval URL/);
  assert(!f.calls().some(([, cmd]) => cmd === "complete"));
});
