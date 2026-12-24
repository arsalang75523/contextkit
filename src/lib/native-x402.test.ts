import test from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { endpointPricing } from "./pricing";
import { nativeServices, nativeX402Catalog } from "./native-x402-catalog";
import { nativeAuthorizationKey, nativePaymentQuote, nativePaymentRequirement, nativePermit2Address, nativePermit2ProxyAddress,
  nativeX402Chains, parseNativePayment, type NativeX402Chain } from "./native-x402";
import { checkpointNativeAuthorization, inspectNativeAuthorization, nativePayoutCheckpoint, verifyNativePayoutReceipt } from "./native-x402-receipt";
import type { BillableEndpoint } from "@/types/api";

const account = privateKeyToAccount(`0x${"11".repeat(32)}` as `0x${string}`);
const recipients = { base: `0x${"22".repeat(20)}`, robinhood: `0x${"33".repeat(20)}` };
const now = 2_000_000_000_000;
const seconds = now / 1000;
const resourceUrl = "https://staging.contextkit.test/x402/operation";
const nonce = `0x${"44".repeat(32)}` as `0x${string}`;
const txHash = `0x${"55".repeat(32)}`;
const blockHash = `0x${"66".repeat(32)}`;

async function fixture(chain: NativeX402Chain) {
  const config = nativeX402Chains[chain];
  const requirement = nativePaymentRequirement(chain, 0.29, recipients[chain]);
  const authorization = { from: account.address, to: recipients[chain] as `0x${string}`, value: 290_000n,
    validAfter: 0n, validBefore: BigInt(seconds + 300), nonce };
  const signature = await account.signTypedData({
    domain: { name: config.name, version: config.version, chainId: config.chainId, verifyingContract: config.asset },
    types: { TransferWithAuthorization: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }
    ] }, primaryType: "TransferWithAuthorization", message: authorization
  });
  return { x402Version: 2, resource: { url: resourceUrl }, accepted: requirement,
    payload: { signature, authorization: { ...authorization, value: "290000", validAfter: "0", validBefore: String(seconds + 300) } } };
}

const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
const requirements = nativePaymentQuote("skill-compile", recipients);
const parse = (value: unknown, options = {}) => parseNativePayment({ header: encoded(value), resourceUrl, requirements, now, ...options });

test("all paid services and $5/$10 invoices quote exact six-decimal amounts on both canonical assets", () => {
  for (const endpoint of Object.keys(endpointPricing) as BillableEndpoint[]) {
    const quotes = nativePaymentQuote(endpoint, recipients);
    assert.deepEqual(quotes.map(q => q.network), ["eip155:8453", "eip155:4663"]);
    for (const q of quotes) assert.equal(q.amount, String(Math.round(endpointPricing[endpoint] * 1e6)));
    assert.equal(quotes[0].asset, nativeX402Chains.base.asset);
    assert.equal(quotes[1].asset, nativeX402Chains.robinhood.asset);
    assert.deepEqual(quotes.map(q => q.extra.name), ["USD Coin", "Global Dollar"]);
  }
  assert.deepEqual(nativePaymentQuote("credit-top-up-5", recipients).map(q => q.amount), ["5000000", "5000000"]);
  assert.deepEqual(nativePaymentQuote("credit-top-up-10", recipients).map(q => q.amount), ["10000000", "10000000"]);
  assert.throws(() => nativePaymentRequirement("base", 0.0000001, recipients.base));
  assert.throws(() => nativePaymentRequirement("robinhood", 0.29, `0x${"00".repeat(20)}`));
});

