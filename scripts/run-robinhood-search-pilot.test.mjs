import test from "node:test";
import assert from "node:assert/strict";
import { runPilot } from "./run-robinhood-search-pilot.mjs";

const now = 1_800_000_000_000;
const agent = "11111111-2222-3333-4444-555555555555";
const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const intentId = "aci_" + "a".repeat(48), resultSecret = "b".repeat(64);
const args = (mode) => [mode, agent, buyer, provider];

function fixture({ safeLag = 900, safeBalance = "0x17800d", policy = "DENY_ALL", privateTiming = true, failCreate = false } = {}) {
  let journal = null;
  const actions = [];
  const safe = { number: "0x123", hash: "0xsafe", timestamp: BigInt(now / 1000 - safeLag).toString() };
  return {
    actions, journal: () => journal,
    runtime: {
      now: () => now, exists: () => !!journal,
      save(state, first) {
        assert.equal(first, !journal);
        journal = state;
      },
      async rpc(method, params) {
        if (method === "eth_chainId") return "0x1237";
        if (method === "eth_getBlockByNumber") {
          if (params[0] === "latest") return { number: "0x456", timestamp: String(now / 1000) };
          assert(["safe", safe.number].includes(params[0]));
          return safe;
        }
        assert.equal(params[1], safe.number);
        if (method === "eth_getBalance") return "0x1";
        assert.equal(method, "eth_call");
        assert.equal(params[0].data, "0x70a08231" + buyer.slice(2).padStart(64, "0"));
        return safeBalance;
      },
      async post(url, body, headers) {
        if (url.endsWith("/x402/skills/search")) {
          assert.deepEqual(body, {});
          assert.equal(headers["X-ContextKit-Payment-Mode"], "acp");
          return { status: 402, creditCharge: "0", body: { acp: { provider, offering: "contextkit_search", priceMicros: 50000,
            rails: [{ chainId: 4663, asset: "USDG" }] } } };
        }
        assert(url.endsWith("/virtuals-acp/intents"));
        assert.deepEqual(body, { chainId: 4663, clientWallet: buyer, operation: "skill-search", funding: "virtuals-wallet",
          pilot: "robinhood-search-safe", body: { query: "MCP" } });
        actions.push(["prepare"]);
        return { status: 201, body: { provider, offering: "contextkit_search", priceMicros: 50000, asset: "USDG",
          chainId: 4663, funding: "virtuals-wallet", requirement: { intentId }, resultSecret,
          acceptUntil: new Date(now + 2_700_000).toISOString(),
          ...(privateTiming && { pilotTiming: { mode: "robinhood-search-safe", minimumRemainingSeconds: 3000,
            jobExpiresBy: new Date(now + 5_400_000).toISOString() } }) } };
      },
      async cli(call) {
        actions.push(call);
        const name = call.slice(0, 2).join(" ");
        if (name === "agent whoami") return { id: agent, walletAddress: buyer };
        if (name === "agent signer-policy") return { signerId: "s", policy, policyIds: ["p"] };
        if (name === "client create-custom-job") {
          assert.equal(journal.phase, "create-requested");
          if (failCreate) throw Error("uncertain wallet outcome");
          assert.deepEqual(call, ["client", "create-custom-job", "--provider", provider, "--chain-id", "4663",
            "--evaluator", buyer, "--description", "contextkit_search", "--expired-in", "5370"]);
          return { success: true, action: "create-job", protocol: "v2", jobId: "42", provider, evaluator: buyer, hookAddress: "N/A" };
        }
        assert.equal(journal.phase, "requirement-requested");
        assert.deepEqual(call, ["message", "send", "--job-id", "42", "--chain-id", "4663", "--content-type", "requirement",
          "--content", JSON.stringify({ intentId })]);
        return { success: true, action: "send-message", jobId: "42" };
      },
    },
  };
}

test("preflight uses safe balances and does not prepare, open, or fund an order", async () => {
  const f = fixture();
  assert.deepEqual(await runPilot(args("--check"), f.runtime), { safeLagSeconds: 900 });
  assert.deepEqual(f.actions.map(([a, b]) => [a, b]), [["agent", "whoami"], ["agent", "signer-policy"]]);
  for (const [options, expected] of [[{ safeLag: 1201 }, /STALE/], [{ safeBalance: "0x0" }, /BALANCE_NOT_SAFE/],
    [{ policy: "ACP_ONLY" }, /DENY_ALL_REQUIRED/]]) {
    const rejected = fixture(options);
    await assert.rejects(runPilot(args("--open"), rejected.runtime), expected);
    assert.equal(rejected.journal(), null);
    assert(!rejected.actions.some(([name]) => name !== "agent"));
  }
});

test("open keeps the result credential local and creates exactly one unfunded, no-hook job", async () => {
  const f = fixture();
  assert.deepEqual(await runPilot(args("--open"), f.runtime), { jobId: "42", safeLagSeconds: 900 });
  assert.equal(f.journal().phase, "opened");
  assert.equal(f.journal().resultSecret, resultSecret);
  assert(!JSON.stringify(f.actions).includes(resultSecret));
  await assert.rejects(runPilot(args("--open"), f.runtime), /ALREADY_ATTEMPTED/);
  assert.equal(f.actions.filter(([name]) => name === "client").length, 1);
  assert(!f.actions.some(([, cmd]) => ["fund", "complete", "reject"].includes(cmd)));
});

test("a normal intent or an uncertain creation cannot cause a retry", async () => {
  const wrongIntent = fixture({ privateTiming: false });
  await assert.rejects(runPilot(args("--open"), wrongIntent.runtime), /INTENT_MISMATCH/);
  assert.equal(wrongIntent.journal(), null);
  const uncertain = fixture({ failCreate: true });
  await assert.rejects(runPilot(args("--open"), uncertain.runtime), /uncertain wallet outcome/);
  assert.equal(uncertain.journal().phase, "create-requested");
  await assert.rejects(runPilot(args("--open"), uncertain.runtime), /ALREADY_ATTEMPTED/);
  assert(!uncertain.actions.some(([name]) => name === "message"));
});
