import test from "node:test";
import assert from "node:assert/strict";
import { runPilot } from "./run-robinhood-search-pilot.mjs";

const now = 1_800_000_000_000;
const agent = "11111111-2222-3333-4444-555555555555";
const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const intentId = "aci_" + "a".repeat(48), resultSecret = "b".repeat(64);
const args = (mode) => [mode, agent, buyer, provider];

function fixture({ safeLag = 900, safeBalance = "0x17800d", policy = "DENY_ALL", privateTiming = true, failCreate = false,
  priorAge, priorJobFound = false } = {}) {
  const old = { phase: "create-requested", chainId: 4663, buyer, provider, intentId, resultSecret };
  let journal = priorAge === undefined ? null : old, archived = null;
  const actions = [];
  const latestNumber = 20_000;
  const block = (n, seconds = now / 1000 - (latestNumber - n) * 10) => ({
    number: "0x" + n.toString(16), hash: "hash-" + n, timestamp: String(seconds),
  });
  const safe = block(latestNumber - Math.floor(safeLag / 10), now / 1000 - safeLag);
  return {
    actions, journal: () => journal, archived: () => archived,
    runtime: {
      now: () => now, exists: () => !!journal,
      archived: () => !!archived,
      previous: () => ({ record: journal, modifiedMs: now - priorAge * 1000 }),
      archive(previous) {
        assert.equal(previous.record, old);
        assert.equal(archived, null);
        archived = previous.record;
      },
      save(state, first) {
        assert.equal(first, !journal);
        journal = state;
      },
      async rpc(method, params) {
        if (method === "eth_chainId") return "0x1237";
        if (method === "eth_getBlockByNumber") {
          if (params[0] === "latest") return block(latestNumber);
          if (params[0] === "safe" || params[0] === safe.number) return safe;
          return block(Number(BigInt(params[0])));
        }
        if (method === "eth_getLogs") {
          const [filter] = params;
          assert.equal(filter.topics[2], "0x" + buyer.slice(2).padStart(64, "0"));
          assert.equal(filter.topics[3], "0x" + provider.slice(2).padStart(64, "0"));
          assert(BigInt(filter.toBlock) - BigInt(filter.fromBlock) < 1000n);
          actions.push(["prior-log-check"]);
          return priorJobFound ? [{ removed: false }] : [];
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

test("the read-only reconciliation refuses to retry while the first attempt might still execute", async () => {
  const f = fixture({ priorAge: 1800 });
  const old = f.journal();
  const checked = await runPilot(args("--retry-check"), f.runtime);
  assert.equal(checked.retryAfter, new Date(now + (5400 + 285 + 120 - 1800) * 1000).toISOString());
  assert.equal(f.journal(), old);
  assert.equal(f.archived(), null);
  assert(!f.actions.some(([name]) => ["prepare", "client", "prior-log-check"].includes(name)));

  const waiting = fixture({ priorAge: 1800, policy: "ACP_ONLY" });
  await assert.rejects(runPilot(args("--retry-virtuals-only"), waiting.runtime), /PREVIOUS_WINDOW_OPEN/);
  assert.equal(waiting.archived(), null);
  assert(!waiting.actions.some(([name]) => ["prepare", "client"].includes(name)));
});

test("an expired attempt can be reconciled without writes, but a matching prior job blocks retry", async () => {
  const clear = fixture({ priorAge: 7200 });
  assert.deepEqual(await runPilot(args("--retry-check"), clear.runtime), { retryReady: true, safeLagSeconds: 900 });
  assert(clear.actions.some(([name]) => name === "prior-log-check"));
  assert.equal(clear.archived(), null);
  assert(!clear.actions.some(([name]) => ["prepare", "client"].includes(name)));

  const found = fixture({ priorAge: 7200, priorJobFound: true, policy: "ACP_ONLY" });
  await assert.rejects(runPilot(args("--retry-virtuals-only"), found.runtime), /PREVIOUS_JOB_FOUND/);
  assert.equal(found.archived(), null);
  assert(!found.actions.some(([name]) => ["prepare", "client"].includes(name)));
});

test("only Virtuals Only may open this one retry and it archives the first journal", async () => {
  for (const policy of ["DENY_ALL", "No Policy"]) {
    const denied = fixture({ priorAge: 7200, policy });
    await assert.rejects(runPilot(args("--retry-virtuals-only"), denied.runtime), /VIRTUALS_ONLY_REQUIRED/);
    assert(!denied.actions.some(([name]) => ["prepare", "client"].includes(name)));
  }
  const ok = fixture({ priorAge: 7200, policy: "Virtuals Only" });
  const old = ok.journal();
  assert.deepEqual(await runPilot(args("--retry-virtuals-only"), ok.runtime), { jobId: "42", safeLagSeconds: 900 });
  assert.equal(ok.archived(), old);
  assert.equal(ok.journal().phase, "opened");
  await assert.rejects(runPilot(args("--retry-virtuals-only"), ok.runtime), /RETRY_ALREADY_USED/);
  assert.equal(ok.actions.filter(([name]) => name === "client").length, 1);
});
