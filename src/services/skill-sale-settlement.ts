import { eq } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { isEvmAddress, normalizeTxHash, verifyBankrSkillPayment } from "@/lib/base-usdc";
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
  settledTxHash?: string;
};

export const saleSettlementKey = (purchaseId: string) => `skill-sale-settlement:${purchaseId}`;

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

  async confirm(purchaseId: string, rawTxHash: string) {
    if (this.env.CONTEXTKIT_KV || !hasDatabaseUrl()) throw new Error("sale_settlement_storage_required");
    const txHash = normalizeTxHash(rawTxHash);
    const kv = new AppKV();
    const index = await kv.get<{ sellerKey: string }>(saleSettlementKey(purchaseId));
    const sale = index ? await kv.get<SkillSaleRecord>(index.sellerKey) : null;
    if (!sale?.bankrPayer || !index) throw new Error("sale_not_found");
    if (sale.settledTxHash) {
      if (sale.settledTxHash !== txHash) throw new Error("sale_already_settled");
      return sale;
    }

    const env = readEnv({ env: this.env });
    if (!await verifyBankrSkillPayment({
      rpcUrl: env.creditBaseRpcUrl, tokenContract: env.creditUsdcContract, txHash,
      payTo: env.bankrSkillPayoutAddress, router: env.bankrSkillFeeRouterAddress, payer: sale.bankrPayer,
      totalUnits: BigInt(usdcMicros(sale.amountUsd)), earliestTime: sale.createdAt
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
      const updated = { ...locked, settledTxHash: txHash };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, index.sellerKey));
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
    if (settlement.success !== true || settlement.network !== "eip155:8453") return undefined;
    return { purchaseId: result.purchase.id as string, txHash: normalizeTxHash(settlement.transaction) };
  } catch {
    return undefined;
  }
}
