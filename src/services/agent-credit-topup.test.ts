import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";
import { agentTopUpScope, agentTopUpUnits, agentTopUpUsdc, type AgentTopUpAmount } from "@/lib/agent-credit-topup";
import { parseAgentTopUpPayment } from "@/lib/agent-credit-topup-payment";
import { inspectBankrTopUpSettlement } from "@/lib/base-usdc";
import { agentCreditTopUpRoutes } from "@/routes/agent-credit-topups";
import { authRoutes } from "@/routes/auth";
import { ApiKeyService } from "@/services/api-key-service";
import { AgentCreditTopUpService } from "@/services/agent-credit-topup-service";
import type { AppBindings } from "@/types/bindings";
import { createBankrTopUpHandler } from "../../staging/agent-credit-topup/handler";

const router = `0x${"3".repeat(40)}`;
const recipient = `0x${"4".repeat(40)}`;
const deployer = `0x${"5".repeat(40)}`;
const tierUrl = (amount: AgentTopUpAmount) => `https://x402.bankr.bot/${deployer}/contextkit-credit-topup-${amount}`;
const rpcUrl = "https://base.example.test";
const appUrl = "https://staging.example.test";
const path = "/api/auth/credits/top-ups";
const callback = "/api/internal/credits/top-ups/bankr";
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const authorizationUsed = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const hex = (value: number) => `0x${value.toString(16)}`;
const word = (value: number) => `0x${value.toString(16).padStart(64, "0")}`;
const randomWord = () => `0x${randomBytes(32).toString("hex")}`;

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");

async function signedFixture(amountUsdc: AgentTopUpAmount) {
  const paymentUrl = tierUrl(amountUsdc);
  const signer = privateKeyToAccount(generatePrivateKey());
  const client = new x402Client();
  registerExactEvmScheme(client, { signer, networks: ["eip155:8453"] });
  const quote = {
    x402Version: 2, resource: { url: paymentUrl, description: "Test invoice", mimeType: "application/json" },
    accepts: [{ scheme: "exact", network: "eip155:8453", amount: agentTopUpUnits(amountUsdc).toString(), asset: agentTopUpUsdc,
      payTo: router, maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } }]
  };
  let proof = "";
  const paidFetch = wrapFetchWithPayment(async input => {
    const request = new Request(input);
    proof = request.headers.get("payment-signature") ?? "";
    return proof ? Response.json({ ok: true }) : Response.json(quote, {
      status: 402, headers: { "Payment-Required": encode(quote) }
    });
  }, client);
  assert.equal((await paidFetch(paymentUrl, { method: "POST" })).status, 200);
  assert.ok(proof);
  return { payer: signer.address.toLowerCase(), proof };
}

for (const amountUsdc of [5, 10] as const) test(`matches a ${amountUsdc} USDC x402 signature and rejects another tier, payer, or nonce`, async () => {
  const { payer, proof } = await signedFixture(amountUsdc);
  const paymentUrl = tierUrl(amountUsdc);
  const input = { paymentSignature: proof, verifiedPayer: payer, invoicePayer: payer, router, paymentUrl, amountUsdc, now: Date.now() };
  const payment = JSON.parse(Buffer.from(proof, "base64").toString());
  assert.equal((await parseAgentTopUpPayment(input))?.nonce, payment.payload.authorization.nonce);
  assert.equal(await parseAgentTopUpPayment({ ...input, amountUsdc: amountUsdc === 5 ? 10 : 5 }), null);
  assert.equal(await parseAgentTopUpPayment({ ...input, verifiedPayer: recipient }), null);
  assert.equal(await parseAgentTopUpPayment({ ...input, router: recipient }), null);
  assert.equal(await parseAgentTopUpPayment({ ...input, paymentUrl: paymentUrl + "-other" }), null);
  assert.equal(await parseAgentTopUpPayment({ ...input, now: input.now + 3_600_000 }), null);
  payment.payload.authorization.nonce = randomWord();
  assert.equal(await parseAgentTopUpPayment({ ...input, paymentSignature: encode(payment) }), null);
  payment.accepted.amount = "999999";
  assert.equal(await parseAgentTopUpPayment({ ...input, paymentSignature: encode(payment) }), null);
});

