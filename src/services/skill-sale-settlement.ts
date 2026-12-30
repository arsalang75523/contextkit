import { and, eq, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { findAuthorizedSaleTransaction, isEvmAddress, normalizeTxHash, verifyBankrSkillPayment, type SaleAuthorization } from "@/lib/base-usdc";
import { log } from "@/lib/logger";
import { readEnv } from "@/lib/env";
import { usdcMicros } from "@/lib/pricing";
import { AppKV } from "@/storage/app-kv";
import { CreditService } from "@/services/credit-service";
import type { AppBindings } from "@/types/bindings";

export type SkillSaleRecord = {
  id: string;
  buyerId: string;
  sellerId: string;
  experienceId: string;
  stableSkillId?: string;
  amountUsd: number;
  createdAt: string;
  identityStrength?: "account" | "wallet" | "declared";
  sellerAmountUsd?: number;
  bankrPayer?: string;
  nativeCreditDebitId?: string;
  acpPaymentRef?: string;
  authorization?: SaleAuthorization;
  settledTxHash?: string;
};

export const saleSettlementKey = (purchaseId: string) => `skill-sale-settlement:${purchaseId}`;
type SettlementStatus = "awaiting_checkout" | "pending" | "needs_review" | "settled";
type SettlementIndex = {
  sellerKey: string;
  status?: SettlementStatus;
  checkoutRequestId?: string;
  checkoutObservedAt?: string;
  receiptHint?: string;
  authorizationTxHash?: string;
  nextAttemptAt?: string;
  leaseUntil?: string;
  attempts?: number;
  lastAttemptAt?: string;
  lastReason?: string;
};
const maxAttempts = 12;
const leaseMs = 120_000;
const reviewRetryMs = 6 * 60 * 60 * 1_000;

export class PurchaseSettlementPending extends Error {
  constructor(readonly purchaseId: string) { super("purchase_settlement_pending"); }
}

export function newSaleSettlement(sellerKey: string, checkoutRequestId?: string): SettlementIndex {
  return { sellerKey, status: "awaiting_checkout", ...(checkoutRequestId && { checkoutRequestId }) };
}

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

  async observeCheckout(purchaseId: string, txHash?: string, checkout?: { buyerId: string; requestId: string }) {
    if (!SkillSaleSettlementService.configured(this.env)) return false;
    const kv = new AppKV();
    const key = saleSettlementKey(purchaseId);
    const hint = txHash ? normalizeTxHash(txHash) : undefined;
    const observed = await kv.withLock(key, async store => {
      const index = await store.get<SettlementIndex>(key);
      const sale = index && await store.get<SkillSaleRecord>(index.sellerKey);
      if (!index || !sale?.bankrPayer || sale.id !== purchaseId || (checkout && (
        sale.buyerId !== checkout.buyerId || (index.checkoutRequestId && index.checkoutRequestId !== checkout.requestId)
      ))) return "missing";
      if (sale.settledTxHash) return "settled";
      const now = new Date().toISOString();
      const receiptHint = index.receiptHint ?? hint;
      const canVerify = Boolean(receiptHint || sale.authorization);
      await store.set(key, {
        ...index, checkoutObservedAt: index.checkoutObservedAt ?? now, receiptHint,
        status: !canVerify || (index.attempts ?? 0) >= maxAttempts ? "needs_review" : "pending",
        nextAttemptAt: canVerify ? index.nextAttemptAt ?? now : undefined,
        lastReason: canVerify ? index.lastReason : "receipt_evidence_missing"
      } satisfies SettlementIndex);
      return "recorded";
    });
    return observed === "settled" || (observed === "recorded" && this.retryPending(purchaseId));
  }

  async status(purchaseId: string) {
    const { sale, index } = await this.readSale(purchaseId);
    let status: SettlementStatus = index.status ?? (index.nextAttemptAt ? "pending" : "awaiting_checkout");
    let lastReason = index.lastReason;
    if (sale.settledTxHash) status = "settled";
    if (status === "awaiting_checkout" && ((index.attempts ?? 0) >= maxAttempts || Date.now() - Date.parse(sale.createdAt) >= leaseMs)) {
      status = "needs_review";
      lastReason = (index.attempts ?? 0) >= maxAttempts ? "legacy_retries_exhausted" : "checkout_response_unobserved";
    }
    return {
      purchaseId, status, attempts: index.attempts ?? 0, lastAttemptAt: index.lastAttemptAt,
      nextAttemptAt: index.nextAttemptAt, checkoutRequestId: index.checkoutRequestId, checkoutObservedAt: index.checkoutObservedAt, lastReason,
      hasAuthorization: Boolean(sale.authorization), hasReceiptHint: Boolean(index.receiptHint || index.authorizationTxHash),
      settledTxHash: sale.settledTxHash
    };
  }

  async reconcile(purchaseId: string, confirmOriginalDebit = false) {
    if (!SkillSaleSettlementService.configured(this.env)) throw new Error("sale_settlement_not_configured");
    const { sale, index } = await this.readSale(purchaseId);
    if (sale.settledTxHash) return this.status(purchaseId);
    if (!sale.authorization && !index.receiptHint) throw new Error("receipt_evidence_missing");
    if (!index.checkoutObservedAt && (index.checkoutRequestId || !(index.attempts ?? 0) && !index.nextAttemptAt)) {
      // The callback alone does not establish that the account debit survived checkout.
      if (!confirmOriginalDebit || !index.checkoutRequestId || Date.now() - Date.parse(sale.createdAt) < leaseMs) {
        throw new Error("checkout_response_unobserved");
      }
      if (!await this.retainedDebit(sale, index.checkoutRequestId)) throw new Error("checkout_debit_not_verified");
    }
    await this.attempt(purchaseId, true);
    return this.status(purchaseId);
  }

  retryPending(purchaseId: string) {
    return this.attempt(purchaseId, false);
  }

  private async attempt(purchaseId: string, recheck: boolean): Promise<boolean> {
    if (!SkillSaleSettlementService.configured(this.env)) return false;
    const kv = new AppKV();
    const key = saleSettlementKey(purchaseId);
    const index = await kv.get<SettlementIndex>(key);
    if (!index) return false;
    const sale = await kv.get<SkillSaleRecord>(index.sellerKey);
    if (!sale?.bankrPayer || sale.id !== purchaseId || sale.settledTxHash) {
      if (index.nextAttemptAt || (!index.status && (index.attempts ?? 0) >= maxAttempts)) {
        await kv.replacePostgresValue(key, index, {
          ...index, status: sale?.settledTxHash ? "settled" : "needs_review", nextAttemptAt: undefined, leaseUntil: undefined,
          lastReason: sale?.settledTxHash ? undefined : "sale_record_missing"
        } satisfies SettlementIndex);
      }
      return Boolean(sale?.id === purchaseId && sale.settledTxHash);
    }
    const now = new Date().toISOString();
    const legacyExhausted = !index.status && !index.nextAttemptAt && (index.attempts ?? 0) >= maxAttempts;
    if ((index.leaseUntil && index.leaseUntil > now) ||
      (!recheck && !legacyExhausted && (!index.nextAttemptAt || index.nextAttemptAt > now))) return false;
    const attempts = (index.attempts ?? 0) + 1;
    const status = attempts >= maxAttempts ? "needs_review" : "pending";
    const leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString();
    // Keep an expiry in the due queue even on the last fast attempt, in case this process stops mid-RPC.
    let lease: SettlementIndex = { ...index, status, attempts, lastAttemptAt: now, leaseUntil, nextAttemptAt: leaseUntil };
    if (!await kv.replacePostgresValue(key, index, lease)) return false;
    if (index.checkoutRequestId && !index.checkoutObservedAt && !await this.retainedDebit(sale, index.checkoutRequestId)) {
      await kv.replacePostgresValue(key, lease, {
        ...lease, status: "needs_review", lastReason: "checkout_debit_not_verified", nextAttemptAt: undefined, leaseUntil: undefined
      } satisfies SettlementIndex);
      return false;
    }
    let reason = sale.authorization || index.receiptHint ? "receipt_not_visible" : "receipt_evidence_missing";
    const tried = new Set<string>();
    const tryHash = async (txHash: string) => {
      tried.add(txHash);
      try {
        await this.confirm(purchaseId, txHash);
        return true;
      } catch (error) {
        reason = receiptCheckReason(error);
        return false;
      }
    };
    for (const hash of [index.authorizationTxHash, index.receiptHint]) {
      if (hash && !tried.has(hash) && await tryHash(hash)) return true;
    }
    try {
      if (sale.authorization) {
        const env = readEnv({ env: this.env });
        const authorization = sale.authorization;
        const hash = await this.firstRpcMatch(url => findAuthorizedSaleTransaction(url, env.creditUsdcContract, authorization));
        if (hash && hash !== lease.authorizationTxHash) {
          const persisted = { ...lease, authorizationTxHash: hash };
          if (await kv.replacePostgresValue(key, lease, persisted)) lease = persisted;
        }
        if (hash && !tried.has(hash) && await tryHash(hash)) return true;
      }
    } catch (error) {
      reason = receiptCheckReason(error);
    }
    const delay = status === "needs_review" ? reviewRetryMs : Math.min(1_800_000, 30_000 * 2 ** (attempts - 1));
    const updated = await kv.replacePostgresValue(key, lease, {
      ...lease, status: reason === "receipt_evidence_missing" ? "needs_review" : status, leaseUntil: undefined, lastReason: reason,
      nextAttemptAt: reason === "receipt_evidence_missing" ? undefined : new Date(Date.now() + delay).toISOString()
    });
    if (updated) log("warn", "Skill purchase awaiting Bankr settlement reconciliation", { purchaseId, attempts, reason, status });
    return Boolean((await kv.get<SkillSaleRecord>(index.sellerKey))?.settledTxHash);
  }

  async retryDue() {
    if (!SkillSaleSettlementService.configured(this.env)) return;
    const due = sql<string>`${kvStore.value}->>'nextAttemptAt'`;
    const rows = await db().select({ key: kvStore.key }).from(kvStore)
      .where(and(like(kvStore.key, "skill-sale-settlement:%"), sql`(
        ${due} <= ${new Date().toISOString()} OR (${due} IS NULL AND (${kvStore.value}->>'status') IS NULL
          AND ${kvStore.value} @> ${JSON.stringify({ attempts: maxAttempts })}::jsonb)
      )`))
      .orderBy(due, kvStore.key).limit(5);
    for (const row of rows) {
      const purchaseId = row.key.slice("skill-sale-settlement:".length);
      await this.retryPending(purchaseId).catch(() => log("warn", "Settlement worker could not reconcile receipt", { purchaseId }));
    }
  }

  async confirm(purchaseId: string, rawTxHash: string) {
    if (this.env.CONTEXTKIT_KV || !hasDatabaseUrl()) throw new Error("sale_settlement_storage_required");
    const txHash = normalizeTxHash(rawTxHash);
    const { sale, index } = await this.readSale(purchaseId);
    if (sale.settledTxHash) {
      if (sale.settledTxHash !== txHash) throw new Error("sale_already_settled");
      return sale;
    }
    if (index.checkoutRequestId && !index.checkoutObservedAt && (Date.now() - Date.parse(sale.createdAt) < leaseMs ||
      !await this.retainedDebit(sale, index.checkoutRequestId))) throw new Error("checkout_debit_not_verified");

    const env = readEnv({ env: this.env });
    const verified = await this.firstRpcMatch(async rpcUrl => (await verifyBankrSkillPayment({
      rpcUrl, tokenContract: env.creditUsdcContract, txHash,
      payTo: env.bankrSkillPayoutAddress, router: env.bankrSkillFeeRouterAddress, payer: sale.bankrPayer,
      totalUnits: BigInt(usdcMicros(sale.amountUsd)), earliestTime: sale.createdAt, authorization: sale.authorization
    })) ? true : null);
    if (!verified) throw new Error("sale_transaction_not_verified");

    return db().transaction(async (tx) => {
      const key = saleSettlementKey(purchaseId);
      const [indexRow] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const currentIndex = indexRow?.value as SettlementIndex | undefined;
      if (!currentIndex || currentIndex.sellerKey !== index.sellerKey) throw new Error("sale_not_found");
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, index.sellerKey)).for("update");
      const locked = row?.value as SkillSaleRecord | undefined;
      if (!locked?.bankrPayer || locked.id !== purchaseId) throw new Error("sale_not_found");
      if (locked.settledTxHash) {
        if (locked.settledTxHash !== txHash) throw new Error("sale_already_settled");
        return locked;
      }
      const claim = await tx.insert(kvStore).values({ key: `skill-sale-verified-tx:${txHash}`, value: { purchaseId } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim.length) throw new Error("sale_transaction_already_used");
      const updated = { ...locked, settledTxHash: txHash };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, index.sellerKey));
      const { sellerKey, checkoutRequestId, checkoutObservedAt, attempts, lastAttemptAt } = currentIndex;
      await tx.update(kvStore).set({ value: {
        sellerKey, status: "settled", checkoutRequestId, checkoutObservedAt, attempts, lastAttemptAt
      } satisfies SettlementIndex, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return updated;
    });
  }

  private async readSale(purchaseId: string) {
    const kv = new AppKV(this.env.CONTEXTKIT_KV);
    const index = await kv.get<SettlementIndex>(saleSettlementKey(purchaseId));
    const sale = index && await kv.get<SkillSaleRecord>(index.sellerKey);
    if (!index || !sale?.bankrPayer || sale.id !== purchaseId) throw new Error("sale_not_found");
    return { index, sale: { ...sale, bankrPayer: sale.bankrPayer } };
  }

  private async retainedDebit(sale: SkillSaleRecord, requestId: string) {
    const { events } = await new CreditService(this.env).summary(sale.buyerId);
    const charges = events.filter(event => event.requestId === requestId);
    return charges.length === 1 && charges[0].type === "debit" && charges[0].amountUsd === -sale.amountUsd &&
      ["/skills/buy", "/skills/clone", "/experience/buy"].includes(charges[0].route ?? "");
  }

  private async firstRpcMatch<T>(check: (url: string) => Promise<T | null>) {
    const env = readEnv({ env: this.env });
    let answered = false;
    let failure: unknown;
    for (const url of new Set([env.creditBaseRpcUrl, env.settlementRpcFallbackUrl].filter(Boolean))) {
      try {
        const result = await check(url);
        answered = true;
        if (result !== null) return result;
      } catch (error) { failure = error; }
    }
    if (!answered) throw failure ?? new Error("rpc_request_failed");
    return null;
  }
}

function receiptCheckReason(error: unknown) {
  return error instanceof Error && /^(sale_[a-z_]+|rpc_request_failed|checkout_debit_not_verified)$/.test(error.message)
    ? error.message : "receipt_check_unavailable";
}

export function bankrCheckoutReceipt(body: string, ...headers: Array<string | undefined>): { purchaseId: string; txHash?: string } | undefined {
  const purchaseId = checkoutPurchaseId(body);
  if (!purchaseId) return undefined;
  const hashes = new Set<string>();
  for (const header of headers) {
    if (!header || header.length > 8_192) continue;
    try {
      const settlement = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
      if (settlement?.success === true && ["eip155:8453", "base"].includes(settlement.network) &&
        typeof settlement.transaction === "string") hashes.add(normalizeTxHash(settlement.transaction));
    } catch { /* An unusable hint must not discard the purchase ID. */ }
  }
  return { purchaseId, ...(hashes.size === 1 && { txHash: hashes.values().next().value }) };
}
