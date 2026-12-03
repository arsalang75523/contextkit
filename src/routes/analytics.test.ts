import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { analyticsRoutes } from "./analytics";
import { ApiKeyService } from "@/services/api-key-service";
import { AccountService } from "@/services/account-service";
import { AppKV } from "@/storage/app-kv";
import type { CreateApiKeyInput } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

async function setup() {
  const values = new Map<string, string>();
  const namespace = {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) { values.set(key, value); },
    async list({ prefix = "" } = {}) {
      return { keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
  } as unknown as KVNamespace;
  const env = { CONTEXTKIT_KV: namespace };
  const kv = new AppKV(namespace);
  const service = new ApiKeyService(env);
  const input: CreateApiKeyInput = { name: "analytics-test", environment: "test", scopes: ["analytics:read"] };
  const owner = await service.create(input, "acct_owner");
  const sibling = await service.create(input, "acct_owner");
  const other = await service.create(input, "acct_other");
  const legacy = await service.create(input);
  const otherLegacy = await service.create(input);
  for (const [index, key] of [owner, sibling, other, legacy, otherLegacy].entries()) {
    const requestId = `req_${index}`;
    const ownerId = key.record.ownerId ?? `api-key:${key.record.id}`;
    await kv.set(`request:${requestId}`, {
      requestId, ownerId, apiKeyId: key.record.id, route: `/route-${index}`,
      inputTokens: 100, outputTokens: 10, latencyMs: 20, amountUsd: index + 1
    });
    await kv.set(`request-index:${requestId}`, { id: requestId });
    await kv.set(`payment:pay_${index}`, {
      paymentId: `pay_${index}`, apiKeyId: key.record.id, amountUsd: index + 1,
      ...(index % 2 === 0 ? { ownerId } : {})
    });
    await kv.set(`payment-index:pay_${index}`, { id: `pay_${index}` });
  }
  await kv.set("payment:unattributed", { paymentId: "unattributed", amountUsd: 999 });
  await kv.set("payment-index:unattributed", { id: "unattributed" });
  await kv.set("analytics:requests", 999);
  await kv.set("analytics:payment-total", 999);
  await kv.set("account:acct_owner", { id: "acct_owner", sessionVersion: 1 });
  const sessionId = await new AccountService(env).createSession("acct_owner");
  return {
    app: new Hono<AppBindings>().route("/api", analyticsRoutes), env, owner, legacy, otherLegacy,
    cookie: `ck_session=${sessionId}`
  };
}

test("all analytics views isolate account sessions, account keys, and individual ownerless keys", async () => {
  const { app, env, owner, legacy, otherLegacy, cookie } = await setup();
  const callers: Array<{ headers: Record<string, string>; indexes: number[]; spend: number }> = [
    { headers: { Authorization: `Bearer ${owner.key}` }, indexes: [0, 1], spend: 3 },
    { headers: { cookie }, indexes: [0, 1], spend: 3 },
    { headers: { Authorization: `Bearer ${legacy.key}` }, indexes: [3], spend: 4 },
    { headers: { Authorization: `Bearer ${otherLegacy.key}` }, indexes: [4], spend: 5 }
  ];
  for (const { headers, indexes, spend } of callers) {
    const overview = await app.request("/api/analytics/overview", { headers }, env);
    assert.equal(overview.status, 200);
    const summary = await overview.json() as { totalRequests: number; paymentTotal: number };
    assert.equal(summary.totalRequests, indexes.length);
    assert.equal(summary.paymentTotal, spend);

    const tokens = await app.request("/api/analytics/tokens", { headers }, env);
    const tokenBody = await tokens.json() as { inputTokens: number; outputTokens: number };
    assert.equal(tokenBody.inputTokens, indexes.length * 100);
    assert.equal(tokenBody.outputTokens, indexes.length * 10);

    const usage = await app.request("/api/analytics/usage", { headers }, env);
    const usageBody = await usage.json() as { endpoints: { endpoint: string }[]; requests: { requestId: string }[] };
    assert.deepEqual(usageBody.requests.map((request) => request.requestId).sort(), indexes.map((index) => `req_${index}`));
    assert.deepEqual(usageBody.endpoints.map((endpoint) => endpoint.endpoint).sort(), indexes.map((index) => `/route-${index}`));

    const payments = await app.request("/api/analytics/payments", { headers }, env);
    const paymentBody = await payments.json() as { payments: { paymentId: string }[]; summary: { paymentCount: number } };
    assert.deepEqual(paymentBody.payments.map((payment) => payment.paymentId).sort(), indexes.map((index) => `pay_${index}`));
    assert.equal(paymentBody.summary.paymentCount, indexes.length);
  }
});

test("analytics never falls back to global data for an ownerless key with no activity", async () => {
  const { app, env } = await setup();
  const empty = await new ApiKeyService(env).create({ name: "empty", environment: "test", scopes: ["analytics:read"] });
  const headers = { Authorization: `Bearer ${empty.key}` };
  const overview = await app.request("/api/analytics/overview", { headers }, env);
  assert.equal((await overview.json() as { totalRequests: number }).totalRequests, 0);
  const usage = await app.request("/api/analytics/usage", { headers }, env);
  assert.deepEqual(await usage.json(), { endpoints: [], requests: [] });
  const payments = await app.request("/api/analytics/payments", { headers }, env);
  assert.deepEqual((await payments.json() as { payments: unknown[] }).payments, []);
});

test("analytics views reject missing authentication and keys without analytics scope", async () => {
  const { app, env } = await setup();
  const unscoped = await new ApiKeyService(env).create({ name: "unscoped", environment: "test", scopes: [] });
  for (const path of ["overview", "tokens", "payments", "usage"]) {
    assert.equal((await app.request(`/api/analytics/${path}`, {}, env)).status, 401);
    assert.equal((await app.request(`/api/analytics/${path}`, { headers: { Authorization: `Bearer ${unscoped.key}` } }, env)).status, 403);
  }
});
