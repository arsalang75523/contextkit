import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { contextRoutes } from "./context";
import { requestContext } from "@/middleware/request-context";
import { ContextService } from "@/services/context-service";
import { ApiKeyService } from "@/services/api-key-service";
import type { AppBindings } from "@/types/bindings";

function setup() {
  const values = new Map<string, string>();
  const kv = {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) { values.set(key, value); }
  } as unknown as KVNamespace;
  const app = new Hono<AppBindings>();
  app.use("*", requestContext);
  app.route("/api", contextRoutes);
  return { app, env: { CONTEXTKIT_KV: kv }, values };
}

test("anonymous JSON uploads accept legacy precompute hints but never generate or cache results", async (t) => {
  const { app, env, values } = setup();
  for (const method of ["summarize", "compress", "handoff", "profile", "memoryEnrichment"] as const) {
    t.mock.method(ContextService.prototype, method, async () => { throw new Error("unpaid_generation"); });
  }
  for (const endpoint of ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"]) {
    const response = await app.request("/api/context/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Keep this input for a later paid request." }],
        metadata: { project: "upload-test" },
        precompute: { endpoint, mode: "memory-enrichment" },
        ttlSeconds: 600
      })
    }, env);
    assert.equal(response.status, 201);
    const body = await response.json() as { contextId: string; precomputed: null; message: string };
    assert.equal(body.precomputed, null);
    assert.match(body.message, /paid generation endpoint/);
    const stored = JSON.parse(values.get(`context:${body.contextId}`)!);
    assert.equal(stored.results, undefined);
    assert.deepEqual(stored.metadata, { project: "upload-test" });
    assert.equal(stored.messages[0].content, "Keep this input for a later paid request.");
  }
});

test("text uploads with and without legacy hints are storage-only", async (t) => {
  const { app, env, values } = setup();
  t.mock.method(ContextService.prototype, "summarize", async () => { throw new Error("unpaid_generation"); });
  t.mock.method(ContextService.prototype, "memoryEnrichment", async () => { throw new Error("unpaid_generation"); });
  for (const suffix of ["", "?endpoint=extract-profile&mode=memory-enrichment"]) {
    const response = await app.request(`/api/context/upload-text${suffix}`, {
      method: "POST", body: "Store this conversation."
    }, env);
    assert.equal(response.status, 201);
    const body = await response.json() as { contextId: string; precomputed: null };
    assert.equal(body.precomputed, null);
    assert.equal(JSON.parse(values.get(`context:${body.contextId}`)!).results, undefined);
  }
});

test("uploaded contexts cannot bypass authentication or payment on generation routes", async () => {
  const { app, env } = setup();
  const upload = await app.request("/api/context/upload-text", { method: "POST", body: "Generate only after payment." }, env);
  const { contextId } = await upload.json() as { contextId: string };
  const key = await new ApiKeyService(env).create({ name: "upload", environment: "test", scopes: ["context:write"] }, "acct_upload");
  for (const endpoint of ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"]) {
    for (const authenticated of [false, true]) {
      const response = await app.request(`/api/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(authenticated ? { Authorization: `Bearer ${key.key}` } : {}) },
        body: JSON.stringify({ contextId })
      }, env);
      assert.equal(response.status, authenticated ? 503 : 401);
      assert.equal(response.headers.has("Payment-Required"), false);
    }
  }
});
