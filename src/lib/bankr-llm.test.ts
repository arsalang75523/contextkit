import test from "node:test";
import assert from "node:assert/strict";
import { app } from "@/app-api";
import type { AppBindings } from "@/types/bindings";
import { BankrLlmClient, BankrLlmGatewayError } from "./bankr-llm";
import { ExperienceService } from "@/services/experience-service";

const messages = [{ role: "user", content: "The launch is Monday. Keep the budget under $500." }] as const;
const fixture = { BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1" };

function reply(content: string) {
  return Response.json({ choices: [{ message: { content } }] });
}

test("Bankr inference always sends an output cap, including short goal repair", async (t) => {
  const maxTokens: number[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    maxTokens.push(JSON.parse(String(init?.body)).max_tokens);
    return reply('{"goal":"Launch on Monday"}');
  });
  const client = new BankrLlmClient({ env: fixture });
  await client.generateJson("summarize", [...messages], "micro");
  await client.generateJson("summarize", [...messages], "debug");
  await client.generateJson("handoff", [...messages]);
  await client.generateSummaryGoal([...messages]);
  await client.generateJsonFromPrompt("summarize", messages, { maxTokens: 1_200 });
  assert.deepEqual(maxTokens, [2_048, 3_072, 2_048, 128, 1_200]);
});

test("malformed JSON still retries with the same bounded output", async (t) => {
  const bodies: Array<{ max_tokens: number; messages: Array<{ content: string }> }> = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return reply(bodies.length === 1 ? "not JSON" : '{"goal":"Launch on Monday"}');
  });
  const client = new BankrLlmClient({ env: fixture });
  assert.deepEqual(await client.generateSummaryGoal([...messages]), { goal: "Launch on Monday" });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].max_tokens, 128);
  assert.match(bodies[1].messages.at(-1)?.content ?? "", /previous response was malformed/);
});

test("an upstream 402 is a safe 503, not another x402 payment challenge or retry", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      error: { type: "insufficient_credits", code: "outstanding_usage_debt", message: "private details from gateway" }
    }, { status: 402 })
  );
  const logs = t.mock.method(console, "error", () => {});
  const internal = "llm-fixture-only-internal-token";
  const values = new Map<string, string>();
  const kv = {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) { values.set(key, value); }
  } as unknown as KVNamespace;
  const env = {
    ...fixture, CONTEXTKIT_KV: kv, CONTEXTKIT_INTERNAL_TOKEN: internal
  } satisfies AppBindings["Bindings"];
  const response = await app.request("/api/internal/summarize", {
    method: "POST",
    headers: { Authorization: `Bearer ${internal}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "micro", messages })
  }, env);
  assert.equal(response.status, 503);
  const raw = await response.text();
  assert.equal(JSON.parse(raw).error.code, "llm_credits_unavailable");
  assert.doesNotMatch(raw, /private details|outstanding_usage_debt/);
  assert.equal(response.headers.has("Payment-Required"), false);
  assert.equal(fetcher.mock.callCount(), 1);
  const log = JSON.parse(String(logs.mock.calls[0]?.arguments[0]));
  assert.equal(log.requestId, JSON.parse(raw).error.requestId);
  assert.equal(log.upstreamStatus, 402);
  assert.equal(log.upstreamCode, "outstanding_usage_debt");
});

test("skill compilation does not try a different model after a credit refusal", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { type: "daily_budget_exceeded" } }, { status: 402 })
  );
  const service = new ExperienceService({ ...fixture, BANKR_LLM_MODEL: "primary", BANKR_SKILL_LLM_MODEL: "compiler" });
  await assert.rejects(() => service.consider({
    messages: [...messages],
    minConfidence: 0.72,
    autoSave: false,
    priceUsd: 0.99
  }, { ownerId: "test-owner" }), (error: unknown) =>
    error instanceof BankrLlmGatewayError && error.upstreamStatus === 402 && error.upstreamType === "daily_budget_exceeded");
  assert.equal(fetcher.mock.callCount(), 1);
});
