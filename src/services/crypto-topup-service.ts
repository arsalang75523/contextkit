import { eq } from "drizzle-orm";
import { verifyMessage, type Hex } from "viem";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";
import { mutatePostgresCredits } from "@/services/credit-service";
import { chainTopUpCheckpoint, isEvmAddress, normalizeTxHash, verifyCreditTopUp } from "@/lib/base-usdc";
import {
  dashboardTopUpChainConfig,
  dashboardTopUpCheckoutOptions,
  dashboardTopUpTxKey,
  dashboardTopUpWalletMessage,
  normalizeDashboardTopUpInvoice,
  parseDashboardTopUpChain,
  type DashboardTopUpChain
} from "@/lib/dashboard-credit-topup";

export type CreditTopUpInvoice = {
  id: string;
  ownerId: string;
  amountUsd: number;
  amountUsdc: string;
  amountUnits: string;
  network: DashboardTopUpChain;
  asset: "USDC" | "USDG";
  chainId: number;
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

  checkoutOptions() {
    const rails = this.rails();
    return dashboardTopUpCheckoutOptions({
      basePayTo: rails.base.payTo,
      robinhoodPayTo: rails.robinhood.payTo,
      usdcContract: rails.base.tokenContract,
      usdgContract: rails.robinhood.tokenContract
    });
  }

  async createInvoice(input: { ownerId: string; amountUsd: number; payer: string; chain?: string }, origin: string) {
    this.assertAvailable();
    const chain = parseDashboardTopUpChain(input.chain);
    const rail = this.rail(chain);
    const amountUsd = normalizeAmount(input.amountUsd);
    const amountUnits = Math.round(amountUsd * 1_000_000);
    if (amountUsd < 1 || !Number.isSafeInteger(amountUnits)) throw new Error("invalid_topup_amount");
    if (!isEvmAddress(input.payer) || /^0x0{40}$/i.test(input.payer)) throw new Error("invalid_payer");
    if (!isEvmAddress(rail.payTo) || /^0x0{40}$/i.test(rail.payTo)) {
      throw new Error("topup_wallet_not_configured");
    }
    if (!isEvmAddress(rail.tokenContract)) throw new Error("topup_token_not_configured");

    const invoice: CreditTopUpInvoice = {
      id: createId("inv"),
      ownerId: input.ownerId,
      amountUsd,
      amountUsdc: amountUsd.toFixed(2),
      amountUnits: String(amountUnits),
      network: chain,
      asset: rail.asset,
      chainId: rail.chainId,
      payTo: rail.payTo,
      tokenContract: rail.tokenContract,
      payer: input.payer.toLowerCase(),
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60 * 60 * 24 * 1000).toISOString()
    };

    await this.kv.set(invoiceKey(invoice.id), invoice, 60 * 60 * 24);
    return { invoice, authorizationMessage: dashboardTopUpWalletMessage(invoice, origin) };
  }

  async authorizeInvoice(input: { ownerId: string; invoiceId: string; signature: Hex }, origin: string) {
    this.assertAvailable();
    const key = invoiceKey(input.invoiceId);
    const invoice = this.requireOwner(await this.kv.get<CreditTopUpInvoice>(key), input.ownerId);
    const payer = invoice.payer;
    if (!payer || !isEvmAddress(payer)) throw new Error("invoice_requires_reconciliation");
    if (invoice.authorizedAt && invoice.authorizedAfterBlock) return invoice;
    const signed = await verifyMessage({ address: payer as Hex, message: dashboardTopUpWalletMessage(invoice, origin), signature: input.signature }).catch(() => false);
    if (!signed) throw new Error("invalid_payer_signature");
    const authorizedAfterBlock = await chainTopUpCheckpoint(this.rail(invoice.network).rpcUrl, invoice.chainId);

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

    const claimKey = dashboardTopUpTxKey(invoice.network, txHash);
    const used = await this.kv.get<{ invoiceId: string }>(claimKey);
    if (used) throw new Error("transaction_already_used");

    const rail = this.rail(invoice.network);
    const verified = await verifyCreditTopUp({
      rpcUrl: rail.rpcUrl,
      chainId: invoice.chainId,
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
      const claim = await tx.insert(kvStore).values({ key: dashboardTopUpTxKey(locked.network, txHash), value: { invoiceId: locked.id } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim.length) throw new Error("transaction_already_used");
      const now = new Date();
      const paid: CreditTopUpInvoice = { ...locked, status: "paid", txHash, paidAt: now.toISOString() };
      await mutatePostgresCredits(tx, {
        ownerId: locked.ownerId, type: "grant", amountUsd: locked.amountUsd, note: `Crypto top-up ${locked.id} ${txHash}`
      });
      await tx.update(kvStore).set({ value: paid, expiresAt: null, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return paid;
    });
  }

  private requireOwner(invoice: CreditTopUpInvoice | null | undefined, ownerId: string) {
    if (!invoice || invoice.ownerId !== ownerId) throw new Error("invoice_not_found");
    if (invoice.status !== "paid" && !(Date.parse(invoice.expiresAt) > Date.now())) throw new Error("invoice_expired");
    return normalizeDashboardTopUpInvoice(invoice) as CreditTopUpInvoice;
  }

  private assertAvailable() {
    if (readEnv({ env: this.env }).creditTopUpsPaused) {
      throw new Error("topup_paused");
    }
    if (this.env.CONTEXTKIT_KV || !hasDatabaseUrl()) throw new Error("topup_storage_required");
  }

  private rails() {
    const env = readEnv({ env: this.env });
    return {
      base: this.railFromEnv("base", env.x402PayTo, env.creditUsdcContract, env.creditBaseRpcUrl),
      robinhood: this.railFromEnv("robinhood", env.creditRobinhoodPayTo || env.x402PayTo, env.creditUsdgContract, env.creditRobinhoodRpcUrl)
    };
  }

  private rail(chain: DashboardTopUpChain) {
    return this.rails()[chain];
  }

  private railFromEnv(chain: DashboardTopUpChain, payTo: string, tokenContract: string, rpcUrl: string) {
    const config = dashboardTopUpChainConfig(chain);
    return {
      chain,
      chainId: config.chainId,
      asset: config.symbol,
      payTo,
      tokenContract,
      rpcUrl: rpcUrl || config.rpcUrl
    };
  }
}

function matchingPaidInvoice(invoice: CreditTopUpInvoice, txHash: string) {
  if (invoice.txHash !== txHash) throw new Error("invoice_already_paid");
  return invoice;
}

function invoiceKey(id: string) {
  return `credit-topup-invoice:${id}`;
}

function normalizeAmount(amount: number) {
  return Number(Number(amount || 0).toFixed(2));
}
