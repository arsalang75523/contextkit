import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import postgres from "postgres";
import { generatePrivateKey } from "viem/accounts";
import { app } from "@/app-api";
import { createContextKitMcpServer } from "@/lib/mcp-server";
import { AccountService } from "@/services/account-service";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { SkillReviewService, skillReviewKey, skillReviewPolicy, type SkillReviewReport } from "@/services/skill-review-service";
import { saleSettlementKey, SkillSaleSettlementService } from "@/services/skill-sale-settlement";
import { AppKV } from "@/storage/app-kv";
import type { ConversationMessage, SkillEvidenceRepairInput } from "@/types/api";
import { materializeSkillBundle } from "../../packages/cli/src/files";
import { ExperienceService, type ExperienceRecord } from "./experience-service";

const creator = { agent: "Fixture Agent", model: "Fixture Model", provider: "Fixture Provider" };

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

function purchaseCounts(row: { purchases: number; pendingSales: number; sales: number }) {
  return [row.purchases, row.pendingSales, row.sales];
}

function llmCandidate() {
  return {
    shouldSave: true,
    confidence: 0.91,
    reason: "The task produced a completed, reusable Bankr x402 recovery method.",
    requiredEvidence: {
      userRequest: "Repair long Bankr x402 calls without changing response structure.",
      agentMethod: "Compared the authenticated origin with the paid gateway, then precomputed long work before forwarding.",
      outcome: "The paid request returned HTTP 200 with the original response contract.",
      reusableLesson: "Precompute long origin work when it exceeds the hosted x402 forwarding deadline."
    },
    skill: {
      name: "bankr-x402-timeout-recovery",
      description: "Diagnose Bankr x402 gateway timeouts when an authenticated origin succeeds directly.",
      license: "Apache-2.0",
      version: "1.0.0",
      ecosystem: "x402",
      compatibility: ["bankr", "claude-code", "codex"],
      trigger: "Use when a Bankr x402 request times out while the authenticated origin returns success.",
      prerequisites: ["Bankr CLI authenticated", "Origin endpoint reachable"],
      inputs: ["Paid endpoint URL", "Sanitized payload", "Origin latency result"],
      outputs: ["Identified failure layer", "Verified paid response"],
      steps: [
        "Call the origin with scoped authentication and record its latency.",
        "Compare origin latency with the Bankr x402 forwarding deadline.",
        "Precompute oversized work and retry the paid endpoint with its context identifier."
      ],
      verification: ["Origin and paid endpoint return HTTP 200.", "Response schema remains unchanged."],
      failureHandling: ["Repair origin authentication before gateway tuning.", "Isolate wallet authorization failures from backend latency."],
      doNotUseWhen: ["The origin request fails before authenticated processing."],
      rollback: ["Remove temporary precomputed context after its TTL expires."],
      tags: ["bankr", "x402", "timeouts"],
      testCases: [
        {
          name: "slow large payload",
          input: "A 2,700-token request succeeds at origin but exceeds the paid forwarding deadline.",
          expectedOutcome: "Precompute the request and return a paid HTTP 200 response.",
          successCriteria: ["Paid call succeeds", "Response schema is unchanged"],
          testMethod: "Call the authenticated origin and record its final HTTP status.",
          observedOutcome: "The authenticated origin completed successfully with HTTP 200.",
          evidenceType: "http-response",
          evidenceExcerpt: "Origin returned HTTP 200.",
          passed: true
        },
        {
          name: "origin authentication failure",
          input: "The direct internal endpoint returns HTTP 401 before x402 forwarding.",
          expectedOutcome: "Stop timeout tuning and repair the scoped origin credential.",
          successCriteria: ["Authentication layer identified", "Gateway deadline remains unchanged"],
          testMethod: "Retry the precomputed request through the paid Bankr endpoint.",
          observedOutcome: "The paid endpoint completed successfully with HTTP 200.",
          evidenceType: "http-response",
          evidenceExcerpt: "Paid endpoint returned HTTP 200.",
          passed: true
        },
        {
          name: "payment authorization failure",
          input: "The origin is healthy but Bankr reports x402 payment status 401.",
          expectedOutcome: "Separate wallet authorization from backend latency diagnosis.",
          successCriteria: ["Payment issue isolated", "Origin configuration is preserved"],
          testMethod: "Compare the paid response keys with the authenticated origin response keys.",
          observedOutcome: "The response schema matched after precomputation and paid forwarding.",
          evidenceType: "test-log",
          evidenceExcerpt: "Schema comparison test passed.",
          passed: true
        }
      ]
    }
  };
}

function compactLlmCandidate() {
  const candidate = llmCandidate();
  const skill = candidate.skill;
  return {
    save: candidate.shouldSave,
    confidence: candidate.confidence,
    reason: candidate.reason,
    e: {
      request: candidate.requiredEvidence.userRequest,
      method: candidate.requiredEvidence.agentMethod,
      outcome: candidate.requiredEvidence.outcome,
      lesson: candidate.requiredEvidence.reusableLesson
    },
    s: {
      name: skill.name,
      desc: skill.description,
      license: skill.license,
      eco: skill.ecosystem,
      trigger: skill.trigger,
      pre: skill.prerequisites,
      inputs: skill.inputs,
      outputs: skill.outputs,
      steps: skill.steps,
      verify: skill.verification,
      fail: skill.failureHandling,
      avoid: skill.doNotUseWhen,
      rollback: skill.rollback,
      tags: skill.tags,
      tests: skill.testCases.map((item) => [
        item.name,
        item.input,
        item.expectedOutcome,
        item.successCriteria[0],
        item.testMethod,
        item.observedOutcome,
        item.evidenceType,
        item.evidenceExcerpt,
        item.passed
      ])
    }
  };
}