test("the advertised staging catalog uses the actual endpoint prices and never advertises payable URLs while disabled", () => {
  const origin = "https://staging.contextkit.test";
  const enabled = nativeX402Catalog(origin, true), disabled = nativeX402Catalog(origin, false);
  assert.equal(enabled.acceptingPayments, true);
  assert.equal(disabled.acceptingPayments, false);
  assert.equal(disabled.status, "disabled");
  assert.equal(enabled.transferMethod, "eip3009");
  assert.deepEqual(enabled.transferMethods, ["eip3009"]);
  assert.deepEqual(nativeX402Catalog(origin, true, true).transferMethods, ["eip3009", "permit2"]);
  assert.deepEqual(nativeX402Catalog(origin, false, true).transferMethods, ["eip3009"]);
  assert.deepEqual(enabled.creditInvoices.amountsUsd, [5, 10]);
  const pricedEndpoints = new Set(nativeServices.map(s => s.endpoint));
  assert.deepEqual([...pricedEndpoints].sort(), Object.keys(endpointPricing).sort());
  for (const [index, service] of enabled.services.entries()) {
    assert.equal(service.url, origin + service.path);
    assert.equal(service.priceUsd, endpointPricing[nativeServices[index].endpoint]);
    assert.equal(service.accountRequired, !service.path.startsWith("/api/x402/"));
    assert.equal(disabled.services[index].url, undefined);
  }
});

test("base and Robinhood signatures verify locally; neither can be replayed across chains or terms", async () => {
  const base = await fixture("base"), rh = await fixture("robinhood");
  const b = await parse(base), r = await parse(rh);
  assert.equal(b?.authorization.chain, "base");
  assert.equal(r?.authorization.chain, "robinhood");
  assert.notEqual(nativeAuthorizationKey(b!.authorization), nativeAuthorizationKey(r!.authorization));

  assert.equal(await parse({ ...rh, accepted: base.accepted }), null);
  assert.equal(await parse({ ...rh, payload: { ...rh.payload, signature: base.payload.signature } }), null);
  assert.equal(await parse({ ...rh, accepted: { ...rh.accepted, asset: nativeX402Chains.base.asset } }), null);
  assert.equal(await parse({ ...rh, accepted: { ...rh.accepted, amount: "290001" } }), null);
  assert.equal(await parse({ ...rh, resource: { url: resourceUrl + "/wrong" } }), null);
  assert.equal(await parse({ ...rh, payload: { ...rh.payload, authorization: { ...rh.payload.authorization, to: recipients.base } } }), null);
  assert.equal(await parse(rh, { now: now + 300_000 }), null);
  assert.equal(await parse(rh, { expectedPayer: recipients.base }), null);
  assert.equal(await parse(rh, { expectedNonce: `0x${"99".repeat(32)}` }), null);
});

const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const usedTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
const quantity = (n: number) => `0x${n.toString(16)}`;
const amountWord = `0x${(290000).toString(16).padStart(64, "0")}`;

function rpcFixture(chain: NativeX402Chain, options: { safeHeight?: number; wrongChain?: boolean; used?: boolean;
  noNonce?: boolean; wrongAmount?: boolean; wrongRecipient?: boolean; noLogs?: boolean; receiptMissing?: boolean; later?: boolean;
  multipleTransfers?: boolean } = {}) {
  const config = nativeX402Chains[chain];
  const safeHeight = options.safeHeight ?? 110;
  const block = (height: number) => ({ hash: blockHash, number: quantity(height), timestamp: quantity(seconds + (options.later ? 301 : 10)) });
  const authLog = { address: config.asset, topics: [usedTopic, topic(account.address), nonce], data: "0x", transactionHash: txHash };
  const transfer = { address: config.asset, topics: [transferTopic, topic(account.address), topic(options.wrongRecipient ? recipients[chain === "base" ? "robinhood" : "base"] : recipients[chain])],
    data: options.wrongAmount ? `0x${"00".repeat(32)}` : amountWord, transactionHash: txHash };
  return (async (_url: unknown, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body));
    let result: unknown;
    switch (method) {
      case "eth_chainId": result = quantity(options.wrongChain ? 1 : config.chainId); break;
      case "eth_call": result = `0x${String(options.used ? 1 : 0).padStart(64, "0")}`; break;
      case "eth_getBlockByNumber": result = block(params[0] === "latest" ? safeHeight + 20 : params[0] === "safe" ? safeHeight : Number(params[0])); break;
      case "eth_getLogs": result = options.noLogs || Number(params[0].toBlock) < 105 ? [] : [authLog]; break;
      case "eth_getTransactionReceipt": result = options.receiptMissing ? null : { transactionHash: txHash, status: "0x1",
        blockHash, blockNumber: quantity(105), logs: options.multipleTransfers ? [transfer, transfer] : options.noNonce ? [transfer] : [authLog, transfer] }; break;
      default: throw new Error(`unexpected RPC method ${method}`);
    }
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  }) as typeof fetch;
}

