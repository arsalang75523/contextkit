import test from "node:test";
import assert from "node:assert/strict";
import { createRobinhoodRpc, runBasePilot, runPilot } from "./run-robinhood-search-pilot.mjs";

const now = 1_800_000_000_000;
const agent = "11111111-2222-3333-4444-555555555555";
const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const intentId = "aci_" + "a".repeat(48), resultSecret = "b".repeat(64);
const args = (mode) => [mode, agent, buyer, provider];

function fixture({ safeLag = 900, safeBalance = "0x17800d", policy = "DENY_ALL", privateTiming = true, failCreate = false,
  priorAge, priorJobFound = false, baseMainnet = false, gas = "0x1", openedJob, oldBudget = 0, oldExpired = true } = {}) {
  const chain = baseMainnet ? 8453 : 4663, asset = baseMainnet ? "USDC" : "USDG";
  const old = { phase: openedJob ? "opened" : "create-requested", chainId: chain, buyer, provider, intentId, resultSecret,
    ...(openedJob && { jobId: openedJob }) };
  let journal = priorAge === undefined ? null : old, archived = null;
  const actions = [];
  const latestNumber = 20_000;
  const block = (n, seconds = now / 1000 - (latestNumber - n) * 10) => ({
    number: "0x" + n.toString(16), hash: "0x" + n.toString(16).padStart(64, "0"), timestamp: "0x" + seconds.toString(16),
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
        if (method === "eth_chainId") return "0x" + chain.toString(16);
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
        if (method === "eth_getBalance") return gas;
        assert.equal(method, "eth_call");
        if (params[0].data.startsWith("0xbf22c457")) {
          const word = (n) => BigInt(n).toString(16).padStart(64, "0");
          assert.equal(params[0].to, "0x238e541bfefd82238730d00a2208e5497f1832e0");
          assert.equal(params[0].data, "0xbf22c457" + word(openedJob));
          const description = Buffer.from("contextkit_search");
          const expires = BigInt(safe.timestamp) + (oldExpired ? -60n : 60n);
          return "0x" + [word(32), word(buyer), word(0), word(provider), word(expires), word(buyer), word(0),
            word(oldBudget), word(256), word(description.length), description.toString("hex").padEnd(64, "0")].join("");
        }
        assert.equal(params[0].data, "0x70a08231" + buyer.slice(2).padStart(64, "0"));
        return safeBalance;
      },
      async post(url, body, headers) {
        if (url.endsWith("/x402/skills/search")) {
          assert.deepEqual(body, {});
          assert.equal(headers["X-ContextKit-Payment-Mode"], "acp");
          return { status: 402, creditCharge: "0", body: { acp: { provider, offering: "contextkit_search", priceMicros: 50000,
            operation: "skill-search", funding: "virtuals-wallet", rails: [{ chainId: chain, asset }] } } };
        }
        assert(url.endsWith("/virtuals-acp/intents"));
        assert.deepEqual(body, { chainId: chain, clientWallet: buyer, operation: "skill-search", funding: "virtuals-wallet",
          ...(!baseMainnet && { pilot: "robinhood-search-safe" }), body: { query: "MCP" } });
        actions.push(["prepare"]);
        return { status: 201, body: { provider, offering: "contextkit_search", priceMicros: 50000, asset,
          chainId: chain, funding: "virtuals-wallet", requirement: { intentId }, resultSecret,
          acceptUntil: new Date(now + 2_700_000).toISOString(),
          ...(privateTiming && !baseMainnet && { pilotTiming: { mode: "robinhood-search-safe", minimumRemainingSeconds: 3000,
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
          assert.deepEqual(call, ["client", "create-custom-job", "--provider", provider, "--chain-id", String(chain),
            "--evaluator", buyer, "--description", "contextkit_search", "--expired-in", baseMainnet ? "1500" : "5370"]);
          return { success: true, action: "create-job", protocol: "v2", jobId: "42", provider, evaluator: buyer, hookAddress: "N/A" };
        }
        assert.equal(journal.phase, "requirement-requested");
        assert.deepEqual(call, ["message", "send", "--job-id", "42", "--chain-id", String(chain), "--content-type", "requirement",
          "--content", JSON.stringify({ intentId })]);
        return { success: true, action: "send-message", jobId: "42" };
      },
    },
  };
}

test("Base preflight only reads; opening sends only the requirement and blocks duplicates", async () => {
  const f = fixture({ baseMainnet: true, safeLag: 35 });
  assert.deepEqual(await runBasePilot(args("--base-check"), f.runtime), { safeLagSeconds: 35 });
  assert.equal(f.journal(), null);
  assert(!f.actions.some(([action]) => ["prepare", "client", "message"].includes(action)));
  assert.deepEqual(await runBasePilot(args("--base-open"), f.runtime), { jobId: "42", safeLagSeconds: 35 });
  assert.equal(f.journal().phase, "opened");
  await assert.rejects(runBasePilot(args("--base-open"), f.runtime), /ALREADY_ATTEMPTED/);
  assert.equal(f.actions.filter(([action]) => action === "client").length, 1);
});

test("Base blocks missing safe funds, stale blocks, changed policy, and uncertain retries", async () => {
  for (const [settings, reason] of [[{ gas: "0x0" }, /BALANCE_NOT_SAFE/], [{ safeLag: 121 }, /SAFE_HEAD_STALE/],
    [{ policy: "ACP_ONLY" }, /DENY_ALL_REQUIRED/]]) {
    const f = fixture({ baseMainnet: true, safeLag: 35, ...settings });
    await assert.rejects(runBasePilot(args("--base-open"), f.runtime), reason);
    assert.equal(f.journal(), null);
  }
  const f = fixture({ baseMainnet: true, safeLag: 35, failCreate: true });
  await assert.rejects(runBasePilot(args("--base-open"), f.runtime), /uncertain wallet outcome/);
  assert.equal(f.journal().phase, "create-requested");
  await assert.rejects(runBasePilot(args("--base-open"), f.runtime), /ALREADY_ATTEMPTED/);
});

test("Base retry waits under Deny All; an observed previous job blocks the retry", async () => {
  const waiting = fixture({ baseMainnet: true, safeLag: 35, priorAge: 600 });
  assert((await runBasePilot(args("--base-retry-check"), waiting.runtime)).retryAfter);
  assert(!waiting.actions.some(([action]) => action === "prior-log-check" || action === "prepare"));
  const found = fixture({ baseMainnet: true, safeLag: 35, priorAge: 2_000, priorJobFound: true });
  await assert.rejects(runBasePilot(args("--base-retry-check"), found.runtime), /PREVIOUS_JOB_FOUND/);
  assert.equal(found.archived(), null);
});

test("Base retry preflights without writes and opens once only with Virtuals Only", async () => {
  const settings = { baseMainnet: true, safeLag: 35, priorAge: 2_000 };
  const f = fixture(settings);
  assert.deepEqual(await runBasePilot(args("--base-retry-check"), f.runtime), { retryReady: true, safeLagSeconds: 35 });
  assert.equal(f.archived(), null);
  await assert.rejects(runBasePilot(args("--base-retry-open"), f.runtime), /VIRTUALS_ONLY_REQUIRED/);
  const enabled = fixture({ ...settings, policy: "ACP_ONLY" });
  assert.deepEqual(await runBasePilot(args("--base-retry-open"), enabled.runtime), { jobId: "42", safeLagSeconds: 35 });
  assert.equal(enabled.archived().phase, "create-requested");
  await assert.rejects(runBasePilot(args("--base-retry-open"), enabled.runtime), /RETRY_ALREADY_USED/);
  assert.equal(enabled.actions.filter(([action]) => action === "client").length, 1);
});

test("next Base Search needs an explicitly named expired job with no budget and preserves its journal", async () => {
  const settings = { baseMainnet: true, safeLag: 35, priorAge: 2300, openedJob: "83492" };
  const check = [...args("--base-next-check"), "83492"], open = [...args("--base-next-open"), "83492"];
  const blocked = fixture({ ...settings, oldBudget: 50000 });
  await assert.rejects(runBasePilot(check, blocked.runtime), /PREVIOUS_JOB_UNVERIFIED/);
  const waiting = fixture({ ...settings, oldExpired: false });
  assert((await runBasePilot(check, waiting.runtime)).retryAfter);
  const f = fixture(settings);
  await assert.rejects(runBasePilot([...args("--base-next-check"), "83493"], f.runtime), /PREVIOUS_ATTEMPT_UNCERTAIN/);
  assert.deepEqual(await runBasePilot(check, f.runtime), { retryReady: true, safeLagSeconds: 35 });
  assert.equal(f.archived(), null);
  assert(!f.actions.some(([action]) => ["prepare", "client", "message"].includes(action)));
  await assert.rejects(runBasePilot(open, f.runtime), /VIRTUALS_ONLY_REQUIRED/);
  const enabled = fixture({ ...settings, policy: "ACP_ONLY" });
  assert.deepEqual(await runBasePilot(open, enabled.runtime), { jobId: "42", safeLagSeconds: 35 });
  assert.equal(enabled.archived().jobId, "83492");
  await assert.rejects(runBasePilot(open, enabled.runtime), /PREVIOUS_ATTEMPT_UNCERTAIN/);
  assert.equal(enabled.actions.filter(([action]) => action === "client").length, 1);
});

function rpcFixture(...steps) {
  let time = 0;
  const waits = [], reads = [];
  const rpc = createRobinhoodRpc({
    now: () => time,
    wait: async (ms) => { waits.push(ms); time += ms; },
    fetcher: async (url, request) => {
      assert.equal(url, "https://rpc.mainnet.chain.robinhood.com");
      assert.equal(request.redirect, "error");
      reads.push(JSON.parse(request.body));
      assert(steps.length, "unexpected RPC read");
      const step = steps.shift();
      if (step instanceof Error) throw step;
      return step;
    },
  });
  return { rpc, waits, reads };
}

const rpcResult = (result) => Response.json({ id: 1, jsonrpc: "2.0", result });
const rpcFailure = (code, message = "private backend details") => Response.json({ id: 1, jsonrpc: "2.0", error: { code, message } });
const missingState = () => rpcFailure(-32000, "historical state " + "a".repeat(64) + " is not available");

test("the public RPC honors Retry-After and paces consecutive reads", async () => {
  const f = rpcFixture(new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
    rpcResult("0x1237"), rpcResult("0x1"));
  assert.equal(await f.rpc("eth_chainId", []), "0x1237");
  assert.equal(await f.rpc("eth_getBalance", [buyer, "safe"]), "0x1");
  assert.deepEqual(f.waits, [2000, 350]);
  assert.deepEqual(f.reads.map((r) => r.method), ["eth_chainId", "eth_chainId", "eth_getBalance"]);
  await assert.rejects(f.rpc("eth_sendRawTransaction", []), /METHOD_NOT_ALLOWED/);
  assert.equal(f.reads.length, 3);
});

test("transport and RPC server failures cannot keep the pilot retrying indefinitely", async () => {
  const f = rpcFixture(Error("private transport details"), rpcFailure(-32000), rpcFailure(-32005));
  await assert.rejects(f.rpc("eth_getLogs", [{}]), {
    message: "ACP_PILOT_RPC_FAILED", details: "READ=eth_getLogs | REASON=json-rpc | HTTP=200 | RPC_CODE=-32005",
  });
  assert.deepEqual(f.waits, [1000, 2500]);
  assert.equal(f.reads.length, 3);
});

test("the RPC stops on nonretryable errors or a Retry-After longer than the short pilot can wait", async () => {
  const denied = rpcFixture(rpcFailure(-32602));
  await assert.rejects(denied.rpc("eth_getBlockByNumber", ["safe", false]), {
    message: "ACP_PILOT_RPC_FAILED", details: "READ=eth_getBlockByNumber:safe | REASON=json-rpc | HTTP=200 | RPC_CODE=-32602",
  });
  const later = rpcFixture(new Response("", { status: 429, headers: { "retry-after": "60" } }));
  await assert.rejects(later.rpc("eth_chainId", []), {
    message: "ACP_PILOT_RPC_FAILED", details: "READ=eth_chainId | REASON=http | HTTP=429",
  });
  assert.deepEqual([...denied.waits, ...later.waits], []);
  assert.equal(denied.reads.length + later.reads.length, 2);
});

test("a pruned block is reported without retrying or logging internal node details", async () => {
  const f = rpcFixture(missingState());
  await assert.rejects(f.rpc("eth_getBalance", [buyer, "0x1"]), {
    message: "ACP_PILOT_RPC_FAILED",
    details: "READ=eth_getBalance | REASON=historical-state-unavailable | HTTP=200 | RPC_CODE=-32000",
  });
  assert.deepEqual(f.waits, []);
});

test("the archive client only sends allowed state and block reads to the fixed archive host", async () => {
  const reads = [];
  const archiveRpc = createRobinhoodRpc({ historical: true, fetcher: async (url, request) => {
    assert.equal(url, "https://robinhood.drpc.org");
    reads.push(JSON.parse(request.body).method);
    return rpcResult("0x1237");
  } });
  assert.equal(await archiveRpc("eth_chainId", []), "0x1237");
  for (const name of ["eth_getLogs", "eth_sendRawTransaction"]) {
    await assert.rejects(archiveRpc(name, []), /METHOD_NOT_ALLOWED/);
  }
  assert.deepEqual(reads, ["eth_chainId"]);
});

async function withArchive(f, { archiveChainId = "0x1237", archiveHash, archiveUsd = "0x17800d", archiveGas = "0x1" } = {}) {
  const official = f.runtime.rpc;
  const safe = await official("eth_getBlockByNumber", ["safe", false]);
  const pruned = rpcFixture(missingState());
  const reads = [];
  f.runtime.rpc = async (method, params) => method === "eth_getBalance" ? pruned.rpc(method, params) : official(method, params);
  f.runtime.archiveRpc = async (method, params) => {
    reads.push([method, params]);
    if (method === "eth_chainId") return archiveChainId;
    if (method === "eth_getBlockByNumber") return { ...safe, hash: archiveHash ?? safe.hash };
    assert.deepEqual(params[1], { blockHash: safe.hash, requireCanonical: true });
    if (method === "eth_call") return archiveUsd;
    assert.equal(method, "eth_getBalance");
    return archiveGas;
  };
  return { safe, reads };
}

test("pruned official state uses the archive for both balances at the exact verified safe hash", async () => {
  const f = fixture({ priorAge: 7200 });
  const { safe, reads } = await withArchive(f);
  assert.deepEqual(await runPilot(args("--retry-check"), f.runtime), { retryReady: true, safeLagSeconds: 900 });
  const ref = { blockHash: safe.hash, requireCanonical: true };
  assert.deepEqual(reads, [
    ["eth_chainId", []],
    ["eth_getBlockByNumber", [safe.number, false]],
    ["eth_call", [{ to: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", data: "0x70a08231" + buyer.slice(2).padStart(64, "0") }, ref]],
    ["eth_getBalance", [buyer, ref]],
  ]);
  assert(f.actions.some(([name]) => name === "prior-log-check"));
  assert(f.journal());
  assert.equal(f.archived(), null);
  assert(!f.actions.some(([name]) => ["prepare", "client"].includes(name)));
});

test("archive disagreement or zero gas stops the live retry before any order or journal change", async () => {
  for (const [options, readCount, expected] of [
    [{ archiveChainId: "0x2105" }, 1, /wrong-chain/],
    [{ archiveHash: "0x" + "c".repeat(64) }, 2, /hash-or-time-mismatch/],
    [{ archiveUsd: "0x17800e" }, 3, /balance-disagreement/],
    [{ archiveGas: "0x0" }, 4, /ACP_PILOT_BALANCE_NOT_SAFE/],
  ]) {
    const f = fixture({ priorAge: 7200, policy: "Virtuals Only" });
    const prior = f.journal();
    const { reads } = await withArchive(f, options);
    await assert.rejects(runPilot(args("--retry-virtuals-only"), f.runtime), (e) => expected.test(e.details ?? e.message));
    assert.equal(reads.length, readCount);
    assert.equal(f.journal(), prior);
    assert.equal(f.archived(), null);
    assert(!f.actions.some(([name]) => ["prepare", "client", "prior-log-check"].includes(name)));
  }
});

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

test("an inconsistent safe block stops a retry before any attempt or journal write", async () => {
  const f = fixture({ policy: "Virtuals Only", priorAge: 7200 });
  const rpc = f.runtime.rpc;
  f.runtime.rpc = async (method, params) => {
    const result = await rpc(method, params);
    if (method === "eth_getBlockByNumber" && params[0] === result.number) {
      return { ...result, hash: "0x" + "b".repeat(64) };
    }
    return result;
  };
  const original = f.journal();
  await assert.rejects(runPilot(args("--retry-virtuals-only"), f.runtime), {
    message: "ACP_PILOT_RPC_FAILED", details: "READ=safe-anchor | REASON=hash-changed",
  });
  assert.equal(f.journal(), original);
  assert.equal(f.archived(), null);
  assert(!f.actions.some(([name]) => ["prepare", "client", "prior-log-check"].includes(name)));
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