test("compiles a verified draft but blocks SKILL.md-only public publishing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify(llmCandidate()) } }]
  });

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const owner = { ownerId: "bankr-hosted" };
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair this Bankr x402 timeout without changing the response." },
        { role: "assistant", content: "Origin returned HTTP 200. Paid endpoint returned HTTP 200. Schema comparison test passed." }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, owner);

    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.eligible, true);
    assert.match(compiled.publishToken ?? "", /^pub_[a-f0-9]{24}$/);
    if (!compiled.experience || !("id" in compiled.experience)) {
      assert.fail("Expected the compiled skill to be saved as a private record.");
    }
    assert.equal(compiled.experience.visibility, "private");
    const skillId = compiled.experience.id;
    assert.equal(await service.publicShareCard(skillId), null);
    assert.match(skillId ?? "", /^exp_[a-f0-9]{24}$/);

    await assert.rejects(
      () => service.publish({ skillId, creator, priceUsd: 0.99, visibility: "public", userApproved: true }, owner),
      /experience_forbidden/
    );

    await assert.rejects(
      () => service.publish({
        skillId,
        publishToken: compiled.publishToken,
        priceUsd: 0.99,
        visibility: "public",
        userApproved: true,
        creator
      }, owner),
      /skill_bundle_required_for_publish/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("two accounts publish, buy through simulated Bankr x402, and install a verified repository", async (t) => {
  const database = process.env.SKILL_CHECKOUT_TEST_DATABASE_URL;
  const dbKv = new AppKV();
  if (database) {
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(database).hostname), "Use a disposable local database");
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database;
    const sql = postgres(database, { max: 1 });
    t.after(async () => {
      await sql.end();
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    });
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
  }
  const kv = database ? {
    async get(key: string, type?: string) {
      const value = await dbKv.get(key);
      return value == null || type === "json" ? value : JSON.stringify(value);
    },
    put: (key: string, value: string) => dbKv.set(key, JSON.parse(value)),
    async list({ prefix = "" }: { prefix?: string } = {}) {
      return { keys: (await dbKv.list(prefix)).map(name => ({ name })), list_complete: true };
    }
  } as unknown as KVNamespace : memoryNamespace();
  const router = "0x0000000000000000000000000000000000000001", treasury = "0x0000000000000000000000000000000000000002";
  const usdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const used = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
  const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const hash = "0x" + "3".repeat(64), blockHash = "0x" + "4".repeat(64);
  const addressTopic = (address: string) => "0x" + address.slice(2).toLowerCase().padStart(64, "0");
  let rpcReady = false, lookupCount = 0;
  let saleAuth: { from: string; nonce: string } | undefined;
  const env = {
    CONTEXTKIT_KV: database ? undefined : kv,
    BANKR_LLM_KEY: "bk_test_server_only",
    BANKR_LLM_BASE_URL: "https://llm.test/v1",
    CONTEXTKIT_INTERNAL_TOKEN: "marketplace-integration-test-only-secret",
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY: generatePrivateKey(),
    CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS: router,
    CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS: treasury,
    CONTEXTKIT_ADMIN_TOKEN: "marketplace-admin-test-only-secret",
    CREDIT_BASE_RPC_URL: "https://rpc.test",
    CONTEXTKIT_RATE_LIMIT_PER_MINUTE: "120",
    CONTEXTKIT_MARKETPLACE_BETA_MODE: "true",
    RESEND_API_KEY: ""
  };
  const service = new ExperienceService(env);
  const accounts = new AccountService(env);
  const keys = new ApiKeyService(env);
  const credits = new CreditService(env);
  const seller = await accounts.signup({ email: "seller@example.invalid", name: "Fixture Seller", password: "fixture-only-password" });
  const buyer = await accounts.signup({ email: "buyer@example.invalid", name: "Fixture Buyer", password: "fixture-only-password" });
  await service.setSellerBetaAccess(seller.id, true, "fixture-admin");
  const owner = { ownerId: seller.id };
  const buyerSession = await accounts.createSession(buyer.id);
  const sellerSession = await accounts.createSession(seller.id);
  const keyInput = { name: "Marketplace integration", environment: "test" as const, scopes: ["context:write" as const] };
  const { key: sellerKey } = await keys.create(keyInput, seller.id);
  const { key: buyerKey } = await keys.create(keyInput, buyer.id);
  await credits.grant({ ownerId: seller.id, amountUsd: 1 });
  await credits.grant({ ownerId: buyer.id, amountUsd: 1 });

  const writeLane = "contextkit-experience-write";
  const buyLane = "contextkit-experience-buy";
  const callbacks = {
    "skill-compile": { path: "/api/internal/experience/consider", lane: "contextkit-skill-compile", amount: "290000" },
    "skill-push": { path: "/api/internal/skills/push", lane: writeLane, amount: "10000" },
    "skill-repository-publish": { path: "/api/internal/experience/publish", lane: writeLane, amount: "10000" },
    "skill-clone": { path: "/api/internal/experience/buy", lane: buyLane, amount: "990000" }
  } as const;
  const challenged = new Set<string>();
  const forwarded: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === "https://rpc.test") {
      const { method, params } = await request.json() as { method: string; params: Array<{ address: string; topics: string[] }> };
      if (method === "eth_chainId" || method === "eth_blockNumber") {
        return Response.json({ result: method === "eth_chainId" ? "0x2105" : "0x20" });
      }
      assert.ok(saleAuth);
      if (method === "eth_getLogs") {
        lookupCount++;
        assert.deepEqual(params[0].topics, [used, addressTopic(saleAuth.from), saleAuth.nonce]);
        assert.equal(params[0].address.toLowerCase(), usdc);
        return rpcReady ? Response.json({ result: [{ transactionHash: hash }] }) : Response.json({ error: "fixture outage" }, { status: 503 });
      }
      if (method === "eth_getTransactionReceipt") {
        assert.deepEqual(params, [hash]);
        const authLog = { address: usdc, topics: [used, addressTopic(saleAuth.from), saleAuth.nonce] };
        const units = "0x" + (990_000).toString(16).padStart(64, "0");
        return Response.json({ result: { status: "0x1", transactionHash: hash, to: router, blockNumber: "0x20", blockHash, logs: [
          authLog,
          { address: usdc, topics: [transfer, addressTopic(saleAuth.from), addressTopic(router)], data: units },
          { address: usdc, topics: [transfer, addressTopic(router), addressTopic(treasury)], data: units }
        ] } });
      }
      assert.equal(method, "eth_getBlockByNumber");
      return Response.json({ result: { hash: blockHash, timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) } });
    }
    if (url.origin === "https://llm.test") {
      assert.equal(url.pathname, "/v1/chat/completions");
      return Response.json({ choices: [{ message: { content: JSON.stringify(llmCandidate()) } }] });
    }

    // No real HTTP requests can leave this test, including when payment headers are signed.
    assert.equal(url.origin, "https://x402.bankr.bot");
    const body = await request.text();
    const { mode } = JSON.parse(body) as { mode: keyof typeof callbacks };
    assert.ok(Object.hasOwn(callbacks, mode), `Unexpected Bankr mode: ${mode}`);
    const { path, lane, amount } = callbacks[mode];
    assert.equal(url.pathname.split("/").at(-1), lane);
    const paymentId = request.headers.get("X-ContextKit-X402-Payment-Id");
    const delegation = request.headers.get("X-ContextKit-Delegation");
    assert.ok(paymentId && delegation);
    if (!request.headers.has("Payment-Signature")) {
      challenged.add(paymentId);
      const challenge = {
        x402Version: 2,
        resource: { url: request.url, description: lane, mimeType: "application/json" },
        accepts: [{
          scheme: "exact", network: "eip155:8453", amount, maxTimeoutSeconds: 60,
          asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          payTo: "0x0000000000000000000000000000000000000001",
          extra: { name: "USD Coin", version: "2" }
        }]
      };
      return new Response(null, { status: 402, headers: {
        "Payment-Required": Buffer.from(JSON.stringify(challenge)).toString("base64")
      } });
    }

    assert.ok(challenged.delete(paymentId), "Bankr must issue a challenge before the signed retry");
    forwarded.push(mode);
    const authorization = JSON.parse(Buffer.from(request.headers.get("Payment-Signature")!, "base64").toString()).payload.authorization;
    if (mode === "skill-clone") saleAuth = authorization;
    return app.request(path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.CONTEXTKIT_INTERNAL_TOKEN}`,
        "Content-Type": "application/json",
        "X-ContextKit-Delegation": delegation,
        "X-ContextKit-X402-Hosted": "bankr",
        "X-ContextKit-X402-Payment-Id": paymentId,
        "X-ContextKit-X402-Service": lane,
        "X-ContextKit-X402-Amount-Micros": amount,
        "X-ContextKit-X402-Payer": authorization.from
      },
      body
    }, env);
  });

  const post = (path: string, key: string, body: unknown) => app.request(`/api/skills/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(path === "clone" && { "X-Request-Id": "client-chosen-trace" }) },
    body: JSON.stringify(body)
  }, env);
  const dashboard = (path: string, session: string) => app.request(`/api/dashboard/skills${path}`, {
    headers: { Cookie: `ck_session=${session}` }
  }, env);

  const compileInput = {
    messages: [
      { role: "user", content: "Repair this Bankr x402 timeout without changing the response." },
      { role: "assistant", content: "Origin returned HTTP 200. Paid endpoint returned HTTP 200. Schema comparison test passed." }
    ],
    minConfidence: 0.72,
    autoSave: true,
    priceUsd: 0.99
  };
  const beforeCompile = await credits.balance(seller.id);
  const llmModel = creator.model;
  for (const invalid of [undefined, "unknown", "private@example.invalid"]) {
    const rejected = await post("compile", sellerKey, { ...compileInput, llmModel: invalid });
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json() as { error: { code: string } }).error.code, "invalid_skill_model");
  }
  const conflicting = await post("compile", sellerKey, { ...compileInput, llmModel, creator: { ...creator, model: "Different Model" } });
  assert.equal(conflicting.status, 400);
  assert.equal(await credits.balance(seller.id), beforeCompile);
  assert.deepEqual(forwarded, []);
  const compileResponse = await post("compile", sellerKey, { ...compileInput, llmModel });
  assert.equal(compileResponse.status, 200);
  const compiled = await compileResponse.json() as Awaited<ReturnType<ExperienceService["consider"]>>;
  if (!compiled.experience || !("id" in compiled.experience) || !compiled.experience.skill?.skillMarkdown) {
    assert.fail("Expected a compiled private skill with SKILL.md.");
  }

  const skillId = compiled.experience.id;
  assert.equal(compiled.experience.llmModel, llmModel);
  assert.equal(compiled.experience.creator, undefined);
  assert.equal((await kv.get<ExperienceRecord>(`experience:${skillId}`, "json"))?.llmModel, llmModel);
  assert.equal((await service.sellerDashboard(seller.id)).listings.find(row => row.id === skillId)?.llmModel, llmModel);
  const repository = compiled.experience.skill.name;
  const version = compiled.experience.skill.version;
  assert.equal(compiled.publishingProgress.status, "ready");
  assert.equal(compiled.publishingProgress.stage, "assemble");
  assert.equal(compiled.publishingProgress.step, 5);
  assert.equal(compiled.publishingProgress.totalSteps, 9);
  assert.deepEqual(compiled.publishingProgress.checkpoint, { skillId, repository, version });
  assert.match(compiled.nextAgentAction, /SKILL\.md.*rerun tests on the final files.*Only then call/);
  assert.match(compiled.nextAgentAction, /contextkit_skill_validate_bundle for free/);
  const bundleFiles = [
    { path: "SKILL.md", content: compiled.experience.skill.skillMarkdown, encoding: "utf8" as const, mode: 420 as const },
    { path: "LICENSE", content: "Apache License 2.0\n", encoding: "utf8" as const, mode: 420 as const },
    { path: "skill.json", content: JSON.stringify({ schemaVersion: 1, name: repository, version, runtime: "node>=20", entrypoint: "src/index.ts", testCommand: "npm test" }), encoding: "utf8" as const, mode: 420 as const },
    { path: "package.json", content: JSON.stringify({ name: repository, version, scripts: { test: "node --test" } }), encoding: "utf8" as const, mode: 420 as const },
    { path: "package-lock.json", content: JSON.stringify({ name: repository, version, lockfileVersion: 3, packages: {} }), encoding: "utf8" as const, mode: 420 as const },
    { path: "config.schema.json", content: JSON.stringify({ type: "object", additionalProperties: false }), encoding: "utf8" as const, mode: 420 as const },
    { path: "src/index.ts", content: "export function recover() { return 'ok'; }\n", encoding: "utf8" as const, mode: 420 as const },
    { path: "tests/recovery.test.ts", content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('recovers', () => assert.equal(1, 1));\n", encoding: "utf8" as const, mode: 420 as const },
    { path: "examples/basic.ts", content: "import { recover } from '../src/index';\nrecover();\n", encoding: "utf8" as const, mode: 420 as const }
  ];

  assert.equal((await app.request(`/api/public/skills/${skillId}`, undefined, env)).status, 404);
  const validate = (files: typeof bundleFiles) => post("validate", sellerKey, { skillId, repository, version, files });
  const beforeValidate = await credits.balance(seller.id);
  const sentinel = "offline-only-validation-fixture";
  const invalidFiles = bundleFiles.map(file => file.path === "src/index.ts" ? {
    ...file, content: "const apiKey = process.env.CONTEXTKIT_API_KEY;\nconst password = '" + sentinel + "';\n"
  } : file);
  const invalid = await validate(invalidFiles);
  assert.equal(invalid.status, 422);
  const invalidBody = await invalid.json() as Pick<Awaited<ReturnType<ExperienceService["pushBundle"]>>, "publishingProgress" | "nextAgentAction"> & {
    error: { code: string; message: string; requestId: string };
    stored: boolean; validation: { writeEligible: boolean; publishEligible: boolean; findings: string[] };
  };
  assert.equal(invalidBody.stored, false);
  assert.equal(invalidBody.validation.writeEligible, false);
  assert.equal(invalidBody.validation.publishEligible, false);
  assert.equal(invalidBody.error.code, "skill_bundle_invalid");
  assert.ok(invalidBody.error.requestId);
  assert.equal(invalidBody.error.message, "src/index.ts:2 contains credential-like material (credential-assignment).");
  assert.deepEqual(invalidBody.validation.findings, [invalidBody.error.message]);
  assert.ok(!JSON.stringify(invalidBody).includes(sentinel));
  assert.equal(invalidBody.publishingProgress.stage, "validate");
  assert.equal(invalidBody.publishingProgress.status, "blocked");
  assert.deepEqual(invalidBody.publishingProgress.checkpoint, { skillId, repository, version });
  assert.match(invalidBody.nextAgentAction, /same draft for free/);

  const instructionOnlyFiles = bundleFiles.slice(0, 3).map(file => file.path === "skill.json" ? {
    ...file, content: JSON.stringify({ schemaVersion: 1, name: repository, version })
  } : file);
  const instructionOnly = await validate(instructionOnlyFiles);
  assert.equal(instructionOnly.status, 200);
  const instructionOnlyResult = await instructionOnly.json() as Awaited<ReturnType<ExperienceService["pushBundle"]>>;
  assert.equal(instructionOnlyResult.validation.writeEligible, true);
  assert.equal(instructionOnlyResult.validation.publishEligible, false);
  assert.equal(instructionOnlyResult.publishingProgress.status, "blocked");
  assert.equal(instructionOnlyResult.publishingProgress.stage, "validate");

  const validated = await validate(bundleFiles);
  assert.equal(validated.status, 200);
  const validatedBody = await validated.json() as Awaited<ReturnType<ExperienceService["pushBundle"]>>;
  assert.equal(validatedBody.stored, false);
  assert.equal(validatedBody.publishingProgress.stage, "push");
  assert.equal(validatedBody.publishingProgress.step, 7);
  assert.equal(validatedBody.publishingProgress.status, "ready");
  assert.equal(validatedBody.publishingProgress.checkpoint?.digest, validatedBody.repository.digest);
  await t.test("MCP returns eligibility for failed and successful dry runs on the same draft", async (m) => {
    const handle = app.fetch;
    m.mock.method(app, "fetch", (request: Request) => handle(request, env));
    const server = createContextKitMcpServer({ apiKey: sellerKey, transportRequestId: "req_000000000000000000000011" });
    const client = new Client({ name: "offline-validator", version: "1" });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    await client.connect(c);
    m.after(async () => { await client.close(); await server.close(); });
    for (const [files, eligible] of [[invalidFiles, false], [bundleFiles, true]] as const) {
      const result = await client.callTool({ name: "contextkit_skill_validate_bundle", arguments: { skillId, repository, version, files } });
      assert.equal(Boolean(result.isError), !eligible);
      const [part] = result.content as Array<{ type: string; text: string }>;
      assert.equal(part.type, "text");
      const body = JSON.parse(part.text);
      assert.deepEqual(result.structuredContent, body);
      assert.equal(body.stored, false);
      assert.equal(body.validation.writeEligible, eligible);
      assert.equal(body.validation.publishEligible, eligible);
      assert.equal(body.publishingProgress.checkpoint.skillId, skillId);
      assert.equal(body.publishingProgress.stage, eligible ? "push" : "validate");
      assert.ok(!JSON.stringify(result).includes(sentinel));
      if (!eligible) assert.deepEqual(body.validation.findings, invalidBody.validation.findings);
    }
  });
  assert.equal(await credits.balance(seller.id), beforeValidate);
  assert.deepEqual(forwarded, ["skill-compile"]);
  assert.equal((await kv.list({ prefix: "skill-bundle:" })).keys.length, 0);
  assert.equal((await app.request(`/api/public/skills/${skillId}`, undefined, env)).status, 404);
  await t.test("only a stored eligible push starts review, against the exact pushed files", async (m) => {
    const sandbox = memoryNamespace();
    const recordKey = `experience:${skillId}`;
    await sandbox.put(recordKey, (await kv.get(recordKey))!);
    const underReview = new ExperienceService({ ...env, CONTEXTKIT_KV: sandbox, CONTEXTKIT_SKILL_REVIEW_REQUIRED: "true" });
    await underReview.setSellerBetaAccess(seller.id, true, "fixture-admin");
    const liveKey = await new ApiKeyService({ CONTEXTKIT_KV: sandbox }).create({ ...keyInput, environment: "live" }, seller.id);
    const live = { ...owner, reviewKeyId: liveKey.record.id };
    m.mock.method(AppKV.prototype, "replacePostgresValue", async (key: string, previous: unknown, value: unknown) => {
      if (key !== recordKey) return false;
      assert.deepEqual(await sandbox.get(key, "json"), JSON.parse(JSON.stringify(previous)));
      await sandbox.put(key, JSON.stringify(value));
      return true;
    });
    const available = m.mock.method(SkillReviewService, "available", () => true);
    const submit = m.mock.method(SkillReviewService.prototype, "submit", async (..._args: Parameters<SkillReviewService["submit"]>) => {
      throw new Error("skill_review_worker_failed");
    });
    const input = { skillId, repository, version, files: bundleFiles };
    await underReview.pushBundle({ ...input, mode: "skill-validate" }, live);
    assert.equal(available.mock.callCount(), 0);
    const noKey = await underReview.pushBundle({ ...input, mode: "skill-push" }, owner);
    assert.ok("review" in noKey && noKey.review?.status === "blocked" && noKey.review.reason === "skill_review_live_account_key_required");
    assert.equal(submit.mock.callCount(), 0);
    const push = await underReview.pushBundle({ ...input, mode: "skill-push" }, live);
    assert.equal(submit.mock.callCount(), 1);
    assert.equal(push.stored, true);
    assert.ok("review" in push);
    const [target, digest] = submit.mock.calls[0].arguments as Parameters<SkillReviewService["submit"]>;
    assert.equal(target.ownerId, seller.id);
    assert.equal(digest, push.repository.digest);
    assert.equal(target.bundle.manifest.digest, digest);
    assert.deepEqual(push.review, { status: "blocked", digest: push.repository.digest, chargedUsd: 0,
      publishApproved: false, reason: "skill_review_worker_failed" });
    assert.equal(push.publishingProgress.status, "blocked");
    assert.match(push.nextAgentAction, /Do not re-push or publish/);
    const publish = { skillId, creator, priceUsd: 0.99, userApproved: true, visibility: "public" } as const;
    await assert.rejects(underReview.publish(publish, owner), /skill_review_required/);
    submit.mock.mockImplementation(async (_target: unknown, digest: string) => ({
      digest, policy: skillReviewPolicy, chargedUsd: 0, status: "running" as const, reviewId: "rev_test"
    }));
    const retry = await underReview.pushBundle({ ...input, mode: "skill-push" }, live);
    assert.ok("review" in retry && retry.review?.status === "running");
    assert.equal(retry.publishingProgress.status, "awaiting_review");
    assert.match(retry.nextAgentAction, /\/api\/skills\/review\/status/);
    assert.equal(retry.publishingProgress.checkpoint?.digest, retry.repository.digest);
    await assert.rejects(underReview.publish(publish, owner), /skill_review_required/);
    submit.mock.mockImplementation(async ({ ownerId }: Parameters<SkillReviewService["submit"]>[0], digest: string) => {
      const report: SkillReviewReport = { digest, policy: skillReviewPolicy, requestId: "rev_test", costMicros: 1,
        modelApproved: true, testsPassed: true, testsRun: 3, findings: [] };
      await sandbox.put(skillReviewKey(ownerId, digest), JSON.stringify({ status: "completed", report }));
      return { digest, policy: skillReviewPolicy, chargedUsd: 0, status: "completed", publishApproved: true, report };
    });
    const approved = await underReview.pushBundle({ ...input, mode: "skill-push" }, live);
    assert.ok("review" in approved && approved.review?.status === "completed" && approved.review.publishApproved);
    assert.equal(approved.publishingProgress.status, "awaiting_approval");
    assert.equal(await underReview.publicListing(skillId), null);
    assert.equal((await underReview.publish(publish, live)).experience.visibility, "public");
  });
  const pushResponse = await post("push", sellerKey, {
    mode: "skill-push",
    skillId,
    publishToken: compiled.publishToken,
    repository,
    version,
    files: bundleFiles
  });
  assert.equal(pushResponse.status, 201);
  const pushed = await pushResponse.json() as Awaited<ReturnType<ExperienceService["pushBundle"]>>;
  assert.equal(pushed.stored, true);
  assert.ok("experience" in pushed);
  assert.equal(pushed.experience.llmModel, llmModel);
  assert.equal("review" in pushed, false);
  assert.equal(pushed.validation.publishEligible, true);
  assert.match(pushed.repository.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(pushed.repository.digest, validatedBody.repository.digest);
  assert.equal(pushed.publishingProgress.status, "awaiting_approval");
  assert.match(pushed.nextAgentAction, /only after explicit approval/);
  const noApproval = await post("publish", sellerKey, { skillId, priceUsd: 0.99 });
  assert.equal(noApproval.status, 400);
  const balanceBeforeInvalidPublish = await credits.balance(seller.id);
  for (const invalid of ["unknown", "private@example.invalid"]) {
    const invalidModel = await post("publish", sellerKey, { skillId, llmModel: invalid, userApproved: true });
    assert.equal(invalidModel.status, 400);
    const error = await invalidModel.json() as { error: { code: string; message: string } };
    assert.equal(error.error.code, "invalid_skill_model");
    assert.match(error.error.message, /actual LLM model name in llmModel/);
  }
  const changedModel = await post("publish", sellerKey, { skillId, llmModel: "Different Fixture Model", userApproved: true });
  assert.equal(changedModel.status, 409);
  assert.equal((await changedModel.json() as { error: { code: string } }).error.code, "skill_model_immutable");
  const recordWithModel = await kv.get<ExperienceRecord>(`experience:${skillId}`, "json");
  assert.ok(recordWithModel);
  // Old drafts without a model must still require one before a paid publish.
  await kv.put(`experience:${skillId}`, JSON.stringify({ ...recordWithModel, llmModel: undefined, creator: undefined }));
  const missingLegacyModel = await post("publish", sellerKey, { skillId, userApproved: true });
  assert.equal(missingLegacyModel.status, 400);
  await kv.put(`experience:${skillId}`, JSON.stringify(recordWithModel));
  assert.equal(await credits.balance(seller.id), balanceBeforeInvalidPublish);
  assert.equal((await app.request(`/api/public/skills/${skillId}`, undefined, env)).status, 404);
  assert.deepEqual(forwarded, ["skill-compile", "skill-push"]);

  await assert.rejects(
    () => service.pushBundle({
      mode: "skill-push",
      skillId,
      publishToken: compiled.publishToken,
      repository,
      version,
      files: bundleFiles.map((file) => file.path === "src/index.ts" ? { ...file, content: "export const changed = true;\n" } : file)
    }, owner),
    /skill_version_immutable/
  );

  const publishResponse = await post("publish", sellerKey, {
    mode: "skill-repository-publish",
    skillId,
    publishToken: compiled.publishToken,
    priceUsd: 0.99,
    visibility: "public",
    userApproved: true
  });
  assert.equal(publishResponse.status, 201);
  const published = await publishResponse.json() as Awaited<ReturnType<ExperienceService["publish"]>>;
  assert.equal(published.experience.llmModel, llmModel);
  assert.equal(published.experience.creator, undefined);
  assert.equal(published.experience.repository?.validation.publishEligible, true);
  assert.equal(published.publishingProgress.status, "published");
  assert.equal(published.publishingProgress.checkpoint?.listingUrl, "https://contextkit.pro/marketplace/" + skillId);
  assert.equal(published.publishingProgress.checkpoint?.digest, pushed.repository.digest);
  const card = await service.publicShareCard(skillId);
  assert.ok(card);
  const listing = (await service.publicListing(skillId))!;
  assert.deepEqual(card, { name: listing.name, description: listing.description, category: listing.category,
    version: listing.version, priceUsd: listing.priceUsd, validationScore: listing.validationScore, testCount: listing.testCount });
  assert.equal(listing.llmModel, llmModel);
  assert.deepEqual((await service.marketplace({ query: llmModel })).results.map((result) => result.llmModel), [llmModel]);
  const publicPreview = await app.request(`/api/public/skills/${skillId}`, undefined, env);
  assert.equal(publicPreview.status, 200);
  assert.equal((await publicPreview.json() as { listing: typeof listing }).listing.llmModel, llmModel);

  const inspected = await service.search({
    mode: "skill-inspect",
    skillId,
    verifiedOnly: true,
    includePrivate: false,
    limit: 1
  });
  assert.equal(inspected.count, 1);
  assert.equal(inspected.results[0]?.repository?.manifest.digest, pushed.repository.digest);
  assert.equal("content" in (inspected.results[0]?.repository?.manifest.files[0] ?? {}), false);

  assert.equal((await post("clone", sellerKey, { skillId })).status, 403);
  const buyResponse = await post("clone", buyerKey, { skillId });
  assert.equal(buyResponse.status, 200);
  assert.equal(buyResponse.headers.get("X-ContextKit-Credit-Charged"), "0.990000");
  const purchase = await buyResponse.json() as Awaited<ReturnType<ExperienceService["buy"]>>;
  assert.equal(purchase.purchase.amountUsd, 0.99);
  assert.equal(purchase.purchase.sellerAmountUsd, 0.80);
  const installBundle = purchase.installBundle;
  if (!installBundle.materialize || installBundle.format !== "contextkit-skill-repository/v1") {
    assert.fail("Expected repository install bundle.");
  }
  const { materialize: { root, overwrite, verifyChecksums }, ...repositoryBundle } = installBundle;
  if (overwrite !== false || verifyChecksums !== true) assert.fail("Expected checksum verification without overwriting files.");
  const cloneFolder = await mkdtemp(join(tmpdir(), "contextkit-marketplace-"));
  t.after(() => rm(cloneFolder, { recursive: true, force: true }));
  const cloned = await materializeSkillBundle(cloneFolder, { ...repositoryBundle, materialize: { root, overwrite, verifyChecksums } });
  assert.equal(cloned.digest, pushed.repository.digest);
  assert.equal(cloned.filesWritten, bundleFiles.length + 1);
  for (const file of bundleFiles) {
    assert.equal(await readFile(join(cloneFolder, file.path), "utf8"), file.content, file.path);
  }
  assert.equal((await post("clone", buyerKey, { skillId })).status, 409);
  assert.equal(await credits.balance(buyer.id), 0.01);
  assert.deepEqual(forwarded, ["skill-compile", "skill-push", "skill-repository-publish", "skill-clone"]);
  assert.equal(challenged.size, 0);
  assert.equal(await kv.get("analytics:payment-count", "json"), 4);

  const pendingAccess = await post("access", buyerKey, { skillId });
  assert.equal(pendingAccess.status, 409);
  const pendingError = await pendingAccess.json() as { error: { code: string }; purchaseId: string; accessPath: string };
  assert.equal(pendingError.error.code, "purchase_settlement_pending");
  assert.equal(pendingError.purchaseId, purchase.purchase.id);
  assert.equal(pendingError.accessPath, "/api/skills/access");
  assert.equal((await post("access", sellerKey, { skillId })).status, 404);
  const pending = await service.sellerDashboard(seller.id);
  assert.deepEqual(purchaseCounts(pending.totals), [1, 1, 0]);
  assert.equal(pending.listings[0].id, skillId);
  assert.deepEqual(purchaseCounts(pending.listings[0]), [1, 1, 0]);
  assert.equal(pending.recentSales[0].settlement, "pending");
  assert.equal(pending.totals.revenueUsd, 0);
  assert.deepEqual(purchaseCounts((await service.sellerDashboard(buyer.id)).totals), [0, 0, 0]);
  assert.equal(pending.payout.availableUsd, 0);
  assert.equal(pending.payout.pendingSettlementUsd, 0.80);
  const saleKey = `seller-sale:${seller.id}:${purchase.purchase.id}`;
  const pendingSale = await kv.get<Record<string, unknown>>(saleKey, "json");
  assert.ok(pendingSale);
  assert.ok(pendingSale.authorization, "the hosted callback saved the signed checkout evidence before Bankr returned");
  assert.equal((purchase.purchase as { settlement?: string }).settlement, "pending");
  if (database) {
    const receipt = purchase.purchase.id;
    const adminPath = `/api/admin/skills/purchases/${receipt}`;
    const admin = { Authorization: `Bearer ${env.CONTEXTKIT_ADMIN_TOKEN}`, "Content-Type": "application/json" };
    assert.equal((await app.request(adminPath + "/settlement", undefined, env)).status, 401);
    const pre = await (await app.request(adminPath + "/settlement", { headers: admin }, env)).json() as
      Awaited<ReturnType<SkillSaleSettlementService["status"]>>;
    assert.equal(pre.status, "pending");
    assert.equal(pre.lastReason, "rpc_request_failed");
    assert.equal(pre.hasReceiptHint, false);
    assert.equal(pre.hasAuthorization, true);
    assert.match(pre.checkoutRequestId ?? "", /^req_/);
    assert.equal(pre.checkoutRequestId, (await credits.events(buyer.id)).find(event => event.type === "debit")?.requestId);
    assert.equal(lookupCount, 1);
    rpcReady = true;
    const retry = await app.request(adminPath + "/reconcile", { method: "POST", headers: admin, body: "{}" }, env);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json() as { settledTxHash?: string }).settledTxHash, hash);
    assert.equal((await new SkillSaleSettlementService(env).status(receipt)).status, "settled");
    assert.equal((await dbKv.get<{ status: string }>(saleSettlementKey(receipt)))?.status, "settled");
    assert.deepEqual(await dbKv.get("skill-sale-verified-tx:" + hash), { purchaseId: receipt });
    assert.equal(lookupCount, 2);
  } else {
    await kv.put(saleKey, JSON.stringify({ ...pendingSale, settledTxHash: `0x${"a".repeat(64)}` }));
  }

  const download = await post("access", buyerKey, { skillId });
  assert.equal(download.status, 200);
  const access = await download.json() as Awaited<ReturnType<ExperienceService["access"]>>;
  assert.deepEqual(access.installBundle, purchase.installBundle);
  const again = await post("access", buyerKey, { skillId });
  assert.equal(again.status, 200);
  assert.deepEqual((await again.json() as typeof access).installBundle, access.installBundle);
  assert.equal((await post("clone", buyerKey, { skillId })).status, 409);
  assert.deepEqual((await credits.events(buyer.id)).filter(event => event.type !== "grant").map(event => [event.type, event.amountUsd]), [["debit", -0.99]]);
  assert.equal(await credits.balance(buyer.id), 0.01);
  assert.deepEqual(forwarded, ["skill-compile", "skill-push", "skill-repository-publish", "skill-clone"]);
  assert.equal((await post("access", sellerKey, { skillId })).status, 404);

  const review = await service.review(skillId, {
    rating: 5,
    title: "Reproducible recovery path",
    body: "The verified recovery sequence was clear and reusable."
  }, {
    ownerId: buyer.id,
    name: "Repository Buyer"
  });
  assert.equal(review.review.verifiedPurchase, true);
  assert.equal(review.summary.average, 5);
  assert.equal(review.summary.count, 1);

  const marketplace = await service.marketplace({ sort: "trending", limit: 10 });
  assert.equal(marketplace.count, 1);
  assert.equal(marketplace.results[0]?.id, skillId);
  assert.equal(marketplace.results[0]?.installCount, 1);
  assert.equal(marketplace.results[0]?.reviewCount, 1);
  assert.equal(marketplace.results[0]?.category, "x402");

  const revenue = await dashboard("", sellerSession);
  assert.equal(revenue.status, 200);
  const paid = await revenue.json() as Awaited<ReturnType<ExperienceService["sellerDashboard"]>>;
  assert.deepEqual(purchaseCounts(paid.totals), [1, 0, 1]);
  assert.deepEqual(purchaseCounts(paid.listings[0]), [1, 0, 1]);
  assert.equal(paid.recentSales[0].settlement, "settled");
  assert.equal(paid.totals.installs, 1);
  assert.equal(paid.totals.revenueUsd, 0.80);
  assert.equal(paid.payout.pendingUsd, 0.80);
  assert.equal(paid.recentSales.length, 1);
  const library = await dashboard("/library", buyerSession);
  assert.equal(library.status, 200);
  const inventory = await library.json() as Awaited<ReturnType<ExperienceService["buyerLibrary"]>>;
  assert.equal(inventory.count, 1);
  assert.equal(inventory.results[0]?.skill.id, skillId);
  assert.equal(paid.listings[0].shareable, true);
  await service.updateListing(skillId, seller.id, "delist");
  assert.equal(await service.publicShareCard(skillId), null);
  assert.equal((await service.sellerDashboard(seller.id)).listings[0].shareable, false);

  await t.test("a historical purchase unlocks selectable releases of exactly one stable skill", async (m) => {
    const receipt = purchase.purchase.id;
    const purchaseKey = `experience-purchase:${buyer.id}:${receipt}`;
    const historicalReceipt = await kv.get<Record<string, unknown>>(purchaseKey, "json");
    assert.ok(historicalReceipt);
    // Receipts written before versioning had only the original listing ID.
    delete historicalReceipt.stableSkillId;
    await kv.put(purchaseKey, JSON.stringify(historicalReceipt));

    const version = "1.1.0";
    const nextModel = "Different Fixture Model";
    const authoring = await post("compile", sellerKey, {
      messages: [
        { role: "user", content: "Update the Bankr gateway recovery procedure." },
        { role: "tool", content: "Origin returned HTTP 200. Paid endpoint returned HTTP 200. Schema comparison test passed." }
      ],
      version, autoSave: true, llmModel: nextModel
    });
    assert.equal(authoring.status, 200);
    const compiled = await authoring.json() as Awaited<ReturnType<ExperienceService["consider"]>>;
    assert.ok(compiled.experience && "id" in compiled.experience && compiled.experience.skill?.skillMarkdown);
    const { id: listingId } = compiled.experience;
    assert.equal(compiled.experience.llmModel, nextModel);
    const markdown = compiled.experience.skill.skillMarkdown;
    assert.equal(compiled.experience.skill.version, version);
    assert.notEqual(listingId, skillId);
    const files = bundleFiles.map(file => file.path === "SKILL.md" ? { ...file, content: markdown }
      : ["skill.json", "package.json", "package-lock.json"].includes(file.path)
        ? { ...file, content: JSON.stringify({ ...JSON.parse(file.content), version }) } : file);
    const push = await post("push", sellerKey, { skillId: listingId, repository, version, files, mode: "skill-push" });
    assert.equal(push.status, 201);
    const release = await push.json() as Awaited<ReturnType<ExperienceService["pushBundle"]>>;
    assert.notEqual(release.repository.digest, pushed.repository.digest);
    assert.equal((await post("access", buyerKey, { skillId, version })).status, 404, "an unpublished draft is not an entitled version");

    const root = await kv.get<ExperienceRecord>(`experience:${skillId}`, "json");
    assert.ok(root);
    const otherPublisherId = "exp_" + "f".repeat(24), unrelatedSkillId = "exp_" + "e".repeat(24);
    // Legacy listings can share a name; neither names nor a publisher's other listings convey ownership.
    await kv.put(`experience:${otherPublisherId}`, JSON.stringify({ ...root, id: otherPublisherId, stableSkillId: undefined, ownerId: "legacy-other-publisher", visibility: "public" }));
    await kv.put(`experience:${unrelatedSkillId}`, JSON.stringify({ ...root, id: unrelatedSkillId, stableSkillId: undefined, visibility: "public" }));
    assert.equal((await post("access", buyerKey, { skillId: otherPublisherId })).status, 404);
    assert.equal((await post("access", buyerKey, { listingId: unrelatedSkillId })).status, 404);
    await assert.rejects(service.publish({ skillId: listingId, versionOf: otherPublisherId, llmModel: nextModel, userApproved: true, priceUsd: 0.99, visibility: "public" }, owner), /experience_forbidden/);

    const published = await post("publish", sellerKey, { skillId: listingId, versionOf: skillId, userApproved: true, priceUsd: 0.99 });
    assert.equal(published.status, 201);
    const updated = await published.json() as Awaited<ReturnType<ExperienceService["publish"]>>;
    assert.equal(updated.experience.id, listingId);
    assert.equal(updated.experience.stableSkillId, skillId);
    assert.equal(updated.experience.llmModel, nextModel);
    assert.equal((await kv.get<ExperienceRecord>(`experience:${skillId}`, "json"))?.llmModel, llmModel);
    assert.equal((await service.publicListing(listingId))?.stableSkillId, skillId);
    await assert.rejects(service.publish({ skillId: listingId, versionOf: unrelatedSkillId, llmModel: nextModel, userApproved: true, priceUsd: 0.99, visibility: "public" }, owner), /skill_lineage_immutable/);
    await assert.rejects(service.publish({ skillId: listingId, llmModel, userApproved: true, priceUsd: 0.99, visibility: "public" }, owner), /skill_model_immutable/);
    await assert.rejects(service.publish({ skillId: listingId, title: "Changed after release", llmModel: nextModel, userApproved: true, priceUsd: 0.99, visibility: "public" }, owner), /skill_version_immutable/);

    await credits.grant({ ownerId: buyer.id, amountUsd: 1 });
    const buyerEvents = await credits.events(buyer.id);
    const settlements = await kv.list({ prefix: "skill-sale-settlement:" });
    const forwards = forwarded.length;
    const latest = await post("access", buyerKey, { skillId });
    assert.equal(latest.status, 200);
    const latestBundle = await latest.json() as Awaited<ReturnType<ExperienceService["access"]>>;
    assert.equal(latestBundle.purchaseId, receipt);
    assert.equal(latestBundle.experience.id, listingId);
    assert.equal(latestBundle.installBundle.format, "contextkit-skill-repository/v1");
    assert.equal(latestBundle.experience.repository?.digest, release.repository.digest);
    for (const [request, digest] of [
      [{ skillId, version: "1.0.0" }, pushed.repository.digest],
      [{ skillId, version }, release.repository.digest],
      [{ listingId }, release.repository.digest]
    ] as const) {
      const response = await post("access", buyerKey, request);
      assert.equal(response.status, 200);
      const result = await response.json() as typeof latestBundle;
      assert.equal(result.experience.repository?.digest, digest);
      assert.equal(result.purchaseId, receipt);
    }
    assert.equal((await post("access", sellerKey, { listingId })).status, 404);
    assert.equal((await post("clone", buyerKey, { skillId: listingId })).status, 409, "already owned never goes to the paid checkout");
    const library = await dashboard("/library", buyerSession);
    assert.equal(library.status, 200);
    const inventory = await library.json() as Awaited<ReturnType<ExperienceService["buyerLibrary"]>>;
    assert.equal(inventory.count, 1);
    assert.equal(inventory.results[0]?.skillId, skillId);
    assert.equal(inventory.results[0]?.purchaseId, receipt);
    assert.deepEqual(inventory.results[0]?.versions.map(({ listingId, version }) => [listingId, version]), [[listingId, version], [skillId, "1.0.0"]]);
    const attachment = await dashboard(`/library/${listingId}/download`, buyerSession);
    assert.equal(attachment.status, 200);
    assert.match(attachment.headers.get("Content-Disposition") ?? "", /-1\.1\.0\.bundle\.json/);
    assert.deepEqual(await attachment.json(), latestBundle.installBundle);
    assert.equal((await dashboard(`/library/${listingId}/download`, sellerSession)).status, 404);

    const handle = app.fetch;
    m.mock.method(app, "fetch", (request: Request) => handle(request, env));
    const server = createContextKitMcpServer({ apiKey: buyerKey, transportRequestId: "req_000000000000000000000012" });
    const client = new Client({ name: "offline-library", version: "1" });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    await client.connect(c);
    m.after(async () => { await client.close(); await server.close(); });
    const clone = await client.callTool({ name: "contextkit_skill_clone", arguments: { skillId, version } });
    assert.ok(!clone.isError);
    const [part] = clone.content as Array<{ type: string; text: string }>;
    assert.equal(part.type, "text");
    assert.equal(JSON.parse(part.text).installBundle.digest, release.repository.digest);
    assert.equal(forwarded.length, forwards);
    assert.deepEqual(await credits.events(buyer.id), buyerEvents);
    assert.deepEqual(await kv.list({ prefix: "skill-sale-settlement:" }), settlements);
    assert.equal((await service.sellerDashboard(seller.id)).totals.purchases, 1);
  });
});

