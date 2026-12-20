import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "@/app-api";
import { createContextKitMcpServer } from "@/lib/mcp-server";
import { buildBankrProxyBody, callBankrForCreditRequest, resolveBankrProxyRoute } from "@/lib/bankr-credit-proxy";
import { createHostedDelegation, verifyHostedDelegation } from "@/lib/hosted-delegation";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import compileHandler from "../../x402/contextkit-skill-compile";

const internalSecret = "test-internal-secret-that-is-long-enough";

test("maps every paid API family to the matching Bankr lane and internal callback", () => {
  assert.match(resolveBankrProxyRoute("summarize").url, /contextkit-core$/);
  assert.equal(resolveBankrProxyRoute("memory-enrichment").internalPath, "/api/internal/extract-profile");
  assert.equal(resolveBankrProxyRoute("skill-compile", "skill-compile").internalPath, "/api/internal/experience/consider");
  assert.equal(resolveBankrProxyRoute("experience-save", "skill-push").internalPath, "/api/internal/skills/push");
  assert.equal(resolveBankrProxyRoute("experience-publish", "skill-repository-publish").internalPath, "/api/internal/experience/publish");
  assert.match(resolveBankrProxyRoute("experience-search", "skill-search").url, /contextkit-experience-search$/);
  assert.match(resolveBankrProxyRoute("experience-buy", "skill-clone").url, /contextkit-experience-buy$/);
});

test("adds Bankr routing fields without changing the caller payload contract", () => {
  assert.deepEqual(JSON.parse(buildBankrProxyBody('{"messages":[],"mode":"micro"}', "summarize")), {
    messages: [],
    mode: "micro",
    endpoint: "summarize"
  });
  assert.deepEqual(JSON.parse(buildBankrProxyBody('{"skillId":"exp_123"}', "experience-save", "skill-push")), {
    skillId: "exp_123",
    mode: "skill-push"
  });
  assert.throws(() => buildBankrProxyBody("not-json", "summarize"), /invalid_bankr_proxy_json/);
});

test("hosted delegation binds owner identity to path, body, and expiry", async () => {
  const body = '{"endpoint":"summarize"}';
  const token = await createHostedDelegation(internalSecret, {
    ownerId: "acct_owner",
    apiKeyId: "key_test",
    requestId: "req_test",
    path: "/api/internal/summarize",
    body,
    now: 1_000_000
  });
  const verified = await verifyHostedDelegation(internalSecret, token, {
    path: "/api/internal/summarize",
    body,
    now: 1_010_000
  });
  assert.equal(verified.ownerId, "acct_owner");
  await assert.rejects(
    verifyHostedDelegation(internalSecret, token, { path: "/api/internal/handoff", body, now: 1_010_000 }),
    /invalid_hosted_delegation/
  );
  await assert.rejects(
    verifyHostedDelegation(internalSecret, token, { path: "/api/internal/summarize", body: "{}", now: 1_010_000 }),
    /invalid_hosted_delegation/
  );
});

test("credit proxy handles Bankr's live x402 v2 challenge shape and retries with payment", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async (input) => {
    calls += 1;
    const request = input instanceof Request ? input : new Request(input);
    if (calls === 1) {
      const challenge = {
        x402Version: 2,
        error: "Payment Required",
        accepts: [{
          scheme: "exact",
          network: "eip155:8453",
          maxAmountRequired: "190000",
          amount: "190000",
          resource: request.url,
          description: "ContextKit core",
          mimeType: "application/json",
          payTo: "0x8AEE621035D93Deb3C0C1177fac252dC2dd501a0",
          maxTimeoutSeconds: 60,
          asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          extra: { name: "USD Coin", version: "2" }
        }],
        facilitator: "https://api.bankr.bot/facilitator"
      };
      return new Response(JSON.stringify(challenge), {
        status: 402,
        headers: { "Payment-Required": Buffer.from(JSON.stringify(challenge)).toString("base64") }
      });
    }

    assert.ok(request.headers.get("Payment-Signature"));
    assert.ok(request.headers.get("X-ContextKit-Delegation"));
    return Response.json({ ok: true }, { headers: { "Payment-Response": "invalid-modern", "X-Payment-Response": "legacy" } });
  };

  const result = await callBankrForCreditRequest({
    CONTEXTKIT_INTERNAL_TOKEN: internalSecret,
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY: `0x${"01".repeat(32)}`
  }, {
    endpoint: "summarize",
    rawBody: '{"messages":[{"role":"user","content":"hello"}]}',
    ownerId: "acct_owner",
    apiKeyId: "key_test",
    requestId: "req_test"
  }, fakeFetch);

  assert.equal(calls, 2);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), { ok: true });
  assert.equal(result.paymentResponse, "invalid-modern");
  assert.equal(result.legacyPaymentResponse, "legacy");
});

