import { formatUnits } from "viem";
import { fundedPayoutCheckpoint, isEvmAddress, normalizeTxHash } from "@/lib/base-usdc";
import { positiveUsdcMicros } from "@/lib/pricing";

export const payoutTreasury = "0xdace98cd605dd56b2edc66f0f4df3687f64fd824";
export const payoutUsdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

export function validReceiver(address: string) {
  return isEvmAddress(address) && !/^0x0{40}$/i.test(address)
    && ![payoutTreasury, payoutUsdc].includes(address.toLowerCase());
}

export function automaticClaimsEnabled() {
  return process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED === "true";
}

export function payoutConfig() {
  const e = process.env;
  const cap = (s: string) => /^\d{1,6}(\.\d{1,6})?$/.test(s) ? positiveUsdcMicros(Number(s)) : null;
  const maxUnits = cap(e.CONTEXTKIT_PAYOUT_MAX_USDC ?? "10");
  const dailyUnits = cap(e.CONTEXTKIT_PAYOUT_DAILY_USDC ?? "50");
  if (!e.DATABASE_URL || !e.CONTEXTKIT_BANKR_PAYOUT_API_KEY?.trim() ||
      e.CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS?.toLowerCase() !== payoutTreasury ||
      maxUnits === null || dailyUnits === null || dailyUnits < maxUnits) throw new Error("payout_not_configured");
  return { key: e.CONTEXTKIT_BANKR_PAYOUT_API_KEY.trim(), maxUnits, dailyUnits };
}

export async function payoutPreflight() {
  const enabled = automaticClaimsEnabled();
  try {
    const config = payoutConfig();
    await assertTreasuryIdentity(config.key);
    await fundedPayoutCheckpoint(process.env.CREDIT_BASE_RPC_URL || "https://mainnet.base.org", payoutTreasury, payoutUsdc, "1");
    return { enabled, ready: true, source: payoutTreasury, reason: "ok" };
  } catch (e) {
    const reason = e instanceof Error && ["payout_not_configured", "payout_identity_unavailable",
      "payout_wrong_treasury", "payout_treasury_unfunded"].includes(e.message) ? e.message : "payout_rpc_or_network_unavailable";
    return { enabled, ready: false, source: payoutTreasury, reason };
  }
}

export async function assertTreasuryIdentity(key: string) {
  const r = await fetch("https://api.bankr.bot/wallet/me", {
    headers: { "X-API-Key": key }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000)
  });
  if (!r.ok) throw new Error("payout_identity_unavailable");
  const d = await r.json() as { success?: boolean; wallets?: {chain: string; address: string}[] };
  const evm = Array.isArray(d.wallets) ? d.wallets.filter(w => w.chain === "evm") : [];
  if (d.success !== true || evm.length !== 1 || evm[0].address.toLowerCase() !== payoutTreasury) {
    throw new Error("payout_wrong_treasury");
  }
}

// Called only after committing a one-shot dispatch fence. Bankr documents no replay key here.
export async function transferPayout(key: string, destination: string, units: string) {
  if (!validReceiver(destination) || !/^[1-9]\d{0,11}$/.test(units)) {
    throw new Error("payout_invalid_transfer");
  }
  const r = await fetch("https://api.bankr.bot/wallet/transfer", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(35_000),
    headers: { "X-API-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ chain: "base", tokenAddress: payoutUsdc, isNativeToken: false,
      recipientAddress: destination, amount: formatUnits(BigInt(units), 6) })
  });
  const d = await r.json() as { success?: boolean; txHash?: string; error?: string };
  if (!d.txHash || !(r.ok && d.success === true || r.status === 400 && d.error === "transfer_reverted")) {
    throw new Error("payout_dispatch_unconfirmed");
  }
  return normalizeTxHash(d.txHash);
}
