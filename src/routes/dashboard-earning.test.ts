import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { marketplaceRoutes } from "./marketplace";
import { AccountService } from "@/services/account-service";
import { AppKV } from "@/storage/app-kv";
import type { DashboardEarning } from "@/lib/dashboard-earning";
import type { AppBindings } from "@/types/bindings";

async function setup() {
  const rows = new Map<string, string>();
  const namespace = {
    async get(key: string) { return rows.has(key) ? JSON.parse(rows.get(key)!) : null; },
    async put(key: string, value: string) { rows.set(key, value); },
    async list({ prefix = "" } = {}) {
      return { list_complete: true, keys: [...rows.keys()].filter(key => key.startsWith(prefix)).map(name => ({ name })) };
    }
  } as unknown as KVNamespace;
  const env = { CONTEXTKIT_KV: namespace };
  const kv = new AppKV(namespace);
  const accounts = new AccountService(env);
  const ownerId = "acct_earning";
  const otherId = "acct_other";
  for (const id of [ownerId, otherId]) await kv.set(`account:${id}`, { id, sessionVersion: 1 });
  const cookie = (id: string) => ({ Cookie: `ck_session=${id}` });
  const owner = cookie(await accounts.createSession(ownerId));
  const other = cookie(await accounts.createSession(otherId));
  await kv.set("api-key-id:key_test", "hash-fixture");
  await kv.set("api-key:hash-fixture", { id: "key_test", ownerId, scopes: ["analytics:read"] });
  await kv.set("dashboard-session:key-fixture", { accountId: ownerId, apiKeyId: "key_test" });
  const keyOnly = cookie("key-fixture");
  const app = new Hono<AppBindings>().route("/api", marketplaceRoutes);
  const get = (headers?: Record<string, string>) => app.request(
    `/api/dashboard/earning?ownerId=${otherId}`, { headers }, env
  );
  return { kv, ownerId, otherId, owner, other, keyOnly, get };
}

test("Earning requires a dashboard account session and ignores caller-supplied owners", async () => {
  const { get, owner, other, keyOnly, ownerId, otherId, kv } = await setup();
  await kv.set("request:belongs-to-other", { requestId: "belongs-to-other", ownerId: otherId });
  for (const headers of [undefined, keyOnly]) {
    const denied = await get(headers);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "private, no-store");
  }
  const own = await get(owner);
  assert.equal(own.status, 200);
  assert.equal(own.headers.get("cache-control"), "private, no-store");
  const empty = await own.json() as DashboardEarning;
  assert.equal(empty.ownerId, ownerId);
  assert.equal(empty.totalPoints, 0);
  assert.ok(Object.values(empty.activity).every(row => row.count === 0 && row.points === 0 && row.spentUsd === 0));
  const foreign = await (await get(other)).json() as DashboardEarning;
  assert.equal(foreign.ownerId, otherId);
  assert.equal(foreign.activity.requests.count, 1);
});

