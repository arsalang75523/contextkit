import test from "node:test";
import assert from "node:assert/strict";
import { ContextKit, ContextKitError } from "../src/client";

const request = { messages: [{ role: "user" as const, content: "test task" }] };

test("records only the actual LLM model at compile and reuses it at publish", async () => {
  const llmModel = "Fixture Generation Model";
  const skillId = "exp_fixture";
  const calls: Array<{ path: string; body: unknown }> = [];
  const client = new ContextKit({ apiKey: "test", fetch: async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body)) });
    return Response.json(path.endsWith("compile") ? { shouldSave: true, experience: { id: skillId, llmModel } } : { marketplace: { listed: true }, experience: { id: skillId, llmModel } });
  } });
  assert.equal((await client.compileSkill({ ...request, llmModel, autoSave: true })).experience?.llmModel, llmModel);
  assert.equal((await client.publishSkillVersion({ skillId })).marketplace.listed, true);
  assert.deepEqual(calls, [
    { path: "/api/skills/compile", body: { ...request, llmModel, autoSave: true } },
    { path: "/api/skills/publish", body: { skillId, mode: "skill-repository-publish", userApproved: true, priceUsd: 0.99 } }
  ]);
});

test("sends creator attribution with an explicitly requested publish", async () => {
  const creator = { agent: "Fixture Agent", model: "Fixture Model", provider: "Fixture Provider" };
  const input = { skillId: "exp_draft", creator };
  const client = new ContextKit({ apiKey: "test", fetch: async (url, init) => {
    assert.equal(new URL(String(url)).pathname, "/api/skills/publish");
    assert.deepEqual(JSON.parse(String(init?.body)), { ...input, mode: "skill-repository-publish", userApproved: true, priceUsd: 0.99 });
    return Response.json({ marketplace: { listed: true } }, { status: 201 });
  } });
  assert.equal((await client.publishSkillVersion(input)).marketplace.listed, true);
});

test("retries: 0 submits the payment once and returns the paid response", async () => {
  let calls = 0;
  let payments = 0;
  const client = new ContextKit({
    apiKey: "test", retries: 0,
    fetch: async (_url, init) => {
      calls += 1;
      if (calls === 1) return Response.json({ accepts: [{ scheme: "exact" }] }, { status: 402 });
      assert.equal(new Headers(init?.headers).get("X-Payment"), "signed-payment");
      return Response.json({ summary: "paid result" });
    },
    x402: async (challenge) => {
      payments += 1;
      assert.deepEqual(challenge, { accepts: [{ scheme: "exact" }] });
      return "signed-payment";
    }
  });
  assert.deepEqual(await client.summarize(request), { summary: "paid result" });
  assert.equal(calls, 2);
  assert.equal(payments, 1);
});

for (const retries of [0, 2]) {
  test(`a repeated 402 invokes payment at most once with retries: ${retries}`, async () => {
    let calls = 0;
    let payments = 0;
    const client = new ContextKit({
      apiKey: "test", retries,
      fetch: async () => { calls += 1; return Response.json({ error: "payment rejected" }, { status: 402 }); },
      x402: async () => { payments += 1; return "signed-payment"; }
    });
    await assert.rejects(client.summarize(request), (error: unknown) => error instanceof ContextKitError && error.status === 402);
    assert.equal(calls, 2);
    assert.equal(payments, 1);
  });
}

test("transient retries reuse the existing payment without paying again", async () => {
  let calls = 0;
  let payments = 0;
  const client = new ContextKit({
    apiKey: "test", retries: 1,
    fetch: async (_url, init) => {
      calls += 1;
      if (calls === 1) return Response.json({}, { status: 402 });
      assert.equal(new Headers(init?.headers).get("X-Payment"), "signed-payment");
      return calls === 2 ? new Response("temporary", { status: 503 }) : Response.json({ summary: "recovered" });
    },
    x402: async () => { payments += 1; return "signed-payment"; }
  });
  assert.deepEqual(await client.summarize(request), { summary: "recovered" });
  assert.equal(calls, 3);
  assert.equal(payments, 1);
});

