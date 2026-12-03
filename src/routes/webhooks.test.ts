import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { webhookRoutes } from "./webhooks";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV } from "@/storage/app-kv";
import { AppFiles } from "@/storage/files";
import { dispatchWebhook, MAX_WEBHOOK_DESTINATIONS } from "@/webhooks/dispatcher";
import { verifyWebhook } from "@/webhooks/signature";
import { allowedWebhookUrl } from "@/webhooks/destination";
import type { AppBindings } from "@/types/bindings";
import type { WebhookEvent } from "@/types/api";

function memoryNamespace() {
  const values = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const value = values.get(key);
      return value === undefined ? null : type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) { values.set(key, value); },
    async delete(key: string) { values.delete(key); },
    async list({ prefix = "" } = {}) {
      return { keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
  } as unknown as KVNamespace;
}

async function setup() {
  const env = { CONTEXTKIT_KV: memoryNamespace(), CONTEXTKIT_WEBHOOK_SECRET: "test-webhook-signing-secret", CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS: "hooks.example" };
  const service = new ApiKeyService(env);
  const input = { name: "webhook-test", environment: "test" as const, scopes: ["webhooks:write" as const] };
  const owner = await service.create(input, "acct_owner");
  const other = await service.create(input, "acct_other");
  const legacy = await service.create(input);
  const app = new Hono<AppBindings>().route("/api", webhookRoutes);
  const headers = (key: string) => ({ Authorization: `Bearer ${key}`, "Content-Type": "application/json" });
  return { env, owner, other, legacy, app, headers, kv: new AppKV(env.CONTEXTKIT_KV) };
}

test("webhook secret rotation denies another account and ownerless API keys", async () => {
  const { app, env, owner, other, legacy, headers, kv } = await setup();
  await kv.set("webhook:wh_owned", { id: "wh_owned", apiKeyId: owner.record.id, secret: "original-secret" });
  for (const attacker of [other, legacy]) {
    const response = await app.request("/api/webhooks/wh_owned/rotate-secret", { method: "POST", headers: headers(attacker.key) }, env);
    assert.equal(response.status, 404);
  }
  assert.equal((await kv.get<{ secret: string }>("webhook:wh_owned"))?.secret, "original-secret");
  const response = await app.request("/api/webhooks/wh_owned/rotate-secret", { method: "POST", headers: headers(owner.key) }, env);
  assert.equal(response.status, 200);
  assert.notEqual((await response.json() as { secret: string }).secret, "original-secret");
});

test("webhook replay cannot exfiltrate another account's event", async () => {
  const { app, env, owner, other, headers } = await setup();
  const event: WebhookEvent = { id: "evt_private", type: "request.completed", requestId: "req_private", createdAt: new Date().toISOString(), apiKeyId: owner.record.id, data: { private: true } };
  await new AppFiles(undefined, env.CONTEXTKIT_KV).writeJson("webhooks/replay/evt_private.json", event);
  const response = await app.request("/api/webhooks/replay", {
    method: "POST", headers: headers(other.key), body: JSON.stringify({ eventId: event.id, url: "https://other.example/events" })
  }, env);
  assert.equal(response.status, 404);
});

test("ownerless keys see only their own webhook endpoints", async () => {
  const { app, env, owner, legacy, headers, kv } = await setup();
  for (const key of [owner, legacy]) {
    await kv.set(`webhook:${key.record.id}`, { id: key.record.id, apiKeyId: key.record.id, secret: "private-secret" });
    await kv.set(`webhook-index:${key.record.id}`, { id: key.record.id });
  }
  const response = await app.request("/api/webhooks/endpoints", { headers: headers(legacy.key) }, env);
  const body = await response.json() as { endpoints: { id: string; secret: string }[] };
  assert.deepEqual(body.endpoints.map((endpoint) => endpoint.id), [legacy.record.id]);
  assert.equal(body.endpoints[0]?.secret, "whsec_...");
});

test("webhook audit survives new storage instances and preserves tenant identity", async () => {
  const { env, owner, kv } = await setup();
  await kv.set("request:req_audit", { apiKeyId: owner.record.id });
  const event: WebhookEvent = { id: "evt_audit", type: "handoff.generated", requestId: "req_audit", createdAt: new Date().toISOString(), data: {} };
  await dispatchWebhook({ event, context: { env } });
  const stored = await new AppFiles(undefined, env.CONTEXTKIT_KV).readJson<WebhookEvent>("webhooks/replay/evt_audit.json");
  assert.equal(stored?.apiKeyId, owner.record.id);
  assert.equal(stored?.id, event.id);
  assert.ok(await kv.get("file:webhooks/replay/evt_audit.json"));
});

