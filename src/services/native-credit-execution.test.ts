import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";
import { app } from "@/app-api";
import { AppKV } from "@/storage/app-kv";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { ExperienceService, type ExperienceRecord } from "@/services/experience-service";
import { SellerPayoutService } from "@/services/seller-payout-service";
import { renderSkillMarkdown, validateSkill, type VerifiedSkillDraft } from "@/services/skill-validation";
import { createId } from "@/utils/id";
import type { SkillSaleRecord } from "@/services/skill-sale-settlement";
import { nativeX402Chains } from "@/lib/native-x402";
import { endpointPricing } from "@/lib/pricing";
import type { SummarizeResponse } from "@/types/api";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { acpMainnetExecutor } from "@/services/virtuals-acp-executor";

const dbUrl = process.env.NATIVE_PAYMENT_TEST_DATABASE_URL;
const config = { CONTEXTKIT_PAYMENT_PROVIDER: "native", CONTEXTKIT_COMPUTE_PROVIDER: "virtuals", VIRTUALS_API_KEY: "test-only", CONTEXTKIT_NATIVE_PAYOUTS_ENABLED: "true",
  CONTEXTKIT_RATE_LIMIT_PER_MINUTE: "1000", CONTEXTKIT_GLOBAL_RATE_LIMIT_PER_MINUTE: "1000",
  CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM: `0x${"a1".repeat(20)}`, CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM: `0x${"b2".repeat(20)}`,
  CREDIT_BASE_RPC_URL: "https://base.fixture/", CONTEXTKIT_ROBINHOOD_RPC_URL: "https://robinhood.fixture/" };

function skillFixture(name: string): VerifiedSkillDraft {
  const draft: Omit<VerifiedSkillDraft, "skillMarkdown"> = {
    name, description: "Diagnose an API gateway failure and verify a repaired public response contract.", version: "1.0.0", license: "Apache-2.0",
    ecosystem: "software-development", compatibility: ["codex", "claude-code"], trigger: "Use when a gateway response fails but the origin is reachable.",
    prerequisites: ["A test origin and gateway", "A sanitized request"], inputs: ["Origin URL", "Gateway URL"], outputs: ["Verified recovery recipe"],
    steps: ["Call the authenticated origin and capture its response status and keys.", "Compare the gateway status and response with the origin.", "Apply the scoped fix and compare both successful response contracts."],
    verification: ["Both routes return HTTP 200 with the expected keys."], failureHandling: ["Stop and repair origin authentication if it returns HTTP 401."],
    doNotUseWhen: ["The payload contains credentials."], rollback: ["Remove the temporary test configuration."], tags: ["api", "gateway", "testing"],
    testCases: [
      { name: "origin baseline", input: "Authenticated origin with sanitized request.", expectedOutcome: "Origin returns HTTP 200 with expected keys.",
        successCriteria: ["Origin returns HTTP 200"], testMethod: "Called origin and captured response status.", observedOutcome: "Origin returned HTTP 200 with expected keys.",
        evidenceType: "http-response", evidenceExcerpt: "Origin returned HTTP 200 with expected keys.", evidenceVerified: true, sourceMessageIndex: 0, passed: true },
      { name: "gateway recovery", input: "Paid gateway with the same sanitized request.", expectedOutcome: "Gateway returns HTTP 200 after the fix.",
        successCriteria: ["Gateway returns HTTP 200"], testMethod: "Called the repaired gateway and recorded HTTP status.", observedOutcome: "Gateway returned HTTP 200 after recovery.",
        evidenceType: "http-response", evidenceExcerpt: "Gateway returned HTTP 200 after recovery.", evidenceVerified: true, sourceMessageIndex: 1, passed: true },
      { name: "contract comparison", input: "Successful origin and gateway response fields.", expectedOutcome: "Required response keys are unchanged.",
        successCriteria: ["Contract check passes"], testMethod: "Ran the automated response contract comparison.", observedOutcome: "Response contract comparison passed with zero missing fields.",
        evidenceType: "test-log", evidenceExcerpt: "Contract comparison passed with zero missing fields.", evidenceVerified: true, sourceMessageIndex: 2, passed: true }
    ], evidence: { userRequest: "Repair the paid gateway without removing response fields.", agentMethod: "Compared the origin and gateway before applying a scoped fix.",
      outcome: "Both endpoints returned HTTP 200 and contract comparison passed.", reusableLesson: "Separate origin behavior from gateway failures before changing routing." }
  };
  return { ...draft, skillMarkdown: renderSkillMarkdown(draft) };
}