test("Earning uses all retained history and does not double count refunds, grants, or purchases", async () => {
  const { get, owner, ownerId, otherId, kv } = await setup();
  const createdAt = "2024-03-01T10:00:00.000Z";
  const event = async (id: string, type: string, amountUsd: number, route?: string, requestId?: string) => {
    await kv.set(`credit-event:${id}`, { id, ownerId, type, amountUsd, route, requestId, createdAt });
    await kv.set(`credit-event-index:${ownerId}:${id}`, { id });
  };
  await event("a", "debit", -0.19, "/summarize", "core");
  await event("b", "debit", -0.29, "/api/skills/compile", "compile-paid");
  await event("c", "debit", -0.29, "/skills/compile", "compile-refunded");
  await event("d", "refund", 0.29, undefined, "compile-refunded");
  await event("e", "debit", -0.01, "/api/skills/push", "write");
  await event("f", "debit", -0.99, "/skills/buy", "purchase");
  await event("g", "grant", 5);
  await event("h", "debit", -0.00005, "/summarize", "small");
  await event("i", "debit", -0.05, "/skills/search", "search");
  await event("j", "debit", -0.19, "/api/x402/extract-profile", "core-refunded");
  await event("k", "refund", 0.19, undefined, "core-refunded");
  const payment = (paymentId: string, data: object) => kv.set(`payment:${paymentId}`, { paymentId, ownerId, verification: "verified", ...data });
  await payment("topup", { provider: "native-x402", amountUsd: 1, route: "/summarize" });
  await payment("historic-wallet", { amountUsd: 0.04, route: "/api/x402/handoff" });
  await payment("paid-with-credit", { requestId: "core", amountUsd: 0.19, route: "/summarize" });
  await payment("other-wallet", { ownerId: otherId, amountUsd: 999, route: "/summarize" });
  await payment("unverified", { verification: "pending", amountUsd: 9, route: "/summarize" });
  for (const [requestId, route] of [
    ["core", "/summarize"], ["compress", "/api/internal/compress-context"], ["handoff", "/x402/handoff"],
    ["profile", "/profile"], ["memory", "/memory-enrichment"], ["compile-paid", "/skills/compile"],
    ["compile-refunded", "/skills/compile"], ["write", "/skills/push"], ["purchase", "/skills/buy"], ["search", "/skills/search"]
  ]) {
    await kv.set(`request:${requestId}`, { requestId, ownerId, route, completedAt: createdAt, amountUsd: 999 });
  }
  for (const [id, root, visibility, publishedAt, storedOwner] of [
    ["draft", "draft", "private", undefined, ownerId],
    ["v1", "root", "archived", createdAt, ownerId],
    ["v2", "root", "delisted", createdAt, ownerId],
    ["foreign", "foreign", "public", createdAt, otherId]
  ]) {
    await kv.set(`experience-owner:${ownerId}:${id}`, { id });
    await kv.set(`experience:${id}`, { id, stableSkillId: root, visibility, publishedAt, kind: "verified-skill", ownerId: storedOwner });
  }

  const sale = (id: string, buyerId: string, sellerId: string, extra?: object) => ({
    id, buyerId, sellerId, createdAt, amountUsd: 0.99, sellerAmountUsd: 0.8, ...extra
  });
  const purchase = sale("p1", ownerId, otherId, { nativeCreditDebitId: "f" });
  const settledOldPurchase = sale("p2", ownerId, otherId, { bankrPayer: "historic" });
  const pending = sale("p3", ownerId, otherId, { bankrPayer: "historic" });
  for (const item of [purchase, settledOldPurchase, pending, sale("not-ours", otherId, otherId)]) {
    await kv.set(`experience-purchase:${ownerId}:${item.id}`, item);
  }
  await kv.set(`seller-sale:${otherId}:p2`, { ...settledOldPurchase, settledTxHash: `0x${"a".repeat(64)}` });
  await kv.set(`seller-sale:${otherId}:p3`, pending);
  for (const item of [sale("s1", otherId, ownerId), sale("s2", otherId, ownerId, { bankrPayer: "historic" }), sale("self", ownerId, ownerId)]) {
    await kv.set(`seller-sale:${ownerId}:${item.id}`, item);
  }

  const response = await get(owner);
  assert.equal(response.status, 200);
  const report = await response.json() as DashboardEarning;
  assert.deepEqual(report.activity, {
    requests: { count: 10, spentUsd: 0.05, points: 5 },
    core: { count: 5, spentUsd: 0.23005, points: 23.005 },
    created: { count: 2, spentUsd: 0.29, points: 29 },
    published: { count: 1, spentUsd: 0.01, points: 1 },
    bought: { count: 2, spentUsd: 0.99, points: 99 },
    sold: { count: 1, spentUsd: 0, points: 0 }
  });
  assert.equal(report.spentUsd, 1.57005);
  assert.equal(report.totalPoints, 157.005);
  assert.equal(report.sellerRevenueUsd, 0.8);
});
