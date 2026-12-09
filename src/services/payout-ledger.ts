import type { LockedKV } from "@/storage/app-kv";
import type { SellerPayoutRecord } from "@/services/seller-payout-service";
import { createId } from "@/utils/id";

// All reservations, releases, dispatch authorizations and receipts share a short DB transaction.
// Never hold this lock while calling Bankr or an RPC.
export const payoutLock = "seller-payout-ledger:v1";
export const payoutKey = (id: string) => `seller-payout:${id}`;
export const workPrefix = "seller-payout-work:";
export async function savePayout(store: LockedKV, p: SellerPayoutRecord, action: string, due?: Date) {
  await store.set(payoutKey(p.id), p);
  await store.set(`seller-payout-owner:${p.ownerId}:${p.id}`, p);
  await store.set(`seller-payout-admin:${p.id}`, p);
  if (p.automatic) {
    if (due) await store.set(workPrefix + p.id, { due: due.toISOString() });
    else await store.delete(workPrefix + p.id);
  }
  const id = createId("aud");
  await store.set(`marketplace-audit:${p.updatedAt}:${id}`, { id, action, actorId: p.ownerId,
    details: { payoutId: p.id, amountUsd: p.amountUsd, txHash: p.txHash }, createdAt: p.updatedAt });
  return p;
}