test("paid compact regenerates a blank uploaded result and does not charge for an unusable model response", { skip: !dbUrl }, async t => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname));
  const original = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;
  t.after(() => { if (original === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = original; });
  const env = { ...config, CONTEXTKIT_ACP_REQUIRED: "false", CONTEXTKIT_ACP_MAINNET_ENABLED: "false" };
  const owner = `acct_${randomUUID()}`;
  const contextId = `ctx_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
  const kv = new AppKV();
  await kv.set(`account:${owner}`, { id: owner, name: "Summary fixture" });
  const messages = [{ role: "user", content: "Launch the shuttle on Monday. Confirm the vendor certificate before opening the south depot." }];
  await kv.set(`context:${contextId}`, {
    messages, results: { "summarize:compact": { mode: "compact", compact: "  " } }
  }, 600);
  const credits = new CreditService();
  await credits.grant({ ownerId: owner, amountUsd: 1 });
  const key = await new ApiKeyService().create({ environment: "live", scopes: ["context:write"], name: "Summary fixture" }, owner);
  const post = (body: unknown, idempotencyKey: string = randomUUID()) => app.request("/api/summarize", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.key}`,
      "X-ContextKit-Payment-Mode": "credit", "Idempotency-Key": idempotencyKey }, body: JSON.stringify(body)
  }, env);
  let usable = true;
  const model = t.mock.method(globalThis, "fetch", async (url: unknown) => {
    assert.equal(String(url), "https://compute.virtuals.io/v1/chat/completions");
    const state = usable
      ? { goal: "Launch the shuttle on Monday", nextSteps: ["Confirm the vendor certificate before opening the south depot"] }
      : { goal: "[]" };
    return Response.json({ choices: [{ message: { content: JSON.stringify({ compact: "", state }) } }] });
  });
  const body = { mode: "compact", contextId };
  const idempotencyKey = randomUUID();
  const paid = await post(body, idempotencyKey);
  assert.equal(paid.status, 200, await paid.clone().text());
  const result = await paid.json() as SummarizeResponse;
  assert.equal(result.mode, "compact");
  assert.match(result.compact ?? "", /confirm the vendor certificate|launch the shuttle on monday/i);
  assert.equal(paid.headers.get("X-ContextKit-Credit-Charged"), endpointPricing.summarize.toFixed(6));
  const balance = Number((1 - endpointPricing.summarize).toFixed(6));
  assert.equal(await credits.balance(owner), balance);
  assert.deepEqual(await (await post(body, idempotencyKey)).json(), result);
  assert.equal(model.mock.callCount(), 1);

  usable = false;
  const invalid = await post({ mode: "compact", messages });
  assert.equal(invalid.status, 502, await invalid.clone().text());
  assert.equal(invalid.headers.get("X-ContextKit-Credit-Charged"), "0.000000");
  assert.equal(await credits.balance(owner), balance);
});

