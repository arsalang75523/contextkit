import test from "node:test";
import assert from "node:assert/strict";
import { toHex } from "viem";
import { AppKV } from "@/storage/app-kv";
import { ApiKeyService } from "@/services/api-key-service";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { robinhoodSearchPilot, VirtualsAcpMainnet } from "./virtuals-acp-mainnet";

const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const secondBuyer = "0x" + "21".repeat(20), outsider = "0x" + "34".repeat(20);
const now = 1_800_000_000_000;
const receipts = { fundingTxHash: toHex(1, { size: 32 }), submitTxHash: toHex(2, { size: 32 }), completeTxHash: toHex(3, { size: 32 }) };
const skillId = "exp_" + "a".repeat(24);

async function fixture(network: keyof typeof nativeX402Chains, data = new Map<string, string>(), additionalBuyers: string[] = [],
  robinhoodSearchPilotEnabled = false) {
  const kv = {
    get: async (key: string) => JSON.parse(data.get(key) ?? "null"),
    put: async (key: string, value: string) => { data.set(key, value); },
    delete: async (key: string) => { data.delete(key); }
  } as unknown as KVNamespace;
  const { chainId, asset, symbol } = nativeX402Chains[network];
  const ref = { chainId, jobId: "11" };
  const keys = new ApiKeyService({ CONTEXTKIT_KV: kv });
  const key = (await keys.create({ name: "ACP fixture", environment: "live", scopes: ["context:write"] }, "acct_test")).key;
  const phase = { status: "open" as "open" | "funded" | "completed" | "expired", gross: 0, verify: true, staged: 0, fulfilled: 0,
    now, jobExpiry: now / 1000 + 600 };
  const orders = new VirtualsAcpMainnet({ provider, buyer, additionalBuyers, robinhoodSearchPilotEnabled, store: new AppKV(kv),
    keys, now: () => phase.now,
    async readJob() { return { status: phase.status, blockNumber: 50n, amountMicros: BigInt(phase.gross), expiresAt: phase.jobExpiry }; },
    async findReceipts() { return receipts; },
    async verifyEscrow() {
      if (!phase.verify) return { status: "pending" };
      const proof = { network, chainId, asset, symbol, paymentRef: `acp:${chainId}:${acpMainnetContract}:11`, grossMicros: phase.gross };
      return phase.status === "completed" ? { ...proof, status: "settled", netMicros: phase.gross - 500 } : { ...proof, status: "funded" };
    },
    async preflight() {},
    async stage() { phase.staged++; return { kind: "prepared", data: "not shared with Virtuals" }; },
    async fulfill(_, staged) { phase.fulfilled++; return staged.data; }
  });
  const history = (intentId: string, client = buyer, jobId = ref.jobId) => ({ chainId, jobId, protocol: "v2", status: phase.status, entries: [
    { kind: "system", chainId, onChainJobId: jobId, event: { type: "job.created", jobId, client, provider } },
    { kind: "message", chainId, onChainJobId: jobId, from: client, contentType: "requirement", content: JSON.stringify({ intentId }) }
  ] });
  return { orders, ref, key, phase, history, data, symbol };
}

