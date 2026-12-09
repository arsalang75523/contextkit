import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import postgres from "postgres";
import { inspectPayoutReceipt } from "@/lib/base-usdc";
import { assertTreasuryIdentity, payoutPreflight, payoutTreasury, payoutUsdc, transferPayout } from "@/lib/bankr-payout";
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
  const m = { sends: 0, me: payoutTreasury, tx: digest(), chain: "0x2105", visible: true,
    status: "0x1", safe: "0x12", canonical: true, source: payoutTreasury, receiver: dest, token: payoutUsdc,
    units: 1_000_000, expectedAmount: "1", fromBlock: "0x11", ambiguous: false, removed: false, balance: word(100e6), gas: "0xffff" };
  const blockHash = digest();
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (input === "https://api.bankr.bot/wallet/me" || input === "https://api.bankr.bot/wallet/transfer") {
      assert.equal(new Headers(init?.headers).get("X-API-Key"), "test-wallet-key");
      assert.equal(init?.redirect, "error");
      if (String(input).endsWith("/me")) return Response.json({ success: true, wallets: [{ chain: "evm", address: m.me }] });
      m.sends++;
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), { chain: "base", isNativeToken: false, tokenAddress: payoutUsdc,
        amount: m.expectedAmount, recipientAddress: dest });
      if (m.ambiguous) throw new Error("response lost after submission");
      return Response.json({ success: true, txHash: m.tx });
    }
    assert.equal(input, rpc, "unexpected external network call");
    const { method, params } = JSON.parse(String(init?.body));
    const result = () => {
      switch (method) {
        case "eth_chainId": return m.chain;
        case "eth_blockNumber": return "0x10";
        case "eth_call":
          assert.deepEqual(params, [{ to: payoutUsdc, data: "0x70a08231" + topic(payoutTreasury).slice(2) }, "0x10"]);
          return m.balance;
        case "eth_getBalance": assert.deepEqual(params, [payoutTreasury, "0x10"]); return m.gas;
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
  m.me = other; await assert.rejects(assertTreasuryIdentity("test-wallet-key"), /wrong_treasury/);
  assert.equal(m.sends, 0);
});

