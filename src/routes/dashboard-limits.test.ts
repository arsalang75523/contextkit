import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";
import { dashboardSessionRoutes } from "@/routes/dashboard-session";
import { AccountService } from "@/services/account-service";
import { AnalyticsService } from "@/services/analytics-service";
import { ApiKeyService } from "@/services/api-key-service";
import { ContextService } from "@/services/context-service";
import { reserveLiveQuota } from "@/services/live-quota";
import { AppKV, AtomicStorageRequired } from "@/storage/app-kv";
import type { CreateApiKeyInput } from "@/types/api";
import type { AppBindings } from "@/types/bindings";
import { sha256 } from "@/utils/crypto";

type Env = AppBindings["Bindings"];

function mockEnv(): Env {
  const data = new Map<string, string>();
  return { CONTEXTKIT_KV: {
    get: async (key: string) => JSON.parse(data.get(key) ?? "null"),
    put: async (key: string, value: string) => { data.set(key, value); },
    delete: async (key: string) => { data.delete(key); }
  } as unknown as KVNamespace };
}

async function checkEmail(env: Env) {
  const kv = new AppKV(env.CONTEXTKIT_KV);
  const id = crypto.randomUUID();
  const email = `${id}@example.com`;
  const code = "154283";
  const key = `email-verification-code:${email}`;
  const codeHash = await sha256(`contextkit-email-code-v1:${email}:${code}`);
  const verify = (guess: string) => new AccountService(env).verifyEmail({ email: email.toUpperCase(), code: guess });
  const deadline = new Date(Date.now() + 60_000);
  const challenge = { accountId: id, codeHash, createdAt: new Date(deadline.getTime() - 900_000).toISOString() };
  await kv.set(`account-email:${email}`, id);
  await kv.set(`account:${id}`, { id, email, sessionVersion: 4 });
  // A refreshed storage TTL must not revive a legacy code.
  await kv.set(key, { ...challenge, createdAt: new Date(Date.now() - 901_000).toISOString() }, 900);
  assert.equal(await verify(code), null);
  await kv.set(key, challenge, deadline);
  await Promise.all(Array.from({ length: 4 }, () => verify("100000")));
  assert.deepEqual(await kv.get(key), { ...challenge, attempts: 4 });
  if (!env.CONTEXTKIT_KV) {
    const [row] = await db().select().from(kvStore).where(eq(kvStore.key, key));
    assert.equal(row.expiresAt?.getTime(), deadline.getTime());
  }
  await verify("100000");
  assert.equal(await verify(code), null);
  await kv.set(key, challenge, deadline);
  const results = await Promise.all(Array.from({ length: 8 }, () => verify(code)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await kv.get<{ sessionVersion: number }>(`account:${id}`))?.sessionVersion, 4);

  const token = crypto.randomUUID();
  const link = `email-verification:${await sha256(token)}`;
  await kv.set(`account:${id}`, { id, email });
  await kv.set(link, { accountId: id, usedAt: new Date().toISOString() }, 60);
  const verifyLink = () => new AccountService(env).verifyEmail({ token });
  assert.equal(await verifyLink(), null);
  await kv.set(link, { accountId: id }, 60);
  assert.equal((await Promise.all([verifyLink(), verifyLink()])).filter(Boolean).length, 1);
}