test("both chains require an unused authorization and an exact, safe, canonical on-chain receipt", async () => {
  for (const chain of ["base", "robinhood"] as const) {
    const a = (await parse(await fixture(chain)))!.authorization;
    const request = { authorization: a, rpcUrl: nativeX402Chains[chain].rpcUrl, fromBlock: quantity(100) };
    assert.equal(await checkpointNativeAuthorization({ ...request, fetcher: rpcFixture(chain) }), quantity(110));
    assert.equal(await checkpointNativeAuthorization({ ...request, fetcher: rpcFixture(chain, { used: true }) }), null);
    await assert.rejects(checkpointNativeAuthorization({ ...request, fetcher: rpcFixture(chain, { wrongChain: true }) }), /native_rpc_unavailable/);
    assert.deepEqual(await inspectNativeAuthorization({ ...request, fetcher: rpcFixture(chain) }), { status: "confirmed", txHash });
    assert.equal((await inspectNativeAuthorization({ ...request, fetcher: rpcFixture(chain, { wrongAmount: true }) })).status, "mismatch");
    assert.equal((await inspectNativeAuthorization({ ...request, fetcher: rpcFixture(chain, { noNonce: true }) })).status, "mismatch");
  }
  const a = (await parse(await fixture("robinhood")))!.authorization;
  const request = { authorization: a, rpcUrl: nativeX402Chains.robinhood.rpcUrl, fromBlock: quantity(100) };
  assert.equal((await inspectNativeAuthorization({ ...request, txHint: txHash, fetcher: rpcFixture("robinhood", { wrongRecipient: true }) })).status, "mismatch");
  assert.equal((await inspectNativeAuthorization({ ...request, txHint: txHash, fetcher: rpcFixture("robinhood", { safeHeight: 104 }) })).status, "pending");
  assert.equal((await inspectNativeAuthorization({ ...request, fetcher: rpcFixture("robinhood", { receiptMissing: true }) })).status, "pending");
});

test("missing receipts page through safe blocks without treating a timeout or lack of hash as payment", async () => {
  const authorization = (await parse(await fixture("robinhood")))!.authorization;
  const request = { authorization, rpcUrl: nativeX402Chains.robinhood.rpcUrl, fromBlock: quantity(100) };
  const first = await inspectNativeAuthorization({ ...request, fetcher: rpcFixture("robinhood", { safeHeight: 3000, noLogs: true }) });
  assert.deepEqual(first, { status: "pending", nextBlock: quantity(600) });
  const second = await inspectNativeAuthorization({ ...request, nextBlock: quantity(600), fetcher: rpcFixture("robinhood", { safeHeight: 3000, noLogs: true, later: true }) });
  assert.deepEqual(second, { status: "expired" });
  assert.equal((await inspectNativeAuthorization({ ...request, txHint: txHash, fetcher: rpcFixture("robinhood", { noLogs: true, later: true, receiptMissing: true }) })).status, "mismatch");
});

test("native seller payout receipts on both networks pin the treasury, destination, amount and approval block", async () => {
  for (const chain of ["base", "robinhood"] as const) {
    const rpcUrl = nativeX402Chains[chain].rpcUrl;
    const fetcher = rpcFixture(chain);
    const terms = { chain, rpcUrl, txHash, fetcher, sender: account.address, recipient: recipients[chain], amountUnits: "290000", afterBlock: quantity(100) };
    assert.equal(await nativePayoutCheckpoint(chain, rpcUrl, fetcher), quantity(130));
    assert.equal(await verifyNativePayoutReceipt(terms), true);
    assert.equal(await verifyNativePayoutReceipt({ ...terms, afterBlock: quantity(105) }), false);
    assert.equal(await verifyNativePayoutReceipt({ ...terms, sender: recipients[chain === "base" ? "robinhood" : "base"] }), false);
    for (const options of [{ wrongChain: true }, { wrongAmount: true }, { wrongRecipient: true }, { safeHeight: 104 }, { multipleTransfers: true }, { receiptMissing: true }]) {
      assert.equal(await verifyNativePayoutReceipt({ ...terms, fetcher: rpcFixture(chain, options) }), false);
    }
  }
});

