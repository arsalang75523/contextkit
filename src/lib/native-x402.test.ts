import test from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { endpointPricing } from "./pricing";
import { nativeServices, nativeX402Catalog } from "./native-x402-catalog";
import { nativeAuthorizationKey, nativePaymentQuote, nativePaymentRequirement, nativeX402Chains,
  parseNativePayment, type NativeX402Chain } from "./native-x402";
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
