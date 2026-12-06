import { eq } from "drizzle-orm";
import { verifyMessage, type Hex } from "viem";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";
import { mutatePostgresCredits } from "@/services/credit-service";
import { baseTopUpCheckpoint, isEvmAddress, normalizeTxHash, verifyBaseUsdcTopUp } from "@/lib/base-usdc";

export type CreditTopUpInvoice = {
  id: string;
  ownerId: string;
  amountUsd: number;
  amountUsdc: string;
  amountUnits: string;
  network: "base";
  asset: "USDC";
  payTo: string;
  tokenContract: string;
  status: "pending" | "paid";
  createdAt: string;
  expiresAt: string;
  payer?: string;
  authorizedAt?: string;
  authorizedAfterBlock?: string;
  paidAt?: string;
  txHash?: string;
};

export class CryptoTopUpService {
  private readonly kv: AppKV;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  async createInvoice(input: { ownerId: string; amountUsd: number; payer: string }, origin: string) {
    this.assertAvailable();
    const env = readEnv({ env: this.env });
    const amountUsd = normalizeAmount(input.amountUsd);
    const amountUnits = Math.round(amountUsd * 1_000_000);
    if (amountUsd < 1 || !Number.isSafeInteger(amountUnits)) throw new Error("invalid_topup_amount");
    if (!isEvmAddress(input.payer) || /^0x0{40}$/i.test(input.payer)) throw new Error("invalid_payer");
    if (!isEvmAddress(env.x402PayTo) || /^0x0{40}$/i.test(env.x402PayTo)) {
      throw new Error("topup_wallet_not_configured");
    }
    if (!isEvmAddress(env.creditUsdcContract)) throw new Error("topup_token_not_configured");

    const invoice: CreditTopUpInvoice = {
      id: createId("inv"),
      ownerId: input.ownerId,
      amountUsd,
      amountUsdc: amountUsd.toFixed(2),
      amountUnits: String(amountUnits),
      network: "base",
      asset: "USDC",
      payTo: env.x402PayTo,
      tokenContract: env.creditUsdcContract,
      payer: input.payer.toLowerCase(),
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60 * 60 * 24 * 1000).toISOString()
    };

    await this.kv.set(invoiceKey(invoice.id), invoice, 60 * 60 * 24);
    return { invoice, authorizationMessage: walletMessage(invoice, origin) };
  }

  async authorizeInvoice(input: { ownerId: string; invoiceId: string; signature: Hex }, origin: string) {
    this.assertAvailable();
    const key = invoiceKey(input.invoiceId);
    const invoice = this.requireOwner(await this.kv.get<CreditTopUpInvoice>(key), input.ownerId);
    const payer = invoice.payer;
    if (!payer || !isEvmAddress(payer)) throw new Error("invoice_requires_reconciliation");
    if (invoice.authorizedAt && invoice.authorizedAfterBlock) return invoice;
    const signed = await verifyMessage({ address: payer as Hex, message: walletMessage(invoice, origin), signature: input.signature }).catch(() => false);
    if (!signed) throw new Error("invalid_payer_signature");
    const authorizedAfterBlock = await baseTopUpCheckpoint(readEnv({ env: this.env }).creditBaseRpcUrl);

    return db().transaction(async (tx) => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const locked = this.requireOwner(row?.value as CreditTopUpInvoice | undefined, input.ownerId);
      if (locked.authorizedAt && locked.authorizedAfterBlock) return locked;
      const updated = { ...locked, authorizedAt: new Date().toISOString(), authorizedAfterBlock };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return updated;
    });
  }

  async verifyInvoice(input: { ownerId: string; invoiceId: string; txHash: string }) {
    this.assertAvailable();
    const key = invoiceKey(input.invoiceId);
    const invoice = this.requireOwner(await this.kv.get<CreditTopUpInvoice>(key), input.ownerId);
    const txHash = normalizeTxHash(input.txHash);
    if (invoice.status === "paid") return matchingPaidInvoice(invoice, txHash);
    if (!invoice.payer) throw new Error("invoice_requires_reconciliation");
    if (!invoice.authorizedAt || !invoice.authorizedAfterBlock) throw new Error("invoice_not_authorized");

    const used = await this.kv.get<{ invoiceId: string }>(txKey(txHash));
    if (used) throw new Error("transaction_already_used");

    const env = readEnv({ env: this.env });
    const verified = await verifyBaseUsdcTopUp({
      rpcUrl: env.creditBaseRpcUrl,
      txHash,
      payTo: invoice.payTo,
      tokenContract: invoice.tokenContract,
      payer: invoice.payer,
      authorizedAt: invoice.authorizedAt,
      authorizedAfterBlock: invoice.authorizedAfterBlock,
      expiresAt: invoice.expiresAt,
      amountUnits: BigInt(invoice.amountUnits)
    });
    if (!verified) throw new Error("payment_not_verified");

    return db().transaction(async (tx) => {
      // The RPC check runs outside the transaction; only this transaction can grant credit.
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
      const locked = this.requireOwner(row?.value as CreditTopUpInvoice | undefined, input.ownerId);
      if (locked.status === "paid") return matchingPaidInvoice(locked, txHash);
      const claim = await tx.insert(kvStore).values({ key: txKey(txHash), value: { invoiceId: locked.id } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim.length) throw new Error("transaction_already_used");
      const now = new Date();
      const paid: CreditTopUpInvoice = { ...locked, status: "paid", txHash, paidAt: now.toISOString() };
      await mutatePostgresCredits(tx, {
        ownerId: locked.ownerId, type: "grant", amountUsd: locked.amountUsd, note: `Crypto top-up ${locked.id} ${txHash}`
      });
      await tx.update(kvStore).set({ value: paid, expiresAt: null, updatedAt: now }).where(eq(kvStore.key, key));
      return paid;
    });
  }

  private requireOwner(invoice: CreditTopUpInvoice | null | undefined, ownerId: string) {
    if (!invoice || invoice.ownerId !== ownerId) throw new Error("invoice_not_found");
    if (invoice.status !== "paid" && !(Date.parse(invoice.expiresAt) > Date.now())) throw new Error("invoice_expired");
    return invoice;
  }

  private assertAvailable() {
    if (readEnv({ env: this.env }).creditTopUpsPaused) {
      throw new Error("topup_paused");
    }
    if (this.env.CONTEXTKIT_KV || !hasDatabaseUrl()) throw new Error("topup_storage_required");
  }
}

function matchingPaidInvoice(invoice: CreditTopUpInvoice, txHash: string) {
  if (invoice.txHash !== txHash) throw new Error("invoice_already_paid");
  return invoice;
}

function walletMessage(invoice: CreditTopUpInvoice, origin: string) {
  return [
    "ContextKit: authorize this wallet for a credit invoice.",
    "This signature does not transfer funds.",
    `Origin: ${origin}`,
    `Invoice: ${invoice.id}`,
    "Network: Base (8453)",
    `Wallet: ${invoice.payer}`,
    `Amount: ${invoice.amountUsdc} USDC`,
    `Recipient: ${invoice.payTo}`,
    `Token: ${invoice.tokenContract}`,
    `Expires: ${invoice.expiresAt}`
  ].join("\n");
}

function invoiceKey(id: string) {
  return `credit-topup-invoice:${id}`;
}

function txKey(txHash: string) {
  return `credit-topup-tx:${txHash.toLowerCase()}`;
}

function normalizeAmount(amount: number) {
  return Number(Number(amount || 0).toFixed(2));
}
