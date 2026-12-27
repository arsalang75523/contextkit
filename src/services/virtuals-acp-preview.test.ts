import test from "node:test";
import assert from "node:assert/strict";
import { acpOfferingNames, acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { acpPreviewChainId, observeAcpTestnetHistory } from "@/lib/virtuals-acp-history";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV } from "@/storage/app-kv";
import { VirtualsAcpPreview, type AcpPreviewExecution } from "./virtuals-acp-preview";
import { AcpTestTransport, acpFixtureBuyer, acpFixtureProvider } from "./virtuals-acp-test-fixture";

const skillId = "exp_" + "a".repeat(24);
const messages = [{ role: "user", content: "Keep the result private." }, { role: "assistant", content: "Noted." }];
const push = { skillId, repository: "example-skill", version: "1.0.0", files: [{ path: "SKILL.md", content: "A fixture" }] };
const cases = [
  ...["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"].map(operation => (
    { operation, body: { messages }, group: "core", micros: 190_000 })),
  { operation: "skill-search", body: { query: "fixture", includePrivate: true }, group: "search", micros: 50_000 },
  { operation: "skill-inspect", body: { skillId }, group: "search", micros: 50_000 },
  { operation: "skill-compile", body: { messages, llmModel: "Fixture Model" }, group: "compile", micros: 290_000 },
  { operation: "skill-push", body: push, group: "write", micros: 10_000 },
  { operation: "skill-publish", body: { skillId, userApproved: true }, group: "write", micros: 10_000 },
  { operation: "skill-buy", body: { skillId }, group: "buy", micros: 990_000 },
  { operation: "skill-clone", body: { skillId }, group: "buy", micros: 990_000 }
] as const;

async function fixtures() {
  const values = new Map<string, string>();
  const kv = {
    async get(key: string) { return JSON.parse(values.get(key) ?? "null") as unknown; },
    async put(key: string, value: string) { values.set(key, value); }
  } as unknown as KVNamespace;
  const store = new AppKV(kv);
  const apiKeys = new ApiKeyService({ CONTEXTKIT_KV: kv });
  const keySpec = { name: "Fixture", environment: "live", scopes: ["context:write"] } as const;
  const owner = await apiKeys.create({ ...keySpec, scopes: [...keySpec.scopes] }, "acct_owner");
  const other = await apiKeys.create({ ...keySpec, scopes: [...keySpec.scopes] }, "acct_other");
  const transport = new AcpTestTransport();
  const executed: AcpPreviewExecution[] = [];
  const deps = {
    expectedProvider: acpFixtureProvider, store, apiKeys, transport,
    async executeFixture(input: AcpPreviewExecution) {
      executed.push(input);
      return { fulfilled: true as const, data: { privateData: input.operation } };
    }
  };
  const provider = new VirtualsAcpPreview(deps);
  return { provider, owner, other, transport, executed, deps, values };
}

test("all five ACP offerings quote, fulfill once, and expose only authenticated results after mock settlement", async t => {
  const { provider, owner, other, transport, executed, values } = await fixtures();
  assert.equal(new Set(Object.values(acpOfferingNames)).size, 5);
  for (const { operation, body, group, micros } of cases) await t.test(operation, async () => {
    const spec = acpOperationSpec(operation)!;
    assert.equal(spec.group, group);
    const apiKey = spec.accountRequired ? owner.key : undefined;
    const intent = await provider.prepare({ operation, body, clientWallet: acpFixtureBuyer, apiKey });
    const access = { apiKey, resultSecret: intent.resultSecret };
    assert.deepEqual(Object.keys(intent.requirement), ["intentId"]);
    assert.equal(intent.priceMicros, micros);
    assert.equal(JSON.stringify([...values.values()]).includes(owner.key), false);
    const ref = transport.add(intent.requirement);
    const deliveryCount = transport.deliveries.length;
    const executionCount = executed.length;
    const quoteCount = transport.quotes.length;
    const quotes = await Promise.all([provider.handle(ref), provider.handle(ref)]);
    assert.equal(quotes.filter(value => value === "quoted").length, 1);
    assert.equal(transport.quotes.length, quoteCount + 1);
    assert.deepEqual(transport.quotes.at(-1), { asset: "USDC", amountMicros: micros });
    assert.equal(await provider.handle(ref), "waiting");
    assert.equal(executed.length, executionCount);
    transport.fund(ref);
    const deliveries = await Promise.all([provider.handle(ref), provider.handle(ref)]);
    assert.equal(deliveries.filter(value => value === "submitted").length, 1);
    assert.equal(executed.length, executionCount + 1);
    assert.equal(transport.deliveries.length, deliveryCount + 1);
    assert.equal(executed.at(-1)?.owner?.id, spec.accountRequired ? "acct_owner" : undefined);
    assert.equal(executed.at(-1)?.route, spec.route);
    if (group === "search") assert.equal(executed.at(-1)?.body.includePrivate, false);
    assert.deepEqual(JSON.parse(transport.deliveries.at(-1)!), {
      type: "contextkit-preview-result", ...intent.requirement, operation
    });
    if (intent.resultSecret) assert.equal(transport.deliveries.at(-1)!.includes(intent.resultSecret), false);
    assert.equal(await provider.result(intent.requirement.intentId, access), null);
    transport.settle(ref);
    const job = transport.get(ref);
    job.confirmedSettlement = false;
    assert.equal(await provider.handle(ref), "waiting");
    assert.equal(await provider.result(intent.requirement.intentId, access), null);
    job.confirmedSettlement = true;
    assert.equal(await provider.handle(ref), "completed");
    assert.equal(await provider.handle(ref), "completed");
    assert.equal(executed.length, executionCount + 1);
    assert.equal(await provider.result(intent.requirement.intentId, { apiKey: other.key }), null);
    assert.deepEqual(await provider.result(intent.requirement.intentId, access), { operation, data: { privateData: operation } });
  });
});