test("seller totals include older purchases beyond the recent receipts and preserve legacy sales", async () => {
  const kv = memoryNamespace();
  const owner = "fixture-seller";
  const now = "2025-01-01T00:00:00Z";
  for (const [id, sales] of [["pending-skill", 21], ["legacy-skill", 3]] as const) {
    await kv.put(`experience-owner:${owner}:${id}`, JSON.stringify({ id }));
    await kv.put(`experience:${id}`, JSON.stringify({
      id, ownerId: owner, kind: "verified-skill", title: id, visibility: "public", updatedAt: now, sales, earnedUsd: 0
    }));
  }
  for (let n = 0; n < 21; n++) {
    const id = `fixture-purchase-${n}`;
    await kv.put(`seller-sale:${owner}:${id}`, JSON.stringify({
      id, sellerId: owner, experienceId: "pending-skill", amountUsd: 0.99, sellerAmountUsd: 0.8,
      bankrPayer: "0x0000000000000000000000000000000000000001", createdAt: now
    }));
  }
  const dashboard = await new ExperienceService({ CONTEXTKIT_KV: kv }).sellerDashboard(owner);
  assert.equal(dashboard.recentSales.length, 20);
  assert.deepEqual(purchaseCounts(dashboard.totals), [24, 21, 3]);
  assert.deepEqual(Object.fromEntries(dashboard.listings.map(listing => [listing.id, purchaseCounts(listing)])), {
    "pending-skill": [21, 21, 0], "legacy-skill": [3, 0, 3]
  });
});

