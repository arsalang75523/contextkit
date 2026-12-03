import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { authRoutes } from "./auth";
import { ApiKeyService } from "@/services/api-key-service";
import type { CreateApiKeyInput } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

async function setup() {
  const values = new Map<string, string>();
  const kv = {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) { values.set(key, value); },
    async list({ prefix = "" } = {}) {
      return { keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
  } as unknown as KVNamespace;
  const env = { CONTEXTKIT_KV: kv };
  const service = new ApiKeyService(env);
  const input: CreateApiKeyInput = { name: "tenant-test", environment: "test", scopes: ["keys:read", "analytics:read"] };
  const owner = await service.create(input, "acct_owner");
  const sibling = await service.create(input, "acct_owner");
  const other = await service.create(input, "acct_other");
  const legacy = await service.create(input);
  const otherLegacy = await service.create(input);
  for (const [index, key] of [owner, sibling, other, legacy, otherLegacy].entries()) {
    const record = await service.authenticate(key.key);
    await service.recordUsage(record!.hash, "/summarize", index + 1);
  }
  return { app: new Hono<AppBindings>().route("/api", authRoutes), env, owner, sibling, other, legacy, otherLegacy };
}

test("key listing and usage expose only the current account or the exact ownerless key", async () => {
  const { app, env, owner, sibling, other, legacy, otherLegacy } = await setup();
  for (const [caller, allowed, totalSpend] of [
    [owner, [owner.record.id, sibling.record.id], 3],
    [legacy, [legacy.record.id], 4],
    [otherLegacy, [otherLegacy.record.id], 5]
  ] as const) {
    for (const path of ["/auth/keys", "/auth/usage"]) {
      const response = await app.request(`/api${path}`, { headers: { Authorization: `Bearer ${caller.key}` } }, env);
      assert.equal(response.status, 200);
      const body = await response.json() as { keys: { id: string }[]; totalSpend?: number; totalRequests?: number };
      assert.deepEqual(body.keys.map((key) => key.id).sort(), [...allowed].sort());
      if (path === "/auth/usage") {
        assert.equal(body.totalSpend, totalSpend);
        assert.equal(body.totalRequests, allowed.length);
      }
    }
    for (const foreignId of [other.record.id, caller === owner ? legacy.record.id : owner.record.id]) {
      const response = await app.request(`/api/auth/usage?keyId=${foreignId}`, { headers: { Authorization: `Bearer ${caller.key}` } }, env);
      assert.deepEqual(await response.json(), { keys: [], totalRequests: 0, totalSpend: 0 });
    }
    const selectedId = allowed.at(-1)!;
    const selected = await app.request(`/api/auth/usage?keyId=${selectedId}`, { headers: { Authorization: `Bearer ${caller.key}` } }, env);
    assert.deepEqual((await selected.json() as { keys: { id: string }[] }).keys.map((key) => key.id), [selectedId]);
  }
});

test("key and usage routes still require authentication and their respective scopes", async () => {
  const { app, env } = await setup();
  const unscoped = await new ApiKeyService(env).create({ name: "unscoped", environment: "test", scopes: [] }, "acct_owner");
  for (const path of ["/auth/keys", "/auth/usage"]) {
    assert.equal((await app.request(`/api${path}`, {}, env)).status, 401);
    assert.equal((await app.request(`/api${path}`, { headers: { Authorization: `Bearer ${unscoped.key}` } }, env)).status, 403);
  }
});
