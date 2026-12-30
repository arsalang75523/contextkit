import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";
import { nativeCreditTopUpRoutes } from "@/routes/native-credit-topups";
import { NativeCreditTopUpService, nativeTopUpPath } from "@/services/native-credit-topup-service";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { agentTopUpScope } from "@/lib/agent-credit-topup";
import { nativeX402Chains, type NativePaymentRequirement } from "@/lib/native-x402";
import type { AppBindings } from "@/types/bindings";
import { NativeX402Client } from "../../packages/sdk/src/native-x402";

const path = `/api${nativeTopUpPath}`;
const dbUrl = process.env.TOPUP_TEST_DATABASE_URL;
const hex = (n: number) => `0x${n.toString(16)}`;
const word = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
const randomWord = () => `0x${randomBytes(32).toString("hex")}`;

test("new native invoices fail closed unless durable storage and the opt-in are configured", async () => {
  await assert.rejects(new NativeCreditTopUpService({ CONTEXTKIT_NATIVE_TOPUPS_ENABLED: "false" }, async () => {
    throw new Error("unexpected network call");
  }).create({ ownerId: "test", apiKeyId: "test", payer: `0x${"22".repeat(20)}`, chain: "base", amountUsd: 5,
    idempotencyKey: randomUUID() }), /not configured/);
});