test("webhook destinations require an exact explicit HTTPS hostname", () => {
  const env = { CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS: "hooks.example" };
  const blocked = ["http://hooks.example/e", "https://hooks.example.evil.test/e", "https://evil.test/hooks.example", "https://user:pass@hooks.example/e", "https://127.0.0.1/e", "https://[::1]/e", "https://169.254.169.254/latest", "https://10.0.0.1/e", "https://localhost/e", "not-a-url"];
  for (const url of blocked) assert.equal(allowedWebhookUrl(url, env), undefined, url);
  assert.equal(allowedWebhookUrl("https://HOOKS.example/e", env), "https://hooks.example/e");
  assert.equal(allowedWebhookUrl("https://hooks.example/e", { CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS: "" }), undefined);
});

test("private and unapproved registered and per-request URLs never make outbound requests", async (t) => {
  const { app, env, owner, headers, kv } = await setup();
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (...args: unknown[]) => { calls.push(args); return new Response(null, { status: 204 }); });
  const urls = ["https://127.0.0.1/events", "https://169.254.169.254/latest", "https://[::1]/events", "https://10.1.1.1/events", "https://unapproved.example/events", "http://hooks.example/events"];
  for (const [index, url] of urls.entries()) {
    const response = await app.request("/api/webhooks/register", { method: "POST", headers: headers(owner.key), body: JSON.stringify({ url, events: ["request.completed"] }) }, env);
    assert.equal(response.status, 422);
    await kv.set(`webhook:blocked_${index}`, { id: `blocked_${index}`, apiKeyId: owner.record.id, url, events: ["request.completed"], secret: "test-registration-secret" });
    await kv.set(`webhook-index:blocked_${index}`, { id: `blocked_${index}` });
    await dispatchWebhook({ url, event: { id: `evt_blocked_${index}`, type: "request.completed", requestId: "req_blocked", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} }, context: { env } });
  }
  assert.equal(calls.length, 0);
  const delivery = await kv.get<{ attempts: { error?: string }[]; apiKeyId: string }>("webhook-delivery:evt_blocked_0");
  assert.equal(delivery?.apiKeyId, owner.record.id);
  assert.equal(delivery?.attempts[0]?.error, "webhook_url_not_allowed");
});

test("registered subscriptions dispatch by request owner, use current secrets, and honor rotation on replay", async (t) => {
  const { app, env, owner, other, headers, kv } = await setup();
  const calls: { url: string; payload: string; signature: string }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(init.signal.aborted, false);
    calls.push({ url: String(input), payload: String(init.body), signature: new Headers(init.headers).get("ContextKit-Signature")! });
    return new Response(null, { status: 204 });
  });
  const register = async (key: string, path: string, events: string[]) => {
    const response = await app.request("/api/webhooks/register", { method: "POST", headers: headers(key), body: JSON.stringify({ url: `https://hooks.example/${path}`, events }) }, env);
    assert.equal(response.status, 201);
    return await response.json() as { id: string; secret: string };
  };
  const first = await register(owner.key, "first", ["request.completed"]);
  const second = await register(owner.key, "second", ["request.completed"]);
  await register(owner.key, "unsubscribed", ["handoff.generated"]);
  await register(other.key, "other-tenant", ["request.completed"]);
  await kv.set("request:req_signed", { apiKeyId: owner.record.id });
  const event: WebhookEvent = { id: "evt_signed", type: "request.completed", requestId: "req_signed", createdAt: new Date().toISOString(), data: {} };
  await dispatchWebhook({ event, context: { env } });
  assert.deepEqual(calls.map((call) => call.url).sort(), ["https://hooks.example/first", "https://hooks.example/second"]);
  for (const call of calls) {
    const secret = call.url.endsWith("first") ? first.secret : second.secret;
    assert.equal(await verifyWebhook(call.payload, call.signature, secret), true);
    assert.equal(await verifyWebhook(call.payload, call.signature, env.CONTEXTKIT_WEBHOOK_SECRET), false);
    assert.equal((JSON.parse(call.payload) as WebhookEvent).apiKeyId, owner.record.id);
  }
  const rotation = await app.request(`/api/webhooks/${first.id}/rotate-secret`, { method: "POST", headers: headers(owner.key) }, env);
  const { secret: rotated } = await rotation.json() as { secret: string };
  calls.length = 0;
  const replay = await app.request("/api/webhooks/replay", { method: "POST", headers: headers(owner.key), body: JSON.stringify({ eventId: event.id }) }, env);
  assert.equal(replay.status, 200);
  const replayed = calls.find((call) => call.url.endsWith("first"))!;
  assert.ok(replayed);
  assert.equal(await verifyWebhook(replayed.payload, replayed.signature, rotated), true);
  assert.equal(await verifyWebhook(replayed.payload, replayed.signature, first.secret), false);
  assert.equal(calls.length, 2);
  calls.length = 0;
  await dispatchWebhook({ url: "https://hooks.example/unsubscribed", event: { ...event, id: "evt_unsubscribed" }, context: { env } });
  assert.equal(calls.some((call) => call.url.endsWith("unsubscribed")), false);
  assert.equal(calls.length, 2);
});

