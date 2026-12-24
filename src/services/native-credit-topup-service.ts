import { createHash, randomBytes } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { paymentProvider } from "@/lib/payment-provider";
import { agentTopUpIdempotencyKeySchema, agentTopUpWalletSchema } from "@/lib/agent-credit-topup";
import { nativeAuthorizationKey, nativeInvoiceNonceMatches, nativeInvoiceRequirements, nativePaymentRequirement, nativePermit2Enabled,
  nativeX402Chains, parseNativePayment, type NativeAuthorization, type NativePaymentRequirement, type NativeX402Chain } from "@/lib/native-x402";
import { checkpointNativeAuthorization, inspectNativeAuthorization, type NativeReceiptInspection } from "@/lib/native-x402-receipt";
import { NativeFacilitator } from "@/lib/native-x402-facilitator";
import { mutatePostgresCredits } from "@/services/credit-service";
import type { AppBindings } from "@/types/bindings";

export const nativeTopUpPath = "/auth/credits/native-top-ups";
const prefix = "native-credit-top-up:";
const invoiceKey = (id: string) => prefix + id;
const iso = (now: number) => new Date(now).toISOString();

type Invoice = {
  id: string; ownerId: string; apiKeyId: string; payer: string; chain: NativeX402Chain; amountUsd: 5 | 10;
  requirement: NativePaymentRequirement; permit2Requirement?: NativePaymentRequirement; paymentUrl: string; nonce: string; expiresAt: string;
  status: "awaiting_payment" | "pending" | "credited" | "expired";
  authorization?: NativeAuthorization; fromBlock?: string; nextBlock?: string; nextCheckAt?: string;
  txHint?: string; transactionHash?: string; creditedAt?: string; reconciliationRequired?: true;
};

export class NativeTopUpError extends Error {
  constructor(readonly code: string, readonly status: 400 | 403 | 404 | 409 | 410 | 412 | 422 | 503, message: string) { super(message); }
}

const unavailable = () => new NativeTopUpError("native_top_up_unavailable", 503, "Native x402 top-ups are not configured.");
const missing = () => new NativeTopUpError("native_top_up_not_found", 404, "Top-up invoice not found.");
const invalidProof = () => new NativeTopUpError("invalid_native_payment_proof", 422, "The payment must sign the exact invoice terms and invoice nonce.");
const started = () => new NativeTopUpError("native_top_up_already_started", 409, "Do not pay again. Check this invoice's status.");

export class NativeCreditTopUpService {
  constructor(private readonly env: AppBindings["Bindings"] = {}, private readonly fetcher = fetch) {}

  async create(input: { ownerId: string; apiKeyId: string; payer: string; chain: NativeX402Chain; amountUsd: 5 | 10; idempotencyKey: string }) {
    if (![5, 10].includes(input.amountUsd) || !Object.hasOwn(nativeX402Chains, input.chain) ||
      !agentTopUpWalletSchema.safeParse(input.payer).success || !agentTopUpIdempotencyKeySchema.safeParse(input.idempotencyKey).success) {
      throw new NativeTopUpError("invalid_native_top_up_request", 400, "Choose Base or Robinhood, 5 or 10 USD, a payer, and an Idempotency-Key.");
    }
    const config = this.checkout(input.chain);
    const payer = input.payer.toLowerCase();
    if (payer === config.recipient) throw invalidProof();
    const id = "ntop_" + createHash("sha256").update(JSON.stringify([input.ownerId, input.idempotencyKey])).digest("hex").slice(0, 32);
    const candidate: Invoice = {
      id, ownerId: input.ownerId, apiKeyId: input.apiKeyId, payer, chain: input.chain, amountUsd: input.amountUsd,
      requirement: nativePaymentRequirement(input.chain, input.amountUsd, config.recipient),
      ...(config.permit2 && { permit2Requirement: nativePaymentRequirement(input.chain, input.amountUsd, config.recipient, "permit2") }),
      paymentUrl: `${config.origin}/api${nativeTopUpPath}/${id}/pay`, nonce: `0x${randomBytes(32).toString("hex")}`,
      expiresAt: iso(Date.now() + 900_000), status: "awaiting_payment"
    };
    const [account] = await db().select({ key: kvStore.key }).from(kvStore).where(eq(kvStore.key, `account:${input.ownerId}`));
    if (!account) throw new NativeTopUpError("funding_account_required", 403, "An account-owned live funding key is required.");
    const [inserted] = await db().insert(kvStore).values({ key: invoiceKey(id), value: candidate })
      .onConflictDoNothing().returning({ key: kvStore.key });
    const invoice = inserted ? candidate : await this.owned(input.ownerId, id);
    if (invoice.chain !== input.chain || invoice.amountUsd !== input.amountUsd || invoice.payer !== payer) {
      throw new NativeTopUpError("idempotency_conflict", 409, "That Idempotency-Key belongs to a different invoice.");
    }
    return { created: Boolean(inserted), invoice: this.visible(invoice) };
  }