test("Postgres: seller consent, dispatch fences, caps and on-chain reconciliation", { skip: !process.env.PAYOUT_TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.PAYOUT_TEST_DATABASE_URL!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Disposable local Postgres only");
  const schema = "test_claim_" + randomUUID().replaceAll("-", "");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  await admin`CREATE SCHEMA ${admin(schema)}`;
  url.searchParams.set("options", "-c search_path=" + schema);
  const config = { DATABASE_URL: url.toString(), CONTEXTKIT_AUTO_PAYOUTS_ENABLED: "true",
    CONTEXTKIT_BANKR_PAYOUT_API_KEY: "test-wallet-key", CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS: payoutTreasury,
    CREDIT_BASE_RPC_URL: rpc, CONTEXTKIT_PAYOUT_MAX_USDC: "2", CONTEXTKIT_PAYOUT_DAILY_USDC: "5" };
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
    process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED = "false";
    m.balance = word(0);
    assert.equal((await payoutPreflight()).reason, "payout_treasury_unfunded");
    m.balance = word(1);
    assert.deepEqual(await payoutPreflight(), { ready: true, enabled: false, source: payoutTreasury, reason: "ok" });
    m.balance = word(100e6);
    process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED = "true";
    assert.equal(m.sends, 0);
    await admin`CREATE TABLE ${admin(schema)}.kv_store (key text primary key, value jsonb not null, expires_at timestamptz,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
    await seed("normal");
    await assert.rejects(svc.request("normal", 1, dest), /confirmation_required/);
    await assert.rejects(svc.request("normal", 1, other, randomUUID()), /wallet_changed/);
    await assert.rejects(svc.request("normal", 2.5, dest, randomUUID()), /over_limit/);
    const claim = randomUUID();
    const requests = await Promise.all(Array.from({ length: 5 }, () => svc.request("normal", 1, dest, claim)));
    const id = requests[0].id;
    assert.ok(requests.every(p => p.id === id && p.automatic?.phase === "queued"));
    await assert.rejects(svc.request("normal", 1.1, dest, claim), /status_conflict/);
    await assert.rejects(svc.request("normal", 1, dest, randomUUID()), /in_progress/);
    assert.equal((await svc.summary("normal")).reservedUsd, 1);
    await assert.rejects(svc.reject(id, "refuse"), /status_conflict/);
    await assert.rejects(svc.markPaid(id, m.tx), /status_conflict/);
    m.me = other; await processPayout(id); assert.equal((await read(id)).automatic?.phase, "queued");
    m.me = payoutTreasury; m.balance = word(500_000); await processPayout(id);
    m.balance = word(100e6); m.gas = "0x0"; await processPayout(id); m.gas = "0xffff";
    assert.equal(m.sends, 0);
    await Promise.all(Array.from({ length: 4 }, () => processPayout(id)));
    assert.equal(m.sends, 1); assert.equal((await read(id)).automatic?.phase, "confirming");
    m.safe = "0x10"; await processPayout(id); assert.equal((await svc.summary("normal")).reservedUsd, 1);
    m.safe = "0x12"; await Promise.all([processPayout(id), processPayout(id)]);
    assert.equal((await read(id)).status, "paid"); assert.equal((await svc.summary("normal")).availableUsd, 2);
    assert.equal((await svc.request("normal", 1, dest, claim)).status, "paid");
    const originalHash = m.tx;

    await seed("uncertain"); m.ambiguous = true; m.tx = digest();
    const u = await svc.request("uncertain", 1, dest, randomUUID());
    await processPayout(u.id); await processPayout(u.id);
    assert.equal(m.sends, 2); assert.equal((await read(u.id)).automatic?.phase, "review");
    assert.equal((await svc.summary("uncertain")).reservedUsd, 1);
    const recovery = m.tx; m.tx = originalHash;
    await assert.rejects(svc.markPaid(u.id, originalHash), /transaction_already_used/);
    m.tx = recovery; m.source = other; await assert.rejects(svc.markPaid(u.id, m.tx), /not_verified/);
    m.source = payoutTreasury; const reconciled = await svc.markPaid(u.id, m.tx);
    assert.equal(reconciled.status, "paid"); assert.equal(m.sends, 2);

    await seed("reverted"); m.ambiguous = false; m.tx = digest(); m.status = "0x0";
    const r = await svc.request("reverted", 1, dest, randomUUID());
    await processPayout(r.id); await processPayout(r.id); await processPayout(r.id);
    assert.equal((await read(r.id)).status, "rejected"); assert.equal((await svc.summary("reverted")).availableUsd, 3);
    assert.equal(m.sends, 3);

    await seed("limit"); const l = await svc.request("limit", 1, dest, randomUUID());
    process.env.CONTEXTKIT_PAYOUT_DAILY_USDC = "3"; await processPayout(l.id);
    assert.equal((await read(l.id)).automatic?.phase, "queued"); assert.equal(m.sends, 3);
    assert.ok(Date.parse((await kv.get<{due: string}>(workPrefix + l.id))!.due) > Date.now());
    process.env.CONTEXTKIT_PAYOUT_DAILY_USDC = "5";
    await kv.set("seller-payout-wallet:limit", { address: other }); await processPayout(l.id);
    assert.equal((await read(l.id)).status, "rejected"); assert.equal(m.sends, 3);

    await seed("pending", 0.8);
    await kv.set("seller-sale:pending:unsettled", { sellerId: "pending", bankrPayer: other, sellerAmountUsd: 2 });
    await kv.set("seller-sale:pending:legacy", { sellerId: "pending", amountUsd: 3 });
    assert.equal((await svc.summary("pending")).availableUsd, 0.8);
    await assert.rejects(svc.request("pending", 1, dest, randomUUID()), /insufficient_balance/);
    process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED = "false";
    await seed("legacy"); const manual = await svc.request("legacy", 1, dest);
    process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED = "true"; await processPayout(manual.id);
    assert.equal((await read(manual.id)).status, "requested"); assert.equal(m.sends, 3);

    await seed("crash"); const crash = await svc.request("crash", 1, dest, randomUUID());
    await kv.set(payoutKey(crash.id), { ...crash, automatic: { phase: "sending", afterBlock: "0x10",
      dispatchedAt: new Date(Date.now() - 150_000).toISOString() } });
    await Promise.all([processPayout(crash.id), processPayout(crash.id)]);
    assert.equal((await read(crash.id)).automatic?.phase, "review"); assert.equal(m.sends, 3);

    // Both the single-sale share and the last micro reach Bankr as exact decimal strings.
    process.env.CONTEXTKIT_PAYOUT_MAX_USDC = "0.8";
    await seed("dust", 0.000001);
    m.status = "0x1";
    for (const [ownerId, amount, units, decimal] of [
      ["pending", 0.8, 800_000, "0.8"], ["dust", 0.000001, 1, "0.000001"]
    ] as const) {
      m.units = units; m.expectedAmount = decimal; m.balance = word(units); m.tx = digest();
      const claimId = randomUUID();
      const sendsBefore: number = m.sends;
      const payout = await svc.request(ownerId, amount, dest, claimId);
      assert.equal(payout.amountUnits, String(units));
      await processPayout(payout.id); await processPayout(payout.id);
      assert.equal((await read(payout.id)).status, "paid");
      assert.equal((await svc.summary(ownerId)).availableUsd, 0);
      assert.equal((await svc.request(ownerId, amount, dest, claimId)).id, payout.id);
      assert.equal(m.sends, sendsBefore + 1);
    }
  } finally {
    for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await admin`DROP SCHEMA ${admin(schema)} CASCADE`; await admin.end();
  }
});

test("Bankr transfer rejects non-positive or fractional base units without submitting", async t => {
  const m = network(t);
  for (const units of ["0", "-1", "0.1", "1.5", ""]) {
    await assert.rejects(transferPayout("test-wallet-key", dest, units), /payout_invalid_transfer/);
  }
  assert.equal(m.sends, 0);
});