test("credit checkout binds the locally signed USDC authorization to the paid callback, not the caller's input", async (t) => {
  const router = "0x" + "2".repeat(40);
  const env = { CONTEXTKIT_INTERNAL_TOKEN: internalSecret, CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS: router,
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY: "0x" + "01".repeat(32), CREDIT_BASE_RPC_URL: "https://rpc.invalid" };
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    assert.ok(["eth_chainId", "eth_blockNumber"].includes(method));
    return Response.json({ result: method === "eth_chainId" ? "0x2105" : "0x20" });
  });
  let signedRequests = 0;
  const gateway: typeof fetch = async input => {
    const req = new Request(input);
    const challenge = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "990000",
      asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", payTo: router, maxTimeoutSeconds: 60,
      extra: { name: "USD Coin", version: "2" } }] };
    const signed = req.headers.get("Payment-Signature");
    const delegation = await verifyHostedDelegation(internalSecret, req.headers.get("X-ContextKit-Delegation")!, {
      path: "/api/internal/experience/buy", body: await req.text()
    });
    if (!signed) {
      assert.equal(delegation.saleAuthorization, undefined);
      return Response.json(challenge, { status: 402, headers: { "Payment-Required": Buffer.from(JSON.stringify(challenge)).toString("base64") } });
    }
    signedRequests++;
    const auth = JSON.parse(Buffer.from(signed, "base64").toString()).payload.authorization;
    assert.deepEqual(delegation.saleAuthorization, { nonce: auth.nonce, payer: auth.from.toLowerCase(), fromBlock: "0x20" });
    return Response.json({ purchase: { id: "buy_" + "1".repeat(24) } });
  };
  const result = await callBankrForCreditRequest(env, {
    endpoint: "experience-buy", mode: "skill-buy", ownerId: "test-owner", apiKeyId: "test-key", requestId: "req_test",
    rawBody: JSON.stringify({ skillId: "example", saleAuthorization: { nonce: "untrusted" } })
  }, gateway);
  assert.equal(result.status, 200);
  assert.equal(signedRequests, 1);
  assert.equal(result.paymentResponse, undefined);
});