test("Bankr handler fails closed for missing or competing authorization headers", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected outbound call"); });
  const invoice = "ctop_" + "1".repeat(32) + "." + "2".repeat(64);
  for (const headers of [new Headers({ "x-402-payer": recipient }), new Headers({
    "x-402-payer": recipient, "payment-signature": "e30=", "x-payment": "e30="
  })]) {
    const response = await createBankrTopUpHandler(5)(new Request(tierUrl(5), { method: "POST", headers, body: JSON.stringify({ paymentToken: invoice }) }));
    assert.equal(response.status, 422);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

function chainFixture(payer: string, nonce: string, timestamp: number, units = 1_000_000) {
  const txHash = randomWord();
  const blockHash = randomWord();
  const nonceLog = { address: agentTopUpUsdc, transactionHash: txHash, topics: [authorizationUsed, topic(payer), nonce] };
  const state = {
    safeHeight: 19, timestamp, validNonce: nonce, used: false, available: true, visible: true,
    incoming: units, payout: units * 0.95, destination: recipient
  };
  const respond = (init?: RequestInit) => {
    if (!state.available) return Response.json({ error: { message: "stub RPC down" } }, { status: 503 });
    const { method, params } = JSON.parse(String(init?.body));
    if (method === "eth_getLogs") {
      assert.deepEqual(params[0].topics, [authorizationUsed, topic(payer), nonce]);
      assert.equal(params[0].address, agentTopUpUsdc);
    }
    const result: Record<string, unknown> = {
      eth_chainId: "0x2105",
      eth_blockNumber: "0x10",
      eth_call: word(Number(state.used)),
      eth_getBlockByNumber: { number: params[0] === "safe" ? hex(state.safeHeight) : params[0], hash: blockHash, timestamp: hex(state.timestamp) },
      eth_getLogs: state.visible && state.safeHeight >= 18 ? [nonceLog] : [],
      eth_getTransactionReceipt: { status: "0x1", to: router, blockNumber: "0x12", blockHash, transactionHash: txHash, logs: [
        { ...nonceLog, topics: [authorizationUsed, topic(payer), state.validNonce] },
        { address: agentTopUpUsdc, topics: [transfer, topic(payer), topic(router)], data: word(state.incoming) },
        { address: agentTopUpUsdc, topics: [transfer, topic(router), topic(state.destination)], data: word(state.payout) }
      ] }
    };
    assert.ok(method in result, `Unexpected RPC method: ${method}`);
    return Response.json({ result: result[method] });
  };
  return { state, txHash, respond };
}

test("Base verifier needs the exact nonce, gross payment, approved payout, and a safe block", async (t) => {
  const payer = `0x${"6".repeat(40)}`;
  const nonce = randomWord();
  const chain = chainFixture(payer, nonce, 500);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, rpcUrl);
    return chain.respond(init);
  });
  const input = { rpcUrl, token: agentTopUpUsdc, payer, router, recipient, amount: 1_000_000n,
    nonce, fromBlock: "0x11", validAfter: 470, validBefore: 510 };
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "confirmed", txHash: chain.txHash });
  chain.state.validNonce = randomWord();
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "mismatch" });
  chain.state.validNonce = nonce;
  chain.state.destination = payer;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "mismatch" });
  chain.state.destination = recipient;
  chain.state.payout = 949_999;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "mismatch" });
  chain.state.payout = 1_000_000;
  chain.state.incoming = 999_999;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "mismatch" });
  chain.state.incoming = 1_000_000;
  chain.state.safeHeight = 17;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "pending" });
  chain.state.safeHeight = 19;
  chain.state.visible = false;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "pending" });
  chain.state.timestamp = 510;
  assert.deepEqual(await inspectBankrTopUpSettlement(input), { status: "expired" });
});

const dbUrl = process.env.TOPUP_TEST_DATABASE_URL;

