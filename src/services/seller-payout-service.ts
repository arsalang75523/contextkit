import { verifyMessage } from "viem";
import { isEvmAddress, normalizeTxHash, verifyBaseUsdcTransfer } from "@/lib/base-usdc";
import { readEnv } from "@/lib/env";
import { positiveUsdcMicros, usdcQuantum } from "@/lib/pricing";
import { automaticClaimsEnabled, payoutConfig, validReceiver } from "@/lib/bankr-payout";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";
import { sellerEarnings, type SkillSaleRecord } from "@/services/skill-sale-settlement";
import { payoutKey, payoutLock, savePayout } from "@/services/payout-ledger";

export type SellerPayoutRecord = {
  id: string;
  ownerId: string;
  destination: string;
  amountUsd: number;
  amountUnits: string;
  status: "requested" | "approved" | "rejected" | "paid";
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  rejectedAt?: string;
  paidAt?: string;
  txHash?: string;
  note?: string;
  automatic?: { phase: "queued" | "sending" | "confirming" | "review" | "complete";
    afterBlock?: string; dispatchedAt?: string };
};

type WalletChallenge = {
  ownerId: string;
  address: string;
  nonce: string;
  message: string;
  expiresAt: string;
};

type VerifiedWallet = {
  address: string;
  verifiedAt: string;
};

export class SellerPayoutService {
  private readonly kv: AppKV;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  async createWalletChallenge(ownerId: string, address: string) {
    const normalizedAddress = normalizeAddress(address);
    const nonce = createId("nonce");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const message = [
      "ContextKit seller payout wallet verification",
      `Account: ${ownerId}`,
      `Wallet: ${normalizedAddress}`,
      `Nonce: ${nonce}`,
      `Expires: ${expiresAt}`,
      "This signature does not authorize a transaction."
    ].join("\n");
    const challenge: WalletChallenge = {
      ownerId,
      address: normalizedAddress,
      nonce,
      message,
      expiresAt
    };
    await this.kv.set(walletChallengeKey(ownerId), challenge, 10 * 60);
    return challenge;
  }

  async verifyWallet(ownerId: string, address: string, signature: string) {
    const challenge = await this.kv.get<WalletChallenge>(walletChallengeKey(ownerId));
    const normalizedAddress = normalizeAddress(address);
    if (!challenge || challenge.ownerId !== ownerId || challenge.address !== normalizedAddress) {
      throw new Error("wallet_challenge_not_found");
    }
    if (new Date(challenge.expiresAt).getTime() <= Date.now()) throw new Error("wallet_challenge_expired");
    const valid = await verifyMessage({
      address: normalizedAddress as `0x${string}`,
      message: challenge.message,
      signature: signature as `0x${string}`
    });
    if (!valid) throw new Error("wallet_signature_invalid");

    const wallet: VerifiedWallet = {
      address: normalizedAddress,
      verifiedAt: new Date().toISOString()
    };
    return this.kv.withLock(payoutLock, async store => {
      const active = await store.get<WalletChallenge>(walletChallengeKey(ownerId));
      if (!active || active.nonce !== challenge.nonce || Date.parse(active.expiresAt) <= Date.now()) {
        throw new Error("wallet_challenge_expired");
      }
      await store.set(walletKey(ownerId), wallet);
      await store.delete(walletChallengeKey(ownerId));
      const id = createId("aud");
      await store.set(`marketplace-audit:${wallet.verifiedAt}:${id}`, { id, action: "payout.wallet_verified",
        actorId: ownerId, details: { address: normalizedAddress }, createdAt: wallet.verifiedAt });
      return wallet;
    });
  }