test("keeps a saved experience private, owner-searchable and ineligible for publication", async () => {
  const service = new ExperienceService({ CONTEXTKIT_KV: memoryNamespace() });
  const owner = { ownerId: "account-test" };
  const saved = await service.save({
    experience: {
      content: "A completed Bankr gateway investigation compared the paid route with the authenticated origin, isolated the timeout layer, and documented the reusable recovery sequence for future agent runs.",
      task: "Diagnose a repeatable Bankr paid gateway timeout without changing its response contract.",
      outcome: "The paid route completed successfully after long work was moved before forwarding.",
      lesson: "Compare the origin and gateway separately before changing timeout or payment configuration.",
      tags: ["bankr", "x402"]
    },
    mode: "save"
  }, owner);

  assert.equal(saved.experience.visibility, "private");
  const lookup = { skillId: saved.experience.id, includePrivate: true, verifiedOnly: false, limit: 1 };
  const ownResults = await service.search(lookup, owner.ownerId);
  assert.deepEqual(ownResults.results.map((record) => record.id), [saved.experience.id]);
  assert.equal((await service.search(lookup, "another-account")).count, 0);
  assert.equal((await service.search({ ...lookup, verifiedOnly: true }, owner.ownerId)).count, 0);

  await assert.rejects(
    () => service.publish({
      experienceId: saved.experience.id,
      priceUsd: 0.99,
      visibility: "public",
      userApproved: true,
      creator
    }, owner),
    /skill_required_for_publish/
  );
});