const permit2Nonce = "123456789";
const permit2Types = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" }, { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "witness", type: "Witness" }
  ],
  TokenPermissions: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }],
  Witness: [{ name: "to", type: "address" }, { name: "validAfter", type: "uint256" }]
} as const;

async function permit2Fixture(chain: NativeX402Chain, overrides: Record<string, unknown> = {}) {
  const config = nativeX402Chains[chain];
  const requirement = nativePaymentRequirement(chain, 0.29, recipients[chain], "permit2");
  const permit2Authorization = {
    permitted: { token: config.asset, amount: "290000" }, from: account.address, spender: nativePermit2ProxyAddress,
    nonce: permit2Nonce, deadline: String(seconds + 300), witness: { to: recipients[chain], validAfter: "0" }, ...overrides
  };
  const signature = await account.signTypedData({
    domain: { name: "Permit2", chainId: config.chainId, verifyingContract: nativePermit2Address },
    types: permit2Types, primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: permit2Authorization.permitted.token as `0x${string}`, amount: 290_000n },
      spender: permit2Authorization.spender as `0x${string}`, nonce: BigInt(permit2Authorization.nonce),
      deadline: BigInt(permit2Authorization.deadline),
      witness: { to: permit2Authorization.witness.to as `0x${string}`, validAfter: BigInt(permit2Authorization.witness.validAfter) }
    }
  });
  return { x402Version: 2, resource: { url: resourceUrl }, accepted: requirement, payload: { signature, permit2Authorization } };
}

test("Permit2 quotes stay off unless requested and keep EIP-3009 alongside when enabled", () => {
  assert.equal(nativePaymentQuote("skill-compile", recipients).length, 2);
  const both = nativePaymentQuote("skill-compile", recipients, { permit2: true });
  assert.deepEqual(both.map(q => q.extra.assetTransferMethod), ["eip3009", "permit2", "eip3009", "permit2"]);
  assert.equal(nativePaymentRequirement("base", 0.29, recipients.base, "permit2").extra.assetTransferMethod, "permit2");
});

test("base and Robinhood Permit2 signatures verify locally and reject spender, token, amount, witness, deadline and chain mismatches", async () => {
  const permit2Requirements = nativePaymentQuote("skill-compile", recipients, { permit2: true });
  const parsePermit2 = (value: unknown, options = {}) => parseNativePayment({
    header: encoded(value), resourceUrl, requirements: permit2Requirements, now, permit2: true, ...options
  });
  for (const chain of ["base", "robinhood"] as const) {
    const payment = await permit2Fixture(chain);
    const parsed = await parsePermit2(payment);
    assert.equal(parsed?.authorization.chain, chain);
    assert.equal(parsed?.authorization.transferMethod, "permit2");
    assert.equal(parsed?.authorization.nonce, permit2Nonce);
    assert.equal(await parseNativePayment({ header: encoded(payment), resourceUrl, requirements: permit2Requirements, now }), null);
    assert.equal(await parse(payment), null);
  }
  const rh = await permit2Fixture("robinhood");
  const other = recipients.base;
  assert.equal(await parsePermit2({ ...rh, accepted: { ...rh.accepted, extra: { ...rh.accepted.extra, assetTransferMethod: "eip3009" } } }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, permit2Authorization: { ...rh.payload.permit2Authorization, spender: nativePermit2Address } } }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, permit2Authorization: { ...rh.payload.permit2Authorization, spender: other } } }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, permit2Authorization: { ...rh.payload.permit2Authorization, permitted: { token: nativeX402Chains.base.asset, amount: "290000" } } } }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, permit2Authorization: { ...rh.payload.permit2Authorization, permitted: { token: nativeX402Chains.robinhood.asset, amount: "290001" } } } }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, permit2Authorization: { ...rh.payload.permit2Authorization, witness: { to: other, validAfter: "0" } } } }), null);
  assert.equal(await parsePermit2({ ...rh, accepted: { ...rh.accepted, network: "eip155:8453" } }), null);
  assert.equal(await parsePermit2(rh, { now: now + 300_000 }), null);
  assert.equal(await parsePermit2(rh, { expectedNonce: `0x${"99".repeat(32)}` }), null);
  assert.equal(await parsePermit2({ ...rh, payload: { ...rh.payload, signature: (await fixture("base")).payload.signature } }), null);
  const base = await parse(await fixture("base"));
  assert.equal(base?.authorization.transferMethod, "eip3009");
});

