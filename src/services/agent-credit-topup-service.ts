import { and, eq, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { agentTopUpRoute, agentTopUpUnits, agentTopUpUsdc, type AgentTopUpAmount } from "@/lib/agent-credit-topup";
import { type AgentTopUpAuthorization } from "@/lib/agent-credit-topup-payment";
import { inspectBankrTopUpSettlement, type BankrTopUpSettlement } from "@/lib/base-usdc";
import { readEnv } from "@/lib/env";
import { mutatePostgresCredits } from "@/services/credit-service";
import type { AppBindings } from "@/types/bindings";

const keyPrefix = "agent-credit-top-up:";
const keyFor = (id: string) => keyPrefix + id;
const iso = (ms: number) => new Date(ms).toISOString();
type AgentTopUpTerms = { router: string; recipient: string };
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
  return new AgentCreditTopUpError("agent_top_up_unavailable", 503, "Historical invoice storage is unavailable.");
}

function notFound() {
  return new AgentCreditTopUpError("top_up_not_found", 404, "Top-up invoice not found.");
}

export class AgentCreditTopUpService {
  constructor(private readonly env: AppBindings["Bindings"] = {}) {}

  async status(ownerId: string, id: string) {
    this.requireStorage();
    const invoice = await this.read(id);
    if (!invoice || invoice.ownerId !== ownerId) throw notFound();
    return publicStatus(invoice);
  }

  async retryDue(now = Date.now()) {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) return;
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
            route: agentTopUpRoute, requestId: invoice.id, note: `Historical Base top-up ${invoice.id} ${result.txHash}`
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

  private requireStorage() {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) throw unavailable();
  }

}

function publicStatus(invoice: Invoice) {
  const amountUsdc = invoice.amountUsdc ?? 1;
  return {
    id: invoice.id, status: invoice.status === "awaiting_payment" ? "expired" : invoice.status, network: "base" as const, asset: "USDC" as const, amountUsdc,
    creditUsd: amountUsdc, expiresAt: invoice.expiresAt, creditedAt: invoice.creditedAt,
    transactionHash: invoice.transactionHash, reconciliationRequired: invoice.reconciliationRequired
  };
}