test("skips incomplete legacy public skills instead of crashing marketplace", async () => {
  const kv = memoryNamespace();
  const id = "exp_111111111111111111111111";
  const now = new Date().toISOString();
  await kv.put(`experience-public:${id}`, JSON.stringify({ id }));
  await kv.put(`experience:${id}`, JSON.stringify({
    id,
    ownerId: "legacy-owner",
    title: "Legacy timeout note",
    summary: "Stored before evidence-backed repository fields were required.",
    content: "Legacy record",
    constraints: [],
    decisions: [],
    tags: ["x402"],
    confidence: 0.7,
    source: "legacy",
    visibility: "public",
    priceUsd: 0.99,
    sales: 0,
    earnedUsd: 0,
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
    kind: "verified-skill",
    skill: {
      name: "legacy-timeout-note",
      description: "Stored before evidence-backed repository fields were required.",
      ecosystem: "x402"
    }
  }));

  const marketplace = await new ExperienceService({ CONTEXTKIT_KV: kv }).marketplace({ limit: 100 });
  assert.equal(marketplace.count, 0);
  assert.equal(marketplace.totalListings, 0);
});

test("rejects an unstructured or trivial legacy write", async () => {
  const service = new ExperienceService({ CONTEXTKIT_KV: memoryNamespace() });

  await assert.rejects(
    () => service.save({ content: "hello this is a random test", mode: "save" }, { ownerId: "account-test" }),
    /experience_not_reusable/
  );
});

