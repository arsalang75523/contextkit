import { createHash } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { endpointPricing, skillBuyPriceUsd } from "@/lib/pricing";
import { createId } from "@/utils/id";
import { mutatePostgresCredits } from "@/services/credit-service";
import type { LockedKV, KVTransaction } from "@/storage/app-kv";
import type { BillableEndpoint } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

const chargeKey = (id: string) => `native-credit-charge:${id}`;
const resultKey = (id: string) => `native-credit-result:${id}`;
const maxCachedBytes = 1024 * 1024;
const replayWindowMs = 60 * 60 * 1000;

export type NativeCreditCharge = {
  id: string; ownerId: string; apiKeyId: string; route: string; endpoint: BillableEndpoint;
  amountUsd: number; bodyDigest: string; idempotent: boolean; requiresSavedDraft?: boolean;
  status: "reserved" | "completed" | "refunded"; createdAt: string; updatedAt: string;
  debitId?: string; refundId?: string; purchaseId?: string; listingId?: string;
};

type ChargeResult = { status: number; body: string; contentType: string };
type Begin = {
  ownerId: string; apiKeyId: string; route: string; endpoint: BillableEndpoint;
  rawBody: string; idempotencyKey?: string; requiresSavedDraft?: boolean;
};

export class NativeCreditExecutionError extends Error {
  constructor(readonly code: string, readonly status: 400 | 402 | 409 | 503, message: string) { super(message); }
}

function notConfigured() { return new NativeCreditExecutionError("native_credits_unavailable", 503, "Native credit execution requires PostgreSQL."); }
function conflict() { return new NativeCreditExecutionError("native_credit_conflict", 409, "That operation ID already belongs to a different request."); }

export class NativeCreditExecutionService {
  constructor(private readonly env: AppBindings["Bindings"] = {}) {}

  async begin(input: Begin): Promise<{ created: boolean; charge: NativeCreditCharge; result?: ChargeResult }> {
    this.storage();
    if (input.idempotencyKey && !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) {
      throw new NativeCreditExecutionError("invalid_idempotency_key", 400, "Use 16-128 letters, digits, underscores or hyphens for Idempotency-Key.");
    }
    const amountUsd = endpointPricing[input.endpoint];
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) throw notConfigured();
    const id = input.idempotencyKey
      ? nativeCreditChargeId(input.ownerId, input.route, input.idempotencyKey)
      : createId("req");
    const digest = createHash("sha256").update(input.rawBody).digest("hex");
    const now = new Date().toISOString();
    const charge: NativeCreditCharge = { id, ownerId: input.ownerId, apiKeyId: input.apiKeyId, route: input.route,
      endpoint: input.endpoint, amountUsd, bodyDigest: digest, idempotent: Boolean(input.idempotencyKey),
      requiresSavedDraft: input.requiresSavedDraft, status: "reserved", createdAt: now, updatedAt: now };

