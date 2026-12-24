import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { errorHandler } from "@/middleware/error-handler";
import type { AppBindings } from "@/types/bindings";
import { LlmClient, LlmGatewayError } from "./llm-client";
import { ExperienceService } from "@/services/experience-service";

const messages = [{ role: "user", content: "The launch is Monday. Keep the budget under $500." }] as const;
const fixture = { VIRTUALS_API_KEY: "fixture" };

function reply(content: string) {
  return Response.json({ choices: [{ message: { content } }] });
}

function testKv() {
  const values = new Map<string, string>();
  return {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) { values.set(key, value); }
  } as unknown as KVNamespace;
}

test("Provider inference always sends an output cap, including short goal repair", async (t) => {
  const maxTokens: number[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    maxTokens.push(JSON.parse(String(init?.body)).max_tokens);
    return reply('{"goal":"Launch on Monday"}');
  });
  const client = new LlmClient({ env: fixture });
  await client.generateJson("summarize", [...messages], "micro");
  await client.generateJson("summarize", [...messages], "debug");
  await client.generateJson("handoff", [...messages]);
  await client.generateSummaryGoal([...messages]);
  await client.generateJsonFromPrompt("summarize", messages, { maxTokens: 1_200 });
  assert.deepEqual(maxTokens, [2_048, 3_072, 2_048, 128, 1_200]);
});

test("the explicitly selected alternative receives only its own key and model", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer openrouter-fixture");
    assert.equal(init?.redirect, "error");
    assert.equal(JSON.parse(String(init?.body)).model, "fixture/model");
    return reply('{"goal":"Launch on Monday"}');
  });
  const client = new LlmClient({ env: { ...fixture, CONTEXTKIT_COMPUTE_PROVIDER: "openrouter",
    OPENROUTER_LLM_MODEL: "fixture/model", OPENROUTER_API_KEY: "openrouter-fixture" } });
  assert.deepEqual(await client.generateSummaryGoal([...messages]), { goal: "Launch on Monday" });
  assert.equal(fetcher.mock.callCount(), 1);
});

test("malformed JSON still retries with the same bounded output", async (t) => {
  const bodies: Array<{ max_tokens: number; messages: Array<{ content: string }> }> = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return reply(bodies.length === 1 ? "not JSON" : '{"goal":"Launch on Monday"}');
  });
  const client = new LlmClient({ env: fixture });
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
  const env = { ...fixture, CONTEXTKIT_KV: testKv() };
  const app = new Hono<AppBindings>().onError(errorHandler);
  app.post("/summarize", async c => c.json(await new LlmClient({ env: c.env }).generateSummaryGoal([...messages])));
  const response = await app.request("/summarize", { method: "POST" }, env);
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
  const service = new ExperienceService({ ...fixture, VIRTUALS_LLM_MODEL: "primary", VIRTUALS_SKILL_LLM_MODEL: "compiler" });
  await assert.rejects(() => service.consider({
    messages: [...messages],
    minConfidence: 0.72,
    autoSave: false,
    priceUsd: 0.99
  }, { ownerId: "test-owner" }), (error: unknown) =>
    error instanceof LlmGatewayError && error.upstreamStatus === 402 && error.upstreamType === "daily_budget_exceeded");
  assert.equal(fetcher.mock.callCount(), 1);
});

test("a trailing model comma can be discarded without rewriting any quoted evidence", async (t) => {
  const evidence = 'Log: "checked,}" and C:\\tmp\\test,]';
  const valid = JSON.stringify({ evidence, checks: [evidence] });
  const withCommas = valid.slice(0, -2) + ",],}";
  const fetcher = t.mock.method(globalThis, "fetch", async () => reply("```json\n" + withCommas + "\n```"));
  assert.deepEqual(await new LlmClient({ env: fixture }).generateSummaryGoal([...messages]), {
    evidence, checks: [evidence]
  });
  assert.equal(fetcher.mock.callCount(), 1);
});

test("unusable Provider outputs fail closed without leaking raw JSON into logs or errors", async (t) => {
  let next: () => Response;
  t.mock.method(globalThis, "fetch", async () => next());
  const logs = t.mock.method(console, "warn", () => {});
  const client = new LlmClient({ env: fixture });
  const sentinel = "private-fixture-not-for-logs";
  const cases: Array<[string, () => Response]> = [
    ["invalid_gateway_json", () => new Response(sentinel)],
    ["missing_model_content", () => Response.json({ choices: [] })],
    ["invalid_model_json", () => reply(`{"e":{"secret":"${sentinel}"}`)],
    ["invalid_model_json", () => reply(`[{"secret":"${sentinel}"}]`)],
    ["invalid_model_json", () => reply("null")],
    ["invalid_model_json", () => reply('{"e":[,]}')],
    ["truncated_model_output", () => Response.json({ choices: [{
      finish_reason: "length", message: { content: '{"save":true}' }
    }] })]
  ];
  for (const [reason, response] of cases) {
    next = response;
    await assert.rejects(() => client.generateJsonFromPrompt("summarize", messages, { attempts: 1 }),
      (e: unknown) => e instanceof Error && "reason" in e && e.reason === reason && !e.message.includes(sentinel));
  }
  assert.doesNotMatch(JSON.stringify(logs.mock.calls.map(call => call.arguments)), /private-fixture-not-for-logs/);
});