const permit2NonceTopic = "0x3704902f963766a4e561bbaab6e6cdc1b1dd12f6e9e99648da8843b3f46b918d";
const permit2Word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;

function permit2RpcFixture(chain: NativeX402Chain, options: { used?: boolean; allowance?: bigint; wrongAmount?: boolean; noNonce?: boolean } = {}) {
  const config = nativeX402Chains[chain];
  const nonce = BigInt(permit2Nonce), wordPos = nonce >> 8n, mask = 1n << (nonce & 255n);
  const block = (height: number) => ({ hash: blockHash, number: quantity(height), timestamp: quantity(seconds + 10) });
  const nonceLog = { address: nativePermit2Address, topics: [permit2NonceTopic, topic(account.address)],
    data: `0x${wordPos.toString(16).padStart(64, "0")}${mask.toString(16).padStart(64, "0")}`, transactionHash: txHash };
  const transfer = { address: config.asset, topics: [transferTopic, topic(account.address), topic(recipients[chain])],
    data: options.wrongAmount ? `0x${"00".repeat(32)}` : amountWord, transactionHash: txHash };
  return (async (_url: unknown, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body));
    let result: unknown;
    switch (method) {
      case "eth_chainId": result = quantity(config.chainId); break;
      case "eth_call": {
        const data = String(params[0].data);
        if (data.startsWith("0x4fe02b44")) result = permit2Word(options.used ? mask : 0n);
        else if (data.startsWith("0xdd62ed3e")) result = permit2Word(options.allowance ?? 290_000n);
        else throw new Error(`unexpected eth_call ${data}`);
        break;
      }
      case "eth_getBlockByNumber": result = block(params[0] === "latest" ? 130 : params[0] === "safe" ? 110 : Number(params[0])); break;
      case "eth_getLogs": result = [nonceLog]; break;
      case "eth_getTransactionReceipt": result = { transactionHash: txHash, status: "0x1", blockHash, blockNumber: quantity(105),
        logs: options.noNonce ? [transfer] : [nonceLog, transfer] }; break;
      default: throw new Error(`unexpected RPC method ${method}`);
    }
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  }) as typeof fetch;
}

test("Permit2 receipts on both chains require an unused nonce, Permit2 allowance, and an exact safe transfer", async () => {
  const permit2Requirements = nativePaymentQuote("skill-compile", recipients, { permit2: true });
  for (const chain of ["base", "robinhood"] as const) {
    const parsed = await parseNativePayment({ header: encoded(await permit2Fixture(chain)), resourceUrl, requirements: permit2Requirements, now, permit2: true });
    const request = { authorization: parsed!.authorization, rpcUrl: nativeX402Chains[chain].rpcUrl, fromBlock: quantity(100) };
    assert.equal(await checkpointNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain) }), quantity(110));
    assert.equal(await checkpointNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain, { used: true }) }), null);
    await assert.rejects(checkpointNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain, { allowance: 1n }) }), /native_permit2_allowance_required/);
    assert.deepEqual(await inspectNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain) }), { status: "confirmed", txHash });
    assert.equal((await inspectNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain, { wrongAmount: true }) })).status, "mismatch");
    assert.equal((await inspectNativeAuthorization({ ...request, fetcher: permit2RpcFixture(chain, { noNonce: true }) })).status, "mismatch");
  }
});
