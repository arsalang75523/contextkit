import assert from "node:assert/strict";
import test from "node:test";
import {
  dashboardTopUpCheckoutOptions,
  dashboardTopUpTxKey,
  dashboardTopUpWalletMessage,
  normalizeDashboardTopUpInvoice,
  parseDashboardTopUpChain
} from "@/lib/dashboard-credit-topup";
import { nativeX402Chains } from "@/lib/native-x402-chains";

test("new dashboard top-ups default omitted chain selection to Robinhood", () => {
  assert.equal(parseDashboardTopUpChain(undefined), "robinhood");
  assert.equal(parseDashboardTopUpChain(""), "robinhood");
  assert.equal(parseDashboardTopUpChain("base"), "base");
  assert.equal(parseDashboardTopUpChain("robinhood"), "robinhood");
  assert.throws(() => parseDashboardTopUpChain("ethereum"), /invalid_topup_chain/);
});

test("historical Base invoices keep the original authorization text and claim key", () => {
  const invoice = {
    id: "inv_aaaaaaaaaaaaaaaaaaaaaaaa",
    payer: "0x00000000000000000000000000000000000000aa",
    amountUsdc: "10.00",
    payTo: "0x0000000000000000000000000000000000000030",
    tokenContract: nativeX402Chains.base.asset,
    expiresAt: "2026-12-25T00:00:00.000Z",
    network: "base"
  };
  assert.equal(dashboardTopUpWalletMessage(invoice, "https://checkout.example.test"), [
    "ContextKit: authorize this wallet for a credit invoice.",
    "This signature does not transfer funds.",
    "Origin: https://checkout.example.test",
    "Invoice: inv_aaaaaaaaaaaaaaaaaaaaaaaa",
    "Network: Base (8453)",
    "Wallet: 0x00000000000000000000000000000000000000aa",
    "Amount: 10.00 USDC",
    "Recipient: 0x0000000000000000000000000000000000000030",
    `Token: ${nativeX402Chains.base.asset}`,
    "Expires: 2026-12-25T00:00:00.000Z"
  ].join("\n"));
  assert.equal(dashboardTopUpTxKey("base", "0xABC"), "credit-topup-tx:0xabc");
  assert.deepEqual(normalizeDashboardTopUpInvoice({ network: undefined, asset: undefined }), {
    network: "base", asset: "USDC", chainId: 8453
  });
  assert.equal(dashboardTopUpWalletMessage({ ...invoice, network: undefined }, "https://checkout.example.test").includes("Network: Base (8453)"), true);
});

test("Robinhood invoices bind USDG, chain 4663, and a namespaced transaction claim", () => {
  const invoice = {
    id: "inv_bbbbbbbbbbbbbbbbbbbbbbbb",
    payer: "0x00000000000000000000000000000000000000aa",
    amountUsdc: "5.00",
    payTo: "0x0000000000000000000000000000000000000031",
    tokenContract: nativeX402Chains.robinhood.asset,
    expiresAt: "2026-12-25T00:00:00.000Z",
    network: "robinhood"
  };
  assert.match(dashboardTopUpWalletMessage(invoice, "https://checkout.example.test"), /Network: Robinhood Chain \(4663\)/);
  assert.match(dashboardTopUpWalletMessage(invoice, "https://checkout.example.test"), /Amount: 5.00 USDG/);
  assert.equal(
    dashboardTopUpTxKey("robinhood", "0xabc"),
    `credit-topup-tx:${nativeX402Chains.robinhood.network}:0xabc`
  );
  assert.equal(nativeX402Chains.robinhood.chainId, 4663);
  assert.equal(nativeX402Chains.robinhood.asset, "0x5fc5360d0400a0fd4f2af552add042d716f1d168");
});

test("checkout options default to Robinhood and keep Base selectable", () => {
  const options = dashboardTopUpCheckoutOptions({
    basePayTo: "0x0000000000000000000000000000000000000030",
    robinhoodPayTo: "0x0000000000000000000000000000000000000031",
    usdcContract: nativeX402Chains.base.asset,
    usdgContract: nativeX402Chains.robinhood.asset
  });
  assert.equal(options.defaultChain, "robinhood");
  assert.deepEqual(options.chains.map((chain) => [chain.chain, chain.asset, chain.available]), [
    ["robinhood", "USDG", true],
    ["base", "USDC", true]
  ]);
  assert.equal(dashboardTopUpCheckoutOptions({
    basePayTo: "0x0000000000000000000000000000000000000030",
    robinhoodPayTo: "0x0000000000000000000000000000000000000000",
    usdcContract: nativeX402Chains.base.asset,
    usdgContract: nativeX402Chains.robinhood.asset
  }).chains[0].available, false);
});
