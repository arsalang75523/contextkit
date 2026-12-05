import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import postgres from "postgres";
import { verifyBankrSkillPayment } from "@/lib/base-usdc";
import { AppKV } from "@/storage/app-kv";
import {
  bankrCheckoutReceipt, saleSettlementKey, sellerEarnings, SkillSaleSettlementService, type SkillSaleRecord
} from "./skill-sale-settlement";

const address = (n: string) => `0x${n.repeat(40)}`;
const wallet = address("1");
const router = address("2");
const treasury = address("3");
const usdc = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const txHash = `0x${"b".repeat(64)}`;
const purchaseId = `buy_${"c".repeat(24)}`;

function installRpc(t: { mock: { method: typeof import("node:test").mock.method } }, payout = 940_500, chain = "0x2105") {
  const topic = (value: string) => `0x${value.slice(2).padStart(64, "0")}`;
  const send = (from: string, to: string, units: number) => ({
    address: usdc, topics: [transfer, topic(from), topic(to)], data: `0x${units.toString(16).padStart(64, "0")}`
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    const result = method === "eth_chainId" ? chain
      : method === "eth_getTransactionReceipt" ? {
        to: router, blockHash: txHash, status: "0x1",
        logs: [send(wallet, router, 990_000), send(router, treasury, payout)]
      } : { timestamp: `0x${Math.round(Date.now() / 1000).toString(16)}` };
    return Response.json({ result });
  });
}

test("an unconfirmed checkout cannot fund a seller payout and historical sales are unchanged", () => {
  assert.equal(sellerEarnings({ amountUsd: 0.05 }), 0.05);
  assert.equal(sellerEarnings({ amountUsd: 0.99, sellerAmountUsd: 0.80, bankrPayer: wallet }), 0);
  assert.equal(sellerEarnings({ amountUsd: 0.99, sellerAmountUsd: 0.80, bankrPayer: wallet, settledTxHash: txHash }), 0.80);
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64");
  const body = JSON.stringify({ purchase: { id: purchaseId } });
  assert.deepEqual(bankrCheckoutReceipt(body, encode({ success: true, network: "eip155:8453", transaction: txHash })), { purchaseId, txHash });
  assert.equal(bankrCheckoutReceipt(body, encode({ success: false, network: "eip155:8453", transaction: txHash })), undefined);
});

test("settlement checks Base USDC, the payer, router, timestamp and the net treasury transfer", async (t) => {
  installRpc(t);
  const input = {
    rpcUrl: "https://base-rpc.invalid", txHash, tokenContract: usdc, payTo: treasury, router, payer: wallet,
    totalUnits: 990_000n, earliestTime: new Date().toISOString()
  };
  assert.equal(await verifyBankrSkillPayment(input), true);
  assert.equal(await verifyBankrSkillPayment({ ...input, payer: address("4") }), false);
  assert.equal(await verifyBankrSkillPayment({ ...input, payTo: address("5") }), false);
  assert.equal(await verifyBankrSkillPayment({ ...input, router: address("6") }), false);
  assert.equal(await verifyBankrSkillPayment({ ...input, totalUnits: 50_000n }), false);
  assert.equal(await verifyBankrSkillPayment({ ...input, earliestTime: new Date(Date.now() + 60_000).toISOString() }), false);
});

test("Postgres permits one seller credit per Bankr settlement receipt", { skip: !process.env.CREDIT_TEST_DATABASE_URL }, async (t) => {
  const url = process.env.CREDIT_TEST_DATABASE_URL!;
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname), "Use a disposable local database");
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  const sql = postgres(url, { max: 1 });
  installRpc(t);
  try {
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    const kv = new AppKV();
    const ids = Array.from({ length: 2 }, () => `buy_${randomUUID().replaceAll("-", "").slice(0, 24)}`);
    for (const id of ids) {
      const sellerKey = `seller-sale:local-test:${id}`;
      await kv.set(saleSettlementKey(id), { sellerKey });
      await kv.set(sellerKey, {
        id, amountUsd: 0.99, sellerAmountUsd: 0.8, sellerId: "local-test", createdAt: new Date().toISOString(),
        bankrPayer: wallet, buyerId: "buyer-test", experienceId: "skill-test"
      } satisfies SkillSaleRecord);
    }
    const service = new SkillSaleSettlementService({
      CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS: treasury, CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS: router
    });
    const receipt = `0x${randomUUID().replaceAll("-", "").repeat(2)}`;
    const results = await Promise.allSettled(ids.map((id) => service.confirm(id, receipt)));
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.match(String(results.find((result) => result.status === "rejected")?.reason), /sale_transaction_already_used/);
    const winner = results.find((result) => result.status === "fulfilled");
    assert.ok(winner?.status === "fulfilled");
    assert.equal((await service.confirm(winner.value.id, receipt)).settledTxHash, receipt);
  } finally {
    await sql.end();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
