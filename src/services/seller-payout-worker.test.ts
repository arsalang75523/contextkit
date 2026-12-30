import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import postgres from "postgres";
import { inspectPayoutReceipt } from "@/lib/base-usdc";
import { payoutTreasury, payoutUsdc } from "@/lib/legacy-payout-proof";
import { AppKV } from "@/storage/app-kv";
import { payoutKey, workPrefix } from "./payout-ledger";
import { SellerPayoutService, type SellerPayoutRecord } from "./seller-payout-service";
import { processPayout } from "./seller-payout-worker";

const address = (c: string) => "0x" + c.repeat(40);
const digest = () => "0x" + randomUUID().replaceAll("-", "").repeat(2);
const dest = address("1"), other = address("2"), rpc = "https://rpc.test.invalid";
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic = (v: string) => "0x" + v.slice(2).padStart(64, "0");
const word = (v: number) => "0x" + v.toString(16).padStart(64, "0");

function network(t: TestContext) {
  const m = { tx: digest(), chain: "0x2105", visible: true,
    status: "0x1", safe: "0x12", canonical: true, source: payoutTreasury, receiver: dest, token: payoutUsdc,
    units: 1_000_000, expectedAmount: "1", fromBlock: "0x11", removed: false };
  const blockHash = digest();
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    assert.equal(input, rpc, "unexpected external network call");
    const { method, params } = JSON.parse(String(init?.body));
    const result = () => {
      switch (method) {
        case "eth_chainId": return m.chain;
        case "eth_blockNumber": return "0x10";
        case "eth_getBlockByNumber": return params[0] === "safe" ? { number: m.safe } : { hash: m.canonical ? blockHash : digest() };
        case "eth_getTransactionReceipt": return m.visible ? { status: m.status, transactionHash: m.tx, blockNumber: m.fromBlock, blockHash,
          logs: [{ removed: m.removed, address: m.token, topics: [transfer, topic(m.source), topic(m.receiver)], data: word(m.units) }] } : null;
        default: throw new Error("Unexpected RPC: " + method);
      }
    };
    return Response.json({ jsonrpc: "2.0", id: 1, result: result() });
  });
  return m;
}

test("automatic receipt proof checks the safe canonical Base transfer, not just a successful purchase or a matching amount", async t => {
  const m = network(t);
  const check = () => inspectPayoutReceipt({ rpcUrl: rpc, hash: m.tx, from: payoutTreasury, to: dest,
    token: payoutUsdc, units: "1000000", afterBlock: "0x10" });
  assert.equal(await check(), "paid");
  for (const [k, value] of Object.entries({ source: other, receiver: other, token: other, units: 1_000_001, fromBlock: "0x10", removed: true })) {
    const previous = m[k as keyof typeof m];
    Object.assign(m, { [k]: value }); assert.equal(await check(), "mismatch", k); Object.assign(m, { [k]: previous });
  }
  m.canonical = false; assert.equal(await check(), "pending"); m.canonical = true;
  m.safe = "0x10"; assert.equal(await check(), "pending"); m.safe = "0x12";
  m.visible = false; assert.equal(await check(), "pending"); m.visible = true;
  m.status = "0x0"; assert.equal(await check(), "reverted");
  m.chain = "0x1"; await assert.rejects(check(), /rpc_request_failed/);

});