for (const network of ["base", "robinhood"] as const) test(`new orders bind once and unlock only after verified ${network} settlement`, async () => {
  const cases = [
    ["summarize", { messages: [{ role: "user", content: "Private input" }] }, false, 190000],
    ["skill-search", { query: "fixture" }, false, 50000],
    ["skill-compile", { messages: [{ role: "user", content: "Build" }, { role: "assistant", content: "Built" }], llmModel: "Fixture" }, true, 290000],
    ["skill-publish", { skillId, userApproved: true }, true, 10000],
    ["skill-buy", { skillId }, true, 990000]
  ] as const;
  for (const [operation, body, requireKey, price] of cases) {
    const { orders, ref, key, phase, history, data, symbol } = await fixture(network);
    const order = await orders.prepare({ operation, chainId: ref.chainId, clientWallet: buyer, body }, requireKey ? key : undefined);
    const id = order.requirement.intentId, credential = requireKey ? key : order.resultSecret;
    assert.equal(order.priceMicros, price);
    assert.equal(order.asset, symbol);
    assert.match(order.offering, /^contextkit_[a-z]+$/);
    assert.equal(JSON.stringify([...data.values()]).includes(key), false);
    assert.equal((await orders.advance(ref, history(id, "0x" + "12".repeat(20)))).status, "ignored");
    const quote = await Promise.all([orders.advance(ref, history(id)), orders.advance(ref, history(id))]);
    assert.equal(quote.filter(result => result.status === "quote").length, 1);
    assert.deepEqual(await orders.pending(), ref);
    assert.equal((await orders.advance({ ...ref, jobId: "12" }, history(id, buyer, "12"))).status, "ignored");
    assert.equal(phase.staged, 0);
    phase.status = "funded"; phase.gross = price; phase.verify = false;
    assert.equal((await orders.advance(ref, history(id))).status, "waiting");
    assert.equal(phase.staged, 0);
    phase.verify = true;
    const staged = await Promise.all([orders.advance(ref, history(id)), orders.advance(ref, history(id))]);
    assert.equal(staged.filter(result => result.status === "submit").length, 1);
    assert.doesNotMatch(JSON.stringify(staged), /not shared with Virtuals|Private input/);
    assert.equal(phase.staged, 1);
    assert.deepEqual(await orders.result(id, credential), { status: "pending" });
    assert.equal(await orders.result(id, "wrong"), null);
    phase.status = "completed"; phase.verify = false;
    assert.equal((await orders.advance(ref, history(id))).status, "waiting");
    assert.equal(phase.fulfilled, 0);
    phase.verify = true;
    await Promise.all([orders.advance(ref, history(id)), orders.advance(ref, history(id))]);
    assert.equal(phase.fulfilled, 1);
    assert.deepEqual(await orders.result(id, credential), { status: "completed", operation, paidVia: "virtuals-acp", creditsDebited: 0, data: "not shared with Virtuals" });
    assert.equal(await orders.pending(), null);
  }
});

test("read-only diagnosis separates bad history, unavailable intent, expiry, and a quote window without binding the order", async () => {
  const { orders, ref, history, phase, data } = await fixture("base");
  const order = await orders.prepare({ operation: "skill-search", chainId: ref.chainId, clientWallet: buyer, body: { query: "private fixture" } });
  const id = order.requirement.intentId, h = history(id);
  const before = [...data];
  const diagnose = (input: unknown) => orders.diagnose(ref, input);
  assert.deepEqual(await diagnose({ ...h, protocol: "legacy" }), { reason: "history-envelope-shape" });
  assert.deepEqual(await diagnose({ ...h, entries: [h.entries[1]] }), { reason: "job-created-missing" });
  assert.deepEqual(await diagnose({ ...h, entries: [h.entries[0]] }), { reason: "requirement-missing" });
  assert.deepEqual(await diagnose({ ...h, entries: [h.entries[0], { ...h.entries[1], packageId: 3 }] }), { reason: "requirement-package" });
  assert.deepEqual(await diagnose({ ...h, entries: [h.entries[0], { ...h.entries[1], packageId: null }] }), { reason: "history-entry-shape" });
  assert.deepEqual(await diagnose(history("aci_" + "a".repeat(48))), { reason: "intent-not-found" });
  assert.deepEqual(await diagnose(history(id, outsider)), { reason: "intent-mismatch" });
  assert.deepEqual(await diagnose(h), { reason: "quote-window-open" });
  phase.now += 16 * 60_000;
  phase.jobExpiry = phase.now / 1000 + 600;
  assert.deepEqual(await diagnose(h), { reason: "quote-window-closed" });
  phase.status = "expired";
  assert.deepEqual(await diagnose(h), { reason: "job-expired" });
  assert.deepEqual([...data], before);
  assert.equal(await orders.pending(), null);
  assert.equal(phase.staged, 0);
  assert.equal(phase.fulfilled, 0);
});

test("Base V2 history with only a room-entry job ID quotes after matching escrow and rejects conflicting or absent IDs", async () => {
  const { orders, ref, history, phase } = await fixture("base");
  const order = await orders.prepare({ operation: "skill-search", chainId: ref.chainId, clientWallet: buyer, body: { query: "MCP" } });
  const h = history(order.requirement.intentId);
  const created = { kind: "system", chainId: ref.chainId, onChainJobId: ref.jobId,
    event: { type: "job.created", client: buyer, provider } };
  const requirement = h.entries[1];
  const withCreated = (entry: unknown) => ({ ...h, entries: [entry, requirement] });
  for (const rejected of [
    { ...created, onChainJobId: undefined },
    { ...created, onChainJobId: "12" },
    { ...created, chainId: 4663 },
    { ...created, event: { ...created.event, jobId: "12" } },
    { ...created, event: { ...created.event, jobId: null } },
    { ...created, event: { ...created.event, provider: outsider } },
  ]) {
    assert.deepEqual(await orders.advance(ref, withCreated(rejected)), { status: "ignored" });
    assert.equal(await orders.pending(), null);
  }
  assert.deepEqual(await orders.diagnose(ref, withCreated(created)), { reason: "quote-window-open" });
  assert.deepEqual(await orders.advance(ref, withCreated(created)), { status: "quote", priceMicros: 50_000, currency: "USDC" });
  assert.equal(phase.staged, 0);
  assert.equal(phase.fulfilled, 0);
});

