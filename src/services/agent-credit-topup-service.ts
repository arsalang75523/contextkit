import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { agentTopUpRoute, agentTopUpUnits, agentTopUpUsdc, agentTopUpWalletSchema, type AgentTopUpAmount } from "@/lib/agent-credit-topup";
import { parseAgentTopUpPayment, type AgentTopUpAuthorization } from "@/lib/agent-credit-topup-payment";
import { checkpointUnusedBaseAuthorization, inspectBankrTopUpSettlement, type BankrTopUpSettlement } from "@/lib/base-usdc";
import { readEnv } from "@/lib/env";
import { mutatePostgresCredits } from "@/services/credit-service";
import type { AppBindings } from "@/types/bindings";

const keyPrefix = "agent-credit-top-up:";
const keyFor = (id: string) => keyPrefix + id;
const iso = (ms: number) => new Date(ms).toISOString();
const usableSecret = (value: string) => /^[A-Za-z0-9_-]{32,128}$/.test(value);
const equals = (a: string, b: string) => {
  const aBytes = Buffer.from(a);
  const bBytes = Buffer.from(b);
  return aBytes.length === bBytes.length && timingSafeEqual(aBytes, bBytes);
};

type AgentTopUpTerms = { paymentUrl: string; router: string; recipient: string };
type Invoice = AgentTopUpTerms & {
  id: string;
  ownerId: string;
  apiKeyId: string;
  payer: string;
  amountUsdc?: AgentTopUpAmount;
  status: "awaiting_payment" | "pending" | "credited" | "expired";
  expiresAt: string;
  authorization?: AgentTopUpAuthorization & { fromBlock: string };
  nextCheckAt?: string;
  reconciliationRequired?: true;
  transactionHash?: string;
  creditedAt?: string;
};

export class AgentCreditTopUpError extends Error {
  constructor(readonly code: string, readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 422 | 503, message: string) {
    super(message);
  }
}

function unavailable() {
  return new AgentCreditTopUpError("agent_top_up_unavailable", 503, "New agent credit top-ups are unavailable.");
}

function notFound() {
  return new AgentCreditTopUpError("top_up_not_found", 404, "Top-up invoice not found.");
}

function invalidProof() {
  return new AgentCreditTopUpError("invalid_bankr_payment_proof", 422, "The original Bankr USDC payment authorization did not match this invoice. No payment was accepted.");
}

function alreadyStarted() {
  return new AgentCreditTopUpError("top_up_already_started", 409, "Do not pay again. Check this invoice's status on ContextKit.");
}

function expired() {
  return new AgentCreditTopUpError("top_up_expired", 410, "This invoice has expired.");
}

export class AgentCreditTopUpService {
  constructor(private readonly env: AppBindings["Bindings"] = {}) {}

  async create(input: { ownerId: string; apiKeyId: string; payer: string; amountUsdc: AgentTopUpAmount; idempotencyKey: string }) {
    const terms = this.terms(input.amountUsdc);
    const payer = input.payer.toLowerCase();
    if (!agentTopUpWalletSchema.safeParse(payer).success || payer === terms.router || payer === terms.recipient) {
      throw new AgentCreditTopUpError("invalid_top_up_payer", 400, "A separate, valid Base paying wallet is required.");
    }
    const id = "ctop_" + createHash("sha256").update(JSON.stringify([input.ownerId, input.idempotencyKey])).digest("hex").slice(0, 32);
    const candidate: Invoice = {
      ...terms, id, ownerId: input.ownerId, apiKeyId: input.apiKeyId, payer,
      amountUsdc: input.amountUsdc, status: "awaiting_payment", expiresAt: iso(Date.now() + 900_000)
    };
    const [account] = await db().select({ key: kvStore.key }).from(kvStore).where(eq(kvStore.key, `account:${input.ownerId}`));
    if (!account) throw new AgentCreditTopUpError("funding_account_required", 403, "An account-owned live funding key is required.");

    const [inserted] = await db().insert(kvStore).values({ key: keyFor(id), value: candidate })
      .onConflictDoNothing().returning({ key: kvStore.key });
    const invoice = inserted ? candidate : await this.read(id);
    if (!invoice || invoice.ownerId !== input.ownerId) throw notFound();
    if (invoice.payer !== payer || invoice.amountUsdc !== input.amountUsdc) {
      throw new AgentCreditTopUpError("idempotency_conflict", 409, "That Idempotency-Key already belongs to a different invoice amount or paying wallet.");
    }
    const visible = publicStatus(invoice);
    if (visible.status !== "awaiting_payment") return { created: false, invoice: visible };
    if (!sameTerms(invoice, terms)) throw unavailable();
    return { created: Boolean(inserted), invoice: { ...visible, paymentUrl: invoice.paymentUrl, paymentToken: this.paymentToken(invoice) } };
  }