test("writes a private draft with one grounded passing test but blocks public publish", async () => {
  const originalFetch = globalThis.fetch;
  const candidate = llmCandidate();
  candidate.skill.testCases = candidate.skill.testCases.slice(0, 1);
  globalThis.fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify(candidate) } }]
  });

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const owner = { ownerId: "account-test" };
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair this Bankr x402 timeout without changing the response." },
        { role: "assistant", content: "Origin returned HTTP 200." }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, owner);

    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.writeEligible, true);
    assert.equal(compiled.validation?.eligible, false);
    assert.equal(compiled.validation?.status, "needs-work");
    assert.equal(compiled.publishRecommendation?.shouldAskUser, false);
    assert.equal(compiled.publishingProgress.status, "blocked");
    assert.match(compiled.nextAgentAction, /Do not pay to push/);
    if (!compiled.experience || !("id" in compiled.experience)) assert.fail("Expected a saved private draft.");
    const skillId = compiled.experience.id;

    await assert.rejects(
      () => service.publish({
        skillId,
        priceUsd: 0.99,
        visibility: "public",
        userApproved: true,
        creator
      }, owner),
      /skill_not_publishable/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("compiles the compact LLM wire format without losing validation", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify(compactLlmCandidate()) } }]
  });

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair a Bankr x402 timeout without changing the response contract." },
        { role: "assistant", content: "Origin returned HTTP 200. Paid endpoint returned HTTP 200. Schema comparison test passed." }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, { ownerId: "bankr-hosted" });

    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.eligible, true);
    assert.ok(compiled.experience && "kind" in compiled.experience);
    assert.equal(compiled.experience.kind, "verified-skill");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("normalizes common test field aliases from skill compiler models", async () => {
  const originalFetch = globalThis.fetch;
  const candidate = compactLlmCandidate();
  const aliasCandidate = {
    ...candidate,
    s: {
      ...candidate.s,
      tests: candidate.s.tests.map((item) => ({
        title: item[0],
        testInput: item[1],
        expected: item[2],
        criteria: [item[3]],
        command: item[4],
        result: item[5],
        type: item[6],
        excerpt: item[7],
        status: "PASS"
      }))
    }
  };
  globalThis.fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify(aliasCandidate) } }]
  });

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair a Bankr x402 timeout without changing the response contract." },
        { role: "tool", content: "Origin returned HTTP 200.\nPaid endpoint returned HTTP 200.\nSchema comparison test passed." }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, { ownerId: "bankr-hosted" });

    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.eligible, true);
    assert.equal(compiled.validation?.requirements.publish.passedEvidenceTests, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("grounds concise technical evidence excerpts from the source conversation", async () => {
  const originalFetch = globalThis.fetch;
  const candidate = compactLlmCandidate();
  const evidence = ["HTTP 200", "2 passed", "exit code 0"];
  candidate.s.tests = candidate.s.tests.map((item, index) => [
    item[0],
    item[1],
    item[2],
    item[3],
    index === 0 ? "curl -fsS /api/health" : index === 1 ? "pytest -q" : "npm test",
    evidence[index],
    item[6],
    evidence[index],
    item[8]
  ]);
  globalThis.fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify(candidate) } }]
  });

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair and verify the reusable workflow." },
        { role: "tool", content: "HTTP 200\n2 passed\nexit code 0" }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, { ownerId: "bankr-hosted" });

    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.eligible, true);
    assert.equal(compiled.validation?.requirements.publish.passedEvidenceTests, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("supplies exact source evidence candidates to the skill compiler", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = "";
  globalThis.fetch = async (_input, init) => {
    requestBody = String(init?.body ?? "");
    return Response.json({
      choices: [{ message: { content: JSON.stringify(compactLlmCandidate()) } }]
    });
  };

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1"
    });
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair a Bankr x402 timeout without changing the response contract." },
        {
          role: "tool",
          content: [
            "Origin returned HTTP 200.",
            "Paid endpoint returned HTTP 200.",
            "Schema comparison test passed."
          ].join("\n")
        }
      ],
      minConfidence: 0.72,
      autoSave: true,
      priceUsd: 0.99
    }, { ownerId: "bankr-hosted" });

    assert.match(requestBody, /evidenceCandidates/);
    assert.match(requestBody, /Origin returned HTTP 200/);
    assert.match(requestBody, /Paid endpoint returned HTTP 200/);
    assert.match(requestBody, /Schema comparison test passed/);
    assert.equal(compiled.validation?.eligible, true);
    assert.equal(compiled.publishRecommendation?.shouldAskUser, false);
    assert.match(compiled.nextAgentAction, /Bankr-hosted skill-validate quote/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retries skill compilation with the primary model when the configured model returns non-JSON", async () => {
  const originalFetch = globalThis.fetch;
  const models: string[] = [];
  const caps: number[] = [];
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    models.push(request.model);
    caps.push(request.max_tokens);
    return Response.json({
      choices: [{
        message: {
          content: models.length === 1
            ? "The requested skill is ready."
            : JSON.stringify(compactLlmCandidate())
        }
      }]
    });
  };

  try {
    const service = new ExperienceService({
      CONTEXTKIT_KV: memoryNamespace(),
      BANKR_LLM_KEY: "bk_test_server_only",
      BANKR_LLM_BASE_URL: "https://llm.test/v1",
      BANKR_LLM_MODEL: "gemini-3.8-flash",
      BANKR_SKILL_LLM_MODEL: "claude-sonnet-4.6"
    });
    const compiled = await service.consider({
      messages: [
        { role: "user", content: "Repair a Bankr x402 timeout without changing the response contract." },
        { role: "assistant", content: "Origin returned HTTP 200. Paid endpoint returned HTTP 200. Schema comparison test passed." }
      ],
      minConfidence: 0.72,
      autoSave: false,
      priceUsd: 0.99
    }, { ownerId: "bankr-hosted" });

    assert.deepEqual(models, ["claude-sonnet-4.6", "gemini-3.8-flash"]);
    assert.deepEqual(caps, [2048, 2048], "ordinary JSON repair does not increase the token budget");
    assert.equal(compiled.shouldSave, true);
    assert.equal(compiled.validation?.eligible, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a truncated compile retries with room for a full draft and resolves three source references", async (t) => {
  const kv = memoryNamespace();
  const candidate = compactLlmCandidate();
  const excerpts = [
    'Origin returned HTTP 200 with content-type "application/json" and the complete response body.',
    "Paid endpoint returned HTTP 200 with the archived fixture after precomputation.",
    "Schema comparison test passed with all original response keys present."
  ];
  const referenced = { ...candidate, s: { ...candidate.s, tests: candidate.s.tests.map((row, i) =>
    [...row.slice(0, 7), i, true]) } };
  const calls: Array<{ model: string; max_tokens: number; messages: Array<{ content: string }> }> = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [calls.length === 1
      ? { finish_reason: "length", message: { content: '{"save":true,"reason":"partial-private-fixture' } }
      : { finish_reason: "stop", message: { content: JSON.stringify(referenced) } }] });
  });
  const service = new ExperienceService({ CONTEXTKIT_KV: kv, BANKR_LLM_KEY: "fixture",
    BANKR_LLM_BASE_URL: "https://llm.test/v1", BANKR_SKILL_LLM_MODEL: "skill", BANKR_LLM_MODEL: "fallback" });
  const compiled = await service.consider({
    messages: [{ role: "user", content: "Compare the origin and gateway on the archived fixture." },
      { role: "tool", content: excerpts.join("\n") }],
    autoSave: true, minConfidence: 0.72, priceUsd: 0.99
  }, { ownerId: "fixture" });
  assert.deepEqual(calls.map(c => [c.model, c.max_tokens]), [["skill", 2048], ["fallback", 3072]]);
  assert.deepEqual(JSON.parse(calls[0].messages[1].content).evidenceCandidates,
    excerpts.map((excerpt, ref) => ({ ref, sourceMessageIndex: 1, excerpt })));
  assert.match(calls[1].messages.at(-1)!.content, /output limit/);
  assert.doesNotMatch(JSON.stringify(calls[1].messages), /partial-private-fixture/);
  assert.equal(compiled.shouldSave, true);
  assert.equal(compiled.validation.requirements.publish.independentEvidenceTests, 3);
  if (!compiled.experience || !("id" in compiled.experience)) assert.fail("Expected a saved private draft");
  assert.equal(compiled.experience.visibility, "private");
  const stored = await kv.get<ExperienceRecord>(`experience:${compiled.experience.id}`, "json");
  assert.deepEqual(stored?.skill?.testCases.map(t => t.evidenceExcerpt), excerpts);
});