test("quote-only runner reserves one open Base Search and cannot execute a funded job or quote other services", async () => {
  const { orders, ref, phase, history, data } = await fixture("base");
  const prepare = (operation: string, body: unknown) => orders.prepare({ operation, chainId: ref.chainId, clientWallet: buyer, body });
  const summary = await prepare("summarize", { messages: [{ role: "user", content: "fixture" }] });
  const search = await prepare("skill-search", { query: "fixture" });
  const quoteOnly = (intentId: string, jobHistory = history(intentId)) => orders.advance(ref, jobHistory, {}, true);
  assert.deepEqual(await quoteOnly(summary.requirement.intentId), { status: "ignored" });
  const id = search.requirement.intentId;
  phase.jobExpiry = now / 1000 + 299;
  assert.deepEqual(await quoteOnly(id), { status: "waiting" });
  assert.equal(await orders.pending(), null);
  phase.jobExpiry = now / 1000 + 600;
  assert.deepEqual(await quoteOnly(id), { status: "quote", priceMicros: 50_000, currency: "USDC" });
  const before = [...data];
  const oldHistory = history(id);
  phase.status = "funded";
  phase.gross = 50_000;
  assert.deepEqual(await quoteOnly(id, oldHistory), { status: "ignored" });
  assert.deepEqual(await quoteOnly(id), { status: "ignored" });
  assert.deepEqual([...data], before);
  assert.equal(phase.staged, 0);
  assert.equal(phase.fulfilled, 0);
});

test("an authorized cohort can settle concurrently on Base and Robinhood, but cannot quote two jobs for one wallet", async () => {
  const base = await fixture("base", undefined, [secondBuyer]);
  const robinhood = await fixture("robinhood", base.data, [secondBuyer]);
  const input = { operation: "skill-search", body: { query: "fixture" } };
  const prepare = (f: typeof base, clientWallet: string) =>
    f.orders.prepare({ ...input, chainId: f.ref.chainId, clientWallet });
  await assert.rejects(prepare(base, outsider), /invalid_acp_intent/);
  const one = await prepare(base, buyer), duplicate = await prepare(robinhood, buyer), two = await prepare(robinhood, secondBuyer);
  assert.equal((await base.orders.advance(base.ref, base.history(one.requirement.intentId))).status, "quote");
  assert.equal((await robinhood.orders.advance(robinhood.ref, robinhood.history(duplicate.requirement.intentId))).status, "waiting");
  assert.equal((await robinhood.orders.advance(robinhood.ref, robinhood.history(two.requirement.intentId, buyer))).status, "ignored");
  assert.equal((await robinhood.orders.advance(robinhood.ref, robinhood.history(two.requirement.intentId, secondBuyer))).status, "quote");
  assert.deepEqual(await base.orders.pendingJobs(), [base.ref, robinhood.ref]);
  for (const [f, order, client] of [[base, one, buyer], [robinhood, two, secondBuyer]] as const) {
    f.phase.gross = 50000;
    f.phase.status = "funded";
    const advance = () => f.orders.advance(f.ref, f.history(order.requirement.intentId, client));
    assert.equal((await advance()).status, "submit");
    f.phase.status = "completed";
    assert.equal((await advance()).status, "completed");
    assert.equal((await f.orders.result(order.requirement.intentId, order.resultSecret) as { creditsDebited: number }).creditsDebited, 0);
    assert.equal((await f.orders.pendingJobs()).length, f === base ? 1 : 0);
  }
});

