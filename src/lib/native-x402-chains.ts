// Canonical six-decimal settlement assets; never substitute a chain's token by ticker.
export const nativeX402Chains = {
  base: { chainId: 8453, network: "eip155:8453", symbol: "USDC", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    name: "USD Coin", version: "2", decimals: 6, rpcUrl: "https://mainnet.base.org" },
  robinhood: { chainId: 4663, network: "eip155:4663", symbol: "USDG", asset: "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
    name: "Global Dollar", version: "1", decimals: 6, rpcUrl: "https://rpc.mainnet.chain.robinhood.com" }
} as const;

export type NativeX402Chain = keyof typeof nativeX402Chains;
