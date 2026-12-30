import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { app } from "@/app-api";
import { closeDatabase } from "@/db/client";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { acpStageDatabase } from "@/services/virtuals-acp-stage";
import { AcpCreditPreview } from "./virtuals-acp-credit-preview";

const fixture = process.env.ACP_CREDIT_FIXTURE_DATABASE_URL;
const buyer = "0x" + "22".repeat(20), provider = "0x" + "11".repeat(20);
const compile = { messages: [{ role: "user", content: "Build a test report" }, { role: "assistant", content: "The report is ready." }],
  llmModel: "Fixture Model" };

test("direct wallet intents and sponsored credit rehearsals never charge the same customer twice", { skip: !fixture }, async t => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = acpStageDatabase(fixture!);
  t.after(async () => {
    await closeDatabase();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  });
  const ownerId = `acct_${randomUUID()}`;
  const key = (await new ApiKeyService().create({ name: "Fixture buyer", environment: "live", scopes: ["context:write"] }, ownerId)).key;
  const credits = new CreditService();
  await credits.grant({ ownerId, amountUsd: 1 });
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("a rehearsal must not call a provider"); });
  const env = { CONTEXTKIT_ACP_MAINNET_ENABLED: "true", CONTEXTKIT_ACP_REQUIRED: "true", CONTEXTKIT_ACP_MAINNET_PROVIDER: provider,
    CONTEXTKIT_ACP_MAINNET_BUYER: buyer, CONTEXTKIT_ACP_WORKER_TOKEN: "3a".repeat(32), CONTEXTKIT_COMPUTE_PROVIDER: "virtuals",
    VIRTUALS_API_KEY: "fixture-not-a-real-key" };
  const request = (body: object) => app.request("/api/virtuals-acp/intents", { method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body) }, env);
  const direct = await request({ funding: "virtuals-wallet", chainId: 8453, clientWallet: buyer, operation: "skill-compile", body: compile });
  assert.equal(direct.status, 201, await direct.clone().text());
  assert.equal((await direct.json() as { funding: string }).funding, "virtuals-wallet");
  const sponsored = await request({ funding: "contextkit-credit", chainId: 8453, operation: "skill-compile", body: compile });
  assert.equal(sponsored.status, 503);
  assert.equal(sponsored.headers.get("X-ContextKit-Credit-Charged"), "0");
  assert.equal((await sponsored.json() as { error: { code: string } }).error.code, "acp_credit_funding_unavailable");
  const checkout = await app.request("/api/skills/compile", { method: "POST", headers: {
    "Content-Type": "application/json", Authorization: "Bearer " + key, "X-ContextKit-Payment-Mode": "acp-credit"
  }, body: JSON.stringify(compile) }, env);
  assert.equal(checkout.status, 503);
  assert.equal((await checkout.json() as { error: { code: string } }).error.code, "acp_credit_funding_unavailable");
  assert.equal(await credits.balance(ownerId), 1);

  const book = new AcpCreditPreview(buyer, provider);
  const input = { apiKey: key, idempotencyKey: randomUUID(), operation: "skill-compile", body: compile, chainId: 8453 };
  const orders = await Promise.all([book.reserve(input), book.reserve(input)]);
  assert.deepEqual(orders[0], orders[1]);
  const id = orders[0].id;
  assert.equal(JSON.stringify(orders).includes(key), false);
  assert.equal(await credits.balance(ownerId), 0.71);
  assert.equal((await credits.events(ownerId)).filter(event => event.type === "debit").length, 0);
  await assert.rejects(book.reserve({ ...input, chainId: 4663 }), /idempotency_conflict/);
  await assert.rejects(credits.debit({ ownerId, amountUsd: 0.72, route: "fixture", requestId: "cannot-spend-a-hold" }), /insufficient_credits/);

  await book.bindSimulatedJob(id, 8453, "41");
  const other = await book.reserve({ ...input, idempotencyKey: randomUUID() });
  await assert.rejects(book.bindSimulatedJob(other.id, 8453, "41"), /job_conflict/);
  await book.releaseUnsent(other.id);
  await assert.rejects(book.releaseUnsent(id), /outcome_required/);
  const proof = { paymentRef: `acp:8453:${acpMainnetContract}:41`, amountMicros: 290_000, chainId: 8453,
    asset: nativeX402Chains.base.asset, buyer, provider };
  assert.equal((await book.reconcileSimulatedJob(id, { ...proof, status: "pending" })).status, "awaiting_result");
  await assert.rejects(book.reconcileSimulatedJob(id, { ...proof, status: "delivered", amountMicros: 289999 }), /wrong_evidence/);
  await assert.rejects(book.reconcileSimulatedJob(id, { ...proof, status: "delivered", asset: nativeX402Chains.robinhood.asset }), /wrong_evidence/);
  assert.equal(await credits.balance(ownerId), 0.71);
  const done = await Promise.all([book.reconcileSimulatedJob(id, { ...proof, status: "delivered" }),
    book.reconcileSimulatedJob(id, { ...proof, status: "delivered" })]);
  assert.equal(done[0].debitId, done[1].debitId);
  const debits = (await credits.events(ownerId)).filter(event => event.type === "debit");
  assert.equal(debits.length, 1);
  assert.equal(debits[0].amountUsd, -0.29);
  assert.equal(await credits.balance(ownerId), 0.71);
  await assert.rejects(book.reconcileSimulatedJob(id, { ...proof, status: "returned" }), /outcome_conflict/);

  const robinhood = await book.reserve({ ...input, idempotencyKey: randomUUID(), chainId: 4663 });
  assert.equal(await credits.balance(ownerId), 0.42);
  await book.bindSimulatedJob(robinhood.id, 4663, "41");
  const returned = { ...proof, paymentRef: `acp:4663:${acpMainnetContract}:41`, chainId: 4663, asset: nativeX402Chains.robinhood.asset, status: "returned" as const };
  await Promise.all([book.reconcileSimulatedJob(robinhood.id, returned), book.reconcileSimulatedJob(robinhood.id, returned)]);
  assert.equal(await credits.balance(ownerId), 0.71);
  assert.equal((await credits.events(ownerId)).filter(event => event.type === "debit").length, 1);
  assert.equal(fetch.mock.callCount(), 0);
});

test("credit rehearsal refuses a non-fixture database before connecting", () => {
  assert.throws(() => acpStageDatabase("postgres://contextkit:fixture@127.0.0.1:55482/contextkit"), /REQUIRES_ISOLATED_DATABASE/);
});
