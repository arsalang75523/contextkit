import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { type TestContext } from "node:test";
import postgres from "postgres";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { verifyBaseUsdcTopUp, verifyCreditTopUp } from "@/lib/base-usdc";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { CreditService } from "@/services/credit-service";
import { CryptoTopUpService } from "@/services/crypto-topup-service";

const origin = "https://checkout.example.test";
const payTo = "0x0000000000000000000000000000000000000030";
const tokenContract = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const rpcUrl = "https://rpc.example.test/";
const txHash = `0x${randomBytes(32).toString("hex")}`;
const blockHash = `0x${"2".repeat(64)}`;
const startedAt = Math.floor(Date.now() / 1000) + 5;
const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function useStubRpc(t: TestContext, payer: string) {
  const chain = {
    id: "0x2105",
    timestamp: startedAt,
    receiptBlock: "0x3",
    sender: payer,
    amount: 1_000_000n
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, rpcUrl);
    const { method } = JSON.parse(String(init.body));
    const results: Record<string, unknown> = {
      eth_chainId: chain.id,
      eth_blockNumber: "0x2",
      eth_getBlockByHash: { timestamp: `0x${chain.timestamp.toString(16)}` },
      eth_getTransactionReceipt: {
        status: "0x1", transactionHash: txHash, blockHash, blockNumber: chain.receiptBlock,
        logs: [{
          address: tokenContract,
          topics: [transfer, topic(chain.sender), topic(payTo)],
          data: `0x${chain.amount.toString(16).padStart(64, "0")}`
        }]
      }
    };
    return Response.json({ result: results[method] });
  });
  return chain;
}

test("top-up proof accepts exactly the authorized wallet, Base, time window and amount", async (t) => {
  const payer = privateKeyToAccount(generatePrivateKey()).address;
  const chain = useStubRpc(t, payer);
  const input = {
    rpcUrl, txHash, payer, payTo, tokenContract, amountUnits: 1_000_000n,
    authorizedAt: new Date((startedAt - 2) * 1000).toISOString(),
    expiresAt: new Date((startedAt + 300) * 1000).toISOString(),
    authorizedAfterBlock: "0x2"
  };
  assert.equal(await verifyBaseUsdcTopUp(input), true);
  assert.equal(await verifyBaseUsdcTopUp({ ...input, payer: payTo }), false);
  assert.equal(await verifyBaseUsdcTopUp({ ...input, authorizedAfterBlock: "0x3" }), false);
  assert.equal(await verifyBaseUsdcTopUp({ ...input, amountUnits: 999_000n }), false);
  chain.timestamp = startedAt - 3;
  assert.equal(await verifyBaseUsdcTopUp(input), false);
  chain.timestamp = startedAt + 301;
  assert.equal(await verifyBaseUsdcTopUp(input), false);
  chain.timestamp = startedAt;
  chain.id = "0x1";
  assert.equal(await verifyBaseUsdcTopUp(input), false);
});

test("Robinhood top-up proof accepts USDG on chain 4663 and rejects a Base receipt", async (t) => {
  const payer = privateKeyToAccount(generatePrivateKey()).address;
  const robinhoodPayTo = "0x0000000000000000000000000000000000000031";
  const chain = {
    id: "0x1237",
    timestamp: startedAt,
    receiptBlock: "0x3",
    sender: payer,
    amount: 1_000_000n
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, rpcUrl);
    const { method } = JSON.parse(String(init.body));
    const results: Record<string, unknown> = {
      eth_chainId: chain.id,
      eth_blockNumber: "0x2",
      eth_getBlockByHash: { timestamp: `0x${chain.timestamp.toString(16)}` },
      eth_getTransactionReceipt: {
        status: "0x1", transactionHash: txHash, blockHash, blockNumber: chain.receiptBlock,
        logs: [{
          address: nativeX402Chains.robinhood.asset,
          topics: [transfer, topic(chain.sender), topic(robinhoodPayTo)],
          data: `0x${chain.amount.toString(16).padStart(64, "0")}`
        }]
      }
    };
    return Response.json({ result: results[method] });
  });
  const input = {
    rpcUrl, txHash, payer, payTo: robinhoodPayTo, tokenContract: nativeX402Chains.robinhood.asset, amountUnits: 1_000_000n,
    authorizedAt: new Date((startedAt - 2) * 1000).toISOString(),
    expiresAt: new Date((startedAt + 300) * 1000).toISOString(),
    authorizedAfterBlock: "0x2",
    chainId: nativeX402Chains.robinhood.chainId
  };
  assert.equal(await verifyCreditTopUp(input), true);
  assert.equal(await verifyCreditTopUp({ ...input, tokenContract: tokenContract }), false);
  chain.id = "0x2105";
  assert.equal(await verifyCreditTopUp(input), false);
});

test("top-up maintenance switch prevents invoice creation", async () => {
  const checkout = new CryptoTopUpService({ CONTEXTKIT_CREDIT_TOPUPS_PAUSED: "true" });
  await assert.rejects(checkout.createInvoice({ ownerId: "test", amountUsd: 1, payer: payTo }, origin), /topup_paused/);
  await assert.rejects(checkout.createInvoice({ ownerId: "test", amountUsd: 1, payer: payTo, chain: "robinhood" }, origin), /topup_paused/);
});

test("checkout options default to Robinhood and keep Base selectable", () => {
  const checkout = new CryptoTopUpService({
    X402_PAY_TO: payTo,
    CREDIT_USDC_CONTRACT: tokenContract,
    CREDIT_ROBINHOOD_PAY_TO: "0x0000000000000000000000000000000000000031",
    CREDIT_USDG_CONTRACT: nativeX402Chains.robinhood.asset
  });
  const options = checkout.checkoutOptions();
  assert.equal(options.defaultChain, "robinhood");
  assert.deepEqual(options.chains.map((chain) => chain.chain), ["robinhood", "base"]);
  assert.equal(options.chains.every((chain) => chain.available), true);
});