for (const chain of ["base", "robinhood"] as const) test(`native ${chain} invoice binds its nonce and credits once after an ambiguous facilitator response`, { skip: !dbUrl }, async t => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname));
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;
  t.after(() => { if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous; });
  const config = nativeX402Chains[chain];
  const env = { CONTEXTKIT_PAYMENT_PROVIDER: "native", CONTEXTKIT_NATIVE_TOPUPS_ENABLED: "true", CONTEXTKIT_SETTLEMENT_WORKER_ENABLED: "true",
    CONTEXTKIT_NATIVE_BASE_RECEIVER: `0x${"77".repeat(20)}`, CONTEXTKIT_NATIVE_ROBINHOOD_RECEIVER: `0x${"88".repeat(20)}`,
    CONTEXTKIT_NATIVE_FACILITATOR_URL: "https://facilitator.test", CONTEXTKIT_BASE_URL: "https://contextkit.test",
    CREDIT_BASE_RPC_URL: "https://base.test/", CONTEXTKIT_ROBINHOOD_RPC_URL: "https://robinhood.test/" };
  const amountUsd = chain === "base" ? 5 : 10;
  const account = privateKeyToAccount(generatePrivateKey());
  const payer = account.address.toLowerCase();
  const owner = `acct_${randomUUID()}`, neighbor = `acct_${randomUUID()}`;
  await db().insert(kvStore).values([owner, neighbor].map(id => ({ key: `account:${id}`, value: { id } })));
  const keys = new ApiKeyService();
  const key = (await keys.create({ environment: "live", name: "Native test funding", scopes: [agentTopUpScope] }, owner)).key;
  const other = (await keys.create({ environment: "live", name: "Native test neighbor", scopes: [agentTopUpScope] }, neighbor)).key;
  const app = new Hono<AppBindings>().route("/api", nativeCreditTopUpRoutes);
  const idempotency = randomUUID();
  const create = (id = idempotency, config = env) => app.request(path, { method: "POST", headers: {
    Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify({ payer, chain, amountUsd }) }, config);
  assert.equal((await create(idempotency, { ...env, CONTEXTKIT_NATIVE_TOPUPS_ENABLED: "false" })).status, 503);
  assert.equal((await create(idempotency, { ...env, CONTEXTKIT_BASE_URL: "https://contextkit.pro" })).status, 503);
  assert.equal((await create(idempotency, { ...env, CONTEXTKIT_BASE_URL: "https://www.contextkit.pro." })).status, 503);
  const made = await create();
  assert.equal(made.status, 201);
  type PublicInvoice = { id: string; paymentUrl: string; authorizationNonce: `0x${string}`; requirement: NativePaymentRequirement; status: string };
  const invoice = await made.json() as PublicInvoice;
  assert.deepEqual(await (await create()).json(), invoice);
  const status = (auth = key) => app.request(`${path}/${invoice.id}`, { headers: { Authorization: `Bearer ${auth}` } }, env);
  assert.equal((await status(other)).status, 404);
  const pay = (id = invoice.id, proof?: string) => app.request(`${path}/${id}/pay`, { method: "POST", headers: {
    Authorization: `Bearer ${key}`, ...(proof ? { "Payment-Signature": proof } : {}) } }, env);
  const quote = await pay();
  assert.equal(quote.status, 402);
  assert.equal(JSON.parse(Buffer.from(quote.headers.get("Payment-Required")!, "base64").toString()).accepts[0].network, config.network);

  const validBefore = Math.floor(Date.now() / 1000) + 120;
  const authorization = { from: account.address, to: invoice.requirement.payTo as `0x${string}`, value: BigInt(amountUsd * 1e6),
    validAfter: 0n, validBefore: BigInt(validBefore), nonce: invoice.authorizationNonce };
  const signature = await account.signTypedData({ domain: { name: config.name, version: config.version, chainId: config.chainId, verifyingContract: config.asset },
    types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
    primaryType: "TransferWithAuthorization", message: authorization });
  const proof = { x402Version: 2, resource: { url: invoice.paymentUrl }, accepted: invoice.requirement,
    payload: { signature, authorization: { ...authorization, value: authorization.value.toString(), validAfter: "0", validBefore: String(validBefore) } } };
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  const txHash = randomWord(), blockHash = randomWord();
  let settlements = 0, settled = false, rpcDown = false;
  const authLog = { address: config.asset, topics: ["0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5", topic(payer), invoice.authorizationNonce], transactionHash: txHash };
  const transfer = { address: config.asset, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(payer), topic(invoice.requirement.payTo)], data: word(amountUsd * 1e6) };
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    const target = String(url);
    if (target.startsWith("https://facilitator.test/")) {
      assert.equal(new Headers(init?.headers).get("Authorization"), null, "Do not forward a ContextKit key");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.paymentRequirements, invoice.requirement);
      if (target.endsWith("/verify")) return Response.json({ isValid: true, payer });
      assert.ok(target.endsWith("/settle"));
      settlements++;
      settled = true;
      throw new Error("ambiguous transport failure after broadcast");
    }
    assert.equal(target, chain === "base" ? env.CREDIT_BASE_RPC_URL : env.CONTEXTKIT_ROBINHOOD_RPC_URL);
    if (rpcDown) return Response.json({ error: "unavailable" }, { status: 503 });
    const { method, params } = JSON.parse(String(init?.body));
    const result: Record<string, unknown> = {
      eth_chainId: hex(config.chainId), eth_call: word(Number(settled)),
      eth_getBlockByNumber: { number: params[0] === "latest" ? "0x24" : params[0] === "safe" ? (settled ? "0x20" : "0x10") : params[0],
        timestamp: hex(validBefore - 5), hash: blockHash },
      eth_getLogs: settled ? [authLog] : [], eth_getTransactionReceipt: settled ? {
        status: "0x1", transactionHash: txHash, blockHash, blockNumber: "0x12", logs: [authLog, transfer]
      } : null
    };
    assert.ok(method in result);
    return Response.json({ result: result[method] });
  });

  const second = await (await create(randomUUID())).json() as PublicInvoice;
  assert.equal((await pay(second.id, encode({ ...proof, resource: { url: second.paymentUrl } }))).status, 422);
  assert.equal(settlements, 0);
  const sdk = new NativeX402Client({ baseUrl: env.CONTEXTKIT_BASE_URL, apiKey: key,
    fetch: ((url: string | URL, init?: RequestInit) => app.request(new URL(url).pathname, init, env)) as typeof fetch });
  const handle = await sdk.createInvoice({ chain, payer, amountUsd, idempotencyKey: idempotency });
  assert.equal(handle.invoice.id, invoice.id);
  assert.equal((await sdk.submitInvoice(handle, { chain, amountUsd, recipient: invoice.requirement.payTo }, account)).status, "pending");
  assert.equal((await pay(invoice.id, encode(proof))).status, 409);
  assert.equal(settlements, 1);
  assert.equal((await status()).headers.get("Retry-After"), "30");
  const credits = new CreditService();
  assert.equal(await credits.balance(owner), 0);
  const worker = new NativeCreditTopUpService({ ...env, CONTEXTKIT_NATIVE_TOPUPS_ENABLED: "false" });
  rpcDown = true;
  const firstCheck = Date.now() + 60_000;
  await worker.retryDue(firstCheck);
  assert.equal(await credits.balance(owner), 0);
  rpcDown = false;
  await Promise.all([worker.retryDue(firstCheck + 121_000), worker.retryDue(firstCheck + 121_000)]);
  await worker.retryDue(firstCheck + 300_000);
  const final = await (await status()).json() as { status: string; transactionHash: string };
  assert.equal(final.status, "credited");
  assert.equal(final.transactionHash, txHash);
  assert.equal((await sdk.invoiceStatus(invoice.id)).status, "credited");
  assert.equal(await credits.balance(owner), amountUsd);
  assert.equal((await credits.events(owner)).filter(e => e.requestId === invoice.id && e.type === "grant").length, 1);
  assert.equal(settlements, 1);
});
