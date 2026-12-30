import test from "node:test";
import assert from "node:assert/strict";
import { app } from "@/app-api";
import { GUIDE_CHAT_QUESTION_LIMIT } from "@/lib/guide-chat";
import { guideChatClientIdentity } from "@/lib/guide-chat-ip";

const env = {
  CONTEXTKIT_COMPUTE_PROVIDER: "virtuals",
  VIRTUALS_API_KEY: "virtuals-test-key",
  VIRTUALS_LLM_MODEL: "openai-gpt-54-mini",
  VIRTUALS_SKILL_LLM_MODEL: "claude-sonnet-4-6",
  CONTEXTKIT_MAX_CONCURRENT_REQUESTS_PER_CLIENT: "12"
};

function fixture(kv: KVNamespace | null = memoryKV()) {
  return function ask(messages: Array<{ role: "user" | "assistant"; content: string }>, ip?: string, forwarded = "192.0.2.254") {
    const headers = new Headers({ "Content-Type": "application/json", "x-forwarded-for": forwarded });
    if (ip) headers.set("x-real-ip", ip);
    return app.request("/api/public/guide-chat", { method: "POST", headers, body: JSON.stringify({ messages }) },
      { ...env, CONTEXTKIT_KV: kv ?? undefined });
  };
}

function memoryKV() {
  const values = new Map<string, string>();
  return {
    async get(key: string) {
      const value = values.get(key);
      return value === undefined ? null : JSON.parse(value);
    },
    async put(key: string, value: string) { values.set(key, value); }
  } as unknown as KVNamespace;
}

const questions = [{ role: "user", content: "How do ContextKit credits work?" }] as const;
const answer = () => Response.json({ choices: [{ message: { content: "Use the dashboard to create an API key." } }] });

test("unsigned visitors can ask the homepage guide without spending credits", async (t) => {
  const ask = fixture();
  const calls = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://compute.virtuals.io/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "openai-gpt-54-mini");
    assert.match(body.messages[0].content, /Answer only about ContextKit/);
    assert.equal(body.messages.at(-1).content, "How do I publish a skill?");
    return Response.json({ choices: [{ message: { content: "Connect MCP, compile with test evidence, then publish after approval." } }] });
  });

  const response = await ask([{ role: "user", content: "How do I publish a skill?" }], "203.0.113.15");
  const body = await response.json() as { reply: string; remaining: number; chargedCredits: boolean };
  assert.equal(response.status, 200);
  assert.equal(body.chargedCredits, false);
  assert.equal(body.remaining, GUIDE_CHAT_QUESTION_LIMIT - 1);
  assert.match(body.reply, /publish/i);
  assert.equal(calls.mock.callCount(), 1);
});

test("a short follow-up succeeds after a detailed homepage guide answer", async (t) => {
  const ask = fixture();
  const ip = "203.0.113.16";
  const firstQuestion = { role: "user", content: "How do I build my first skill?" } as const;
  const firstAnswer = "Pick a reusable ContextKit task and collect passing test evidence. ".repeat(15).trim();
  const followUp = { role: "user", content: "Can I keep it private?" } as const;
  const calls = t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.messages.at(-1)?.content === firstQuestion.content) {
      return Response.json({ choices: [{ message: { content: firstAnswer } }] });
    }
    assert.deepEqual(body.messages.slice(-3), [
      firstQuestion, { role: "assistant", content: firstAnswer }, followUp
    ]);
    return Response.json({ choices: [{ message: { content: "Yes, compiled skills start as private drafts." } }] });
  });

  const first = await ask([firstQuestion], ip);
  assert.equal(first.status, 200);
  const { reply } = await first.json() as { reply: string };
  assert.equal(reply, firstAnswer);
  const second = await ask([firstQuestion, { role: "assistant", content: reply }, followUp], ip);
  assert.equal(second.status, 200);
  const body = await second.json() as { reply: string; remaining: number };
  assert.match(body.reply, /private drafts/);
  assert.equal(body.remaining, GUIDE_CHAT_QUESTION_LIMIT - 2);
  assert.equal(calls.mock.callCount(), 2);
});

