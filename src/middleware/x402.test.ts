import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { app } from "@/app-api";
import { bankrHostedUrl, bankrPayload } from "@/lib/bankr-x402";
import { x402PaymentRequired } from "@/middleware/x402";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { PaymentService } from "@/services/payment-service";
import type { BillableEndpoint } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

const endpoints: BillableEndpoint[] = [
  "summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment",
  "experience-save", "experience-publish", "experience-search", "experience-buy"
];
const paymentHeaders = ["x-payment", "x402-payment", "payment-signature", "x-payment-payload"];

test("direct verification stays disabled for all payloads and facilitator success shapes", async (t) => {
  const storage = t.mock.fn(() => { throw new Error("Direct verification must not use storage"); });
  const service = new PaymentService({
    CONTEXTKIT_KV: { get: storage, put: storage, list: storage } as unknown as KVNamespace,
    X402_FACILITATOR_URL: "https://facilitator.invalid"
  });
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({
    valid: true, success: true, isValid: true, transaction: "0xsettled", payer: "0xpayer"
  }));
  const payload = JSON.stringify({ x402Version: 2, payload: { signature: "signed" } });
  for (const header of ["", "malformed", payload, Buffer.from(payload).toString("base64")]) {
    const results = await Promise.all(Array.from({ length: 8 }, () => service.verify(header, "/summarize", 0.03)));
    for (const result of results) {
      assert.deepEqual(result, { ok: false, error: "direct_x402_disabled" });
    }
  }
  for (const amount of [0.03, 1, 0, -1, Number.NaN]) {
    assert.deepEqual(service.paymentRequirements("/summarize", amount), []);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(storage.mock.callCount(), 0);
});

test("every direct fallback offers the matching Bankr lane without a payable challenge", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No network calls permitted");
  });
  const storage = t.mock.fn(() => { throw new Error("No payment writes permitted"); });
  const downstream = t.mock.fn();
  const harness = new Hono<AppBindings>();
  harness.use("*", async (c, next) => {
    c.set("requestId", "req_direct_disabled");
    await next();
    assert.equal(c.get("payment"), undefined);
  });
  for (const endpoint of endpoints) {
    harness.post(`/${endpoint}`, x402PaymentRequired(endpoint), (c) => {
      downstream();
      return c.json({ unsafe: true });
    });
  }
  for (const endpoint of endpoints) {
    for (const header of [undefined, ...paymentHeaders]) {
      const response = await harness.request(`/${endpoint}`, {
        method: "POST",
        headers: header ? { [header]: "replayed-signature", "x-contextkit-x402-hosted": "bankr" } : {}
      }, { CONTEXTKIT_KV: { get: storage, put: storage } as unknown as KVNamespace });
      assert.equal(response.status, 402);
      assert.equal(response.headers.get("cache-control"), "no-store");
      for (const name of ["payment-required", "x-payment-required", "payment-response", "x-payment-response", "location"]) {
        assert.equal(response.headers.get(name), null);
      }
      const body = await response.json() as { error: { code: string; requestId: string; message: string }; accepts: unknown[]; hosted: { url: string; method: string; payloadDefaults: unknown }; x402Version?: number };
      assert.equal(body.error.code, "direct_x402_disabled");
      assert.equal(body.error.requestId, "req_direct_disabled");
      assert.match(body.error.message, /sufficient account credits/);
      assert.match(body.error.message, /Do not resend an existing payment signature/);
      assert.deepEqual(body.accepts, []);
      assert.equal(body.hosted.url, bankrHostedUrl(endpoint));
      assert.equal(body.hosted.method, "POST");
      assert.deepEqual(body.hosted.payloadDefaults, bankrPayload(endpoint, {}));
      assert.equal(body.x402Version, undefined);
    }
  }
  const replays = await Promise.all(Array.from({ length: 16 }, () => harness.request("/summarize", {
    method: "POST", headers: { "payment-signature": "same-signature" }
  })));
  assert.ok(replays.every((response) => response.status === 402));
  assert.equal(downstream.mock.callCount(), 0);
  assert.equal(storage.mock.callCount(), 0);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("real direct routes and authenticated zero-credit API calls fail closed with hosted guidance", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No network calls permitted");
  });
  const { kv, values } = memoryNamespace();
  const env = { CONTEXTKIT_KV: kv };
  const ownerId = "acct_direct_disabled";
  const { key } = await new ApiKeyService(env).create({
    name: "Zero credit fallback", environment: "test", scopes: ["context:write"]
  }, ownerId);
  const body = JSON.stringify({ messages: [{ role: "user", content: "Do not process without settled payment." }] });
  for (const endpoint of endpoints.slice(0, 5)) {
    for (const path of [`/api/x402/${endpoint}`, `/api/${endpoint}`]) {
      const response = await app.request(path, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`, "Content-Type": "application/json",
          "Payment-Signature": "signed-but-unsettled"
        },
        body
      }, env);
      assert.equal(response.status, 402, path);
      const result = await response.json() as { error: { code: string }; hosted: { url: string }; accepts: unknown[] };
      assert.equal(result.error.code, "direct_x402_disabled");
      assert.equal(result.hosted.url, bankrHostedUrl(endpoint));
      assert.deepEqual(result.accepts, []);
    }
  }
  assert.equal(await new CreditService(env).balance(ownerId), 0);
  assert.ok(!Array.from(values.keys()).some((key) => /^(payment:|payment-index:|analytics:payment-)/.test(key)));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("hosted payment accounting remains available independently of disabled direct verification", async () => {
  const { kv, values } = memoryNamespace();
  const service = new PaymentService({ CONTEXTKIT_KV: kv });
  await service.recordPayment({
    paymentId: "hosted_paid", route: "/internal/summarize", amountUsd: 0.03,
    requestId: "req_hosted", payer: "bankr-hosted", ownerId: "acct_hosted",
    facilitatorResponse: { provider: "bankr-hosted" }
  });
  const payments = await service.listPayments("acct_hosted");
  assert.equal(payments.length, 1);
  assert.equal(payments[0].paymentId, "hosted_paid");
  assert.equal(JSON.parse(values.get("analytics:payment-count")!), 1);
  assert.equal(JSON.parse(values.get("analytics:payment-total")!), 0.03);
});

function memoryNamespace() {
  const values = new Map<string, string>();
  const kv = {
    async get(key: string, type?: string) {
      const value = values.get(key);
      return value === undefined ? null : type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) { values.set(key, value); },
    async delete(key: string) { values.delete(key); },
    async list(options?: { prefix?: string }) {
      return {
        keys: Array.from(values.keys()).filter((key) => key.startsWith(options?.prefix ?? "")).map((name) => ({ name })),
        list_complete: true, cacheStatus: null
      };
    }
  } as unknown as KVNamespace;
  return { kv, values };
}