test("Postgres: seller consent, retired dispatch fences, exact amounts and on-chain reconciliation", { skip: !process.env.PAYOUT_TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.PAYOUT_TEST_DATABASE_URL!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Disposable local Postgres only");
  const schema = "test_claim_" + randomUUID().replaceAll("-", "");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  await admin`CREATE SCHEMA ${admin(schema)}`;
  url.searchParams.set("options", "-c search_path=" + schema);
  const config = { DATABASE_URL: url.toString(), CONTEXTKIT_AUTO_PAYOUTS_ENABLED: "true",
    CONTEXTKIT_BANKR_PAYOUT_API_KEY: "stale-fixture-only", CREDIT_BASE_RPC_URL: rpc };
  const old = Object.fromEntries(Object.keys(config).map(k => [k, process.env[k]]));
  const m = network(t), kv = new AppKV(), svc = new SellerPayoutService();
  const seed = async (id: string, units = 3) => {
    await kv.set("seller-payout-wallet:" + id, { address: dest, verifiedAt: new Date().toISOString() });
    await kv.set("seller-sale:" + id + ":one", { sellerId: id, amountUsd: units, sellerAmountUsd: units,
      bankrPayer: other, settledTxHash: digest() });
  };
  const read = async (id: string) => (await kv.get<SellerPayoutRecord>(payoutKey(id)))!;
  try {
    Object.assign(process.env, config);
    await admin`CREATE TABLE ${admin(schema)}.kv_store (key text primary key, value jsonb not null, expires_at timestamptz,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
    await seed("normal");
    await assert.rejects(svc.request("normal", 1, other, randomUUID()), /wallet_changed/);
    await assert.rejects(svc.request("normal", 3.5, dest, randomUUID()), /insufficient_balance/);
    const claim = randomUUID();
    const requests = await Promise.all(Array.from({ length: 5 }, () => svc.request("normal", 1, dest, claim)));
    const id = requests[0].id;
    assert.ok(requests.every(p => p.id === id && p.automatic === undefined));
    await assert.rejects(svc.request("normal", 1.1, dest, claim), /status_conflict/);
    await assert.rejects(svc.request("normal", 1, dest, randomUUID()), /in_progress/);
    await processPayout(id);
    assert.equal((await read(id)).status, "requested");
    assert.equal((await svc.summary("normal")).reservedUsd, 1);

    const seedOld = async (ownerId: string, phase: "queued" | "sending" | "confirming", txHash?: string) => {
      await seed(ownerId);
      const payout = await svc.request(ownerId, 1, dest, randomUUID());
      const now = new Date(Date.now() - 150_000).toISOString();
      const historical = { ...payout, status: "approved" as const, txHash,
        automatic: phase === "queued" ? { phase } : { phase, afterBlock: "0x10", dispatchedAt: now } };
      await kv.set(payoutKey(payout.id), historical);
      await kv.set(workPrefix + payout.id, { due: now });
      return payout;
    };

    const queued = await seedOld("queued", "queued");
    await processPayout(queued.id);
    assert.equal(await kv.get(workPrefix + queued.id), null);
    assert.equal((await svc.summary("queued")).reservedUsd, 1);
    await assert.rejects(svc.markPaid(queued.id, m.tx), /status_conflict/);
    await svc.reject(queued.id, "Never dispatched");
    assert.equal((await svc.summary("queued")).availableUsd, 3);

    const dispatched = await seedOld("dispatched", "confirming", m.tx);
    await assert.rejects(svc.reject(dispatched.id, "Cannot release"), /status_conflict/);
    m.safe = "0x10";
    await processPayout(dispatched.id);
    assert.equal((await svc.summary("dispatched")).reservedUsd, 1);
    m.safe = "0x12";
    await Promise.all([processPayout(dispatched.id), processPayout(dispatched.id)]);
    assert.equal((await read(dispatched.id)).status, "paid");
    assert.equal((await svc.summary("dispatched")).availableUsd, 2);

    const uncertain = await seedOld("uncertain", "sending");
    await Promise.all([processPayout(uncertain.id), processPayout(uncertain.id)]);
    assert.equal((await read(uncertain.id)).automatic?.phase, "review");
    assert.equal((await svc.summary("uncertain")).reservedUsd, 1);
    await assert.rejects(svc.reject(uncertain.id, "Cannot release"), /status_conflict/);
    await assert.rejects(svc.markPaid(uncertain.id, m.tx), /transaction_already_used/);
    m.tx = digest(); m.source = other;
    await assert.rejects(svc.markPaid(uncertain.id, m.tx), /not_verified/);
    m.source = payoutTreasury;
    assert.equal((await svc.markPaid(uncertain.id, m.tx)).status, "paid");

    m.tx = digest(); m.status = "0x0";
    const reverted = await seedOld("reverted", "confirming", m.tx);
    await processPayout(reverted.id);
    assert.equal((await read(reverted.id)).status, "rejected");
    assert.equal((await svc.summary("reverted")).availableUsd, 3);

    await seed("pending", 0.8);
    await kv.set("seller-sale:pending:unsettled", { sellerId: "pending", bankrPayer: other, sellerAmountUsd: 2 });
    await kv.set("seller-sale:pending:legacy", { sellerId: "pending", amountUsd: 3 });
    assert.equal((await svc.summary("pending")).availableUsd, 0.8);
    await assert.rejects(svc.request("pending", 1, dest, randomUUID()), /insufficient_balance/);
    await seed("dust", 0.000001);
    for (const [ownerId, amount, units] of [["pending", 0.8, "800000"], ["dust", 0.000001, "1"]] as const) {
      const claimId = randomUUID();
      const payout = await svc.request(ownerId, amount, dest, claimId);
      assert.equal(payout.amountUnits, units);
      assert.equal((await svc.request(ownerId, amount, dest, claimId)).id, payout.id);
      await processPayout(payout.id);
      assert.equal((await read(payout.id)).status, "requested");
    }
    for (const amount of [0, -1, 0.0000001, 1.0000001]) {
      await assert.rejects(svc.request("pending", amount, dest, randomUUID()), /invalid_amount/);
    }
  } finally {
    for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await admin`DROP SCHEMA ${admin(schema)} CASCADE`; await admin.end();
  }
});