test("authorized checkout commits one grant and repeated confirmations return the same invoice",
  { skip: !process.env.TOPUP_TEST_DATABASE_URL }, async (t) => {
    const url = process.env.TOPUP_TEST_DATABASE_URL!;
    const host = new URL(url).hostname;
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(host)
      || (!host && process.env.PGHOST?.startsWith("/private/tmp/")), "Use a disposable LOCAL database only");
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    const payer = privateKeyToAccount(generatePrivateKey());
    const chain = useStubRpc(t, payer.address);
    const ownerId = crypto.randomUUID();
    const checkout = new CryptoTopUpService({ X402_PAY_TO: payTo, CREDIT_BASE_RPC_URL: rpcUrl, CREDIT_USDC_CONTRACT: tokenContract });
    try {
      const { invoice, authorizationMessage } = await checkout.createInvoice({ ownerId, amountUsd: 1, payer: payer.address, chain: "base" }, origin);
      const payment = { ownerId, invoiceId: invoice.id, txHash };
      await assert.rejects(checkout.verifyInvoice(payment), /invoice_not_authorized/);
      const signature = await payer.signMessage({ message: authorizationMessage });
      await assert.rejects(checkout.authorizeInvoice({ ownerId, invoiceId: invoice.id, signature }, "https://other.example.test"), /invalid_payer_signature/);
      const authorized = await checkout.authorizeInvoice({ ownerId, invoiceId: invoice.id, signature }, origin);
      chain.timestamp = Math.ceil(Date.parse(authorized.authorizedAt!) / 1000) + 1;
      const confirmed = await Promise.all([checkout.verifyInvoice(payment), checkout.verifyInvoice(payment)]);
      assert.equal(confirmed[0].status, "paid");
      assert.deepEqual(confirmed[0], confirmed[1]);
      assert.deepEqual(await checkout.verifyInvoice(payment), confirmed[0]);
      const ledger = await new CreditService().summary(ownerId);
      assert.equal(ledger.balanceUsd, 1);
      assert.equal(ledger.events.filter(event => event.type === "grant").length, 1);
      assert.equal(invoice.network, "base");
      assert.equal(invoice.asset, "USDC");
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });

test("Robinhood dashboard checkout credits USDG once and keeps Base claim keys separate",
  { skip: !process.env.TOPUP_TEST_DATABASE_URL }, async (t) => {
    const url = process.env.TOPUP_TEST_DATABASE_URL!;
    const host = new URL(url).hostname;
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(host)
      || (!host && process.env.PGHOST?.startsWith("/private/tmp/")), "Use a disposable LOCAL database only");
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    const payer = privateKeyToAccount(generatePrivateKey());
    const robinhoodPayTo = "0x0000000000000000000000000000000000000031";
    const chain = {
      id: "0x1237",
      timestamp: startedAt,
      receiptBlock: "0x3",
      sender: payer.address,
      amount: 1_000_000n
    };
    t.mock.method(globalThis, "fetch", async (requestUrl: string, init: RequestInit) => {
      assert.equal(requestUrl, rpcUrl);
      const { method } = JSON.parse(String(init.body));
      const results: Record<string, unknown> = {
        eth_chainId: chain.id,
        eth_blockNumber: "0x2",
        eth_getBlockByHash: { timestamp: `0x${chain.timestamp.toString(16)}` },
        eth_getTransactionReceipt: {
          status: "0x1", transactionHash: txHash, blockHash, blockNumber: chain.receiptBlock,
          logs: [{
            address: nativeX402Chains.robinhood.asset,
            topics: [transfer, topic(chain.sender), topic(robinhoodPayTo)],
            data: `0x${chain.amount.toString(16).padStart(64, "0")}`
          }]
        }
      };
      return Response.json({ result: results[method] });
    });
    const ownerId = crypto.randomUUID();
    const checkout = new CryptoTopUpService({
      X402_PAY_TO: payTo,
      CREDIT_ROBINHOOD_PAY_TO: robinhoodPayTo,
      CONTEXTKIT_ROBINHOOD_RPC_URL: rpcUrl,
      CREDIT_USDG_CONTRACT: nativeX402Chains.robinhood.asset
    });
    try {
      const { invoice, authorizationMessage } = await checkout.createInvoice({
        ownerId, amountUsd: 1, payer: payer.address
      }, origin);
      assert.equal(invoice.network, "robinhood");
      assert.equal(invoice.asset, "USDG");
      assert.equal(invoice.chainId, 4663);
      assert.match(authorizationMessage, /Network: Robinhood Chain \(4663\)/);
      const signature = await payer.signMessage({ message: authorizationMessage });
      const authorized = await checkout.authorizeInvoice({ ownerId, invoiceId: invoice.id, signature }, origin);
      chain.timestamp = Math.ceil(Date.parse(authorized.authorizedAt!) / 1000) + 1;
      const paid = await checkout.verifyInvoice({ ownerId, invoiceId: invoice.id, txHash });
      assert.equal(paid.status, "paid");
      const ledger = await new CreditService().summary(ownerId);
      assert.equal(ledger.balanceUsd, 1);
      const sql = postgres(url, { max: 1 });
      try {
        const claims = await sql<{ key: string }[]>`select key from kv_store where key like ${"credit-topup-tx:%"}`;
        assert.equal(claims.some((row) => row.key === `credit-topup-tx:eip155:4663:${txHash}`), true);
      } finally {
        await sql.end();
      }
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