for (const amountUsdc of [5, 10] as const) test(`a ${amountUsdc} USDC invoice credits its exact amount once even with concurrent workers`,
  { skip: !dbUrl }, async (t) => {
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(dbUrl!).hostname), "Use disposable local PostgreSQL only");
    const env = {
      CONTEXTKIT_AGENT_TOPUPS_ENABLED: "true", CONTEXTKIT_SETTLEMENT_WORKER_ENABLED: "true",
      CONTEXTKIT_AGENT_TOPUP_INVOICE_SECRET: randomBytes(32).toString("base64url"),
      CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN: randomBytes(32).toString("base64url"),
      CONTEXTKIT_AGENT_TOPUP_BANKR_DEPLOYER: deployer, CONTEXTKIT_AGENT_TOPUP_BANKR_ROUTER: router,
      CONTEXTKIT_AGENT_TOPUP_BANKR_RECIPIENT: recipient, CREDIT_BASE_RPC_URL: rpcUrl
    };
    const settings = { DATABASE_URL: dbUrl!, CONTEXTKIT_AGENT_TOPUP_BACKEND_URL: appUrl,
      CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN: env.CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN };
    for (const [key, value] of Object.entries(settings)) {
      const previous = process.env[key];
      process.env[key] = value;
      t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    }
    const { payer, proof } = await signedFixture(amountUsdc);
    const payment = JSON.parse(Buffer.from(proof, "base64").toString()).payload.authorization;
    let chain = chainFixture(payer, payment.nonce, Number(payment.validBefore) - 5, Number(agentTopUpUnits(amountUsdc)));
    const app = new Hono<AppBindings>().route("/api", agentCreditTopUpRoutes).route("/api", authRoutes);
    t.mock.method(globalThis, "fetch", async (url: URL | string, init?: RequestInit) => {
      if (String(url) === rpcUrl) return chain.respond(init);
      assert.equal(String(url), appUrl + callback);
      assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${env.CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN}`);
      assert.deepEqual(Object.keys(JSON.parse(String(init?.body))).sort(), ["amountUsdc", "payer", "paymentSignature", "paymentToken"]);
      return app.request(String(url), init, env);
    });

    const owner = `acct_${randomUUID()}`;
    const neighbor = `acct_${randomUUID()}`;
    await db().insert(kvStore).values([owner, neighbor].map(id => ({ key: `account:${id}`, value: { id } })));
    const keys = new ApiKeyService();
    const key = (await keys.create({ environment: "live", name: "Test funding owner", scopes: [agentTopUpScope] }, owner)).key;
    const other = (await keys.create({ environment: "live", name: "Other funding owner", scopes: [agentTopUpScope] }, neighbor)).key;
    const noScope = (await keys.create({ environment: "live", name: "No funding scope", scopes: ["context:write"] }, owner)).key;
    const testKey = (await keys.create({ environment: "test", name: "Test-mode funding key", scopes: [agentTopUpScope] }, owner)).key;
    const idempotencyKey = randomUUID();
    const create = (auth: string, nonce = idempotencyKey, body: Record<string, unknown> = { payer, amountUsdc }, config = env) => app.request(path, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}`, "Idempotency-Key": nonce },
      body: JSON.stringify(body)
    }, config);
    assert.equal((await create(noScope)).status, 403);
    assert.equal((await create(testKey)).status, 403);
    assert.equal((await create(key, idempotencyKey, { payer, amountUsdc }, { ...env, CONTEXTKIT_AGENT_TOPUPS_ENABLED: "false" })).status, 503);
    assert.equal((await create(key, idempotencyKey, { payer, amountUsdc, ownerId: neighbor })).status, 400);
    assert.equal((await create(key, idempotencyKey, { payer, amountUsdc: 1 })).status, 400);
    const created = await create(key);
    assert.equal(created.status, 201);
    assert.equal(created.headers.get("cache-control"), "no-store");
    const invoice = await created.json() as { id: string; status: string; paymentToken: string; paymentUrl: string; amountUsdc: number; creditUsd: number };
    assert.equal(invoice.status, "awaiting_payment");
    assert.equal(invoice.paymentUrl, tierUrl(amountUsdc));
    assert.equal(invoice.amountUsdc, amountUsdc);
    assert.equal(invoice.creditUsd, amountUsdc);
    const replay = await create(key);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), invoice);
    const otherTier = amountUsdc === 5 ? 10 : 5;
    assert.equal((await create(key, idempotencyKey, { payer: `0x${"7".repeat(40)}`, amountUsdc })).status, 409);
    assert.equal((await create(key, idempotencyKey, { payer, amountUsdc: otherTier })).status, 409);

    const get = (auth: string, url = `${path}/${invoice.id}`) => app.request(url, { headers: { Authorization: `Bearer ${auth}` } }, env);
    assert.equal((await get(other)).status, 404);
    const ledger = async () => (await (await get(key, "/api/auth/credits")).json()) as { balanceUsd: number; events: { type: string; requestId: string; amountUsd: number }[] };
    assert.equal((await ledger()).balanceUsd, 0);
    const invoke = (paymentToken = invoice.paymentToken, signature = proof, tier = amountUsdc) => createBankrTopUpHandler(tier)(new Request(tierUrl(tier), {
      method: "POST", headers: { "x-402-payer": payer, "payment-signature": signature }, body: JSON.stringify({ paymentToken })
    }));

    assert.equal((await invoke(invoice.paymentToken, "e30=")).status, 422);
    assert.equal((await invoke(invoice.paymentToken, proof, otherTier)).status, 422);
    assert.equal((await app.request(callback, { method: "POST", headers: { Authorization: `Bearer ${key}` } }, env)).status, 401);
    chain.state.used = true;
    assert.equal((await invoke()).status, 409);
    chain.state.used = false;
    chain.state.available = false;
    assert.equal((await invoke()).status, 503);
    const unpaid = await (await get(key)).json() as { status: string };
    assert.equal(unpaid.status, "awaiting_payment");
    chain.state.available = true;
    const [a, b] = await Promise.all([invoke(), invoke()]);
    assert.deepEqual([a.status, b.status].sort(), [202, 409]);
    const pending = await get(key);
    assert.equal(pending.headers.get("retry-after"), "30");
    const data = await pending.json() as { status: string; paymentToken?: string };
    assert.equal(data.status, "pending");
    assert.equal(data.paymentToken, undefined);
    assert.equal((await ledger()).balanceUsd, 0);
    const duplicate = await (await create(other, randomUUID())).json() as { paymentToken: string };
    assert.equal((await invoke(duplicate.paymentToken)).status, 409);

    chain.state.available = false;
    const worker = new AgentCreditTopUpService(env);
    await worker.retryDue();
    assert.equal((await ledger()).balanceUsd, 0);
    assert.equal((await (await get(key)).json() as { status: string }).status, "pending");

    chain.state.available = true;
    chain.state.safeHeight = 17;
    const retryAt = Date.now() + 121_000;
    await new AgentCreditTopUpService(env).retryDue(retryAt);
    assert.equal((await ledger()).balanceUsd, 0);
    chain.state.safeHeight = 19;
    const settledAt = retryAt + 31_000;
    const paused = { ...env, CONTEXTKIT_AGENT_TOPUPS_ENABLED: "false" };
    await Promise.all([new AgentCreditTopUpService(paused).retryDue(settledAt), worker.retryDue(settledAt)]);
    await worker.retryDue(settledAt + 600_000);
    const credited = await (await get(key)).json() as { status: string; transactionHash: string };
    assert.equal(credited.status, "credited");
    assert.equal(credited.transactionHash, chain.txHash);
    assert.equal((await ledger()).balanceUsd, amountUsdc);
    const grants = (await ledger()).events.filter(event => event.type === "grant" && event.requestId === invoice.id);
    assert.deepEqual(grants.map(event => event.amountUsd), [amountUsdc]);
    const otherLedger = await (await get(other, "/api/auth/credits")).json() as { balanceUsd: number };
    assert.equal(otherLedger.balanceUsd, 0);
    assert.equal((await invoke()).status, 409);

    if (amountUsdc === 5) {
      const id = `ctop_${randomBytes(16).toString("hex")}`;
      const unusedId = `ctop_${randomBytes(16).toString("hex")}`;
      const nonce = randomWord();
      chain = chainFixture(payer, nonce, 500);
      const legacy = { ownerId: owner, apiKeyId: "legacy", payer, router, recipient,
        paymentUrl: `https://x402.bankr.bot/${deployer}/contextkit-credit-topup`, expiresAt: new Date(Date.now() + 60_000).toISOString() };
      await db().insert(kvStore).values([
        { key: `agent-credit-top-up:${unusedId}`, value: { ...legacy, id: unusedId, status: "awaiting_payment" } },
        { key: `agent-credit-top-up:${id}`, value: { ...legacy, id, status: "pending", nextCheckAt: new Date().toISOString(),
          authorization: { payer, nonce, fromBlock: "0x11", validAfter: 450, validBefore: 550 } } }
      ]);
      assert.equal((await (await get(key, `${path}/${unusedId}`)).json() as { status: string }).status, "expired");
      await worker.retryDue(settledAt);
      const legacyGrants = (await ledger()).events.filter(event => event.type === "grant" && event.requestId === id);
      assert.deepEqual(legacyGrants.map(event => event.amountUsd), [1]);
      assert.equal((await ledger()).balanceUsd, 6);
    }
  });
