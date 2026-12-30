import { skillBuyPriceUsd, skillSellerShareUsd, usdcMicros } from "@/lib/pricing";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { acpJobId, acpMainnetNetwork, acpWallet } from "@/lib/virtuals-acp-history";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import type { LockedKV, KVTransaction } from "@/storage/app-kv";
import type { SkillSaleRecord } from "@/services/skill-sale-settlement";
import type { AcpMainnetSettlement } from "@/services/virtuals-acp-mainnet";

export type AcpSalePayment = { proof: AcpMainnetSettlement; provider: string; buyerId: string; listingId: string; sellerId: string };
type LedgerEntry = {
  buyerId: string; listingId: string; sellerId: string; purchaseId: string; provider: string; grossMicros: number; netMicros: number;
};

export const acpPurchasePaymentKey = (ref: string) => "virtuals-acp-purchase:" + ref;

function validRef(ref: string, chainId?: number) {
  const [source, id, contract, job, ...extra] = ref.split(":");
  return source === "acp" && (id === "8453" || id === "4663") && (chainId === undefined || String(chainId) === id) &&
    contract === acpMainnetContract && acpJobId(job) === job && !!job && !extra.length;
}

export async function commitAcpPurchase(store: LockedKV, tx: KVTransaction | undefined, payment: AcpSalePayment, sale: SkillSaleRecord) {
  const { proof, provider, buyerId, listingId, sellerId } = payment;
  const network = acpMainnetNetwork(proof.chainId);
  if (!tx || !network || proof.network !== network || proof.status !== "settled" ||
    proof.asset !== nativeX402Chains[network].asset || !acpWallet(provider) || !validRef(proof.paymentRef, proof.chainId) ||
    !Number.isSafeInteger(proof.netMicros) || proof.netMicros < usdcMicros(skillSellerShareUsd) || proof.netMicros > proof.grossMicros ||
    proof.grossMicros !== usdcMicros(skillBuyPriceUsd) || proof.grossMicros !== usdcMicros(sale.amountUsd) ||
    sale.sellerAmountUsd !== skillSellerShareUsd || sale.buyerId !== buyerId || sale.sellerId !== sellerId || sale.experienceId !== listingId) {
    throw new Error("invalid_acp_purchase_payment");
  }
  const key = acpPurchasePaymentKey(proof.paymentRef);
  if (await store.get(key)) throw new Error("acp_purchase_payment_consumed");
  await store.set(key, { buyerId, listingId, sellerId, provider, purchaseId: sale.id, grossMicros: proof.grossMicros, netMicros: proof.netMicros } satisfies LedgerEntry);
  return proof.paymentRef;
}

export async function confirmedAcpSale(store: LockedKV, sale: SkillSaleRecord) {
  if (!sale.acpPaymentRef || !validRef(sale.acpPaymentRef) || sale.bankrPayer || sale.nativeCreditDebitId) return false;
  const ledger = await store.get<LedgerEntry>(acpPurchasePaymentKey(sale.acpPaymentRef));
  return Boolean(ledger && ledger.purchaseId === sale.id && ledger.buyerId === sale.buyerId && ledger.sellerId === sale.sellerId &&
    ledger.listingId === sale.experienceId && ledger.grossMicros === usdcMicros(sale.amountUsd) &&
    ledger.grossMicros === usdcMicros(skillBuyPriceUsd) && ledger.netMicros >= usdcMicros(skillSellerShareUsd) &&
    ledger.netMicros <= ledger.grossMicros && sale.sellerAmountUsd === skillSellerShareUsd);
}
