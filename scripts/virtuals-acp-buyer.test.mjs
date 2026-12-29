import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const agent = "11111111-2222-3333-4444-555555555555";
const wallet = "0x" + "11".repeat(20);
const key = "fixture-public-key";
const script = readFileSync(new URL("setup-virtuals-acp-buyer.sh", import.meta.url), "utf8");
const program = script.split("<<'NODE'\n")[1].split("\nNODE")[0];

function fixture(t, settings = {}) {
  const home = mkdtempSync(join(tmpdir(), "test-acp-buyer-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pkg = join(home, "cli", "node_modules", "@virtuals-protocol", "acp-cli");
  const settingsFile = join(home, "settings.json");
  const callsFile = join(home, "calls.jsonl");
  const localConfig = join(home, "acp", "config.json");
  mkdirSync(join(pkg, "dist", "bin"), { recursive: true });
  mkdirSync(join(pkg, "bin"), { recursive: true });
  mkdirSync(join(home, "acp"));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ version: "1.0.40" }));
  writeFileSync(settingsFile, JSON.stringify(settings));
  writeFileSync(join(pkg, "dist", "bin", "acp.js"), `
const fs = require("node:fs");
const config = ${JSON.stringify(localConfig)};
const settings = JSON.parse(fs.readFileSync(${JSON.stringify(settingsFile)}, "utf8"));
const agentId = ${JSON.stringify(agent)};
const walletAddress = ${JSON.stringify(wallet)};
const publicKey = ${JSON.stringify(key)};
const [group, cmd, ...flags] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify([group, cmd, ...flags]) + "\\n");
function print(value, exitCode = 0) { console.log(JSON.stringify(value)); process.exit(exitCode); }
if (group === "agent" && cmd === "list") {
  if (!fs.existsSync(${JSON.stringify(join(home, "auth"))})) print({ error: "Not authenticated", code: "NOT_AUTHENTICATED" }, 1);
  print({ data: [] });
}
if (group === "configure" && cmd === "start") {
  print({ url: settings.loginUrl || "https://app.virtuals.io/acp/auth/v2?requestId=testing", requestId: "testing" });
}
if (group === "configure" && cmd === "complete") {
  fs.writeFileSync(${JSON.stringify(join(home, "auth"))}, "fixture");
  print({ message: "authenticated" });
}
if (group === "agent" && cmd === "use") print({ success: true });
if (group === "agent" && cmd === "whoami") print({ id: agentId, walletAddress: settings.walletAddress || walletAddress });
if (group === "agent" && cmd === "signer-policy") {
  if (!settings.foreignSigner && !fs.existsSync(config)) print({ matched: false, signers: [] });
  print({ signerId: "fixture", policy: settings.policy || "Deny All", policyIds: ["fixture"] });
}
if (group === "agent" && cmd === "add-signer") {
  if (flags[flags.indexOf("--agent-id") + 1] !== agentId ||
      flags[flags.indexOf("--policy") + 1] !== "deny-all" || !flags.includes("--no-wait")) process.exit(2);
  print({ agentId, publicKey, requestId: "fixture", signerUrl: "https://app.virtuals.io/acp/agents/fixture" });
}
if (group === "agent" && cmd === "signer-status") {
  if (!flags.includes("--wait") && !settings.alreadyApproved) print({ status: "pending" });
  if (settings.pauseApproval) print({ error: "timed out", code: "TIMEOUT" }, 1);
  fs.writeFileSync(config, JSON.stringify({ activeWallet: walletAddress, agents: { [walletAddress]: { publicKey } } }));
  print({ status: "completed", agentId });
}
process.exit(2);
`);
  writeFileSync(join(pkg, "bin", "acp-cli-signer-linux"), `#!/usr/bin/env node
const { existsSync } = require("node:fs");
if (process.argv[2] !== "list") process.exit(1);
console.log(JSON.stringify({ keys: existsSync(${JSON.stringify(localConfig)}) ? [${JSON.stringify(key)}] : [] }));
`, { mode: 0o700 });
  return {
    home,
    settings(next) { writeFileSync(settingsFile, JSON.stringify(next)); },
    calls() { return readFileSync(callsFile, "utf8").trim().split("\n").map(JSON.parse); },
    run() {
      return spawnSync(process.execPath, ["--input-type=module", "-", agent, wallet], {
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
  assert.doesNotMatch(result.stdout, /fixture-public-key/);
  assert.equal(f.run().status, 0);
  assert.equal(f.calls().filter(([, cmd]) => cmd === "add-signer").length, 1);
  assert(f.calls().every(([group]) => group === "agent" || group === "configure"));
});

test("wrong buyer ID or wallet cannot reach signer setup", (t) => {
  const f = fixture(t, { walletAddress: "0x" + "22".repeat(20) });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /buyer identity mismatch/);
  assert(!f.calls().some(([, cmd]) => cmd === "add-signer"));
});

test("an interrupted approval resumes without generating a replacement", (t) => {
  const f = fixture(t, { pauseApproval: true });
  assert.equal(f.run().status, 1);
  const pending = join(f.home, "signer-pending.json");
  assert(existsSync(pending));
  f.settings({ alreadyApproved: true });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert(!existsSync(pending));
  assert.equal(f.calls().filter(([, cmd]) => cmd === "add-signer").length, 1);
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
