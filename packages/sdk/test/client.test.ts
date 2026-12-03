import test from "node:test";
import assert from "node:assert/strict";
import { ContextKit, ContextKitError } from "../src/client";

const request = { messages: [{ role: "user" as const, content: "test task" }] };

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