test("a second wallet cannot quote concurrently for the same ContextKit account", async () => {
  const base = await fixture("base", undefined, [secondBuyer]);
  const robinhood = await fixture("robinhood", base.data, [secondBuyer]);
  const prepareBuy = (f: typeof base, clientWallet: string) =>
    f.orders.prepare({ operation: "skill-buy", body: { skillId }, chainId: f.ref.chainId, clientWallet }, f.key);
  const one = await prepareBuy(base, buyer), two = await prepareBuy(robinhood, secondBuyer);
  assert.equal((await base.orders.advance(base.ref, base.history(one.requirement.intentId))).status, "quote");
  assert.equal((await robinhood.orders.advance(robinhood.ref, robinhood.history(two.requirement.intentId, secondBuyer))).status, "waiting");
  base.phase.status = "expired";
  assert.equal((await base.orders.advance(base.ref, base.history(one.requirement.intentId))).status, "ignored");
  assert.equal((await robinhood.orders.advance(robinhood.ref, robinhood.history(two.requirement.intentId, secondBuyer))).status, "quote");
});

test("only the explicitly enabled single-buyer Robinhood Search pilot gets the longer window", async () => {
  const off = await fixture("robinhood");
  const base = await fixture("base", undefined, [], true);
  const cohort = await fixture("robinhood", undefined, [secondBuyer], true);
  const pilot = await fixture("robinhood", undefined, [], true);
  const prepare = (f: typeof pilot, operation = "skill-search", clientWallet = buyer) => f.orders.prepare({
    chainId: f.ref.chainId, clientWallet, operation, body: { query: "fixture" }, pilot: robinhoodSearchPilot,
  });
  for (const f of [off, base, cohort]) await assert.rejects(prepare(f), /acp_pilot_unavailable/);
  await assert.rejects(prepare(pilot, "skill-inspect"), /acp_pilot_unavailable/);
  await assert.rejects(prepare(pilot, "skill-search", outsider), /invalid_acp_intent/);

  const normal = await pilot.orders.prepare({ chainId: pilot.ref.chainId, clientWallet: buyer, operation: "skill-search",
    body: { query: "fixture" } });
  const extended = await prepare(pilot);
  assert.equal(normal.pilotTiming, undefined);
  assert.equal(Date.parse(normal.acceptUntil) - now, 15 * 60_000);
  assert.equal(Date.parse(extended.acceptUntil) - now, 45 * 60_000);
  assert.equal(Date.parse(extended.pilotTiming!.jobExpiresBy) - now, 90 * 60_000);
  assert.equal(extended.pilotTiming!.minimumRemainingSeconds, 3000);
  assert.equal(extended.priceMicros, 50000);
  assert.equal(extended.asset, "USDG");
  pilot.phase.jobExpiry = now / 1000 + 89 * 60;
  assert.equal((await pilot.orders.advance(pilot.ref, pilot.history(normal.requirement.intentId))).status, "waiting");
  assert.equal(await pilot.orders.pending(), null);
});

test("a slow Robinhood pilot requires a bounded expiry and verified safe escrow and settlement", async () => {
  const { orders, phase, ref, history } = await fixture("robinhood", undefined, [], true);
  const order = await orders.prepare({ chainId: ref.chainId, clientWallet: buyer, operation: "skill-search",
    body: { query: "fixture" }, pilot: robinhoodSearchPilot });
  const intentId = order.requirement.intentId, observe = () => orders.advance(ref, history(intentId), receipts);
  const latestExpiry = Date.parse(order.pilotTiming!.jobExpiresBy) / 1000;
  phase.now += 20 * 60_000;
  phase.jobExpiry = latestExpiry + 1;
  assert.equal((await observe()).status, "waiting");
  phase.jobExpiry = phase.now / 1000 + 2999;
  assert.equal((await observe()).status, "waiting");
  phase.jobExpiry = latestExpiry - 1;
  assert.deepEqual(await observe(), { status: "quote", priceMicros: 50000, currency: "USDG" });
  assert.equal(phase.staged, 0);
  phase.now += 35 * 60_000;
  phase.gross = 50000;
  phase.status = "funded";
  phase.verify = false;
  assert.equal((await observe()).status, "waiting");
  assert.equal(phase.staged, 0);
  phase.verify = true;
  assert.equal((await observe()).status, "submit");
  assert.deepEqual(await orders.result(intentId, order.resultSecret), { status: "pending" });
  phase.now += 35 * 60_000;
  phase.status = "completed";
  phase.verify = false;
  assert.equal((await observe()).status, "waiting");
  assert.equal(phase.fulfilled, 0);
  phase.verify = true;
  assert.equal((await observe()).status, "completed");
  assert.equal(phase.fulfilled, 1);
});
