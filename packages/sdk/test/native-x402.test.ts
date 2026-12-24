import assert from "node:assert/strict";
import test from "node:test";
import { recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { NativeX402Client, NativeX402ClientError, type NativeEvmSigner, type NativePermit2TypedData, type NativeTransferTypedData, type NativeX402Chain } from "../src/index";

const origin = "https://native.test", apiKey = "ck_live_fixture_only";
const recipient = `0x${"22".repeat(20)}`;
const wallet = privateKeyToAccount(`0x${"11".repeat(32)}` as `0x${string}`);
const operationId = `xop_${"ab".repeat(16)}`, invoiceId = `ntop_${"cd".repeat(16)}`;
const token = `privateFixtureToken.${"ab".repeat(32)}`;
const invoiceNonce = `0x${"88".repeat(32)}`;
const networks = {
  base: { network: "eip155:8453", chainId: 8453, asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", name: "USD Coin", version: "2" },
  robinhood: { network: "eip155:4663", chainId: 4663, asset: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", symbol: "USDG", name: "Global Dollar", version: "1" }
} as const;
const operationPath = `/api/x402/operations/${operationId}`;
const invoicePath = `/api/auth/credits/native-top-ups/${invoiceId}`;
const allChains = ["base", "robinhood"] as const;

function requirement(chain: NativeX402Chain, cost: number) {
  const config = networks[chain];
  return { scheme: "exact", network: config.network, asset: config.asset, payTo: recipient, amount: String(Math.round(cost * 1_000_000)),
    maxTimeoutSeconds: 300, extra: { name: config.name, version: config.version, assetTransferMethod: "eip3009" } };
}

function proof(header: string) { return JSON.parse(Buffer.from(header, "base64").toString("utf8")); }

for (const chain of allChains) test(`native SDK ${chain} operation protects the account key, pins terms and resumes an ambiguous payment without signing again`, async () => {
  const account = chain === "robinhood", path = account ? "/api/skills/compile" : "/api/x402/memory-enrichment";
  const cost = account ? 0.29 : 0.19;
  const resource = { url: origin + path, description: "ContextKit fixture", mimeType: "application/json" };
  const extensions = { "contextkit-operation": { info: { id: operationId, token, statusPath: operationPath } } };
  const quote = { x402Version: 2, resource, accepts: allChains.map(c => requirement(c, cost)), extensions };
  const body = { messages: [{ role: "user", content: "Fixture" }] }, bodyJson = JSON.stringify(body);
  let paymentAttempts = 0, signatures = 0, statusPolls = 0, resumed = 0;
  let data: NativeTransferTypedData | undefined;
  const signer: NativeEvmSigner = { address: wallet.address, signTypedData: async input => {
    signatures++;
    assert.equal(input.primaryType, "TransferWithAuthorization");
    data = input as NativeTransferTypedData;
    assert.equal(input.domain.chainId, networks[chain].chainId);
    assert.equal(input.domain.verifyingContract, networks[chain].asset);
    assert.equal((input as NativeTransferTypedData).message.value, BigInt(Math.round(cost * 1_000_000)));
    return wallet.signTypedData(input as NativeTransferTypedData);
  } };
  const fetcher = (async (url: unknown, init?: RequestInit) => {
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), account ? `Bearer ${apiKey}` : null);
    if (url === origin + operationPath) {
      assert.equal(headers.get("Payment-Signature"), null);
      assert.equal(headers.get("X-ContextKit-Operation-Token"), token);
      statusPolls++;
      return Response.json({ id: operationId, status: "funded", network: networks[chain].network, asset: networks[chain].symbol,
        amountUsd: cost, payer: wallet.address, statusPath: operationPath });
    }
    assert.equal(url, origin + path);
    assert.equal(init?.body, bodyJson);
    const signed = headers.get("Payment-Signature");
    if (signed) {
      paymentAttempts++;
      const payload = proof(signed);
      assert.deepEqual(payload.extensions, extensions);
      assert.deepEqual(payload.accepted, requirement(chain, cost));
      assert.equal(payload.payload.authorization.nonce, data?.message.nonce);
      assert.equal(await recoverTypedDataAddress({ ...data!, signature: payload.payload.signature }), wallet.address);
      assert.doesNotMatch(JSON.stringify(payload), new RegExp(apiKey));
      throw new Error("simulated lost settlement response");
    }
    if (headers.get("X-ContextKit-Operation-Token")) {
      assert.equal(headers.get("X-ContextKit-Operation-Token"), token);
      resumed++;
      return Response.json({ result: "complete" });
    }
    assert.equal(headers.get("X-ContextKit-Payment-Mode"), "x402");
    return Response.json(quote, { status: 402 });
  }) as typeof fetch;
  const client = new NativeX402Client({ baseUrl: origin, apiKey: account ? apiKey : undefined, fetch: fetcher });
  const handle = await client.quoteOperation(path, body);
  const correct = { chain, amountUsd: cost, recipient };
  await assert.rejects(client.submitOperation(handle, { ...correct, amountUsd: cost + 0.01 }, signer), /approved chain/);
  await assert.rejects(client.submitOperation(handle, { ...correct, recipient: `0x${"33".repeat(20)}` }, signer), /approved chain/);
  assert.equal(signatures, 0);
  await assert.rejects(client.submitOperation(handle, correct, signer), (error: unknown) => error instanceof NativeX402ClientError && error.paymentId === operationId);
  await assert.rejects(client.submitOperation(handle, correct, signer), /already attempted/);
  assert.equal((await client.operationStatus(handle)).status, "funded");
  assert.deepEqual(await (await client.resumeOperation(handle)).json(), { result: "complete" });
  assert.deepEqual([paymentAttempts, signatures, statusPolls, resumed], [1, 1, 1, 1]);
});

for (const chain of allChains) test(`native SDK ${chain} funding signs the exact server invoice nonce and checks settlement without a new payment`, async () => {
  const cost = chain === "base" ? 5 : 10, terms = requirement(chain, cost);
  const paymentUrl = `${origin}${invoicePath}/pay`;
  const resource = { url: paymentUrl, description: "ContextKit credit invoice", mimeType: "application/json" };
  const extensions = { "contextkit-invoice": { info: { id: invoiceId, authorizationNonce: invoiceNonce } } };
  const invoice = { id: invoiceId, status: "awaiting_payment", chain, network: networks[chain].network, asset: networks[chain].symbol,
    amountUsd: cost, creditUsd: cost, expiresAt: new Date(Date.now() + 120_000).toISOString(), paymentUrl, authorizationNonce: invoiceNonce, requirement: terms };
  const { paymentUrl: _url, authorizationNonce: _nonce, requirement: _terms, ...status } = invoice;
  const payer = wallet.address.toLowerCase(), idempotencyKey = "invoice_fixture_2026";
  const signedData: NativeTransferTypedData[] = [];
  let submitted = 0, createCalls = 0, changedQuote = true;
  const signer: NativeEvmSigner = { address: wallet.address, signTypedData: async data => {
    signedData.push(data as NativeTransferTypedData); return wallet.signTypedData(data as NativeTransferTypedData);
  } };
  const fetcher = (async (url: unknown, init?: RequestInit) => {
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${apiKey}`);
    if (url === `${origin}/api/auth/credits/native-top-ups`) {
      createCalls++;
      assert.equal(headers.get("Idempotency-Key"), idempotencyKey);
      assert.deepEqual(JSON.parse(String(init?.body)), { chain, payer, amountUsd: cost });
      return Response.json(invoice, { status: createCalls === 1 ? 201 : 200 });
    }
    if (url === origin + invoicePath) {
      assert.equal(headers.get("Payment-Signature"), null);
      return Response.json({ ...status, status: "credited" });
    }
    assert.equal(url, paymentUrl);
    const signed = headers.get("Payment-Signature");
    if (!signed) return Response.json({ x402Version: 2, resource, accepts: [terms], extensions: changedQuote ?
      { "contextkit-invoice": { info: { id: invoiceId, authorizationNonce: `0x${"99".repeat(32)}` } } } : extensions }, { status: 402 });
    submitted++;
    const payload = proof(signed);
    assert.equal(payload.payload.authorization.nonce, invoiceNonce);
    assert.equal(payload.payload.authorization.from, payer);
    assert.equal(payload.payload.authorization.value, String(cost * 1_000_000));
    assert.deepEqual(payload.extensions, extensions);
    assert.equal(await recoverTypedDataAddress({ ...signedData[0], signature: payload.payload.signature }), wallet.address);
    assert.ok(Number(payload.payload.authorization.validBefore) < Math.floor(Date.parse(invoice.expiresAt) / 1000));
    return Response.json({ ...status, status: "pending" }, { status: 202 });
  }) as typeof fetch;
  const client = new NativeX402Client({ baseUrl: origin, apiKey, fetch: fetcher });
  const handle = await client.createInvoice({ chain, payer: wallet.address, amountUsd: cost, idempotencyKey });
  assert.deepEqual(await client.createInvoice({ chain, payer: wallet.address, amountUsd: cost, idempotencyKey }), handle);
  const approval = { chain, amountUsd: cost, recipient };
  await assert.rejects(client.submitInvoice(handle, approval, signer), /changed the original invoice terms/);
  assert.equal(signedData.length, 0);
  changedQuote = false;
  assert.equal((await client.submitInvoice(handle, approval, signer)).status, "pending");
  await assert.rejects(client.submitInvoice(handle, approval, signer), /already attempted/);
  assert.equal((await client.invoiceStatus(invoiceId)).status, "credited");
  assert.deepEqual([submitted, signedData.length], [1, 1]);
});

const permit2Proxy = "0x402085c248eea27d92e8b30b2c58ed07f9e20001";
const permit2Address = "0x000000000022d473030f116ddee9f6b43ac78ba3";

function permit2Requirement(chain: NativeX402Chain, cost: number) {
  return { ...requirement(chain, cost), extra: { ...requirement(chain, cost).extra, assetTransferMethod: "permit2" as const } };
}

for (const chain of allChains) test(`native SDK ${chain} Permit2 signing is explicit and pins the proxy spender, token, recipient and invoice nonce`, async () => {
  const cost = 0.19, path = "/api/x402/memory-enrichment";
  const resource = { url: origin + path, description: "ContextKit fixture", mimeType: "application/json" };
  const extensions = { "contextkit-operation": { info: { id: operationId, token, statusPath: operationPath } } };
  const quote = { x402Version: 2, resource, accepts: allChains.flatMap(c => [requirement(c, cost), permit2Requirement(c, cost)]), extensions };
  const body = { messages: [{ role: "user", content: "Fixture" }] };
  let signed: NativePermit2TypedData | undefined;
  const signer: NativeEvmSigner = { address: wallet.address, signTypedData: async input => {
    assert.equal(input.primaryType, "PermitWitnessTransferFrom");
    signed = input as NativePermit2TypedData;
    return wallet.signTypedData(input as NativePermit2TypedData);
  } };
  const fetcher = (async (url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const payment = headers.get("Payment-Signature");
    if (payment) {
      const payload = proof(payment);
      assert.equal(payload.accepted.extra.assetTransferMethod, "permit2");
      assert.equal(payload.payload.permit2Authorization.spender, permit2Proxy);
      assert.equal(payload.payload.permit2Authorization.permitted.token, networks[chain].asset);
      assert.equal(payload.payload.permit2Authorization.witness.to, recipient);
      assert.equal(await recoverTypedDataAddress({ ...signed!, signature: payload.payload.signature }), wallet.address);
      return Response.json({ id: operationId, status: "pending", network: networks[chain].network, asset: networks[chain].symbol,
        amountUsd: cost, payer: wallet.address, statusPath: operationPath }, { status: 202 });
    }
    assert.equal(url, origin + path);
    return Response.json(quote, { status: 402 });
  }) as typeof fetch;
  const client = new NativeX402Client({ baseUrl: origin, fetch: fetcher });
  const handle = await client.quoteOperation(path, body);
  await assert.rejects(client.submitOperation(handle, { chain, amountUsd: cost, recipient: `0x${"33".repeat(20)}`, transferMethod: "permit2" }, {
    address: wallet.address, signTypedData: async () => { throw new Error("must not sign a mismatched recipient"); }
  }), /approved chain/);
  const status = await client.submitOperation(handle, { chain, amountUsd: cost, recipient, transferMethod: "permit2" }, signer);
  assert.equal(status.status, "pending");
  assert.equal(signed?.domain.verifyingContract, permit2Address);
  assert.equal(signed?.message.spender, permit2Proxy);
});

for (const chain of allChains) test(`native SDK ${chain} Permit2 invoice signs the server nonce as a uint256 and keeps the original terms`, async () => {
  const cost = chain === "base" ? 5 : 10;
  const terms = requirement(chain, cost), permit2Terms = permit2Requirement(chain, cost);
  const paymentUrl = `${origin}${invoicePath}/pay`;
  const resource = { url: paymentUrl, description: "ContextKit credit invoice", mimeType: "application/json" };
  const extensions = { "contextkit-invoice": { info: { id: invoiceId, authorizationNonce: invoiceNonce } } };
  const invoice = { id: invoiceId, status: "awaiting_payment", chain, network: networks[chain].network, asset: networks[chain].symbol,
    amountUsd: cost, creditUsd: cost, expiresAt: new Date(Date.now() + 120_000).toISOString(), paymentUrl, authorizationNonce: invoiceNonce,
    requirement: terms, permit2Requirement: permit2Terms };
  const { paymentUrl: _url, authorizationNonce: _nonce, requirement: _terms, permit2Requirement: _permit2, ...status } = invoice;
  let signed: NativePermit2TypedData | undefined;
  const signer: NativeEvmSigner = { address: wallet.address, signTypedData: async data => {
    signed = data as NativePermit2TypedData; return wallet.signTypedData(data as NativePermit2TypedData);
  } };
  const fetcher = (async (url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (url === `${origin}/api/auth/credits/native-top-ups`) return Response.json(invoice, { status: 201 });
    const payment = headers.get("Payment-Signature");
    if (!payment) return Response.json({ x402Version: 2, resource, accepts: [terms, permit2Terms], extensions }, { status: 402 });
    const payload = proof(payment);
    assert.equal(payload.payload.permit2Authorization.nonce, BigInt(invoiceNonce).toString());
    assert.equal(payload.accepted.extra.assetTransferMethod, "permit2");
    assert.equal(await recoverTypedDataAddress({ ...signed!, signature: payload.payload.signature }), wallet.address);
    return Response.json({ ...status, status: "pending" }, { status: 202 });
  }) as typeof fetch;
  const client = new NativeX402Client({ baseUrl: origin, apiKey, fetch: fetcher });
  const handle = await client.createInvoice({ chain, payer: wallet.address, amountUsd: cost, idempotencyKey: "invoice_permit2_2026" });
  assert.equal((await client.submitInvoice(handle, { chain, amountUsd: cost, recipient, transferMethod: "permit2" }, signer)).status, "pending");
});

test("native SDK fails closed for production origins, missing Marketplace account identity and untrusted paths", async () => {
  for (const baseUrl of ["https://contextkit.pro", "https://www.contextkit.pro.", "http://native.test", `${origin}/not-an-origin`]) {
    assert.throws(() => new NativeX402Client({ baseUrl }), /staging preview/);
  }
  const client = new NativeX402Client({ baseUrl: origin, fetch: (async () => { assert.fail("Should reject before fetching"); }) as typeof fetch });
  await assert.rejects(client.quoteOperation("/api/skills/compile", {}), /API key is required/);
  await assert.rejects(client.quoteOperation("https://wrong.test" as "/api/x402/summarize", {}), /Unsupported/);
  await assert.rejects(client.createInvoice({ chain: "base", payer: wallet.address, amountUsd: 5, idempotencyKey: "invoice_fixture_2026" }), /API key is required/);
});