test("two visitors behind the same proxy each get five answers; changing forwarded input does not reset the limit", async (t) => {
  const ask = fixture();
  const calls = t.mock.method(globalThis, "fetch", async () => answer());
  const ip = "198.51.100.10";
  const invalid = await ask([{ role: "user", content: "   " }], ip);
  assert.equal(invalid.status, 400);

  let resetAt: string | undefined;
  for (const visitor of [ip, "198.51.100.11"]) {
    for (let i = 0; i < GUIDE_CHAT_QUESTION_LIMIT; i += 1) {
      const ok = await ask([...questions], visitor);
      assert.equal(ok.status, 200);
      const body = await ok.json() as { remaining: number; resetAt: string };
      assert.equal(body.remaining, GUIDE_CHAT_QUESTION_LIMIT - i - 1);
      assert.ok(Date.parse(body.resetAt) > Date.now());
      if (visitor === ip) {
        resetAt ??= body.resetAt;
        assert.equal(body.resetAt, resetAt);
      }
    }
  }
  const blocked = await ask([...questions], "::ffff:198.51.100.10", "203.0.113.25");
  const body = await blocked.json() as { error: { code: string; message: string }; remaining?: number; resetAt: string };
  assert.equal(blocked.status, 429);
  assert.equal(body.error.code, "guide_chat_limit");
  assert.match(body.error.message, /used all 5 free questions/);
  assert.equal(body.remaining, 0);
  assert.equal(body.resetAt, resetAt);
  assert.ok(Number(blocked.headers.get("Retry-After")) > 60);
  assert.equal(calls.mock.callCount(), 2 * GUIDE_CHAT_QUESTION_LIMIT);
});

test("an expired exhausted allowance opens a new guide window", async (t) => {
  const kv = memoryKV();
  const ip = "203.0.113.17";
  const identity = guideChatClientIdentity(new Headers({ "x-real-ip": ip }));
  await kv.put(`guide-chat:quota:v2:${identity}`, JSON.stringify({ used: GUIDE_CHAT_QUESTION_LIMIT, resetAt: Date.now() - 1 }));
  const calls = t.mock.method(globalThis, "fetch", async () => answer());
  const response = await fixture(kv)([...questions], ip);
  assert.equal(response.status, 200);
  const body = await response.json() as { remaining: number; resetAt: string };
  assert.equal(body.remaining, GUIDE_CHAT_QUESTION_LIMIT - 1);
  assert.ok(Date.parse(body.resetAt) > Date.now());
  assert.equal(calls.mock.callCount(), 1);
});

test("missing or malformed proxy identity does not enter a shared quota bucket", async (t) => {
  const ask = fixture();
  const calls = t.mock.method(globalThis, "fetch", async () => answer());
  for (const ip of [undefined, "not-an-ip", "192.0.2.1,192.0.2.2"]) {
    const response = await ask([...questions], ip);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: { code: string } }).error.code, "guide_chat_ip_unavailable");
  }
  assert.equal(calls.mock.callCount(), 0);
});

test("concurrent questions cannot overrun the allowance, and failed inference releases its slot", async (t) => {
  const ask = fixture();
  let fail = true;
  const calls = t.mock.method(globalThis, "fetch", async () => fail ? new Response(null, { status: 402 }) : answer());
  const ip = "2001:db8::a";
  assert.equal((await ask([...questions], ip)).status, 503);
  fail = false;
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    ask([...questions], i % 2 ? ip : "2001:0db8:0:0:0:0:0:000a")));
  assert.equal(results.filter(response => response.status === 200).length, GUIDE_CHAT_QUESTION_LIMIT);
  assert.equal(results.filter(response => response.status === 429).length, 3);
  assert.equal(calls.mock.callCount(), GUIDE_CHAT_QUESTION_LIMIT + 1);
});

const testDatabase = process.env.GUIDE_CHAT_TEST_DATABASE_URL;
test("PostgreSQL enforces five answers per visitor across concurrent reservations", { skip: !testDatabase }, async (t) => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(testDatabase!).hostname));
  const oldDatabase = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabase;
  t.after(() => {
    if (oldDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabase;
  });
  const ask = fixture(null);
  const calls = t.mock.method(globalThis, "fetch", async () => answer());
  const first = await Promise.all(Array.from({ length: 8 }, () => ask([...questions], "203.0.113.30")));
  assert.equal(first.filter(response => response.status === 200).length, GUIDE_CHAT_QUESTION_LIMIT);
  assert.equal(first.filter(response => response.status === 429).length, 3);
  assert.equal(calls.mock.callCount(), GUIDE_CHAT_QUESTION_LIMIT);
  const second = await ask([...questions], "203.0.113.31");
  assert.equal(second.status, 200);
  assert.equal((await second.json() as { remaining: number }).remaining, GUIDE_CHAT_QUESTION_LIMIT - 1);
});