test("ACP API cutover only creates new ACP intents, replays old orders, and commits seller earnings without credit debits", { skip: !dbUrl }, async t => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname));
  const original = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;
  t.after(() => { if (original === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = original; });
  const owner = `acct_${randomUUID()}`, seller = `acct_${randomUUID()}`;
  const keys = new ApiKeyService(), credits = new CreditService(), kv = new AppKV();
  const key = await keys.create({ environment: "live", scopes: ["context:write"], name: "ACP buyer" }, owner);
  await credits.grant({ ownerId: owner, amountUsd: 3 });
  const buyer = "0x" + "9c".repeat(20), provider = config.CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM;
  const env = { ...config, CONTEXTKIT_ACP_REQUIRED: "true", CONTEXTKIT_ACP_MAINNET_ENABLED: "true",
    CONTEXTKIT_ACP_MAINNET_PROVIDER: provider, CONTEXTKIT_ACP_MAINNET_BUYER: buyer, CONTEXTKIT_ACP_WORKER_TOKEN: "3a".repeat(32) };
  const post = (path: string, data: unknown, e: typeof config & Partial<typeof env>, headers: Record<string, string> = {}) => app.request(path, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.key}`, ...headers },
    body: JSON.stringify(data)
  }, e);
  const originalId = randomUUID();
  const legacy = await post("/api/skills/search", { query: "fixture" }, config, { "Idempotency-Key": originalId });
  assert.equal(legacy.status, 200, await legacy.clone().text());
  const balance = await credits.balance(owner);
  assert.equal(balance, 2.95);
  const historical = await post("/api/skills/search", { query: "fixture" }, env, { "Idempotency-Key": originalId });
  assert.equal(historical.status, 200);
  assert.deepEqual(await historical.json(), await legacy.json());
  assert.equal((await post("/api/skills/search", { query: "changed" }, env, { "Idempotency-Key": originalId })).status, 409);
  const headers = { "X-ContextKit-ACP-Chain-Id": "4663", "X-ContextKit-ACP-Client-Wallet": buyer };
  for (const path of ["/api/skills/search", "/api/x402/skills/search"]) {
    const res = await post(path, { query: "new fixture" }, env, { ...headers, "X-ContextKit-Payment-Mode": "credit" });
    assert.equal(res.status, 402, await res.clone().text());
    assert.equal(res.headers.get("Payment-Required"), null);
    const reply = await res.json() as { acp: { asset: string; requirement: { intentId: string }; priceMicros: number } };
    assert.equal(reply.acp.asset, "USDG");
    assert.equal(reply.acp.priceMicros, 50_000);
    assert.deepEqual(Object.keys(reply.acp.requirement), ["intentId"]);
  }
  const optIn = { ...env, CONTEXTKIT_ACP_REQUIRED: "false" };
  const optInHeaders = { ...headers, "X-ContextKit-Payment-Mode": "acp" };
  for (const path of ["/api/skills/search", "/api/x402/skills/search"]) {
    const res = await post(path, { query: "opt-in" }, optIn, optInHeaders);
    assert.equal(res.status, 402, await res.clone().text());
    assert.equal(res.headers.get("X-ContextKit-Credit-Charged"), "0");
    assert.equal((await res.json() as { acp: { offering: string } }).acp.offering, "contextkit_search");
    assert.equal((await post(path, { query: "opt-in" }, optIn, { ...optInHeaders, "X-ContextKit-Operation-Token": "old" })).status, 409);
    const sponsored = await post(path, { query: "opt-in" }, optIn, { ...headers, "X-ContextKit-Payment-Mode": "acp-credit" });
    assert.equal(sponsored.status, 503);
    assert.equal(sponsored.headers.get("X-ContextKit-Credit-Charged"), "0");
  }
  assert.equal((await post("/api/skills/search", { query: "fixture" }, optIn, { ...optInHeaders, "Idempotency-Key": originalId })).status, 200);
  assert.equal((await post("/api/skills/search", { query: "fixture" }, { ...env, CONTEXTKIT_ACP_MAINNET_ENABLED: "false" })).status, 503);
  assert.equal(await credits.balance(owner), balance);
  assert.equal((await app.request("/api/virtuals-acp/worker", {}, env)).status, 404);
  const diagnosticPath = "/api/virtuals-acp/worker/diagnose";
  const diagnostic = { ref: { chainId: 8453, jobId: "83492" }, history: { entries: [] } };
  assert.equal((await post(diagnosticPath, diagnostic, env)).status, 404);
  const inspected = await post(diagnosticPath, diagnostic, env, { Authorization: `Bearer ${env.CONTEXTKIT_ACP_WORKER_TOKEN}` });
  assert.equal(inspected.status, 200);
  assert.deepEqual(await inspected.json(), { reason: "history-envelope-shape" });

  const id = createId("exp"), skill = skillFixture(`acp-fixture-${id.slice(4)}`), validation = validateSkill(skill);
  assert.equal(validation.eligible, true);
  const time = new Date().toISOString();
  const listing: ExperienceRecord = { id, ownerId: seller, title: skill.name, summary: skill.description, content: skill.skillMarkdown,
    constraints: [], decisions: [], tags: skill.tags, confidence: 0.95, source: "acp-test", visibility: "public", priceUsd: 0.99,
    sales: 0, earnedUsd: 0, createdAt: time, updatedAt: time, publishedAt: time, kind: "verified-skill", skill, validation };
  await kv.set(`experience:${id}`, listing);
  await kv.set(`experience-owner:${seller}:${id}`, { id });
  const interim = { ...env, CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM: "0x" + "d7".repeat(20) };
  for (const operation of ["skill-buy", "skill-clone"]) {
    const direct = await post("/api/virtuals-acp/intents", {
      operation, chainId: 4663, clientWallet: buyer, body: { skillId: id }
    }, interim);
    const api = await post(`/api/skills/${operation.slice(6)}`, { skillId: id }, interim, headers);
    for (const denied of [direct, api]) {
      assert.equal(denied.status, 503, await denied.clone().text());
      assert.equal(denied.headers.get("X-ContextKit-Credit-Charged"), "0");
      const body = await denied.json() as { error: { code: string }; acp?: unknown };
      assert.equal(body.error.code, "acp_payout_treasury_unavailable");
      assert.equal(body.acp, undefined);
    }
  }
  assert.equal(await credits.balance(owner), balance);
  const prepared = await post("/api/skills/buy", { skillId: id }, env, headers);
  assert.equal(prepared.status, 402, await prepared.clone().text());
  const executor = acpMainnetExecutor(env), service = new ExperienceService(env);
  const input = { id: "aci_" + "d".repeat(48), operation: "skill-buy" as const, body: { skillId: id }, chainId: 4663, client: buyer, provider,
    owner: { id: owner, keyId: key.record.id } };
  const staged = await executor.stage(input);
  assert.equal((await service.buyerLibrary(owner)).count, 0);
  // The receipt verifier has its own RPC fixtures. This witness exercises the atomic DB write.
  const proof = { status: "settled" as const, network: "robinhood" as const, chainId: 4663 as const, asset: nativeX402Chains.robinhood.asset,
    symbol: "USDG" as const, paymentRef: `acp:4663:${acpMainnetContract}:${BigInt("0x" + id.slice(4))}`, grossMicros: 990_000, netMicros: 891_000 };
  await assert.rejects(executor.fulfill(input, staged, { ...proof, netMicros: 799_999 }), /invalid_acp_purchase_payment/);
  assert.equal((await service.buyerLibrary(owner)).count, 0);
  await executor.fulfill(input, staged, proof);
  assert.equal((await service.access({ skillId: id }, owner)).access, "permanent");
  const sale = (await kv.getMany<SkillSaleRecord>(`seller-sale:${seller}:`))[0];
  assert.equal(sale.acpPaymentRef, proof.paymentRef);
  assert.equal(sale.nativeCreditDebitId, undefined);
  assert.equal((await new SellerPayoutService(env).summary(seller)).availableUsd, 0.8);
  assert.equal(await credits.balance(owner), balance);
});

test("native API credits, compile refunds, and purchase + seller obligation are atomic and never contact Bankr", { skip: !dbUrl }, async t => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname));
  const old = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;
  t.after(() => { if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old; });
  const owner = `acct_${randomUUID()}`, seller = `acct_${randomUUID()}`, other = `acct_${randomUUID()}`;
  const kv = new AppKV();
  await db().insert(kvStore).values([owner, seller, other].map(id => ({ key: `account:${id}`, value: { id, name: "Fixture" } })));
  const keyService = new ApiKeyService();
  const key = (await keyService.create({ name: "Native buyer", environment: "live", scopes: ["context:write"] }, owner)).key;
  const otherKey = (await keyService.create({ name: "Other buyer", environment: "live", scopes: ["context:write"] }, other)).key;
  const credits = new CreditService();
  await credits.grant({ ownerId: owner, amountUsd: 2 });
  await credits.grant({ ownerId: other, amountUsd: 0.5 });
  const post = (path: string, body: unknown, idem = randomUUID(), auth = key) => app.request(path, { method: "POST", headers: {
    "Content-Type": "application/json", Authorization: `Bearer ${auth}`, "Idempotency-Key": idem }, body: JSON.stringify(body) }, config);

  const inference = t.mock.method(globalThis, "fetch", async (url: unknown) => {
    assert.equal(String(url), "https://compute.virtuals.io/v1/chat/completions");
    return Response.json({ choices: [{ message: { content: '{"save":false,"confidence":0.1,"reason":"No completed work"}' } }] });
  });
  const retiredConfig = { ...config, CONTEXTKIT_PAYMENT_PROVIDER: "bankr", BANKR_LLM_KEY: "stale-key-must-not-be-used" };
  const oldProvider = await app.request("/api/summarize", { method: "POST", headers: {
    Authorization: `Bearer ${key}`, "Content-Type": "application/json"
  }, body: JSON.stringify({ messages: [{ role: "user", content: "Fixture" }] }) }, retiredConfig);
  assert.equal(oldProvider.status, 503);
  assert.equal(oldProvider.headers.get("Payment-Required"), null);
  assert.equal(await credits.balance(owner), 2);
  assert.equal(inference.mock.callCount(), 0);
  const compileId = randomUUID(), compileBody = { llmModel: "Fixture", messages: [{ role: "user", content: "Plan the task" }, { role: "assistant", content: "No work executed" }] };
  const compile = await post("/api/skills/compile", compileBody, compileId);
  assert.equal(compile.status, 200, await compile.clone().text());
  assert.equal(compile.headers.get("X-ContextKit-Credit-Charged"), "0.000000");
  assert.equal(await credits.balance(owner), 2);
  const replay = await post("/api/skills/compile", compileBody, compileId);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), await compile.json());
  assert.equal(inference.mock.callCount(), 1);
  const searchId = randomUUID();
  const searched = await post("/api/skills/search", { query: "gateway" }, searchId);
  assert.equal(searched.status, 200, await searched.clone().text());
  assert.equal(searched.headers.get("X-ContextKit-Credit-Charged"), "0.050000");
  assert.equal((await post("/api/skills/search", { query: "gateway" }, searchId)).status, 200);
  assert.equal((await post("/api/skills/search", { query: "different" }, searchId)).status, 409);
  assert.equal(await credits.balance(owner), 1.95);

  const id = createId("exp"), skill = skillFixture(`native-test-${id.slice(4)}`), validation = validateSkill(skill);
  assert.equal(validation.eligible, true, validation.findings.join(" "));
  const now = new Date().toISOString();
  const listing: ExperienceRecord = { id, ownerId: seller, title: skill.name, summary: skill.description, content: skill.skillMarkdown,
    constraints: [], decisions: [], tags: skill.tags, confidence: 0.95, source: "native-test", visibility: "public", priceUsd: 0.99,
    sales: 0, earnedUsd: 0, createdAt: now, updatedAt: now, publishedAt: now, kind: "verified-skill", skill, validation };
  await kv.set(`experience:${id}`, listing);
  await kv.set(`experience-owner:${seller}:${id}`, { id });
  await kv.set(`experience-public:${id}`, { id });
  assert.equal((await post("/api/skills/buy", { skillId: id }, randomUUID(), otherKey)).status, 402);
  assert.equal(await credits.balance(other), 0.5);
  const responses = await Promise.all([post("/api/skills/buy", { skillId: id }), post("/api/skills/clone", { skillId: id })]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal(await credits.balance(owner), 0.96);
  const sales = await kv.getMany<SkillSaleRecord>(`seller-sale:${seller}:`);
  assert.equal(sales.length, 1);
  assert.match(sales[0].nativeCreditDebitId ?? "", /^cred_[a-f0-9]{24}$/);
  assert.equal(sales[0].bankrPayer, undefined);
  assert.equal((await kv.get<ExperienceRecord>(`experience:${id}`))?.earnedUsd, 0.8);
  assert.equal((await new ExperienceService(config).buyerLibrary(owner)).count, 1);
  assert.equal((await new ExperienceService(config).access({ skillId: id }, owner)).access, "permanent");
  assert.equal(inference.mock.callCount(), 1);

  const payouts = new SellerPayoutService(config);
  assert.equal((await payouts.summary(seller)).availableUsd, 0.8);
  const receiver = privateKeyToAccount(generatePrivateKey());
  const challenge = await payouts.createWalletChallenge(seller, receiver.address);
  await payouts.verifyWallet(seller, receiver.address, await receiver.signMessage({ message: challenge.message }));
  const [base, rh] = await Promise.allSettled([payouts.request(seller, 0.8, receiver.address, randomUUID(), "base"),
    payouts.request(seller, 0.8, receiver.address, randomUUID(), "robinhood")]);
  assert.equal([base, rh].filter(r => r.status === "fulfilled").length, 1);
  const reservation = [base, rh].find((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof payouts.request>>> => r.status === "fulfilled")!.value;
  assert.equal((await payouts.summary(seller)).reservedUsd, 0.8);
  assert.equal(reservation.automatic, undefined);
  assert.equal((await payouts.summary(seller)).availableUsd, 0);
  const chain = reservation.nativeSettlement!.chain, network = nativeX402Chains[chain];
  const txHash = `0x${"c3".repeat(32)}`, blockHash = `0x${"d4".repeat(32)}`;
  const topic = (address: string) => `0x${address.toLowerCase().slice(2).padStart(64, "0")}`;
  let wrong = true;
  inference.mock.mockImplementation(async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), chain === "base" ? config.CREDIT_BASE_RPC_URL : config.CONTEXTKIT_ROBINHOOD_RPC_URL);
    const { method, params } = JSON.parse(String(init?.body));
    const values: Record<string, unknown> = {
      eth_chainId: `0x${network.chainId.toString(16)}`,
      eth_getBlockByNumber: { number: params[0] === "latest" ? "0x10" : params[0] === "safe" ? "0x20" : params[0], timestamp: "0x100", hash: blockHash },
      eth_getTransactionReceipt: { status: "0x1", transactionHash: txHash, blockHash, blockNumber: "0x12", logs: [{ address: network.asset,
        topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(reservation.nativeSettlement!.sender), topic(receiver.address)],
        data: `0x${(wrong ? 800001 : 800000).toString(16).padStart(64, "0")}` }] }
    };
    return Response.json({ result: values[method] });
  });
  const approved = await payouts.approve(reservation.id);
  assert.equal(approved.nativeSettlement?.afterBlock, "0x10");
  await assert.rejects(payouts.markPaid(reservation.id, txHash), /not_verified/);
  wrong = false;
  assert.equal((await payouts.markPaid(reservation.id, txHash)).status, "paid");
  const summary = await payouts.summary(seller);
  assert.deepEqual([summary.availableUsd, summary.reservedUsd, summary.paidOutUsd], [0, 0, 0.8]);
});
