import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, stringToHex } from "viem";
import { acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV } from "@/storage/app-kv";
import { VirtualsAcpProcessor, type AcpFixtureJob, type AcpJobTerms } from "./virtuals-acp-preview";
import { acpStageDatabase } from "./virtuals-acp-stage";
import { VirtualsAcpTestnetCli } from "./virtuals-acp-testnet";
import { acpFixtureBuyer as buyer, acpFixtureProvider as provider } from "./virtuals-acp-test-fixture";

const ref = { chainId: 84532, jobId: "42" };
const hint = "0x" + "e".repeat(64);
const skillId = "exp_" + "a".repeat(24);

function testMode(t: TestContext) {
  const before = process.env.NODE_ENV;
  Reflect.set(process.env, "NODE_ENV", "test");
  t.after(() => { if (before === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Reflect.set(process.env, "NODE_ENV", before); });
}

function fixture(operation: string, priceMicros: number) {
  const current = { status: "open" as AcpFixtureJob["status"], intentId: "aci_" + "d".repeat(48),
    active: provider, fund: false, settled: false, delivery: "", verifiedHash: "" };
  const calls: string[][] = [];
  const cli = new VirtualsAcpTestnetCli({
    provider,
    allowWrites: true,
    hints: { fundingTxHash: hint, submitTxHash: hint, completeTxHash: hint },
    async invoke(args) {
      calls.push(args);
      if (args[0] === "agent") return { walletAddress: current.active };
      if (args[0] === "job" && args[1] === "list") return { jobs: [] };
      if (args[0] === "job") return {
        ...ref, protocol: "v2", status: current.status,
        entries: [{ kind: "system", event: { type: "job.created", jobId: ref.jobId, provider, client: buyer } },
          { kind: "message", contentType: "requirement", from: buyer, content: JSON.stringify({ intentId: current.intentId }) }]
      };
      assert.equal(args[0], "provider");
      assert.equal(args[args.indexOf("--chain-id") + 1], "84532");
      assert.equal(args[args.indexOf("--job-id") + 1], ref.jobId);
      const action = args[1];
      if (action === "set-budget") {
        assert.equal(Number(args[args.indexOf("--amount") + 1]) * 1_000_000, priceMicros);
        current.status = "budget_set";
      } else {
        assert.equal(action, "submit");
        current.delivery = args[args.indexOf("--deliverable") + 1];
        current.status = "submitted";
      }
      return { success: true, action, jobId: ref.jobId };
    },
    async readJob() {
      return { status: current.status, amountMicros: BigInt(current.status === "open" ? 0 : priceMicros) };
    },
    async verifyEscrow(terms) {
      assert.equal(terms.client, buyer);
      assert.equal(terms.provider, provider);
      assert.equal(terms.operation, operation);
      if (terms.settlement) {
        current.verifiedHash = terms.settlement.expectedDeliverableHash;
        return current.settled ? { status: "settled", grossMicros: priceMicros, netMicros: priceMicros } : { status: "unverified" };
      }
      return current.fund ? { status: "funded", grossMicros: priceMicros } : { status: "pending" };
    }
  });
  return { current, calls, cli };
}

function memory() {
  const rows = new Map<string, string>();
  const kv = { async get(key: string) { return JSON.parse(rows.get(key) ?? "null") as unknown; },
    async put(key: string, value: string) { rows.set(key, value); } } as unknown as KVNamespace;
  return { store: new AppKV(kv), keys: new ApiKeyService({ CONTEXTKIT_KV: kv }) };
}

test("each offering runs through the actual ACP CLI adapter only on a confirmed testnet job", async t => {
  testMode(t);
  const messages = [{ role: "user", content: "Keep the result private." }, { role: "assistant", content: "Understood." }];
  for (const [operation, body] of [
    ["memory-enrichment", { messages }],
    ["skill-search", { query: "fixture" }],
    ["skill-compile", { messages, llmModel: "Fixture Model" }],
    ["skill-publish", { skillId, userApproved: true }],
    ["skill-clone", { skillId }]
  ] as const) await t.test(operation, async () => {
    const spec = acpOperationSpec(operation)!;
    const { current, calls, cli } = fixture(operation, spec.priceMicros);
    await cli.checkReadiness();
    const { store, keys } = memory();
    const apiKey = spec.accountRequired
      ? (await keys.create({ name: "Fixture buyer", environment: "live", scopes: ["context:write"] }, "buyer")).key : undefined;
    let authorized = false, executions = 0;
    const worker = new VirtualsAcpProcessor({ expectedProvider: provider, store, apiKeys: keys, transport: cli,
      canExecute: async () => authorized,
      execute: async input => {
        executions++;
        assert.equal(input.route, spec.route);
        assert.equal(input.owner?.id, spec.accountRequired ? "buyer" : undefined);
        return { fulfilled: true, data: { privateResult: "testnet fixture only" } };
      }
    });
    const intent = await worker.prepare({ operation, body, clientWallet: buyer, apiKey });
    current.intentId = intent.requirement.intentId;
    assert.equal(await worker.handle(ref), "waiting");
    assert.equal(calls.some(args => args[0] === "provider"), false);
    authorized = true;
    assert.equal(await worker.handle(ref), "quoted");
    current.status = "funded";
    assert.equal(await worker.handle(ref), "waiting");
    assert.equal(executions, 0);
    current.fund = true;
    assert.equal(await worker.handle(ref), "submitted");
    assert.equal(executions, 1);
    assert.equal(await worker.handle(ref), "waiting");
    const auth = { apiKey, resultSecret: intent.resultSecret };
    assert.equal(await worker.result(current.intentId, auth), null);
    assert.equal(current.delivery.includes("privateResult"), false);
    if (apiKey) assert.equal(calls.flat().some(arg => arg.includes(apiKey)), false);
    current.status = "completed";
    assert.equal(await worker.handle(ref), "waiting");
    current.settled = true;
    assert.equal(await worker.handle(ref), "completed");
    assert.equal(current.verifiedHash, keccak256(stringToHex(current.delivery)));
    assert.deepEqual(await worker.result(current.intentId, auth), { operation, data: { privateResult: "testnet fixture only" } });
    assert.deepEqual(calls.filter(args => args[0] === "provider").map(args => args[1]), ["set-budget", "submit"]);
  });
});

test("a wrong active signer, chain, receipt or result never issues an ACP CLI write command", async t => {
  testMode(t);
  const { cli, current, calls } = fixture("skill-search", 50_000);
  const terms: AcpJobTerms = { client: buyer, provider, intentId: current.intentId, operation: "skill-search",
    budget: { asset: "USDC", amountMicros: 50_000 },
    deliverable: JSON.stringify({ type: "contextkit-testnet-result", intentId: current.intentId, operation: "skill-search" }) };
  current.active = buyer;
  await assert.rejects(cli.quote(ref, terms.budget, terms), /ACP_TESTNET_WRONG_AGENT/);
  current.active = provider;
  await assert.rejects(cli.quote({ ...ref, chainId: 8453 }, terms.budget, terms), /ACP_TESTNET_WRITE_DISABLED/);
  current.status = "funded";
  await assert.rejects(cli.submit(ref, terms.deliverable, terms), /ACP_TESTNET_STATE_UNVERIFIED/);
  await assert.rejects(cli.submit(ref, "private result must not be sent", terms), /ACP_TESTNET_BAD_DELIVERABLE/);
  assert.equal(calls.some(args => args[0] === "provider"), false);
  const readOnly = new VirtualsAcpTestnetCli({ provider, allowWrites: false, invoke: async () => assert.fail("no CLI call") });
  await assert.rejects(readOnly.quote(ref, terms.budget, terms), /ACP_TESTNET_WRITE_DISABLED/);
});

test("the staging DB must be a separately named local database and role", () => {
  const name = "contextkit_acp_test_12345678";
  const url = "postgres://" + name + ":fixture@127.0.0.1:56515/" + name;
  assert.equal(acpStageDatabase(url), url);
  for (const value of ["", url.replace("127.0.0.1", "db.example.invalid"), url.replace("/" + name, "/contextkit"),
    url.replace(name + ":", "contextkit:"), url + "?host=db.example.invalid"]) {
    assert.throws(() => acpStageDatabase(value), /ACP_TESTNET_REQUIRES_ISOLATED_DATABASE/);
  }
});

test("real subprocess preflight forces testnet, strips endpoint overrides, and reports missing signer", async t => {
  testMode(t);
  const folder = await mkdtemp(join(tmpdir(), "contextkit-acp-cli-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const binary = join(folder, "acp");
  await writeFile(binary, [
    "#!/bin/sh",
    'test "$IS_TESTNET" = true && test -z "${ACP_SERVER_URL:-}" || exit 9',
    'case "$*" in',
    '  "agent whoami --json") printf \'%s\\n\' \'{"walletAddress":"' + provider + '"}\' ;;',
    '  "job list --json") printf \'%s\\n\' \'{"error":"fixture","code":"NO_SIGNER"}\'; exit 1 ;;',
    "  *) exit 9 ;;",
    "esac"
  ].join("\n"), { mode: 0o700 });
  const path = process.env.PATH, server = process.env.ACP_SERVER_URL, chain = process.env.IS_TESTNET;
  process.env.PATH = folder;
  process.env.ACP_SERVER_URL = "https://ignored.example.invalid";
  process.env.IS_TESTNET = "false";
  t.after(() => {
    for (const [key, original] of [["PATH", path], ["ACP_SERVER_URL", server], ["IS_TESTNET", chain]] as const) {
      if (original === undefined) Reflect.deleteProperty(process.env, key);
      else Reflect.set(process.env, key, original);
    }
  });
  await assert.rejects(new VirtualsAcpTestnetCli({ provider, allowWrites: false }).checkReadiness(), /NO_SIGNER/);
});