test("paid API validates input before charging credit or calling Bankr", async () => {
  const kv = memoryNamespace();
  const env = {
    CONTEXTKIT_KV: kv,
    CONTEXTKIT_INTERNAL_TOKEN: internalSecret,
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY: `0x${"01".repeat(32)}`
  };
  const ownerId = "acct_validation_test";
  const apiKeys = new ApiKeyService(env);
  const credits = new CreditService(env);
  const { key } = await apiKeys.create({
    name: "Bankr proxy test",
    environment: "test",
    scopes: ["context:write"]
  }, ownerId);
  await credits.grant({ ownerId, amountUsd: 1 });

  const originalFetch = globalThis.fetch;
  let bankrCalls = 0;
  globalThis.fetch = async () => {
    bankrCalls += 1;
    if (bankrCalls === 2) return Response.json({ error: "Bankr unavailable" }, { status: 500 });
    return Response.json({ mode: "micro", micro: "Bankr response" });
  };

  try {
    const malformed = await app.request("/api/summarize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: "{"
    }, env);
    assert.equal(malformed.status, 400);
    assert.equal(bankrCalls, 0);
    assert.equal(await credits.balance(ownerId), 1);

    const valid = await app.request("/api/summarize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        mode: "micro",
        messages: [{ role: "user", content: "Validate the paid Bankr route." }]
      })
    }, env);
    assert.equal(valid.status, 200);
    assert.equal(bankrCalls, 1);
    assert.equal(valid.headers.get("X-ContextKit-Paid-Via"), "bankr-x402");
    assert.equal(await credits.balance(ownerId), 0.81);

    const failedAtBankr = await app.request("/api/summarize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        mode: "micro",
        messages: [{ role: "user", content: "Verify credit refund on a failed Bankr request." }]
      })
    }, env);
    assert.equal(failedAtBankr.status, 500);
    assert.equal(bankrCalls, 2);
    assert.equal(failedAtBankr.headers.get("X-ContextKit-Credit-Charged"), "0");
    assert.equal(await credits.balance(ownerId), 0.81);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("credit-backed compile repairs inference inside one hosted call or refunds once", async (t) => {
  const ownerId = "acct_offline_compile";
  const kv = memoryNamespace();
  const env = {
    CONTEXTKIT_KV: kv, CONTEXTKIT_INTERNAL_TOKEN: internalSecret,
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY: `0x${"01".repeat(32)}`,
    BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1",
    BANKR_LLM_MODEL: "fallback", BANKR_SKILL_LLM_MODEL: "compiler"
  };
  for (const [name, value] of Object.entries({
    CONTEXTKIT_INTERNAL_TOKEN: internalSecret, CONTEXTKIT_BACKEND_URL: "https://backend.test"
  })) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const { key } = await new ApiKeyService(env).create({
    name: "Compile regression", environment: "test", scopes: ["context:write"]
  }, ownerId);
  const credits = new CreditService(env);
  await credits.grant({ ownerId, amountUsd: 1 });

  const answers = [
    '{"save":true,"e":{"reason":"private-fixture"}', '{}',
    '{"save":"false","confidence":1}', '{"save":false,"confidence":0.1,"reason":"No verified work."}'
  ];
  let truncations = 0;
  let replacementCallback: Response | undefined;
  let challenges = 0, signedInvocations = 0, callbacks = 0;
  let stall: "none" | "primary" | "both" = "none";
  const stalledPathModels: string[] = [];
  const timers = new Map<number, AbortController>();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    if (ms !== 25_000 && ms !== 13_000) return timeout(ms);
    const controller = new AbortController();
    timers.set(ms, controller);
    return controller.signal;
  });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === "https://llm.test") {
      assert.equal(url.pathname, "/v1/chat/completions");
      if (stall !== "none") {
        const { model } = await request.json() as { model: string };
        stalledPathModels.push(model);
        if (model === "compiler" || stall === "both") {
          timers.get(model === "compiler" ? 13_000 : 25_000)!.abort();
          assert.equal(request.signal.aborted, true);
          throw request.signal.reason;
        }
      }
      if (truncations > 0) {
        truncations--;
        return Response.json({ choices: [{ finish_reason: "length", message: { content: '{"save":true}' } }] });
      }
      assert.ok(answers.length, "unexpected additional inference");
      return Response.json({ choices: [{ message: { content: answers.shift() } }] });
    }
    if (url.origin === "https://backend.test") {
      assert.equal(url.pathname, "/api/internal/experience/consider");
      callbacks++;
      if (replacementCallback) {
        const response = replacementCallback;
        replacementCallback = undefined;
        return response;
      }
      return app.fetch(request, env);
    }
    assert.equal(url.origin, "https://x402.bankr.bot");
    assert.match(url.pathname, /\/contextkit-skill-compile$/);
    if (request.headers.has("payment-signature")) {
      signedInvocations++;
      return compileHandler(request);
    }
    challenges++;
    const quote = {
      x402Version: 2, resource: { url: request.url, mimeType: "application/json", description: "Compile" },
      accepts: [{ scheme: "exact", network: "eip155:8453", amount: "290000", maxTimeoutSeconds: 60,
        payTo: "0x0000000000000000000000000000000000000001", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        extra: { name: "USD Coin", version: "2" } }]
    };
    return new Response(null, { status: 402, headers: { "Payment-Required": Buffer.from(JSON.stringify(quote)).toString("base64") } });
  });

  const llmModel = "Actual Builder Model";
  const post = () => app.request("/api/skills/compile", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ autoSave: true, llmModel, messages: [
      { role: "user", content: "Plan the next task." }, { role: "assistant", content: "No work has been executed." }
    ] })
  }, env);
  const failed = await post();
  assert.equal(failed.status, 502);
  const outerId = failed.headers.get("x-request-id")!;
  const failedBody = await failed.text();
  assert.doesNotMatch(failedBody, /private-fixture|JSON at position/);
  const { error } = JSON.parse(failedBody);
  assert.equal(error.code, "llm_invalid_response");
  assert.equal(error.requestId, (await kv.get<{requestId: string}>(`payment:${outerId}`, "json"))?.requestId);
  assert.equal(failed.headers.get("X-ContextKit-Credit-Charged"), "0");
  assert.deepEqual([challenges, signedInvocations, callbacks, answers.length], [1, 1, 1, 2]);
  assert.equal(await credits.balance(ownerId), 1);
  const entries = (await credits.events(ownerId)).filter(x => x.requestId === outerId);
  assert.deepEqual(entries.map(x => x.amountUsd).sort((a,b) => a-b), [-0.29, 0.29]);

  const repaired = await post();
  assert.equal(repaired.status, 200);
  assert.equal((await repaired.json() as { shouldSave: boolean }).shouldSave, false);
  assert.equal(repaired.headers.get("X-ContextKit-Credit-Charged"), "0");
  assert.deepEqual([challenges, signedInvocations, callbacks, answers.length], [2, 2, 2, 0]);
  const declinedEvents = (await credits.events(ownerId)).filter(e => e.requestId === repaired.headers.get("X-Request-Id"));
  assert.deepEqual(declinedEvents.map(e => e.amountUsd).sort((a, b) => a - b), [-0.29, 0.29]);
  assert.equal(await credits.balance(ownerId), 1);
  assert.equal((await new ApiKeyService(env).list(ownerId))[0].totalSpend, 0);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 0);

  const transportRequestId = "req_0000000000000000000000aa";
  const handle = app.fetch;
  t.mock.method(app, "fetch", (request: Request) => handle(request, env));
  const evidenceInput = { autoSave: true, llmModel, messages: [
    { role: "user", content: "Normalize export headers without changing the original CSV data." },
    { role: "assistant", content: "I normalized column names in a copy and compared row counts to the original." },
    { role: "tool", content: "CSV comparison passed: all 37 input rows matched." }
  ] };
  const compile = async (requestId: string, legacyCapture = false) => {
    const mcp = createContextKitMcpServer({ apiKey: key, transportRequestId: requestId });
    const client = new Client({ name: "offline-compile", version: "1" });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await mcp.connect(s);
    await client.connect(c);
    t.after(async () => { await client.close(); await mcp.close(); });
    const args = legacyCapture ? { ...evidenceInput, llmModel: undefined, metadata: { captureSource: "codex-stop-hook", fingerprint: "a".repeat(64) } } : evidenceInput;
    const res = await client.callTool({ name: "contextkit_skill_compile", arguments: args });
    const [part] = res.content as Array<{ type: string; text?: string }>;
    assert.ok(part?.type === "text" && typeof part.text === "string");
    return { isError: res.isError, body: JSON.parse(part.text) };
  };
  truncations = 2;
  const truncated = await compile(transportRequestId);
  assert.equal(truncated.isError, true);
  assert.equal(truncated.body.httpStatus, 502);
  assert.equal(truncated.body.code, "llm_invalid_response");
  assert.equal(truncated.body.reason, "truncated_model_output");
  assert.equal(truncated.body.requestId, transportRequestId);
  assert.equal(truncated.body.automaticRetry, false);
  assert.equal(truncated.body.creditChargedUsd, 0);
  const callback = await kv.get<{ requestId: string }>(`payment:${transportRequestId}`, "json");
  assert.ok(callback && callback.requestId !== transportRequestId);
  assert.equal(truncated.body.upstreamRequestId, callback.requestId);
  assert.deepEqual([challenges, signedInvocations, callbacks, truncations], [3, 3, 3, 0]);
  const events = (await credits.events(ownerId)).filter(e => e.requestId === truncated.body.requestId);
  assert.deepEqual(events.map(e => e.amountUsd).sort((a, b) => a - b), [-0.29, 0.29]);
  assert.equal(await credits.balance(ownerId), 1);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 0);

  truncations = 1;
  const validDraft = JSON.stringify({
    save: true, confidence: 0.95, reason: "CSV row counts and values were verified.",
    e: { request: "Normalize export headers without changing the rows.", method: "Normalize headers on a copy and compare rows.",
      outcome: "All thirty seven input rows remained equal.", lesson: "Compare records before replacing the original export." },
    s: { name: "normalize-csv-export", desc: "Normalize CSV column names while retaining every original data row.",
      trigger: "Use when CSV exports have inconsistent header names across sources.", eco: "data", license: "MIT",
      pre: ["A readable CSV file"], inputs: ["Original CSV export"], outputs: ["CSV with normalized headers"],
      steps: ["Inspect the original headers and count the rows.", "Write normalized headers to a separate CSV copy.",
        "Compare all copied rows against the original export."],
      verify: ["Check that row comparisons passed."], fail: ["Stop if duplicate columns appear."],
      avoid: ["Never overwrite the only copy."], rollback: ["Discard only the generated copy."], tags: ["csv", "data"],
      tests: [["row parity", "export.csv with 37 rows", "All 37 rows match", "Counts and values match",
        "Run CSV comparison on export.csv", "CSV comparison passed: all 37 input rows matched.", "test-log", 0, true]] }
  });
  answers.push(validDraft);
  const repairedId = "req_0000000000000000000000ab";
  const success = await compile(repairedId);
  assert.ok(!success.isError);
  assert.equal(success.body.shouldSave, true);
  assert.equal(success.body.creditChargedUsd, 0.29);
  assert.equal(success.body.experience.visibility, "private");
  assert.equal(success.body.experience.llmModel, llmModel);
  const saved = await kv.get<{ ownerId: string; llmModel?: string }>(`experience:${success.body.experience.id}`, "json");
  assert.equal(saved?.ownerId, ownerId);
  assert.equal(saved?.llmModel, llmModel);
  assert.deepEqual([challenges, signedInvocations, callbacks, truncations, answers.length], [4, 4, 4, 0, 0]);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 1);
  assert.equal(await credits.balance(ownerId), 0.71);
  assert.deepEqual((await credits.events(ownerId)).filter(e => e.requestId === repairedId).map(e => e.amountUsd), [-0.29]);

  assert.equal(success.body.validation.requirements.publish.independentEvidenceTests, 1);
  assert.match(success.body.nextAgentAction, /contextkit_skill_repair_evidence/);
  const testCases = [
    { name: "row parity", input: "export.csv with 37 rows", expectedOutcome: "All 37 rows match", successCriteria: ["Counts and values match"], sourceMessageIndex: 0 },
    { name: "header normalization", input: "CSV headers with inconsistent casing", expectedOutcome: "Column names become canonical", successCriteria: ["Normalized column names match"], sourceMessageIndex: 0 },
    { name: "duplicate headers", input: "CSV with two equal column names", expectedOutcome: "Reject duplicate column names", successCriteria: ["Duplicate column error returned"], sourceMessageIndex: 0 }
  ];
  const messages = [{ role: "tool", content: [
    "Command: node --test tests/export.test.js", "Process exited with code 0", "TAP version 13",
    ...testCases.map((item, i) => "ok " + (i + 1) + " - " + item.name),
    "1..3", "# tests 3", "# pass 3", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0"
  ].join("\n") }];
  const repairArgs = { skillId: success.body.experience.id, messages, testCases };
  const ledgerBeforeRepair = await credits.events(ownerId);
  const spendBeforeRepair = (await new ApiKeyService(env).list(ownerId))[0].totalSpend;
  const repairMcp = createContextKitMcpServer({ apiKey: key, transportRequestId: "req_0000000000000000000000ae" });
  const repairClient = new Client({ name: "offline-evidence-repair", version: "1" });
  const [repairC, repairS] = InMemoryTransport.createLinkedPair();
  await repairMcp.connect(repairS);
  await repairClient.connect(repairC);
  t.after(async () => { await repairClient.close(); await repairMcp.close(); });
  const repairResult = await repairClient.callTool({ name: "contextkit_skill_repair_evidence", arguments: repairArgs });
  assert.ok(!repairResult.isError);
  const repairedEvidence = repairResult.structuredContent as {
    repaired: boolean; creditChargedUsd: number; experience: { id: string; llmModel: string };
    validation: { eligible: boolean };
  };
  assert.equal(repairedEvidence.repaired, true);
  assert.equal(repairedEvidence.creditChargedUsd, 0);
  assert.equal(repairedEvidence.experience.id, success.body.experience.id);
  assert.equal(repairedEvidence.experience.llmModel, llmModel);
  assert.equal(repairedEvidence.validation.eligible, true);
  assert.deepEqual(await credits.events(ownerId), ledgerBeforeRepair);
  assert.equal(await credits.balance(ownerId), 0.71);
  assert.equal((await new ApiKeyService(env).list(ownerId))[0].totalSpend, spendBeforeRepair);
  assert.deepEqual([challenges, signedInvocations, callbacks, truncations, answers.length], [4, 4, 4, 0, 0]);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 1, "repair must preserve the paid draft");

  stall = "both";
  const timedOut = await app.request("/api/skills/compile", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(evidenceInput)
  }, env);
  assert.equal(timedOut.status, 504);
  const timeoutBody = await timedOut.json() as { error: { code: string; reason: string } };
  assert.deepEqual([timeoutBody.error.code, timeoutBody.error.reason], ["llm_timeout", "inference_deadline"]);
  assert.deepEqual(stalledPathModels, ["compiler", "fallback"]);
  assert.deepEqual([challenges, signedInvocations, callbacks], [5, 5, 5]);
  assert.equal(timedOut.headers.get("X-ContextKit-Credit-Charged"), "0");
  const timeoutEvents = (await credits.events(ownerId)).filter(e => e.requestId === timedOut.headers.get("X-Request-Id"));
  assert.deepEqual(timeoutEvents.map(e => e.amountUsd).sort((a, b) => a - b), [-0.29, 0.29]);
  assert.equal(await credits.balance(ownerId), 0.71);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 1, "neither timed-out attempt saved another draft");

  stall = "primary";
  answers.push(validDraft);
  const fallbackId = "req_0000000000000000000000ac";
  const recovered = await compile(fallbackId);
  assert.ok(!recovered.isError);
  assert.equal(recovered.body.shouldSave, true);
  assert.equal(recovered.body.experience.visibility, "private");
  assert.equal(recovered.body.experience.llmModel, llmModel, "compiler fallback must not change the generating model");
  assert.notEqual(recovered.body.experience.id, success.body.experience.id);
  assert.deepEqual(stalledPathModels.slice(2), ["compiler", "fallback"]);
  assert.deepEqual([challenges, signedInvocations, callbacks, answers.length], [6, 6, 6, 0]);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 2);
  assert.equal(await credits.balance(ownerId), 0.42);
  assert.deepEqual((await credits.events(ownerId)).filter(e => e.requestId === fallbackId).map(e => e.amountUsd), [-0.29]);

  stall = "none";
  answers.push('{"save":false,"confidence":0.1,"reason":"No verified work."}');
  const declined = await compile("req_0000000000000000000000ad", true);
  assert.ok(!declined.isError);
  assert.equal(declined.body.shouldSave, false);
  assert.equal(declined.body.publishingProgress.stage, "prepare");
  assert.equal(declined.body.publishingProgress.status, "blocked");
  assert.match(declined.body.nextAgentAction, /do not repeat the same paid compile/);
  assert.equal(declined.body.creditChargedUsd, 0);
  assert.equal(declined.body.requestId, "req_0000000000000000000000ad");
  assert.equal(await credits.balance(ownerId), 0.42);

  const postEvidence = (path: string, autoSave: boolean) => app.request(path, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...evidenceInput, autoSave })
  }, env);
  answers.push('{"save":false,"confidence":0.1,"reason":"No verified work."}');
  const legacy = await app.request("/api/experience/consider", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...evidenceInput, llmModel: undefined })
  }, env);
  assert.equal(legacy.status, 200);
  assert.equal((await legacy.json() as { shouldSave: boolean }).shouldSave, false);
  assert.equal(legacy.headers.get("X-ContextKit-Credit-Charged"), "0");
  assert.equal(await credits.balance(ownerId), 0.42);
  replacementCallback = Response.json({ shouldSave: true, experience: { title: "Not persisted" } });
  const unsaved = await postEvidence("/api/experience/consider", true);
  assert.equal(unsaved.status, 200);
  assert.equal(unsaved.headers.get("X-ContextKit-Credit-Charged"), "0");
  const missingSaveEvents = (await credits.events(ownerId)).filter(e => e.requestId === unsaved.headers.get("X-Request-Id"));
  assert.deepEqual(missingSaveEvents.map(e => e.amountUsd).sort((a, b) => a - b), [-0.29, 0.29]);
  assert.equal(await credits.balance(ownerId), 0.42);

  replacementCallback = new Response("Unparseable callback: private fixture text", { status: 200 });
  const malformed = await postEvidence("/api/skills/compile", true);
  assert.equal(malformed.status, 502);
  assert.doesNotMatch(await malformed.text(), /private fixture text/);
  assert.equal(malformed.headers.get("X-ContextKit-Credit-Charged"), "0");
  const malformedEvents = (await credits.events(ownerId)).filter(e => e.requestId === malformed.headers.get("X-Request-Id"));
  assert.deepEqual(malformedEvents.map(e => e.amountUsd).sort((a, b) => a - b), [-0.29, 0.29]);
  assert.equal(await credits.balance(ownerId), 0.42);

  answers.push(validDraft);
  const preview = await postEvidence("/api/skills/compile", false);
  assert.equal(preview.status, 200);
  const previewBody = await preview.json() as { shouldSave: boolean; experience: { id?: string } };
  assert.equal(previewBody.shouldSave, true);
  assert.equal(previewBody.experience.id, undefined);
  assert.equal(preview.headers.get("X-ContextKit-Credit-Charged"), "0.290000");
  assert.equal(await credits.balance(ownerId), 0.13);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 2);
});

function memoryNamespace() {
  const values = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const value = values.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      values.set(key, value);
    },
    async delete(key: string) {
      values.delete(key);
    },
    async list(options?: { prefix?: string }) {
      const prefix = options?.prefix ?? "";
      return {
        keys: Array.from(values.keys())
          .filter((key) => key.startsWith(prefix))
          .map((name) => ({ name })),
        list_complete: true,
        cacheStatus: null
      };
    }
  } as unknown as KVNamespace;
}
