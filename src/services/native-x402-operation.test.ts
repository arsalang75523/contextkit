import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { x402Client } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";
import { app } from "@/app-api";
import { AppKV } from "@/storage/app-kv";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { NativeX402OperationService } from "@/services/native-x402-operation";
import { nativeX402Chains } from "@/lib/native-x402";
import { NativeX402Client, type NativeOperationHandle } from "../../packages/sdk/src/native-x402";

const dbUrl = process.env.NATIVE_PAYMENT_TEST_DATABASE_URL;
const env = { CONTEXTKIT_PAYMENT_PROVIDER: "native", CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED: "true", CONTEXTKIT_SETTLEMENT_WORKER_ENABLED: "true",
  CONTEXTKIT_COMPUTE_PROVIDER: "virtuals", VIRTUALS_API_KEY: "fixture-only",
  CONTEXTKIT_NATIVE_OPERATION_SECRET: randomBytes(32).toString("hex"), CONTEXTKIT_NATIVE_FACILITATOR_URL: "https://native-facilitator.test",
  CONTEXTKIT_NATIVE_BASE_RECEIVER: `0x${"a3".repeat(20)}`, CONTEXTKIT_NATIVE_ROBINHOOD_RECEIVER: `0x${"b4".repeat(20)}`,
  CONTEXTKIT_RATE_LIMIT_PER_MINUTE: "1000", CONTEXTKIT_GLOBAL_RATE_LIMIT_PER_MINUTE: "1000",
  CONTEXTKIT_BASE_URL: "https://native.test", CREDIT_BASE_RPC_URL: "https://base.rpc.test/", CONTEXTKIT_ROBINHOOD_RPC_URL: "https://robinhood.rpc.test/" };
const word = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;

test("an anonymous direct Marketplace write cannot issue a payable quote", async (t) => {
  t.mock.method(AppKV.prototype, "increment", async () => 1);
  assert.throws(() => new NativeX402OperationService(env).quote({ identity: null, endpoint: "experience-buy", route: "/api/skills/buy", rawBody: "{}" }), /account API key/);
  const rejected = await app.request("/api/skills/compile", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, env);
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get("Payment-Required"), null);
});

