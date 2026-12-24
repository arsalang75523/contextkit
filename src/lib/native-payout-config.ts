import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402";

export function nativePayoutConfig(chain: NativeX402Chain, env: Record<string, unknown> = {}) {
  const get = (key: string) => String(env[key] ?? process.env[key] ?? "").trim();
  const sender = get(chain === "base" ? "CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM" : "CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM").toLowerCase();
  if (!/^0x(?!0{40}$)[a-f0-9]{40}$/.test(sender)) return null;
  const config = nativeX402Chains[chain];
  const rpcUrl = get(chain === "base" ? "CREDIT_BASE_RPC_URL" : "CONTEXTKIT_ROBINHOOD_RPC_URL") || config.rpcUrl;
  try {
    const rpc = new URL(rpcUrl);
    if (rpc.protocol !== "https:" || rpc.username || rpc.password) return null;
  } catch { return null; }
  return { chain, sender, asset: config.asset, symbol: config.symbol, network: config.network, rpcUrl };
}

export function nativePayoutNetworks(env: Record<string, unknown> = {}) {
  return (["base", "robinhood"] as const).flatMap(chain => {
    const config = nativePayoutConfig(chain, env);
    return config ? [{ chain, symbol: config.symbol, network: config.network }] : [];
  });
}
