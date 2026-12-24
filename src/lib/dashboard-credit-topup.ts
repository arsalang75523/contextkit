import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";

export type DashboardTopUpChain = NativeX402Chain;

export const dashboardTopUpChains = ["robinhood", "base"] as const;

export function parseDashboardTopUpChain(value: unknown): DashboardTopUpChain {
  // New invoices default to Robinhood. Stored invoices without a chain stay Base
  // through normalizeDashboardTopUpInvoice, which does not use this parser.
  if (value === undefined || value === null || value === "") return "robinhood";
  if (value === "base" || value === "robinhood") return value;
  throw new Error("invalid_topup_chain");
}

export function dashboardTopUpChainConfig(chain: DashboardTopUpChain) {
  return nativeX402Chains[chain];
}

export function dashboardTopUpNetworkLabel(chain: DashboardTopUpChain) {
  return chain === "robinhood" ? "Robinhood Chain (4663)" : "Base (8453)";
}

export function dashboardTopUpDisplayName(chain: DashboardTopUpChain) {
  return chain === "robinhood" ? "Robinhood Chain" : "Base";
}

export function dashboardTopUpExplorerTxUrl(chain: DashboardTopUpChain, hash: string) {
  const origin = chain === "robinhood" ? "https://robinhoodchain.blockscout.com" : "https://basescan.org";
  return `${origin}/tx/${hash}`;
}

export function dashboardTopUpTxKey(chain: DashboardTopUpChain, txHash: string) {
  const hash = txHash.toLowerCase();
  // Keep the historical Base claim key so already-credited receipts stay reserved.
  return chain === "base" ? `credit-topup-tx:${hash}` : `credit-topup-tx:${nativeX402Chains.robinhood.network}:${hash}`;
}

export function normalizeDashboardTopUpInvoice<T extends { network?: string; asset?: string }>(invoice: T) {
  const chain = invoice.network === "robinhood" ? "robinhood" as const : "base" as const;
  const config = nativeX402Chains[chain];
  return {
    ...invoice,
    network: chain,
    asset: (chain === "robinhood" ? "USDG" : "USDC") as "USDC" | "USDG",
    chainId: config.chainId
  };
}

export function dashboardTopUpWalletMessage(invoice: {
  id: string;
  payer?: string;
  amountUsdc: string;
  payTo: string;
  tokenContract: string;
  expiresAt: string;
  network?: string;
}, origin: string) {
  const chain = invoice.network === "robinhood" ? "robinhood" : "base";
  const asset = chain === "robinhood" ? "USDG" : "USDC";
  return [
    "ContextKit: authorize this wallet for a credit invoice.",
    "This signature does not transfer funds.",
    `Origin: ${origin}`,
    `Invoice: ${invoice.id}`,
    `Network: ${dashboardTopUpNetworkLabel(chain)}`,
    `Wallet: ${invoice.payer}`,
    `Amount: ${invoice.amountUsdc} ${asset}`,
    `Recipient: ${invoice.payTo}`,
    `Token: ${invoice.tokenContract}`,
    `Expires: ${invoice.expiresAt}`
  ].join("\n");
}

export function dashboardTopUpCheckoutOptions(input: {
  basePayTo: string;
  robinhoodPayTo: string;
  usdcContract: string;
  usdgContract: string;
}) {
  const configured = (payTo: string, token: string) =>
    /^0x[a-fA-F0-9]{40}$/.test(payTo) && !/^0x0{40}$/i.test(payTo) && /^0x[a-fA-F0-9]{40}$/.test(token);
  return {
    defaultChain: "robinhood" as const,
    chains: dashboardTopUpChains.map((chain) => {
      const config = nativeX402Chains[chain];
      const payTo = chain === "base" ? input.basePayTo : input.robinhoodPayTo;
      const token = chain === "base" ? input.usdcContract : input.usdgContract;
      return {
        chain,
        chainId: config.chainId,
        network: dashboardTopUpDisplayName(chain),
        asset: config.symbol,
        available: configured(payTo, token)
      };
    })
  };
}
