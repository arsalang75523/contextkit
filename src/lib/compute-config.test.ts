import test from "node:test";
import assert from "node:assert/strict";
import { computeConfig } from "./compute-config";
import { LlmClient } from "./llm-client";
import { ExperienceService } from "@/services/experience-service";

const env = {
  CONTEXTKIT_COMPUTE_PROVIDER: "virtuals",
  VIRTUALS_API_KEY: "virtuals-test-key",
  VIRTUALS_LLM_MODEL: "openai-gpt-54-mini",
  VIRTUALS_SKILL_LLM_MODEL: "claude-sonnet-4-6",
  BANKR_LLM_KEY: "must-never-be-forwarded",
  BANKR_LLM_BASE_URL: "https://bankr.invalid/v1",
  BANKR_LLM_MODEL: "legacy-model"
};

const messages = [{ role: "user", content: "Example task" }] as const;

test("Virtuals selects its own key and models, with a fixed HTTPS origin", () => {
  assert.deepEqual(computeConfig(env), {
    provider: "virtuals", keyName: "VIRTUALS_API_KEY", apiKey: "virtuals-test-key", baseUrl: "https://compute.virtuals.io/v1",
    model: "openai-gpt-54-mini", skillModel: "claude-sonnet-4-6"
  });
  assert.throws(() => computeConfig({ ...env, CONTEXTKIT_COMPUTE_PROVIDER: "typo" }), /Select virtuals or openrouter/);
});

test("Virtuals generation does not contact Bankr or fall back to Bankr credentials", async t => {
  const calls = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(url, "https://compute.virtuals.io/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer virtuals-test-key");
    assert.equal(init?.redirect, "error");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "openai-gpt-54-mini");
    assert.equal(body.max_tokens, 2_048);
    return Response.json({ choices: [{ message: { content: '{"goal":"Example task"}' } }] });
  });
  assert.deepEqual(await new LlmClient({ env }).generateJsonFromPrompt("summarize", messages), { goal: "Example task" });
  await assert.rejects(new LlmClient({ env: { ...env, VIRTUALS_API_KEY: "" } }).generateJsonFromPrompt("summarize", messages), /VIRTUALS_API_KEY/);
  assert.equal(calls.mock.callCount(), 1);
});

test("the skill compiler and its retry use only the configured Virtuals models", async t => {
  const models: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(url, "https://compute.virtuals.io/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer virtuals-test-key");
    models.push(JSON.parse(String(init?.body)).model);
    return Response.json({ choices: [{ message: { content: models.length === 1 ? "not JSON" : '{"save":false,"confidence":0.1,"reason":"No completed work"}' } }] });
  });
  const result = await new ExperienceService(env).consider({ messages: [...messages], minConfidence: 0.72, autoSave: false, priceUsd: 0.99 }, { ownerId: "fixture" });
  assert.equal(result.shouldSave, false);
  assert.deepEqual(models, ["claude-sonnet-4-6", "openai-gpt-54-mini"]);
});

test("an explicit OpenRouter provider uses only its own key and fixed origin", async t => {
  const calls = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer router-fixture");
    assert.equal(JSON.parse(String(init?.body)).model, "fixture/model");
    return Response.json({choices:[{message:{content:'{"ok":true}'}}]});
  });
  const router = { ...env, CONTEXTKIT_COMPUTE_PROVIDER:"openrouter", OPENROUTER_API_KEY:"router-fixture", OPENROUTER_LLM_MODEL:"fixture/model" };
  assert.deepEqual(await new LlmClient({env:router}).generateJsonFromPrompt("summarize", messages), {ok:true});
  await assert.rejects(new LlmClient({env:{...router, OPENROUTER_API_KEY:""}}).generateJsonFromPrompt("summarize", messages), /OPENROUTER_API_KEY/);
  assert.throws(()=>computeConfig({...env, CONTEXTKIT_COMPUTE_PROVIDER:"bankr"}), /Select virtuals or openrouter/);
  assert.equal(calls.mock.callCount(),1);
});