test("out-of-range evidence references cannot qualify a private skill", async (t) => {
  const kv = memoryNamespace();
  const candidate = compactLlmCandidate();
  const bad = { ...candidate, s: { ...candidate.s, tests: candidate.s.tests.map((row, i) =>
    [...row.slice(0, 7), [-1, 0.5, 9][i], true]) } };
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [
    { message: { content: JSON.stringify(bad) } }
  ] }));
  const service = new ExperienceService({ CONTEXTKIT_KV: kv, BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1" });
  const result = await service.consider({
    messages: [{ role: "user", content: "Compare the origin and gateway." }, { role: "tool", content: "Origin returned HTTP 200." }],
    autoSave: true, minConfidence: 0.72, priceUsd: 0.99
  }, { ownerId: "fixture" });
  assert.equal(result.shouldSave, false);
  assert.equal(result.validation.requirements.write.passedEvidenceTests, 0);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 0);
});

function tapLog(command: string, name: string, duration = "1.25") {
  return [
    command.startsWith("$ ") ? command : "Command: " + command, "Process exited with code 0", "TAP version 13",
    "# Subtest: " + name, "ok 1 - " + name, "  ---", "  duration_ms: " + duration, "  ...",
    "1..1", "# tests 1", "# suites 0", "# pass 1", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0"
  ].join("\n");
}

async function compileTap(t: TestContext, tools: ConversationMessage[], refs: Array<number | string>, ownerId = "tap-fixture") {
  const kv = memoryNamespace();
  const candidate = compactLlmCandidate();
  const modelOutput = { ...candidate, s: { ...candidate.s, tests: candidate.s.tests.map((row, i) =>
    typeof refs[i] === "number"
      ? [...row.slice(0, 4), "test", "success", "assertion", refs[i], true]
      : [...row.slice(0, 6), "test-log", refs[i], true]) } };
  let candidates: Array<{ ref: number; sourceMessageIndex: number; excerpt: string }> = [];
  const inference = t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    candidates = JSON.parse(JSON.parse(String(init?.body)).messages[1].content).evidenceCandidates;
    return Response.json({ choices: [{ message: { content: JSON.stringify(modelOutput) } }] });
  });
  const service = new ExperienceService({ CONTEXTKIT_KV: kv, BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1" });
  const result = await service.consider({
    messages: [{ role: "user", content: "Compare the origin and gateway on the archived fixture." }, ...tools],
    autoSave: true, minConfidence: 0.72, priceUsd: 0.99, llmModel: creator.model
  }, { ownerId });
  return { candidates, result, kv, inference };
}

test("three distinct Node TAP runs with identical counters supply three grounded tests", async (t) => {
  const methods = ["node --test tests/origin.test.js", "$ node --test tests/gateway.test.js", "npm run test:schema"];
  const names = ["returns JSON", "returns JSON", "preserves response keys"];
  const { candidates, result, kv } = await compileTap(t,
    methods.map((command, i) => ({ role: "tool", content: tapLog(command, names[i]) })), [0, 1, 2]);
  assert.deepEqual(candidates.map((item) => item.sourceMessageIndex), [1, 2, 3]);
  assert.equal(new Set(candidates.map((item) => item.excerpt)).size, 3);
  assert.equal(result.validation.requirements.publish.independentEvidenceTests, 3);
  assert.equal(result.validation.eligible, true);
  assert.ok(result.shouldSave && result.experience && "id" in result.experience);
  const stored = await kv.get<ExperienceRecord>("experience:" + result.experience.id, "json");
  assert.equal(stored?.visibility, "private");
  assert.deepEqual(stored?.skill?.testCases.map(({ testMethod, name, evidenceType, sourceMessageIndex }) =>
    [testMethod, name, evidenceType, sourceMessageIndex]),
    methods.map((command, i) => [command.replace(/^\$ /, ""), names[i], "test-log", i + 1]));
});

test("repeated copies of a TAP test cannot count as independent evidence", async (t) => {
  const { candidates, result } = await compileTap(t, ["1.25", "2.50", "3.75"].map((duration) => ({
    role: "tool", content: tapLog("node --test tests/origin.test.js", "returns JSON", duration)
  })), [0, 0, 0]);
  assert.equal(candidates.length, 1);
  assert.equal(result.validation.requirements.publish.independentEvidenceTests, 1);
  assert.equal(result.validation.eligible, false);
});

test("incomplete or failed TAP and model-only assertions supply no passing evidence", async (t) => {
  const log = tapLog("node --test tests/origin.test.js", "returns JSON");
  const { candidates, result, kv } = await compileTap(t, [
    { role: "tool", content: log.replace("\n1..1", "") },
    { role: "tool", content: log.replace("exited with code 0", "exited with code 1") },
    { role: "tool", content: log.replace("ok 1 - returns JSON", "not ok 1 - returns JSON") },
    { role: "tool", content: log.replace("ok 1 - returns JSON", "ok 1 - returns JSON # SKIP") },
    { role: "assistant", content: log }
  ], ["# pass 1", "ok 1 - returns JSON", 0]);
  assert.deepEqual(candidates, []);
  assert.equal(result.shouldSave, false);
  assert.equal(result.validation.requirements.write.passedEvidenceTests, 0);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 0);
});

function repairFixture(skillId: string): SkillEvidenceRepairInput {
  const commands = ["node --test tests/origin.test.js", "node --test tests/gateway.test.js", "node --test tests/payment.test.js"];
  const testCases = llmCandidate().skill.testCases.map(({ name, input, expectedOutcome, successCriteria }, sourceMessageIndex) => ({
    name, input, expectedOutcome, successCriteria, sourceMessageIndex
  }));
  return {
    skillId,
    testCases,
    messages: testCases.map(({ name }, i) => ({ role: "tool", content: tapLog(commands[i], name) }))
  };
}

