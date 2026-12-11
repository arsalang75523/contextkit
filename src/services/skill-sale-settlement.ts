import { and, eq, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { findAuthorizedSaleTransaction, isEvmAddress, normalizeTxHash, verifyBankrSkillPayment, type SaleAuthorization } from "@/lib/base-usdc";
import { log } from "@/lib/logger";
import { readEnv } from "@/lib/env";
import { usdcMicros } from "@/lib/pricing";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

export type SkillSaleRecord = {
  id: string;
  buyerId: string;
  sellerId: string;
  experienceId: string;
  amountUsd: number;
  createdAt: string;
  identityStrength?: "account" | "wallet" | "declared";
  sellerAmountUsd?: number;
  bankrPayer?: string;
  authorization?: SaleAuthorization;
  settledTxHash?: string;
  settledAt?: string;
  billingRequestId?: string;
};

export const saleSettlementKey = (purchaseId: string) => `skill-sale-settlement:${purchaseId}`;
type SettlementIndex = { sellerKey: string; receiptHint?: string; nextAttemptAt?: string; attempts?: number };
const maxAttempts = 12;

export function checkoutPurchaseId(body: string): string | undefined {
  try {
    const id = JSON.parse(body)?.purchase?.id;
    return typeof id === "string" && /^buy_[0-9a-f]{24}$/.test(id) ? id : undefined;
  } catch { return undefined; }
}

export function sellerEarnings(sale: { amountUsd: number; sellerAmountUsd?: number; bankrPayer?: string; settledTxHash?: string }) {
  return sale.bankrPayer && !sale.settledTxHash ? 0 : sale.sellerAmountUsd ?? sale.amountUsd;
}

export class SkillSaleSettlementService {
  constructor(private readonly env: AppBindings["Bindings"] = {}) {}

  static configured(bindings: AppBindings["Bindings"]) {
    const env = readEnv({ env: bindings });
    const valid = (value: string) => isEvmAddress(value) && !/^0x0{40}$/i.test(value);
    return !bindings.CONTEXTKIT_KV && hasDatabaseUrl()
      && valid(env.bankrSkillPayoutAddress) && valid(env.bankrSkillFeeRouterAddress)
      && env.bankrSkillPayoutAddress.toLowerCase() !== env.bankrSkillFeeRouterAddress.toLowerCase();
  }

  async observeCheckout(purchaseId: string, txHash?: string) {
    if (!SkillSaleSettlementService.configured(this.env)) return false;
    const kv = new AppKV();
    const key = saleSettlementKey(purchaseId);
    const initial = await kv.get<SettlementIndex>(key);
    const sale = initial && await kv.get<SkillSaleRecord>(initial.sellerKey);
    if (!sale?.bankrPayer || sale.id !== purchaseId) return false;
    if (sale.settledTxHash) return true;
    const hint = txHash ? normalizeTxHash(txHash) : undefined;
    if (!hint && !sale.authorization) return false;
    // Arm recovery only after a successful Bankr response, not an ambiguous/refunded callback.
    await kv.withLock(key, async store => {
      const index = await store.get<SettlementIndex>(key);
      if (index && ((!index.nextAttemptAt && !index.attempts) || (hint && !index.receiptHint))) {
        await store.set(key, { ...index, receiptHint: index.receiptHint ?? hint, nextAttemptAt: new Date().toISOString() });
      }
    });
    return this.retryPending(purchaseId);
  }

  async retryPending(purchaseId: string): Promise<boolean> {
    if (!SkillSaleSettlementService.configured(this.env)) return false;
    const kv = new AppKV();
    const key = saleSettlementKey(purchaseId);
    const index = await kv.get<SettlementIndex>(key);
    if (!index) return false;
    const sale = await kv.get<SkillSaleRecord>(index.sellerKey);
    if (!sale?.bankrPayer || sale.id !== purchaseId) return false;
    if (sale.settledTxHash) {
      if (index.nextAttemptAt) await kv.replacePostgresValue(key, index, { sellerKey: index.sellerKey });
      return true;
    }
    const now = Date.now();
    if (!index.nextAttemptAt || index.nextAttemptAt > new Date(now).toISOString()) return false;
    const attempts = (index.attempts ?? 0) + 1;
    const next = new Date(now + Math.min(1_800_000, 30_000 * 2 ** (attempts - 1))).toISOString();
    const lease = { ...index, attempts, nextAttemptAt: attempts < maxAttempts ? next : undefined };
    if (!await kv.replacePostgresValue(key, index, lease)) return false;
    let reason = "receipt_not_visible";
    try {
      if (index.receiptHint) {
        try {
          await this.confirm(purchaseId, index.receiptHint);
          return true;
        } catch (error) {
          if (!sale.authorization || !(error instanceof Error) || error.message !== "sale_transaction_not_verified") throw error;
        }
      }
      if (sale.authorization) {
        const env = readEnv({ env: this.env });
        const hash = await findAuthorizedSaleTransaction(env.creditBaseRpcUrl, env.creditUsdcContract, sale.authorization);
        if (hash && hash !== index.receiptHint) {
          await this.confirm(purchaseId, hash);
          return true;
        }
        if (hash) reason = "sale_transaction_not_verified";
      }
    } catch (error) {
      reason = error instanceof Error && /^(sale_[a-z_]+|rpc_request_failed)$/.test(error.message) ? error.message : "receipt_check_unavailable";
    }
    log("warn", "Skill purchase awaiting Bankr settlement reconciliation", { purchaseId, attempts, reason, manualReview: attempts >= maxAttempts });
    return false;
  }

  async retryDue() {
    if (!SkillSaleSettlementService.configured(this.env)) return;
    const due = sql<string>`${kvStore.value}->>'nextAttemptAt'`;
    const rows = await db().select({ key: kvStore.key }).from(kvStore)
      .where(and(like(kvStore.key, "skill-sale-settlement:%"), sql`${due} <= ${new Date().toISOString()}`))
      .orderBy(due).limit(5);
    for (const row of rows) await this.retryPending(row.key.slice("skill-sale-settlement:".length));
  }

  async confirm(purchaseId: string, rawTxHash: string) {
    if (this.env.CONTEXTKIT_KV || !hasDatabaseUrl()) throw new Error("sale_settlement_storage_required");
    const txHash = normalizeTxHash(rawTxHash);
    const kv = new AppKV();
    const index = await kv.get<{ sellerKey: string }>(saleSettlementKey(purchaseId));
    const sale = index ? await kv.get<SkillSaleRecord>(index.sellerKey) : null;
    if (!sale?.bankrPayer || !index || sale.id !== purchaseId) throw new Error("sale_not_found");
    if (sale.settledTxHash) {
      if (sale.settledTxHash !== txHash) throw new Error("sale_already_settled");
      return sale;
    }

    const env = readEnv({ env: this.env });
    if (!await verifyBankrSkillPayment({
      rpcUrl: env.creditBaseRpcUrl, tokenContract: env.creditUsdcContract, txHash,
      payTo: env.bankrSkillPayoutAddress, router: env.bankrSkillFeeRouterAddress, payer: sale.bankrPayer,
      totalUnits: BigInt(usdcMicros(sale.amountUsd)), earliestTime: sale.createdAt, authorization: sale.authorization
    })) throw new Error("sale_transaction_not_verified");

    return db().transaction(async (tx) => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, index.sellerKey)).for("update");
      const locked = row?.value as SkillSaleRecord | undefined;
      if (!locked?.bankrPayer) throw new Error("sale_not_found");
      if (locked.settledTxHash) {
        if (locked.settledTxHash !== txHash) throw new Error("sale_already_settled");
        return locked;
      }
      const claim = await tx.insert(kvStore).values({ key: `skill-sale-verified-tx:${txHash}`, value: { purchaseId } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim.length) throw new Error("sale_transaction_already_used");
      const updated = { ...locked, settledTxHash: txHash, settledAt: new Date().toISOString() };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, index.sellerKey));
      await tx.update(kvStore).set({ value: { sellerKey: index.sellerKey }, updatedAt: new Date() })
        .where(eq(kvStore.key, saleSettlementKey(purchaseId)));
      return updated;
    });
  }
}

export function bankrCheckoutReceipt(body: string, header?: string) {
  if (!header || header.length > 8_192) return undefined;
  try {
    const result = JSON.parse(body);
    const settlement = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    if (typeof result.purchase?.id !== "string" || !/^buy_[a-f0-9]{24}$/.test(result.purchase.id)) return undefined;
    if (settlement.success !== true || !["eip155:8453", "base"].includes(settlement.network)) return undefined;
    return { purchaseId: result.purchase.id as string, txHash: normalizeTxHash(settlement.transaction) };
  } catch {
    return undefined;
  }
}