  async status(ownerId: string, id: string) { return this.visible(await this.owned(ownerId, id)); }

  async quote(ownerId: string, id: string) {
    const invoice = await this.owned(ownerId, id);
    requireAwaiting(invoice);
    this.validateTerms(invoice);
    return { x402Version: 2, resource: { url: invoice.paymentUrl, description: "ContextKit credit invoice", mimeType: "application/json" },
      accepts: invoice.permit2Requirement ? [invoice.requirement, invoice.permit2Requirement] : [invoice.requirement],
      extensions: { "contextkit-invoice": { info: { id, authorizationNonce: invoice.nonce } } } };
  }

  async pay(ownerId: string, id: string, header: string) {
    const invoice = await this.owned(ownerId, id);
    requireAwaiting(invoice);
    const config = this.validateTerms(invoice);
    const requirements = invoice.permit2Requirement ? [invoice.requirement, invoice.permit2Requirement] : [invoice.requirement];
    const parsed = await parseNativePayment({ header, resourceUrl: invoice.paymentUrl, requirements,
      expectedPayer: invoice.payer, expectedNonce: invoice.nonce, now: Date.now(), permit2: Boolean(invoice.permit2Requirement) });
    if (!parsed || parsed.authorization.validBefore > Math.floor(Date.parse(invoice.expiresAt) / 1000) ||
      !nativeInvoiceNonceMatches(parsed.authorization, invoice.nonce)) throw invalidProof();
    const a = parsed.authorization;
    const facilitator = new NativeFacilitator(config.facilitatorUrl, this.fetcher);
    let fromBlock: string | null;
    let verified: boolean;
    try {
      fromBlock = await checkpointNativeAuthorization({ authorization: a, rpcUrl: config.rpcUrl, fetcher: this.fetcher });
      if (!fromBlock) throw started();
      verified = await facilitator.verify(parsed);
    } catch (error) {
      if (error instanceof NativeTopUpError) throw error;
      if (error instanceof Error && error.message === "native_permit2_allowance_required") {
        throw new NativeTopUpError("native_permit2_allowance_required", 412, "Approve the canonical Permit2 contract for this token before paying with Permit2.");
      }
      throw unavailable();
    }
    if (!verified) throw invalidProof();
    const start = fromBlock;
    const pending = await db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, invoiceKey(id))).for("update");
      const locked = row?.value as Invoice | undefined;
      if (!locked || locked.ownerId !== ownerId) throw missing();
      requireAwaiting(locked);
      this.validateTerms(locked);
      if (a.validBefore <= Math.floor(Date.now() / 1000) + 5) throw invalidProof();
      const [claim] = await tx.insert(kvStore).values({ key: nativeAuthorizationKey(a), value: { invoiceId: id } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim) throw started();
      const pending: Invoice = { ...locked, status: "pending", authorization: a, fromBlock: start,
        nextBlock: start, nextCheckAt: iso(Date.now() + 40_000) };
      await tx.update(kvStore).set({ value: pending, updatedAt: new Date() }).where(eq(kvStore.key, invoiceKey(id)));
      return pending;
    });

    // Any crash, timeout, or error after this point leaves a durable pending
    // intent. The worker only reads chain receipts; it never submits again.
    let txHint: string | null = null;
    try { txHint = await facilitator.settle(parsed); } catch { /* Reconcile the original nonce. */ }
    if (txHint) await db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, invoiceKey(id))).for("update");
      const current = row?.value as Invoice | undefined;
      if (current?.status === "pending" && current.authorization?.nonce === a.nonce && !current.txHint) {
        await tx.update(kvStore).set({ value: { ...current, txHint }, updatedAt: new Date() }).where(eq(kvStore.key, invoiceKey(id)));
      }
    }).catch(() => { /* The original nonce is already durable. */ });
    return this.status(ownerId, id).catch(() => this.visible(pending));
  }

  async retryDue(now = Date.now()) {
    // Reconcile already-started invoices even if new payments have been disabled.
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) return;
    const due = await db().select({ key: kvStore.key }).from(kvStore).where(and(like(kvStore.key, prefix + "%"),
      sql`${kvStore.value}->>'status' = 'pending' AND ${kvStore.value}->>'nextCheckAt' <= ${iso(now)}`))
      .orderBy(sql`${kvStore.value}->>'nextCheckAt'`).limit(5);
    await Promise.all(due.map(({ key }) => this.retry(key, now)));
  }

  private async retry(key: string, now: number) {
    const leased = await db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const invoice = row?.value as Invoice | undefined;
      if (invoice?.status !== "pending" || !invoice.authorization || !invoice.fromBlock || !invoice.nextCheckAt || invoice.nextCheckAt > iso(now)) return null;
      const lease: Invoice = { ...invoice, nextCheckAt: iso(now + 120_000) };
      await tx.update(kvStore).set({ value: lease, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return lease;
    });
    if (!leased?.authorization || !leased.fromBlock) return;
    const a = leased.authorization;
    let result: NativeReceiptInspection;
    if (a.chain !== leased.chain || a.payer !== leased.payer || a.recipient !== leased.requirement.payTo ||
      !nativeInvoiceNonceMatches(a, leased.nonce) || a.amount !== String(leased.amountUsd * 1_000_000)) result = { status: "mismatch" };
    else {
      try {
        result = await inspectNativeAuthorization({ authorization: a, rpcUrl: this.rpcUrl(leased.chain),
          fromBlock: leased.fromBlock, nextBlock: leased.nextBlock, txHint: leased.txHint, fetcher: this.fetcher });
      } catch { return; }
    }
    await db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const invoice = row?.value as Invoice | undefined;
      if (invoice?.status !== "pending" || invoice.nextCheckAt !== leased.nextCheckAt) return;
      let updated: Invoice = { ...invoice, nextCheckAt: iso(now + 30_000) };
      if (result.status === "confirmed") {
        const paymentKey = invoice.chain === "base" ? `credit-topup-tx:${result.txHash}`
          : `credit-topup-tx:${nativeX402Chains[invoice.chain].network}:${result.txHash}`;
        const [claim] = await tx.insert(kvStore).values({ key: paymentKey, value: { invoiceId: invoice.id } })
          .onConflictDoNothing().returning({ key: kvStore.key });
        if (claim) {
          await mutatePostgresCredits(tx, { ownerId: invoice.ownerId, apiKeyId: invoice.apiKeyId, type: "grant", amountUsd: invoice.amountUsd,
            route: nativeTopUpPath, requestId: invoice.id, note: `Native ${nativeX402Chains[invoice.chain].symbol} top-up ${result.txHash}` });
          updated = { ...invoice, status: "credited", transactionHash: result.txHash, creditedAt: iso(now), nextCheckAt: undefined, reconciliationRequired: undefined };
        } else updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      } else if (result.status === "pending") {
        updated = { ...updated, nextBlock: result.nextBlock, txHint: result.txHint ?? invoice.txHint };
      } else if (result.status === "expired" && !invoice.reconciliationRequired) {
        updated = { ...invoice, status: "expired", nextCheckAt: undefined };
      } else updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, key));
    });
  }

  private async owned(ownerId: string, id: string) {
    this.requireStorage();
    if (!/^ntop_[a-f0-9]{32}$/.test(id)) throw missing();
    const [row] = await db().select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, invoiceKey(id)));
    const invoice = row?.value as Invoice | undefined;
    if (!invoice || invoice.ownerId !== ownerId) throw missing();
    return invoice;
  }

  private visible(invoice: Invoice) {
    const status = invoiceStatus(invoice);
    const chain = nativeX402Chains[invoice.chain];
    return { id: invoice.id, status, chain: invoice.chain, network: chain.network, asset: chain.symbol, amountUsd: invoice.amountUsd,
      creditUsd: invoice.amountUsd, expiresAt: invoice.expiresAt, transactionHash: invoice.transactionHash, creditedAt: invoice.creditedAt,
      reconciliationRequired: invoice.reconciliationRequired, ...(status === "awaiting_payment" && {
        paymentUrl: invoice.paymentUrl, authorizationNonce: invoice.nonce, requirement: invoice.requirement,
        ...(invoice.permit2Requirement && { permit2Requirement: invoice.permit2Requirement })
      }) };
  }

  private get(key: string) { return String((this.env as Record<string, unknown>)[key] ?? process.env[key] ?? "").trim(); }
  private requireStorage() { if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) throw unavailable(); }

  private rpcUrl(chain: NativeX402Chain) {
    return this.get(chain === "base" ? "CREDIT_BASE_RPC_URL" : "CONTEXTKIT_ROBINHOOD_RPC_URL") || nativeX402Chains[chain].rpcUrl;
  }

  private checkout(chain: NativeX402Chain) {
    this.requireStorage();
    const env = readEnv({ env: this.env });
    if (paymentProvider(this.env) !== "native" || this.get("CONTEXTKIT_NATIVE_TOPUPS_ENABLED") !== "true" || env.creditTopUpsPaused || !env.settlementWorkerEnabled) throw unavailable();
    const recipient = this.get(chain === "base" ? "CONTEXTKIT_NATIVE_BASE_RECEIVER" : "CONTEXTKIT_NATIVE_ROBINHOOD_RECEIVER").toLowerCase();
    if (!agentTopUpWalletSchema.safeParse(recipient).success || (chain === "base" &&
      [env.x402PayTo, env.bankrSkillPayoutAddress, env.bankrSkillFeeRouterAddress, env.agentTopUpRecipient, env.agentTopUpRouter,
        env.agentTopUpDeployer].some(a => a.toLowerCase() === recipient))) throw unavailable();
    const facilitatorUrl = this.get("CONTEXTKIT_NATIVE_FACILITATOR_URL");
    let origin: string;
    try {
      const url = new URL(env.contextkitBaseUrl);
      if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw unavailable();
      // The production origin remains blocked until both rails and the cutover
      // have been verified, even if an enable flag is set by mistake.
      if (["contextkit.pro", "www.contextkit.pro"].includes(url.hostname.toLowerCase().replace(/\.$/, ""))) throw unavailable();
      origin = url.origin;
      new NativeFacilitator(facilitatorUrl, this.fetcher);
      if (new URL(this.rpcUrl(chain)).protocol !== "https:") throw unavailable();
    } catch { throw unavailable(); }
    return { recipient, origin, facilitatorUrl, rpcUrl: this.rpcUrl(chain), permit2: nativePermit2Enabled(this.env as Record<string, unknown>) };
  }

  private validateTerms(invoice: Invoice) {
    const config = this.checkout(invoice.chain);
    const required = nativeInvoiceRequirements(invoice.chain, invoice.amountUsd, config.recipient, config.permit2);
    const saved = invoice.permit2Requirement ? [invoice.requirement, invoice.permit2Requirement] : [invoice.requirement];
    if (saved.length !== required.length || saved.some((terms, index) => !sameRequirement(terms, required[index])) ||
      invoice.paymentUrl !== `${config.origin}/api${nativeTopUpPath}/${invoice.id}/pay`) throw unavailable();
    return config;
  }
}

function sameRequirement(saved: NativePaymentRequirement, required: NativePaymentRequirement) {
  return saved.scheme === required.scheme && saved.network === required.network && saved.asset === required.asset &&
    saved.payTo === required.payTo && saved.amount === required.amount && saved.maxTimeoutSeconds === required.maxTimeoutSeconds &&
    saved.extra.name === required.extra.name && saved.extra.version === required.extra.version &&
    saved.extra.assetTransferMethod === required.extra.assetTransferMethod;
}

function invoiceStatus(invoice: Invoice) {
  return invoice.status === "awaiting_payment" && Date.parse(invoice.expiresAt) <= Date.now() ? "expired" : invoice.status;
}

function requireAwaiting(invoice: Invoice) {
  const status = invoiceStatus(invoice);
  if (status === "expired") throw new NativeTopUpError("native_top_up_expired", 410, "This invoice expired. Check status before creating a new one.");
  if (status !== "awaiting_payment") throw started();
}