    try {
      return await db().transaction(async tx => {
        const [inserted] = await tx.insert(kvStore).values({ key: chargeKey(id), value: charge })
          .onConflictDoNothing().returning({ key: kvStore.key });
        if (!inserted) {
          const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, chargeKey(id))).for("update");
          const existing = row?.value as NativeCreditCharge | undefined;
          if (!existing || existing.ownerId !== input.ownerId || existing.route !== input.route || existing.endpoint !== input.endpoint ||
            existing.bodyDigest !== digest || existing.amountUsd !== amountUsd) throw conflict();
          const [cached] = await tx.select({ value: kvStore.value }).from(kvStore).where(and(eq(kvStore.key, resultKey(id)),
            or(isNull(kvStore.expiresAt), gt(kvStore.expiresAt, new Date()))));
          return { created: false, charge: existing, result: cached?.value as ChargeResult | undefined };
        }
        // A purchase is charged only in the transaction that creates its sale and entitlement.
        if (input.endpoint === "experience-buy") return { created: true, charge };
        const debit = await mutatePostgresCredits(tx, { ...creditMutation(charge), type: "debit", amountUsd: -amountUsd });
        const reserved = { ...charge, debitId: debit.id };
        await tx.update(kvStore).set({ value: reserved, updatedAt: new Date() }).where(eq(kvStore.key, chargeKey(id)));
        return { created: true, charge: reserved };
      });
    } catch (error) {
      if (error instanceof Error && error.message === "insufficient_credits") {
        throw new NativeCreditExecutionError("insufficient_credits", 402, "Not enough ContextKit credits for this operation.");
      }
      throw error;
    }
  }

  async finish(id: string, ownerId: string, result?: ChargeResult, refundNote?: string) {
    this.storage();
    return db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, chargeKey(id))).for("update");
      const charge = row?.value as NativeCreditCharge | undefined;
      if (!charge || charge.ownerId !== ownerId) throw conflict();
      if (charge.status !== "reserved") return charge;
      if (!refundNote && (!charge.debitId || charge.endpoint === "experience-buy")) throw conflict();
      let refundId: string | undefined;
      if (refundNote && charge.debitId) {
        const refund = await mutatePostgresCredits(tx, { ...creditMutation(charge), type: "refund", amountUsd: charge.amountUsd, note: refundNote });
        refundId = refund.id;
      }
      const updated: NativeCreditCharge = { ...charge, status: refundNote ? "refunded" : "completed", updatedAt: new Date().toISOString(), ...(refundId && { refundId }) };
      if (charge.idempotent && result && Buffer.byteLength(result.body) <= maxCachedBytes) {
        await tx.insert(kvStore).values({ key: resultKey(id), value: result, expiresAt: new Date(Date.now() + replayWindowMs) })
          .onConflictDoNothing();
      }
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, chargeKey(id)));
      return updated;
    });
  }

  async lookup(ownerId: string, route: string, idempotencyKey: string) {
    this.storage();
    const id = nativeCreditChargeId(ownerId, route, idempotencyKey);
    const [row] = await db().select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, chargeKey(id)));
    const charge = row?.value as NativeCreditCharge | undefined;
    if (!charge || charge.ownerId !== ownerId || charge.route !== route) return null;
    const [cached] = await db().select({ value: kvStore.value }).from(kvStore).where(and(eq(kvStore.key, resultKey(id)),
      or(isNull(kvStore.expiresAt), gt(kvStore.expiresAt, new Date()))));
    return { charge, result: cached?.value as ChargeResult | undefined };
  }

  private storage() { if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) throw notConfigured(); }
}

export function nativeCreditChargeId(ownerId: string, route: string, idempotencyKey: string) {
  return `req_${createHash("sha256").update(JSON.stringify([ownerId, route, idempotencyKey])).digest("hex").slice(0, 24)}`;
}

export async function commitNativeCreditPurchase(store: LockedKV, tx: KVTransaction | undefined,
  input: { chargeId: string; buyerId: string; listingId: string; purchaseId: string; amountUsd: number }) {
  if (!tx) throw notConfigured();
  const charge = await store.get<NativeCreditCharge>(chargeKey(input.chargeId));
  if (!charge || charge.ownerId !== input.buyerId || charge.endpoint !== "experience-buy" || charge.status !== "reserved" ||
    charge.debitId || charge.amountUsd !== input.amountUsd || input.amountUsd !== skillBuyPriceUsd) throw conflict();
  const debit = await mutatePostgresCredits(tx, { ...creditMutation(charge), type: "debit", amountUsd: -charge.amountUsd });
  await store.set(chargeKey(charge.id), { ...charge, debitId: debit.id, status: "completed", purchaseId: input.purchaseId,
    listingId: input.listingId, updatedAt: new Date().toISOString() } satisfies NativeCreditCharge);
  return debit.id;
}

function creditMutation(charge: NativeCreditCharge) {
  return { ownerId: charge.ownerId, apiKeyId: charge.apiKeyId, route: charge.route, requestId: charge.id };
}
