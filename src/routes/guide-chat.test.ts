import test from "node:test";
import assert from "node:assert/strict";
import { app } from "@/app-api";
import { GUIDE_CHAT_QUESTION_LIMIT } from "@/lib/guide-chat";

const env = {
  CONTEXTKIT_COMPUTE_PROVIDER: "virtuals",
  VIRTUALS_API_KEY: "virtuals-test-key",
  VIRTUALS_LLM_MODEL: "openai-gpt-54-mini",
  VIRTUALS_SKILL_LLM_MODEL: "claude-sonnet-4-6"
};

function ask(messages: Array<{ role: "user" | "assistant"; content: string }>, ip: string) {
  return app.request("/api/public/guide-chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ messages })
  }, env);
}

test("unsigned visitors can ask the homepage guide without spending credits", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://compute.virtuals.io/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "openai-gpt-54-mini");
    assert.match(body.messages[0].content, /Answer only about ContextKit/);
    assert.equal(body.messages.at(-1).content, "How do I publish a skill?");
    return Response.json({ choices: [{ message: { content: "Connect MCP, compile with test evidence, then publish after approval." } }] });
  });

  const response = await ask([{ role: "user", content: "How do I publish a skill?" }], `203.0.113.${Date.now() % 200}`);
  const body = await response.json() as { reply: string; remaining: number; chargedCredits: boolean };
  assert.equal(response.status, 200);
  assert.equal(body.chargedCredits, false);
  assert.equal(body.remaining, GUIDE_CHAT_QUESTION_LIMIT - 1);
  assert.match(body.reply, /publish/i);
  assert.equal(calls.mock.callCount(), 1);
});

test("the guide chat rejects empty questions and stops after the free daily allowance", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: "Use the dashboard to create an API key." } }] })
  );

  const ip = `198.51.100.${Date.now() % 200}`;
  const invalid = await ask([{ role: "user", content: "   " }], ip);
  assert.equal(invalid.status, 400);

  for (let i = 0; i < GUIDE_CHAT_QUESTION_LIMIT; i += 1) {
    const ok = await ask([{ role: "user", content: `How do ContextKit credits work? ${i}` }], ip);
    assert.equal(ok.status, 200);
  }
  const blocked = await ask([{ role: "user", content: "One more question" }], ip);
  const body = await blocked.json() as { error: { code: string }; remaining?: number };
  assert.equal(blocked.status, 429);
  assert.equal(body.error.code, "guide_chat_limit");
});