test("replay rechecks the destination allowlist before sending", async (t) => {
  const { app, env, owner, headers } = await setup();
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (...args: unknown[]) => { calls.push(args); return new Response(null, { status: 204 }); });
  const event: WebhookEvent = { id: "evt_replay_blocked", type: "request.completed", requestId: "req_replay", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} };
  await new AppFiles(undefined, env.CONTEXTKIT_KV).writeJson(`webhooks/replay/${event.id}.json`, event);
  const response = await app.request("/api/webhooks/replay", { method: "POST", headers: headers(owner.key), body: JSON.stringify({ eventId: event.id, url: "https://127.0.0.1/events" }) }, env);
  assert.equal(response.status, 422);
  assert.equal(calls.length, 0);
});

test("legacy endpoint fanout is capped and registration rejects excess endpoints", async (t) => {
  const { app, env, owner, headers, kv } = await setup();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls += 1; return new Response(null, { status: 204 }); });
  for (let index = 0; index < MAX_WEBHOOK_DESTINATIONS + 3; index += 1) {
    await kv.set(`webhook:limit_${index}`, { id: `limit_${index}`, apiKeyId: owner.record.id, url: `https://hooks.example/${index}`, events: ["request.completed"], secret: "test-registration-secret" });
    await kv.set(`webhook-index:limit_${index}`, { id: `limit_${index}` });
  }
  const response = await app.request("/api/webhooks/register", { method: "POST", headers: headers(owner.key), body: JSON.stringify({ url: "https://hooks.example/extra", events: ["request.completed"] }) }, env);
  assert.equal(response.status, 422);
  await dispatchWebhook({ event: { id: "evt_limit", type: "request.completed", requestId: "req_limit", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} }, context: { env } });
  assert.equal(calls, MAX_WEBHOOK_DESTINATIONS);
  const delivery = await kv.get<{ omittedDestinations: number; succeeded: boolean }>("webhook-delivery:evt_limit");
  assert.equal(delivery?.omittedDestinations, 3);
  assert.equal(delivery?.succeeded, false);
});

test("retries and all destinations share one five-second outbound budget", async (t) => {
  const { env, owner, kv } = await setup();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    now += 5_001;
    return new Response(null, { status: 503 });
  });
  for (const id of ["one", "two"]) {
    await kv.set(`webhook:${id}`, { id, apiKeyId: owner.record.id, url: `https://hooks.example/${id}`, events: ["request.completed"], secret: "test-registration-secret" });
    await kv.set(`webhook-index:${id}`, { id });
  }
  await dispatchWebhook({ event: { id: "evt_budget", type: "request.completed", requestId: "req_budget", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} }, context: { env } });
  assert.equal(calls, 1);
  const delivery = await kv.get<{ attempts: { error?: string }[] }>("webhook-delivery:evt_budget");
  assert.equal(delivery?.attempts.filter((attempt) => attempt.error === "webhook_delivery_budget_exhausted").length, 2);
});

test("unregistered per-request URLs fail closed with private hosts or an empty allowlist", async (t) => {
  const { env, owner } = await setup();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls += 1; return new Response(null, { status: 204 }); });
  const event: WebhookEvent = { id: "evt_direct_blocked", type: "request.completed", requestId: "req_direct", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} };
  await dispatchWebhook({ url: "https://127.0.0.1/events", event, context: { env } });
  await dispatchWebhook({ url: "https://unapproved.example/events", event, context: { env } });
  await dispatchWebhook({ url: "https://hooks.example/events", event, context: { env: { ...env, CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS: "" } } });
  assert.equal(calls, 0);
});

test("R2 audit and replay retain tenant identity when a destination is blocked", async (t) => {
  const { env, owner } = await setup();
  const objects = new Map<string, string>();
  const bucket = {
    async put(path: string, body: string) { objects.set(path, body); },
    async get(path: string) {
      const body = objects.get(path);
      return body ? { async json() { return JSON.parse(body); } } : null;
    }
  } as unknown as R2Bucket;
  t.mock.method(globalThis, "fetch", async () => { assert.fail("blocked R2-audited URL must not send"); });
  const event: WebhookEvent = { id: "evt_r2", type: "request.completed", requestId: "req_r2", apiKeyId: owner.record.id, createdAt: new Date().toISOString(), data: {} };
  await dispatchWebhook({ url: "https://127.0.0.1/events", event, context: { env: { ...env, CONTEXTKIT_FILES: bucket } } });
  const replay = await new AppFiles(bucket).readJson<WebhookEvent>(`webhooks/replay/${event.id}.json`);
  assert.equal(replay?.apiKeyId, owner.record.id);
  const audit = JSON.parse(objects.get(`webhooks/${event.createdAt.slice(0, 10)}/${event.id}.json`)!) as { attempts: { error: string }[] };
  assert.equal(audit.attempts[0]?.error, "webhook_url_not_allowed");
});