test("owner authorization and explicit publish approval are required before quoting", async () => {
  const { provider, owner, transport, deps } = await fixtures();
  const clientWallet = acpFixtureBuyer;
  const readOnly = await deps.apiKeys.create({ name: "Read only", environment: "live", scopes: ["analytics:read"] }, "acct_owner");
  const sandbox = await deps.apiKeys.create({ name: "Test", environment: "test", scopes: ["context:write"] }, "acct_owner");
  for (const apiKey of [undefined, readOnly.key, sandbox.key]) {
    await assert.rejects(provider.prepare({ operation: "skill-buy", body: { skillId }, apiKey, clientWallet }), /acp_account_required/);
  }
  await assert.rejects(provider.prepare({ operation: "skill-publish", body: { skillId }, apiKey: owner.key, clientWallet }), /invalid_acp_input/);
  await assert.rejects(provider.prepare({ operation: "summarize", body: { messages, webhookUrl: "https://example.invalid" }, clientWallet }), /invalid_acp_input/);
  const prepared = await provider.prepare({ operation: "skill-publish", body: { skillId, userApproved: true }, clientWallet, apiKey: owner.key });
  const ref = transport.add(prepared.requirement);
  await deps.apiKeys.revoke(owner.record.id);
  assert.equal(await provider.handle(ref), "ignored");
  assert.equal(transport.quotes.length, 0);
});

test("jobs, wallets, chain and escrow terms are pinned before execution", async () => {
  const { provider, transport, executed } = await fixtures();
  const { requirement } = await provider.prepare({ operation: "skill-search", body: { query: "fixture" }, clientWallet: acpFixtureBuyer });
  assert.equal(await provider.handle(transport.add(requirement, "0x" + "e5".repeat(20))), "ignored");
  assert.equal(await provider.handle(transport.add({ ...requirement, apiKey: "not-from-acp" })), "ignored");
  const ref = transport.add(requirement);
  assert.equal(await provider.handle({ ...ref, chainId: 8453 }), "ignored");
  const job = transport.get(ref);
  job.provider = "0x" + "e5".repeat(20);
  assert.equal(await provider.handle(ref), "ignored");
  job.provider = acpFixtureProvider;
  assert.equal(await provider.handle(ref), "quoted");
  assert.equal(await provider.handle(transport.add(requirement)), "ignored");
  transport.fund(ref);
  job.budget = { asset: "USDC", amountMicros: 49_999 };
  assert.equal(await provider.handle(ref), "review");
  job.budget.amountMicros++;
  job.confirmedFunding = false;
  assert.equal(await provider.handle(ref), "review");
  assert.equal(executed.length, 0);
  assert.equal(transport.deliveries.length, 0);
  assert.equal(transport.quotes.length, 1);
});