  async status(ownerId: string, id: string) {
    this.requireStorage();
    const invoice = await this.read(id);
    if (!invoice || invoice.ownerId !== ownerId) throw notFound();
    return publicStatus(invoice);
  }

  verifyBankrCallback(authorization: string | undefined) {
    this.checkoutConfig();
    const { agentTopUpCallbackToken } = readEnv({ env: this.env });
    if (!equals(authorization ?? "", `Bearer ${agentTopUpCallbackToken}`)) {
      throw new AgentCreditTopUpError("invalid_top_up_callback", 401, "A dedicated Bankr top-up callback token is required.");
    }
  }

  async acceptBankrPayment(input: { paymentToken: string; payer: string; amountUsdc: AgentTopUpAmount; paymentSignature: string }) {
    const terms = this.terms(input.amountUsdc);
    const id = input.paymentToken.split(".")[0];
    const invoice = await this.read(id);
    if (!invoice || !equals(input.paymentToken, this.paymentToken(invoice))) throw notFound();
    requireAwaiting(invoice);
    if (invoice.amountUsdc !== input.amountUsdc) throw invalidProof();
    if (!sameTerms(invoice, terms)) throw unavailable();
    const auth = await parseAgentTopUpPayment({
      paymentSignature: input.paymentSignature, verifiedPayer: input.payer,
      invoicePayer: invoice.payer, router: invoice.router, paymentUrl: invoice.paymentUrl,
      amountUsdc: invoice.amountUsdc, now: Date.now()
    });
    if (!auth) throw invalidProof();
    const fromBlock = await this.rpc(rpcUrl => checkpointUnusedBaseAuthorization(rpcUrl, agentTopUpUsdc, auth.payer, auth.nonce)).catch(() => {
      throw new AgentCreditTopUpError("top_up_base_unavailable", 503, "Could not check the payment authorization on Base. No payment was accepted.");
    });
    if (!fromBlock) throw alreadyStarted();

    return db().transaction(async (tx) => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, keyFor(id))).for("update");
      const locked = row?.value as Invoice | undefined;
      if (!locked) throw notFound();
      requireAwaiting(locked);
      if (auth.validBefore <= Math.floor(Date.now() / 1_000) + 5) throw invalidProof();
      const [claim] = await tx.insert(kvStore).values({
        key: `credit-topup-bankr-auth:${auth.payer}:${auth.nonce}`, value: { invoiceId: id }
      }).onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim) throw alreadyStarted();
      const updated: Invoice = { ...locked, status: "pending", authorization: { ...auth, fromBlock }, nextCheckAt: iso(Date.now()) };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, keyFor(id)));
      return { id, status: "pending" as const };
    });
  }

  async retryDue(now = Date.now()) {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV || !readEnv({ env: this.env }).agentTopUpInvoiceSecret) return;
    const due = await db().select({ key: kvStore.key }).from(kvStore).where(and(
      like(kvStore.key, keyPrefix + "%"),
      sql`${kvStore.value}->>'status' = 'pending' AND ${kvStore.value}->>'nextCheckAt' <= ${iso(now)}`
    )).orderBy(sql`${kvStore.value}->>'nextCheckAt'`).limit(5);
    await Promise.all(due.map(({ key }) => this.retry(key, now)));
  }

  private async retry(key: string, now: number) {
    const invoice = await db().transaction(async (tx) => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const current = row?.value as Invoice | undefined;
      if (current?.status !== "pending" || !current.authorization || !current.nextCheckAt || current.nextCheckAt > iso(now)) return null;
      const leased: Invoice = { ...current, nextCheckAt: iso(now + 120_000) };
      await tx.update(kvStore).set({ value: leased, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return leased;
    });
    if (!invoice?.authorization) return;
    const auth = invoice.authorization;
    let result: BankrTopUpSettlement;
    try {
      result = await this.rpc(rpcUrl => inspectBankrTopUpSettlement({
        ...auth, rpcUrl, token: agentTopUpUsdc, router: invoice.router, recipient: invoice.recipient,
        amount: agentTopUpUnits(invoice.amountUsdc ?? 1)
      }));
    } catch {
      // A provider failure is not a failed payment. The durable lease will become due again.
      return;
    }
    await this.recordSettlement(key, invoice.nextCheckAt!, result, now);
  }

  private async recordSettlement(key: string, lease: string, result: BankrTopUpSettlement, now: number) {
    await db().transaction(async (tx) => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const invoice = row?.value as Invoice | undefined;
      if (invoice?.status !== "pending" || invoice.nextCheckAt !== lease) return;
      let updated: Invoice = { ...invoice, nextCheckAt: iso(now + 30_000) };
      if (result.status === "confirmed") {
        const [claim] = await tx.insert(kvStore).values({
          key: `credit-topup-tx:${result.txHash}`, value: { invoiceId: invoice.id }
        }).onConflictDoNothing().returning({ key: kvStore.key });
        if (claim) {
          await mutatePostgresCredits(tx, {
            ownerId: invoice.ownerId, apiKeyId: invoice.apiKeyId, type: "grant", amountUsd: invoice.amountUsdc ?? 1,
            route: agentTopUpRoute, requestId: invoice.id, note: `Bankr top-up ${invoice.id} ${result.txHash}`
          });
          updated = { ...invoice, status: "credited", transactionHash: result.txHash, creditedAt: iso(now),
            nextCheckAt: undefined, reconciliationRequired: undefined };
        } else {
          updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
        }
      } else if (result.status === "mismatch") {
        updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      } else if (result.status === "expired" && !invoice.reconciliationRequired) {
        updated = { ...invoice, status: "expired", nextCheckAt: undefined };
      }
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, key));
    });
  }

  private async rpc<T>(action: (rpcUrl: string) => Promise<T>) {
    const env = readEnv({ env: this.env });
    try {
      return await action(env.creditBaseRpcUrl);
    } catch (error) {
      if (env.settlementRpcFallbackUrl && env.settlementRpcFallbackUrl !== env.creditBaseRpcUrl) return action(env.settlementRpcFallbackUrl);
      throw error;
    }
  }

  private async read(id: string) {
    const [row] = await db().select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, keyFor(id)));
    return row?.value as Invoice | undefined;
  }

  private paymentToken(invoice: Invoice) {
    const mac = createHmac("sha256", readEnv({ env: this.env }).agentTopUpInvoiceSecret)
      .update(JSON.stringify(["agent-top-up-v2", invoice.id, invoice.ownerId, invoice.payer, invoice.amountUsdc])).digest("hex");
    return `${invoice.id}.${mac}`;
  }

  private requireStorage() {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) throw unavailable();
  }

  private terms(amountUsdc: AgentTopUpAmount): AgentTopUpTerms {
    const { deployer, router, recipient } = this.checkoutConfig();
    return { router, recipient, paymentUrl: `https://x402.bankr.bot/${deployer}/contextkit-credit-topup-${amountUsdc}` };
  }

  private checkoutConfig() {
    this.requireStorage();
    const env = readEnv({ env: this.env });
    const { agentTopUpsEnabled, agentTopUpCallbackToken, agentTopUpInvoiceSecret, agentTopUpDeployer, agentTopUpRouter, agentTopUpRecipient } = env;
    if (!agentTopUpsEnabled || env.creditTopUpsPaused || !env.settlementWorkerEnabled ||
        !usableSecret(agentTopUpCallbackToken) || !usableSecret(agentTopUpInvoiceSecret) ||
        [agentTopUpInvoiceSecret, env.internalToken, env.adminToken].includes(agentTopUpCallbackToken) ||
        !agentTopUpWalletSchema.safeParse(agentTopUpDeployer).success ||
        !agentTopUpWalletSchema.safeParse(agentTopUpRouter).success || !agentTopUpWalletSchema.safeParse(agentTopUpRecipient).success ||
        [agentTopUpRouter, env.x402PayTo.toLowerCase(), env.bankrSkillPayoutAddress.toLowerCase()].includes(agentTopUpRecipient)) throw unavailable();
    return { deployer: agentTopUpDeployer, router: agentTopUpRouter, recipient: agentTopUpRecipient };
  }
}

function requireAwaiting(invoice: Invoice) {
  const status = invoiceStatus(invoice);
  if (status === "expired") throw expired();
  if (status !== "awaiting_payment") throw alreadyStarted();
}

function sameTerms(invoice: Invoice, terms: AgentTopUpTerms) {
  return invoice.paymentUrl === terms.paymentUrl && invoice.router === terms.router && invoice.recipient === terms.recipient;
}

function invoiceStatus(invoice: Invoice) {
  // Previously accepted $1 invoices still reconcile, but no new $1 payments are accepted.
  return invoice.status === "awaiting_payment" && (invoice.amountUsdc === undefined || Date.parse(invoice.expiresAt) <= Date.now())
    ? "expired" : invoice.status;
}

function publicStatus(invoice: Invoice) {
  const amountUsdc = invoice.amountUsdc ?? 1;
  return {
    id: invoice.id, status: invoiceStatus(invoice), network: "base" as const, asset: "USDC" as const, amountUsdc,
    creditUsd: amountUsdc, expiresAt: invoice.expiresAt, creditedAt: invoice.creditedAt,
    transactionHash: invoice.transactionHash, reconciliationRequired: invoice.reconciliationRequired
  };
}