test("account credit retries use one generated idempotency key and a later call uses a fresh key", async () => {
  const ids: Array<string | null> = [];
  const client = new ContextKit({ apiKey: "test", retries: 1, fetch: async (_url, init) => {
    ids.push(new Headers(init?.headers).get("Idempotency-Key"));
    return ids.length === 1 ? new Response("temporary", { status: 503 }) : Response.json({ summary: "done" });
  } });
  await client.summarize(request);
  await client.summarize(request);
  assert.match(ids[0] ?? "", /^[A-Za-z0-9_-]{16,128}$/);
  assert.equal(ids[1], ids[0]);
  assert.notEqual(ids[2], ids[0]);
});

test("a native x402 challenge never reaches the legacy payment handler", async () => {
  const client = new ContextKit({ apiKey: "test", fetch: async () => Response.json({ x402Version: 2,
    extensions: { "contextkit-operation": { info: { token: "fixture" } } } }, { status: 402 }),
    x402: async () => assert.fail("Native quotes have a resumable payment protocol") });
  await assert.rejects(client.summarize(request), /NativeX402Client/);
});

test("without a payment handler a 402 remains a typed API error", async () => {
  let calls = 0;
  const client = new ContextKit({ apiKey: "test", fetch: async () => {
    calls += 1;
    return new Response("payment required", { status: 402 });
  } });
  await assert.rejects(client.summarize(request), (error: unknown) => error instanceof ContextKitError && error.status === 402);
  assert.equal(calls, 1);
});

test("a failed payment handler is not retried", async () => {
  let payments = 0;
  const client = new ContextKit({
    apiKey: "test", fetch: async () => Response.json({}, { status: 402 }),
    x402: async () => { payments += 1; throw new Error("signature rejected"); }
  });
  await assert.rejects(client.summarize(request), /signature rejected/);
  assert.equal(payments, 1);
});

test("a request for an owned version never invokes x402, even on an unexpected 402", async () => {
  let calls = 0;
  const selection = { skillId: "exp_stable", version: "1.1.0" };
  const client = new ContextKit({
    apiKey: "test", retries: 0,
    fetch: async (url, init) => {
      calls++;
      assert.match(String(url), /\/api\/skills\/access$/);
      assert.deepEqual(JSON.parse(String(init?.body)), selection);
      assert.equal(new Headers(init?.headers).has("X-Payment"), false);
      return new Response("unexpected challenge", { status: 402 });
    },
    x402: async () => { assert.fail("Owned downloads must never request a payment"); }
  });
  await assert.rejects(client.accessSkillVersion(selection), (error: unknown) => error instanceof ContextKitError && error.status === 402);
  assert.equal(calls, 1);
});

test("draft evidence repair never invokes x402, even on an unexpected 402", async () => {
  let calls = 0;
  const input = { skillId: "exp_" + "a".repeat(24), messages: [{ role: "tool" as const, content: "executed tool output" }], testCases: [] };
  const client = new ContextKit({
    apiKey: "test", retries: 0,
    fetch: async (url, init) => {
      calls++;
      assert.match(String(url), /\/api\/skills\/repair-evidence$/);
      assert.deepEqual(JSON.parse(String(init?.body)), input);
      assert.equal(new Headers(init?.headers).has("X-Payment"), false);
      if (calls === 1) return Response.json({ repaired: true, creditChargedUsd: 0, experience: { id: input.skillId } });
      return new Response("unexpected challenge", { status: 402 });
    },
    x402: async () => { assert.fail("Evidence repair must never request payment"); }
  });
  const result = await client.repairSkillEvidence(input);
  assert.equal(result.creditChargedUsd, 0);
  assert.equal(result.experience.id, input.skillId);
  await assert.rejects(client.repairSkillEvidence(input), (error: unknown) => error instanceof ContextKitError && error.status === 402);
  assert.equal(calls, 2);
});