  async summary(ownerId: string, store: LockedKV = this.kv) {
    const [sales, payouts, wallet, legacyPaid, ownerIndex] = await Promise.all([
      store.getMany<SkillSaleRecord>(`seller-sale:${ownerId}:`),
      store.getMany<SellerPayoutRecord>(`seller-payout-owner:${ownerId}:`),
      store.get<VerifiedWallet>(walletKey(ownerId)),
      store.get<number>(`seller-payout-paid:${ownerId}`),
      store.getMany<{ id: string }>(`experience-owner:${ownerId}:`)
    ]);
    const ownerRecords = await Promise.all(ownerIndex.map((item) =>
      store.get<{ earnedUsd?: number }>(`experience:${item.id}`)
    ));
    const legacyRevenue = sales.filter((sale) => !sale.bankrPayer).reduce((total, sale) => total + sellerEarnings(sale), 0);
    const settledRevenue = sales.filter((sale) => sale.bankrPayer).reduce((total, sale) => total + sellerEarnings(sale), 0);
    const pendingSettlementUsd = money(sales.filter((sale) => sale.bankrPayer && !sale.settledTxHash)
      .reduce((sum, sale) => sum + (sale.sellerAmountUsd ?? 0), 0));
    const recordRevenue = ownerRecords.reduce((total, record) => total + Number(record?.earnedUsd ?? 0), 0);
    const grossRevenueUsd = money(Math.max(legacyRevenue, recordRevenue) + settledRevenue);
    const ledgerPaidUsd = payouts
      .filter((payout) => payout.status === "paid")
      .reduce((total, payout) => total + payout.amountUsd, 0);
    const automaticPaid = payouts.filter(p => p.automatic && p.status === "paid").reduce((n, p) => n + p.amountUsd, 0);
    const paidOutUsd = money(Math.max(ledgerPaidUsd - automaticPaid, legacyPaid ?? 0) + automaticPaid);
    const reservedUsd = money(payouts
      .filter((payout) => payout.status === "requested" || payout.status === "approved")
      .reduce((total, payout) => total + payout.amountUsd, 0));
    const automatic = automaticClaimsEnabled();
    const confirmedUsd = sales.filter(s => s.sellerId === ownerId && s.bankrPayer && /^0x[0-9a-f]{64}$/i.test(s.settledTxHash ?? ""))
      .reduce((n, s) => n + sellerEarnings(s), 0);
    const availableUsd = money(Math.max((automatic ? confirmedUsd : grossRevenueUsd) - paidOutUsd - reservedUsd, 0));
    let maximumPayoutUsd: number | undefined;
    if (automatic) {
      try { maximumPayoutUsd = payoutConfig().maxUnits / 1e6; }
      catch { maximumPayoutUsd = 0; }
    }

    return {
      grossRevenueUsd,
      pendingSettlementUsd,
      availableUsd,
      reservedUsd,
      paidOutUsd,
      minimumPayoutUsd: usdcQuantum,
      maximumPayoutUsd,
      payoutMode: automatic ? "automatic" as const : "manual" as const,
      settlement: "USDC on Base",
      wallet: wallet ?? null,
      requests: payouts.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20)
    };
  }

  async request(ownerId: string, amountUsd?: number, expectedDestination?: string, claimId?: string) {
    if (claimId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(claimId)) throw new Error("payout_confirmation_required");
    const intent = claimId && `seller-payout-intent:${ownerId}:${claimId.toLowerCase()}`;
    return this.kv.withLock(payoutLock, async store => {
      const replay = intent && await store.get<string>(intent);
      if (replay) {
        const p = await store.get<SellerPayoutRecord>(payoutKey(replay));
        if (!p || p.ownerId !== ownerId || p.amountUsd !== amountUsd || p.destination !== expectedDestination?.toLowerCase()) {
          throw new Error("payout_status_conflict");
        }
        return p;
      }
      const automatic = automaticClaimsEnabled();
      const config = automatic ? payoutConfig() : null;
      if (automatic && (this.env.CONTEXTKIT_KV || !expectedDestination || !intent || amountUsd === undefined)) {
        throw new Error("payout_confirmation_required");
      }
      const summary = await this.summary(ownerId, store);
      if (!summary.wallet) throw new Error("payout_wallet_required");
      if (expectedDestination && normalizeAddress(expectedDestination) !== summary.wallet.address.toLowerCase()) {
        throw new Error("payout_wallet_changed");
      }
      const amount = amountUsd ?? summary.availableUsd;
      const units = positiveUsdcMicros(amount);
      if (units === null) throw new Error("payout_invalid_amount");
      if (amount > summary.availableUsd) throw new Error("payout_insufficient_balance");
      if (config && units > config.maxUnits) throw new Error("payout_over_limit");
      if (automatic && !validReceiver(summary.wallet.address)) throw new Error("invalid_wallet_address");
      if (await store.get(`seller-payout-cooldown:${ownerId}`)) throw new Error("payout_request_in_progress");

      const now = new Date().toISOString();
      const payout: SellerPayoutRecord = {
        id: createId("payout"),
        ownerId,
        destination: summary.wallet.address,
        amountUsd: amount,
        amountUnits: String(units),
        status: automatic ? "approved" : "requested",
        ...(automatic ? { automatic: { phase: "queued" as const }, approvedAt: now } : {}),
        createdAt: now,
        updatedAt: now
      };
      if (intent) await store.set(intent, payout.id);
      await store.set(`seller-payout-cooldown:${ownerId}`, true, 120);
      return savePayout(store, payout, "payout.requested", automatic ? new Date(now) : undefined);
    });
  }

  async adminList() {
    const payouts = await this.kv.getMany<SellerPayoutRecord>("seller-payout-admin:");
    return payouts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async approve(payoutId: string, note?: string) {
    return this.updateStatus(payoutId, "approved", note);
  }

  async reject(payoutId: string, note: string) {
    return this.updateStatus(payoutId, "rejected", note);
  }

  async markPaid(payoutId: string, txHashInput: string) {
    const payout = await this.kv.get<SellerPayoutRecord>(payoutKey(payoutId));
    if (!payout) throw new Error("payout_not_found");
    if (payout.status === "paid") return payout;
    if (payout.automatic) {
      const { reconcilePayout } = await import("./seller-payout-worker");
      return reconcilePayout(payoutId, normalizeTxHash(txHashInput));
    }
    if (payout.status !== "approved") throw new Error("payout_not_approved");
    const txHash = normalizeTxHash(txHashInput);
    const transactionClaimKey = `seller-payout-tx:${txHash}`;
    if (await this.kv.get(transactionClaimKey) !== null) throw new Error("transaction_already_used");
    const env = readEnv({ env: this.env });
    const verified = await verifyBaseUsdcTransfer({
      rpcUrl: env.creditBaseRpcUrl,
      txHash,
      payTo: payout.destination,
      tokenContract: env.creditUsdcContract,
      minimumUnits: BigInt(payout.amountUnits)
    });
    if (!verified) throw new Error("payout_transaction_not_verified");

    return this.kv.withLock(payoutLock, async store => {
      const current = await store.get<SellerPayoutRecord>(payoutKey(payoutId));
      if (current?.status === "paid" && current.txHash === txHash) return current;
      if (current?.status !== "approved" || current.automatic) throw new Error("payout_status_conflict");
      if (await store.get(transactionClaimKey) !== null) throw new Error("transaction_already_used");
      const now = new Date().toISOString();
      const paid: SellerPayoutRecord = {
        ...payout,
        status: "paid",
        txHash,
        paidAt: now,
        updatedAt: now
      };
      await store.set(transactionClaimKey, payoutId);
      return savePayout(store, paid, "payout.paid");
    });
  }

  private async updateStatus(payoutId: string, status: "approved" | "rejected", note?: string) {
    return this.kv.withLock(payoutLock, async store => {
      const payout = await store.get<SellerPayoutRecord>(payoutKey(payoutId));
      if (!payout) throw new Error("payout_not_found");
      if (payout.automatic || payout.status !== "requested") throw new Error("payout_status_conflict");
      const now = new Date().toISOString();
      const updated: SellerPayoutRecord = {
        ...payout,
        status,
        note: note?.trim().slice(0, 500),
        approvedAt: status === "approved" ? now : undefined,
        rejectedAt: status === "rejected" ? now : undefined,
        updatedAt: now
      };
      return savePayout(store, updated, `payout.${status}`);
    });
  }

}

function normalizeAddress(value: string) {
  const address = value.trim().toLowerCase();
  if (!isEvmAddress(address)) throw new Error("invalid_wallet_address");
  return address;
}

function money(value: number) {
  return Number(value.toFixed(6));
}

function walletChallengeKey(ownerId: string) {
  return `seller-payout-wallet-challenge:${ownerId}`;
}

function walletKey(ownerId: string) {
  return `seller-payout-wallet:${ownerId}`;
}