for (const { chain, accountMode, core } of [
  { chain: "base", accountMode: false, core: false }, { chain: "robinhood", accountMode: true, core: false },
  { chain: "robinhood", accountMode: false, core: true }
] as const) test(`native ${chain} ${core ? "anonymous core" : accountMode ? "account search" : "anonymous search"} reserves one payment and resumes safely`, { skip: !dbUrl }, async t => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname));
  const old = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;
  t.after(() => { if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old; });
  const asset = nativeX402Chains[chain], amountUsd = core ? 0.19 : 0.05;
  for (const host of ["https://contextkit.pro", "https://www.contextkit.pro."]) {
    assert.equal(new NativeX402OperationService({ ...env, CONTEXTKIT_BASE_URL: host }).publicConfiguration().enabled, false);
  }
  const owner = `acct_${randomUUID()}`, neighbor = `acct_${randomUUID()}`;
  await db().insert(kvStore).values([owner, neighbor].map(id => ({ key: `account:${id}`, value: { id, name: "Fixture account" } })));
  const apiKeys = new ApiKeyService();
  const key = (await apiKeys.create({ name: "Direct fixture", environment: "live", scopes: ["context:write"] }, owner)).key;
  const other = (await apiKeys.create({ name: "Other fixture", environment: "live", scopes: ["context:write"] }, neighbor)).key;
  const path = core ? "/api/x402/memory-enrichment" : accountMode ? "/api/skills/search" : "/api/x402/skills/search";
  const body = JSON.stringify(core ? { messages: [{ role: "user", content: "Prefer short reproducible examples." }] } : { query: "native-test", limit: 2 });
  const authorization: Record<string, string> = accountMode ? { Authorization: `Bearer ${key}` } : {};
  const post = (headers: Record<string, string> = {}, rawBody = body) => app.request(path, { method: "POST",
    headers: { "Content-Type": "application/json", ...authorization, ...headers }, body: rawBody }, env);
  const quote = await post({ "X-ContextKit-Payment-Mode": "x402" });
  assert.equal(quote.status, 402, await quote.clone().text());
  const required = JSON.parse(Buffer.from(quote.headers.get("Payment-Required")!, "base64").toString());
  assert.deepEqual(required.accepts.map((r: { network: string }) => r.network), ["eip155:8453", "eip155:4663"]);
  assert.deepEqual(required.accepts.map((r: { amount: string }) => r.amount), Array(2).fill(String(Math.round(amountUsd * 1_000_000))));
  const token = required.extensions["contextkit-operation"].info.token as string;
  const id = required.extensions["contextkit-operation"].info.id as string;
  const signer = privateKeyToAccount(generatePrivateKey());
  const client = new x402Client();
  registerExactEvmScheme(client, { signer, networks: [asset.network] });
  const payload = await client.createPaymentPayload(required);
  const extension = payload.extensions?.["contextkit-operation"];
  assert.ok(extension && typeof extension === "object" && "info" in extension);
  const { info } = extension;
  assert.ok(info && typeof info === "object" && "token" in info);
  assert.equal(info.token, token);
  const proof = Buffer.from(JSON.stringify(payload)).toString("base64");
  let signed = payload.payload.authorization as { from: string; to: string; nonce: string; validBefore: string };
  const payer = signer.address.toLowerCase(), receiver = signed.to.toLowerCase();
  const txHash = `0x${randomBytes(32).toString("hex")}`, blockHash = `0x${randomBytes(32).toString("hex")}`;
  let submitted = false, settlements = 0, inferences = 0;
  const authLog = () => ({ address: asset.asset, topics: ["0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5", topic(payer), signed.nonce], transactionHash: txHash });
  const transfer = { address: asset.asset, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(payer), topic(receiver)], data: word(Math.round(amountUsd * 1_000_000)) };
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    const target = String(url);
    if (target === "https://compute.virtuals.io/v1/chat/completions") {
      assert.equal(core, true);
      inferences++;
      return Response.json({ choices: [{ message: { content: '{"stablePreferences":["Short reproducible examples"],"confidence":0.9}' } }] });
    }
    if (target.startsWith("https://native-facilitator.test/")) {
      assert.equal(new Headers(init?.headers).get("Authorization"), null);
      const sent = JSON.parse(String(init?.body));
      assert.equal(sent.paymentPayload.extensions, undefined, "The private resume token must not leave ContextKit");
      assert.equal(String(init?.body).includes(token), false);
      if (target.endsWith("/verify")) return Response.json({ isValid: true, payer });
      assert.ok(target.endsWith("/settle"));
      settlements++;
      submitted = true;
      throw new Error("simulated ambiguous broadcast response");
    }
    assert.equal(target, chain === "base" ? env.CREDIT_BASE_RPC_URL : env.CONTEXTKIT_ROBINHOOD_RPC_URL);
    const { method, params } = JSON.parse(String(init?.body));
    const results: Record<string, unknown> = {
      eth_chainId: `0x${asset.chainId.toString(16)}`, eth_call: word(Number(submitted)),
      eth_getBlockByNumber: { number: params[0] === "latest" ? "0x30" : params[0] === "safe" ? (submitted ? "0x20" : "0x10") : params[0],
        hash: blockHash, timestamp: `0x${(Number(signed.validBefore) - 5).toString(16)}` },
      eth_getLogs: submitted ? [authLog()] : [], eth_getTransactionReceipt: submitted ? { status: "0x1", transactionHash: txHash, blockHash, blockNumber: "0x12", logs: [authLog(), transfer] } : null
    };
    assert.ok(method in results, `Unexpected RPC ${method}`);
    return Response.json({ result: results[method] });
  });
  assert.equal((await post({ "Payment-Signature": proof }, JSON.stringify(core ? { messages: [{ role: "user", content: "Changed" }] } : { query: "changed" }))).status, 422);
  assert.equal(settlements, 0);
  if (accountMode) assert.equal((await post({ "Payment-Signature": proof, Authorization: `Bearer ${other}` })).status, 422);
  const sdk = new NativeX402Client({ baseUrl: env.CONTEXTKIT_BASE_URL, apiKey: accountMode ? key : undefined,
    fetch: ((url: string | URL, init?: RequestInit) => {
      const signature = new Headers(init?.headers).get("Payment-Signature");
      if (signature) signed = JSON.parse(Buffer.from(signature, "base64").toString()).payload.authorization;
      return app.request(new URL(url).pathname, init, env);
    }) as typeof fetch });
  const handle: NativeOperationHandle = { path, bodyJson: body, quote: required };
  if (accountMode) {
    const accepted = await post({ "Payment-Signature": proof });
    assert.equal(accepted.status, 202, await accepted.clone().text());
  } else assert.equal((await sdk.submitOperation(handle, { chain, amountUsd, recipient: receiver }, signer)).status, "pending");
  assert.equal((await post({ "Payment-Signature": proof })).status, 202);
  assert.equal(settlements, 1);
  const statusPath = `/api/x402/operations/${id}`;
  const status = (headers: Record<string, string> = {}) => app.request(statusPath, { headers: { ...authorization, ...headers } }, env);
  assert.equal((await status()).status, 401);
  assert.equal((await status({ "X-ContextKit-Operation-Token": "invalid" })).status, 404);
  assert.equal((await status({ "X-ContextKit-Operation-Token": token, Authorization: `Bearer ${other}` })).status, 404);
  assert.equal((await status({ "X-ContextKit-Operation-Token": token })).status, 202);
  const credits = new CreditService();
  assert.equal(await credits.balance(owner), 0);
  const worker = new NativeX402OperationService(env);
  const check = Date.now() + 60_000;
  await Promise.all([worker.retryDue(check), worker.retryDue(check)]);
  const funded = await (await status({ "X-ContextKit-Operation-Token": token })).json() as { status: string; transactionHash: string };
  assert.deepEqual([funded.status, funded.transactionHash], ["funded", txHash]);
  assert.equal(await credits.balance(owner), accountMode ? amountUsd : 0);
  assert.equal((await sdk.operationStatus(handle)).status, "funded");
  const [one, two] = await Promise.all([sdk.resumeOperation(handle), post({ "X-ContextKit-Operation-Token": token })]);
  assert.ok([one.status, two.status].includes(200), `${one.status}: ${await one.clone().text()} / ${two.status}: ${await two.clone().text()}`);
  const complete = await post({ "X-ContextKit-Operation-Token": token });
  assert.equal(complete.status, 200, await complete.clone().text());
  assert.equal(complete.headers.get("X-ContextKit-Operation-Status"), "completed");
  assert.equal(await credits.balance(owner), 0);
  assert.equal(settlements, 1);
  const events = await credits.events(owner);
  assert.equal(events.filter(e => e.type === "grant" && e.requestId === id).length, accountMode ? 1 : 0);
  assert.equal(events.filter(e => e.type === "debit").length, accountMode ? 1 : 0);
  assert.equal((await new AppKV().getMany<{ id: string }>(`payment-index:${id}`)).length, 1);
  assert.equal(inferences, core ? 1 : 0);
});