test("an uncertain execution is reserved once and not retried or submitted", async () => {
  const { deps, transport } = await fixtures();
  let attempts = 0;
  const provider = new VirtualsAcpPreview({ ...deps, executeFixture: async () => {
    attempts++;
    throw new Error("unknown fixture outcome");
  } });
  const { requirement } = await provider.prepare({ operation: "skill-search", body: { query: "fixture" }, clientWallet: acpFixtureBuyer });
  const ref = transport.add(requirement);
  assert.equal(await provider.handle(ref), "quoted");
  transport.fund(ref);
  assert.equal(await provider.handle(ref), "review");
  const restarted = new VirtualsAcpPreview(deps);
  assert.equal(await restarted.handle(ref), "review");
  assert.equal(attempts, 1);
  assert.equal(transport.deliveries.length, 0);
});

test("execution re-reads the job before delivery and does not submit after expiry", async () => {
  const { deps, transport } = await fixtures();
  let expire = () => {};
  const provider = new VirtualsAcpPreview({ ...deps, executeFixture: async () => {
    expire();
    return { fulfilled: true, data: { private: "fixture" } };
  } });
  const prepared = await provider.prepare({ operation: "skill-search", body: { query: "fixture" }, clientWallet: acpFixtureBuyer });
  const ref = transport.add(prepared.requirement);
  expire = () => { transport.get(ref).status = "expired"; };
  assert.equal(await provider.handle(ref), "quoted");
  transport.fund(ref);
  assert.equal(await provider.handle(ref), "ignored");
  assert.equal(transport.deliveries.length, 0);
  assert.equal(await provider.result(prepared.requirement.intentId, { resultSecret: prepared.resultSecret }), null);
});

test("a transport timeout recovers only from matching observed submission and settlement", async t => {
  const { provider, transport, executed } = await fixtures();
  const prepared = await provider.prepare({ operation: "skill-inspect", body: { skillId }, clientWallet: acpFixtureBuyer });
  const ref = transport.add(prepared.requirement);
  assert.equal(await provider.handle(ref), "quoted");
  transport.fund(ref);
  const submit = transport.submit.bind(transport);
  t.mock.method(transport, "submit", async (...args: Parameters<typeof submit>) => {
    await submit(...args);
    throw new Error("fixture transport lost reply");
  });
  assert.equal(await provider.handle(ref), "review");
  transport.settle(ref);
  const job = transport.get(ref);
  const original = job.deliverable;
  job.deliverable = "different result";
  assert.equal(await provider.handle(ref), "review");
  assert.equal(await provider.result(prepared.requirement.intentId, { resultSecret: prepared.resultSecret }), null);
  job.deliverable = original;
  assert.equal(await provider.handle(ref), "completed");
  assert.equal(executed.length, 1);
  assert.equal(transport.deliveries.length, 1);
});

test("official CLI history is read-only, binds the first-party intent to the actual client, and ignores descriptions", () => {
  const expected = { jobId: "1", provider: acpFixtureProvider };
  const intentId = "aci_" + "b".repeat(48);
  const created = { kind: "system", event: { type: "job.created", jobId: 1, client: acpFixtureBuyer, provider: acpFixtureProvider } };
  const requirement = { kind: "message", from: acpFixtureBuyer, contentType: "requirement", content: JSON.stringify({ intentId }) };
  const history = { protocol: "v2", chainId: acpPreviewChainId, jobId: 1, status: "funded", description: "contextkit-buy",
    entries: [created, requirement] };
  assert.deepEqual(observeAcpTestnetHistory(history, expected), { status: "observed", chainId: acpPreviewChainId,
    jobStatus: "funded", client: acpFixtureBuyer, provider: acpFixtureProvider, intentId });
  assert.equal(observeAcpTestnetHistory({ ...history, entries: [created] }, expected).status, "requirement-unverified");
  assert.equal(observeAcpTestnetHistory({ ...history, entries: [created, { ...requirement, from: acpFixtureProvider }] }, expected).status, "requirement-unverified");
  assert.equal(observeAcpTestnetHistory({ ...history, entries: [created, requirement, requirement] }, expected).status, "requirement-unverified");
  assert.equal(observeAcpTestnetHistory({ ...history, entries: [created, { ...requirement, onChainJobId: "2" }] }, expected).status, "history-unverified");
  assert.equal(observeAcpTestnetHistory({ ...history, entries: [created, { ...requirement, packageId: 1 }] }, expected).status, "requirement-unverified");
  assert.equal(observeAcpTestnetHistory({ ...history, chainId: 8453 }, expected).status, "history-unverified");
});
