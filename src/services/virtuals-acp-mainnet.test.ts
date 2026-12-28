import test from "node:test";
import assert from "node:assert/strict";
import { toHex } from "viem";
import { AppKV } from "@/storage/app-kv";
import { ApiKeyService } from "@/services/api-key-service";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { VirtualsAcpMainnet } from "./virtuals-acp-mainnet";

const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const now = 1_800_000_000_000;
const receipts = { fundingTxHash: toHex(1, { size: 32 }), submitTxHash: toHex(2, { size: 32 }), completeTxHash: toHex(3, { size: 32 }) };
const skillId = "exp_" + "a".repeat(24);

async function fixture(network: keyof typeof nativeX402Chains) {
  const data = new Map<string, string>();
  const kv = {
    get: async (key: string) => JSON.parse(data.get(key) ?? "null"),
    put: async (key: string, value: string) => { data.set(key, value); },
    delete: async (key: string) => { data.delete(key); }
  } as unknown as KVNamespace;
  const { chainId, asset, symbol } = nativeX402Chains[network];
  const ref = { chainId, jobId: "11" };
  const keys = new ApiKeyService({ CONTEXTKIT_KV: kv });
  const key = (await keys.create({ name: "ACP fixture", environment: "live", scopes: ["context:write"] }, "acct_test")).key;
  const phase = { status: "open" as "open" | "funded" | "completed" | "expired", gross: 0, verify: true, staged: 0, fulfilled: 0 };
  const orders = new VirtualsAcpMainnet({ provider, buyer, store: new AppKV(kv), keys, now: () => now,
    async readJob() { return { status: phase.status, blockNumber: 50n, amountMicros: BigInt(phase.gross), expiresAt: now / 1000 + 600 }; },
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