async function checkLiveRuns(t: TestContext, env: Env) {
  const kv = new AppKV(env.CONTEXTKIT_KV);
  const accounts = new AccountService(env);
  const keys = new ApiKeyService(env);
  const id = crypto.randomUUID();
  await kv.set(`account:${id}`, { id, sessionVersion: 1 });
  const login = await accounts.createSession(id);
  async function keySession(ownerId?: string, scopes: CreateApiKeyInput["scopes"] = ["context:write"]) {
    const { record } = await keys.create({ name: "Test", environment: "live", scopes }, ownerId);
    const sid = crypto.randomUUID();
    // Legacy key sessions can contain stale account IDs and scopes. Neither is trusted.
    await kv.set(`dashboard-session:${sid}`, { apiKeyId: record.id, accountId: "stale", scopes: ["context:write"] });
    return { keyId: record.id, sid };
  }
  const a = await keySession(id);
  const b = await keySession(id);
  const sessions = [login, a.sid, b.sid];
  const run = (sid: string, surface = "playground") => dashboardSessionRoutes.request(`/${surface}/run`, {
    method: "POST", headers: { cookie: `ck_session=${sid}`, "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Test." }] })
  }, env);
  let fail = false;
  const model = t.mock.method(ContextService.prototype, "summarize", async () => {
    if (fail) throw new Error("model_unavailable");
    return { micro: "test" };
  });
  t.mock.method(AnalyticsService.prototype, "recordRequest", async () => {});
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected external request"); });
  assert.equal((await accounts.getSession(a.sid))?.accountId, undefined);
  assert.equal((await run((await keySession()).sid)).status, 403);
  assert.equal((await run((await keySession(id, [])).sid)).status, 403);
  assert.equal((await run((await keySession("missing")).sid)).status, 403);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => run(sessions[i % 3])));
  assert.equal(results.filter(r => r.status === 200).length, 3);
  assert.equal(results.filter(r => r.status === 429 && Number(r.headers.get("retry-after")) > 0).length, 9);
  assert.equal(model.mock.callCount(), 3);
  for (const r of results) assert.ok(!(await r.text()).includes(id), "Never expose the quota owner");
  await keys.revoke(b.keyId);
  assert.equal((await run(b.sid)).status, 401);
  for (let i = 0; i < 3; i++) assert.equal((await reserveLiveQuota(kv, "demo", id)).quota.allowed, true);
  assert.equal((await run(a.sid, "demo")).status, 429);

  const other = crypto.randomUUID();
  await kv.set(`account:${other}`, { id: other, sessionVersion: 1 });
  const secondLogin = await accounts.createSession(other);
  fail = true;
  await assert.rejects(async () => run(secondLogin), /model_unavailable/);
  fail = false;
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const reserve = (now: Date) => reserveLiveQuota(new AppKV(env.CONTEXTKIT_KV), "playground", other, now);
  const [first, second] = await Promise.all([reserve(today), reserve(today)]);
  assert.ok(first.quota.allowed && second.quota.allowed);
  assert.equal(Math.max(first.quota.used, second.quota.used), 2, "Failed generation must release its slot");
  assert.equal((await reserve(tomorrow)).quota.used, 1);
  await Promise.all([first.refund(), first.refund()]);
  assert.equal((await reserve(today)).quota.used, 2);
  assert.equal((await reserve(tomorrow)).quota.used, 2);
}

test("legacy email challenges keep their original deadline and have only one winner", () => checkEmail(mockEnv()));
test("concurrent account and key sessions share quotas without sharing account privileges", t => checkLiveRuns(t, mockEnv()));

test("the free playground renders a compact summary for a short task without charging credits", async (t) => {
  const env = { ...mockEnv(), CONTEXTKIT_COMPUTE_PROVIDER: "virtuals", VIRTUALS_API_KEY: "fixture" };
  const owner = crypto.randomUUID();
  await new AppKV(env.CONTEXTKIT_KV).set(`account:${owner}`, { id: owner, sessionVersion: 1 });
  const session = await new AccountService(env).createSession(owner);
  const model = t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ compact: "", state: {
      goal: "Launch the shuttle on Monday",
      nextSteps: ["Confirm the vendor certificate"]
    } }) } }]
  }));
  const response = await dashboardSessionRoutes.request("/playground/run", {
    method: "POST",
    headers: { Cookie: `ck_session=${session}`, "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: "summarize", mode: "compact",
      messages: [{ role: "user", content: "Launch the shuttle on Monday and confirm the vendor certificate." }] })
  }, env);

  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json() as { response: { mode: string; compact: string }; quota: { used: number } };
  assert.equal(body.response.mode, "compact");
  assert.match(body.response.compact, /confirm the vendor certificate/i);
  assert.equal(body.quota.used, 1);
  assert.equal(response.headers.get("X-ContextKit-Billing-Id"), null);
  assert.equal(model.mock.callCount(), 1);
});

test("production never falls back to process-local locks for security decisions", async () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  try {
    const env = mockEnv();
    await assert.rejects(reserveLiveQuota(new AppKV(env.CONTEXTKIT_KV), "playground", "test"), AtomicStorageRequired);
    await assert.rejects(new AccountService(env).verifyEmail({ email: "test@example.com", code: "123456" }), AtomicStorageRequired);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: previous });
  }
});

test("PostgreSQL serializes challenge consumption and live quotas across connections",
  { skip: !process.env.AUTH_TEST_DATABASE_URL }, async (t) => {
    const url = new URL(process.env.AUTH_TEST_DATABASE_URL!);
    assert.ok(!url.search && (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      || (!url.hostname && process.env.PGHOST?.startsWith("/private/tmp/"))), "Use a disposable local database");
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url.href;
    try {
      await checkEmail({});
      await checkLiveRuns(t, {});
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