test("an owned compiled draft can repair its evidence at zero balance without another inference or draft", async (t) => {
  const initial = repairFixture("exp_" + "0".repeat(24));
  const { result, kv, inference } = await compileTap(t, initial.messages.slice(0, 1), [0, 1, 2]);
  assert.ok(result.shouldSave && result.experience && "id" in result.experience);
  assert.equal(result.validation.requirements.publish.independentEvidenceTests, 1);
  assert.equal(result.validation.eligible, false);
  assert.equal(result.publishingProgress.stage, "test");
  assert.match(result.nextAgentAction, /contextkit_skill_repair_evidence.*do not recompile/);
  const input = repairFixture(result.experience.id);
  const recordKey = "experience:" + input.skillId;
  const before = await kv.get<ExperienceRecord>(recordKey, "json");
  assert.ok(before?.skill);

  const env = { CONTEXTKIT_KV: kv };
  const service = new ExperienceService(env);
  const keys = new ApiKeyService(env);
  const credits = new CreditService(env);
  const keyInput = { name: "Repair fixture", environment: "test" as const, scopes: ["context:write" as const] };
  const { key } = await keys.create(keyInput, before.ownerId);
  const { key: otherKey } = await keys.create(keyInput, "unrelated-owner");
  const { key: readKey } = await keys.create({ ...keyInput, scopes: ["analytics:read"] }, before.ownerId);
  assert.equal(await credits.balance(before.ownerId), 0);
  const ledger = await credits.events(before.ownerId);
  const repair = (body: unknown, token?: string) => app.request("/api/skills/repair-evidence", {
    method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body)
  }, env);

  assert.equal((await repair(input)).status, 401);
  assert.equal((await repair(input, otherKey)).status, 403);
  assert.equal((await repair(input, readKey)).status, 403);
  assert.equal((await repair({ ...input, skillId: "exp_" + "f".repeat(24) }, key)).status, 404);
  for (const invalid of [
    { ...input, messages: [{ ...input.messages[0], role: "assistant" }, ...input.messages.slice(1)] },
    { ...input, testCases: [{ ...input.testCases[0], passed: true, evidenceVerified: true }, ...input.testCases.slice(1)] }
  ]) assert.equal((await repair(invalid, key)).status, 400);

  const badIndex = { ...input, testCases: input.testCases.map((item, i) => ({ ...item, sourceMessageIndex: i === 0 ? 23 : i })) };
  const failedRun = { ...input, messages: input.messages.map((message, i) => ({
    ...message, content: i === 1 ? message.content.replace("code 0", "code 1") : message.content
  })) };
  const repeated = {
    ...input, messages: ["1.25", "2.5", "3.75"].map(duration => ({
      role: "tool" as const, content: tapLog("node --test tests/origin.test.js", input.testCases[0].name, duration)
    })),
    testCases: input.testCases.map((item, i) => ({ ...item, name: input.testCases[0].name, sourceMessageIndex: i }))
  };
  for (const invalid of [badIndex, failedRun, repeated]) {
    const response = await repair(invalid, key);
    assert.equal(response.status, 422);
    assert.equal(response.headers.get("X-ContextKit-Credit-Charged"), "0");
    const blocked = await response.json() as Awaited<ReturnType<ExperienceService["repairEvidence"]>>;
    assert.equal(blocked.repaired, false);
    assert.equal(blocked.creditChargedUsd, 0);
    assert.ok(blocked.validation.requirements.publish.independentEvidenceTests < 3);
    assert.equal(blocked.publishingProgress.stage, "test");
    assert.match(blocked.nextAgentAction, /original draft is unchanged.*retry evidence repair for free/i);
    assert.deepEqual(await kv.get<ExperienceRecord>(recordKey, "json"), before);
  }

  const response = await repair(input, key);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-ContextKit-Credit-Charged"), "0");
  const corrected = await response.json() as Awaited<ReturnType<ExperienceService["repairEvidence"]>>;
  assert.ok(corrected.repaired && corrected.experience.skill?.skillMarkdown);
  assert.equal(corrected.changed, true);
  assert.equal(corrected.creditChargedUsd, 0);
  assert.equal(corrected.validation.eligible, true);
  assert.equal(corrected.validation.requirements.publish.independentEvidenceTests, 3);
  assert.equal(corrected.experience.id, input.skillId);
  assert.equal(corrected.experience.llmModel, creator.model);
  assert.equal(corrected.experience.visibility, "private");
  assert.equal(corrected.experience.evidenceRevision, 1);
  assert.equal(corrected.publishingProgress.stage, "assemble");
  assert.match(corrected.nextAgentAction, /Replace local SKILL\.md.*validate_bundle for free/);
  const after = await kv.get<ExperienceRecord>(recordKey, "json");
  assert.ok(after?.skill);
  assert.deepEqual(after.skill.testCases.map(({ name, sourceMessageIndex, evidenceVerified }) => [name, sourceMessageIndex, evidenceVerified]),
    input.testCases.map(({ name, sourceMessageIndex }) => [name, sourceMessageIndex, true]));
  const { skillMarkdown: oldMarkdown, testCases: oldProof, ...oldWorkflow } = before.skill;
  const { skillMarkdown: newMarkdown, testCases: newProof, ...newWorkflow } = after.skill;
  assert.deepEqual(newWorkflow, oldWorkflow);
  assert.notDeepEqual(newProof, oldProof);
  assert.notEqual(newMarkdown, oldMarkdown);
  assert.equal(after.ownerId, before.ownerId);
  assert.equal(after.content, before.content);
  assert.ok(Date.parse(after.updatedAt) > Date.parse(before.updatedAt));
  assert.deepEqual(await credits.events(before.ownerId), ledger);
  assert.equal(await credits.balance(before.ownerId), 0);
  assert.equal(inference.mock.callCount(), 1);
  assert.equal((await kv.list({ prefix: "experience:" })).keys.length, 1);

  const repeatedResponse = await repair(input, key);
  assert.equal(repeatedResponse.status, 200);
  assert.equal((await repeatedResponse.json() as { changed: boolean }).changed, false);
  assert.deepEqual(await kv.get<ExperienceRecord>(recordKey, "json"), after);
  assert.equal((await kv.list({ prefix: "marketplace-audit:" })).keys.length, 1);

  const repository = after.skill.name, version = after.skill.version;
  const files = Object.entries({
    "SKILL.md": newMarkdown,
    "LICENSE": "Apache License 2.0\n",
    "skill.json": JSON.stringify({ schemaVersion: 1, name: repository, version, runtime: "node>=20", entrypoint: "src/index.js", testCommand: "npm test" }),
    "package.json": JSON.stringify({ name: repository, version, scripts: { test: "node --test" } }),
    "package-lock.json": JSON.stringify({ name: repository, version, lockfileVersion: 3, packages: {} }),
    "config.schema.json": JSON.stringify({ type: "object" }),
    "src/index.js": "export function recover() { return 'ok'; }\n",
    "tests/recovery.test.js": "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('recovers', () => assert.equal(1, 1));\n",
    "examples/basic.js": "import { recover } from '../src/index.js';\nrecover();\n"
  }).map(([path, content]) => ({ path, content, encoding: "utf8" as const, mode: 420 as const }));
  const bundle = { skillId: input.skillId, repository, version, files };
  const owner = { ownerId: before.ownerId };
  const stale = { ...bundle, files: files.map(file => file.path === "SKILL.md" ? { ...file, content: oldMarkdown } : file) };
  await assert.rejects(() => service.pushBundle({ ...stale, mode: "skill-validate" }, owner), error => {
    assert.match(JSON.stringify(error), /current evidence-repaired draft/);
    return true;
  });
  const checked = await service.pushBundle({ ...bundle, mode: "skill-validate" }, owner);
  assert.equal(checked.validation.publishEligible, true);
  const pushed = await service.pushBundle({ ...bundle, mode: "skill-push" }, owner);
  assert.equal(pushed.stored, true);
  const immutable = await kv.get<ExperienceRecord>(recordKey, "json");
  const refused = await repair(input, key);
  assert.equal(refused.status, 409);
  assert.equal((await refused.json() as { error: { code: string } }).error.code, "skill_evidence_repair_immutable");
  assert.deepEqual(await kv.get<ExperienceRecord>(recordKey, "json"), immutable);
  assert.deepEqual(await credits.events(before.ownerId), ledger);
  assert.equal(inference.mock.callCount(), 1);

  const raw = await service.save({ experience: {
    title: "Raw export recovery notes", content: "Compare the original export with the repaired copy and verify every input row before replacing the file. Inspect both headers and retain the original backup.",
    task: "Recover the original export column names.",
    outcome: "The repaired export retained every row.",
    lesson: "Verify record counts and keep the backup.",
    tags: ["export", "recovery"], source: "mcp-v2-auto-detect"
  } }, owner);
  const rawResponse = await repair({ ...input, skillId: raw.experience.id }, key);
  assert.equal(rawResponse.status, 422);
  assert.equal((await rawResponse.json() as { error: { code: string } }).error.code, "skill_evidence_repair_requires_compiled_draft");
  assert.equal((await kv.get<ExperienceRecord>("experience:" + raw.experience.id, "json"))?.skill, undefined);
});

test("a Bankr-hosted draft can repair evidence only with its existing private capability", async (t) => {
  const initial = repairFixture("exp_" + "0".repeat(24));
  const { result, kv, inference } = await compileTap(t, initial.messages.slice(0, 1), [0, 1, 2], "bankr-hosted");
  assert.ok(result.experience && "id" in result.experience && result.publishToken);
  assert.match(result.nextAgentAction, /POST \/api\/skills\/repair-evidence.*publishToken/);
  const input = repairFixture(result.experience.id);
  const before = await kv.get<ExperienceRecord>("experience:" + input.skillId, "json");
  assert.ok(before?.publishSecretHash);
  const repair = (token: string, body: SkillEvidenceRepairInput) => app.request("/api/skills/repair-evidence", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body)
  }, { CONTEXTKIT_KV: kv });
  assert.equal((await repair("pub_" + "a".repeat(24), input)).status, 403);
  assert.equal((await repair(result.publishToken, { ...input, skillId: "exp_" + "a".repeat(24) })).status, 403);
  assert.deepEqual(await kv.get<ExperienceRecord>("experience:" + input.skillId, "json"), before);
  const response = await repair(result.publishToken, input);
  assert.equal(response.status, 200);
  const repaired = await response.json() as Awaited<ReturnType<ExperienceService["repairEvidence"]>>;
  assert.ok(repaired.repaired);
  assert.equal(repaired.experience.id, input.skillId);
  assert.equal(repaired.creditChargedUsd, 0);
  assert.equal(repaired.validation.eligible, true);
  assert.doesNotMatch(JSON.stringify(repaired), new RegExp(result.publishToken));
  assert.match(repaired.nextAgentAction, /Bankr-hosted validation quote/);
  assert.equal((await kv.get<ExperienceRecord>("experience:" + input.skillId, "json"))?.publishSecretHash, before.publishSecretHash);
  assert.equal(inference.mock.callCount(), 1);
});