test("the compiler repairs a malformed answer once even when both models are the same", async (t) => {
  const calls: Array<{ model: string; max_tokens: number; messages: Array<{ content: string }> }> = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    return reply(calls.length === 1 ? '{"save":true,"e":{"reason":"partial-only"}' :
      '{"save":false,"confidence":0.1,"reason":"No completed work."}');
  });
  const service = new ExperienceService({ ...fixture, VIRTUALS_LLM_MODEL: "one", VIRTUALS_SKILL_LLM_MODEL: "one" });
  const result = await service.consider({ messages: [...messages], minConfidence: 0.72, autoSave: true, priceUsd: 0.99 }, { ownerId: "fixture" });
  assert.equal(result.shouldSave, false);
  assert.deepEqual(calls.map(x => [x.model, x.max_tokens]), [["one", 1200], ["one", 1200]]);
  assert.deepEqual(JSON.parse(calls[0].messages[1].content).evidenceCandidates, [], "a $500 budget is not an observed HTTP status");
  assert.match(calls[1].messages.at(-1)!.content, /previous response was malformed/);
  assert.doesNotMatch(JSON.stringify(calls[1].messages), /partial-only/);
});

test("compile with the same model keeps the whole budget and reports the terminal deadline without retrying", async (t) => {
  const timer = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const signals = t.mock.method(AbortSignal, "timeout", (ms: number) => ms === 25_000 ? timer.signal : timeout(ms));
  const warnings = t.mock.method(console, "warn", () => {});
  const fetcher = t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    assert.equal(init?.signal, timer.signal);
    timer.abort();
    throw new Error("cancelled");
  });
  const env = { ...fixture, CONTEXTKIT_KV: testKv(), VIRTUALS_LLM_MODEL: "one", VIRTUALS_SKILL_LLM_MODEL: "one" };
  const app = new Hono<AppBindings>().onError(errorHandler);
  app.post("/compile", async c => c.json(await new ExperienceService(c.env).consider({
    messages: [...messages, { role: "assistant", content: "No actions taken." }], minConfidence: 0.72,
    autoSave: false, priceUsd: 0.99
  }, { ownerId: "fixture" })));
  const result = await app.request("/compile", { method: "POST" }, env);
  assert.equal(result.status, 504);
  assert.equal((await result.json() as { error: { code: string } }).error.code, "llm_timeout");
  assert.equal(fetcher.mock.callCount(), 1);
  assert.ok(!signals.mock.calls.some(call => call.arguments[0] === 13_000));
  const entry = JSON.parse(String(warnings.mock.calls[0]?.arguments[0]));
  assert.equal(entry.reason, "inference_deadline");
  assert.deepEqual([entry.attempt, entry.model], [1, "one"]);
  assert.ok(Number.isSafeInteger(entry.elapsedMs));
});

test("a late answer from a preempted primary cannot become a draft or shape the fallback prompt", async (t) => {
  const primary = new AbortController(), overall = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => ms === 13_000 ? primary.signal : ms === 25_000 ? overall.signal : timeout(ms));
  const warnings = t.mock.method(console, "warn", () => {});
  const calls: Array<{ model: string; max_tokens: number; messages: unknown }> = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    if (calls.length === 1) {
      primary.abort();
      assert.equal(init?.signal?.aborted, true);
      return reply('{"save":true,"private":"stale-output"}');
    }
    assert.equal(init?.signal, overall.signal);
    assert.equal(init?.signal?.aborted, false);
    return reply('{"save":false,"confidence":0}');
  });
  const result = await new LlmClient({ env: fixture }).generateJsonFromPrompt("skill-compile", messages, {
    model: "primary", fallbackModel: "fallback", timeoutMs: 25_000, firstAttemptTimeoutMs: 13_000
  });
  assert.deepEqual(result, { save: false, confidence: 0 });
  assert.deepEqual(calls.map(c => c.model), ["primary", "fallback"]);
  assert.deepEqual(calls[1].messages, messages);
  assert.equal(calls[0].max_tokens, calls[1].max_tokens);
  assert.equal(JSON.parse(String(warnings.mock.calls[0]?.arguments[0])).reason, "primary_model_deadline");
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls.map(call => call.arguments)), /stale-output/);
});

test("a refusal or an insufficient retry window does not spend another inference attempt", async (t) => {
  let refused = true;
  const fetcher = t.mock.method(globalThis, "fetch", async () => refused ? Response.json({
    choices: [{ finish_reason: "content_filter", message: { content: null } }]
  }) : reply("invalid"));
  const client = new LlmClient({ env: fixture });
  await assert.rejects(() => client.generateJsonFromPrompt("skill-compile", messages, { fallbackModel: "other" }),
    (e: unknown) => e instanceof Error && "reason" in e && e.reason === "model_refused");
  refused = false;
  await assert.rejects(() => client.generateJsonFromPrompt("skill-compile", messages, { timeoutMs: 1_000 }),
    (e: unknown) => e instanceof Error && "reason" in e && e.reason === "invalid_model_json");
  assert.equal(fetcher.mock.callCount(), 2);
});
