import { verifyMessage } from "viem";
import { isEvmAddress, normalizeTxHash, verifyBaseUsdcTransfer } from "@/lib/base-usdc";
import { readEnv } from "@/lib/env";
import { positiveUsdcMicros, usdcQuantum } from "@/lib/pricing";
import { validReceiver } from "@/lib/legacy-payout-proof";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";
import { sellerEarnings, type SkillSaleRecord } from "@/services/skill-sale-settlement";
import { payoutKey, payoutLock, savePayout } from "@/services/payout-ledger";
import { paymentProvider } from "@/lib/payment-provider";
import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402";
import { nativePayoutConfig, nativePayoutNetworks } from "@/lib/native-payout-config";
import { nativePayoutCheckpoint, verifyNativePayoutReceipt } from "@/lib/native-x402-receipt";
import { hasDatabaseUrl } from "@/db/client";
import { confirmedAcpSale } from "@/services/virtuals-acp-purchase";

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
  nativeSettlement?: { chain: NativeX402Chain; asset: string; sender: string; afterBlock?: string };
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
    const nativePaid = payouts.filter(p => p.nativeSettlement && p.status === "paid").reduce((n, p) => n + p.amountUsd, 0);
    const paidOutUsd = money(Math.max(ledgerPaidUsd - automaticPaid - nativePaid, legacyPaid ?? 0) + automaticPaid + nativePaid);
    const reservedUsd = money(payouts
      .filter((payout) => payout.status === "requested" || payout.status === "approved")
      .reduce((total, payout) => total + payout.amountUsd, 0));
    const native = this.nativePayouts();
    const confirmedUsd = sales.filter(s => s.sellerId === ownerId && s.bankrPayer && /^0x[0-9a-f]{64}$/i.test(s.settledTxHash ?? ""))
      .reduce((n, s) => n + sellerEarnings(s), 0);
    const nativeRevenueUsd = sales.filter(s => s.sellerId === ownerId && !s.bankrPayer && !s.acpPaymentRef && /^cred_[a-f0-9]{24}$/.test(s.nativeCreditDebitId ?? ""))
      .reduce((n, s) => n + sellerEarnings(s), 0);
    const acpRevenue = await Promise.all(sales.filter(s => s.sellerId === ownerId && s.acpPaymentRef)
      .map(async sale => await confirmedAcpSale(store, sale) ? sellerEarnings(sale) : 0));
    const strictLedger = native || paymentProvider(this.env) === "native" || process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED === "true";
    const eligibleUsd = strictLedger ? confirmedUsd + nativeRevenueUsd + acpRevenue.reduce((n, usd) => n + usd, 0) : grossRevenueUsd;
    const availableUsd = money(Math.max(eligibleUsd - paidOutUsd - reservedUsd, 0));
    return {
      grossRevenueUsd,
      pendingSettlementUsd,
      availableUsd,
      reservedUsd,
      paidOutUsd,
      minimumPayoutUsd: usdcQuantum,
      payoutMode: "manual" as "manual" | "automatic",
      settlement: native ? "USDC on Base / USDG on Robinhood Chain" : "USDC on Base",
      ...(strictLedger && { networkOptions: native ? nativePayoutNetworks(this.env) : [], historicalReviewUsd: money(Math.max(grossRevenueUsd - eligibleUsd, 0)) }),
      wallet: wallet ?? null,
      requests: payouts.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20)
    };
  }

  async request(ownerId: string, amountUsd?: number, expectedDestination?: string, claimId?: string, chain?: NativeX402Chain) {
    if (claimId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(claimId)) throw new Error("payout_confirmation_required");
    const intent = claimId && `seller-payout-intent:${ownerId}:${claimId.toLowerCase()}`;
    return this.kv.withLock(payoutLock, async store => {
      const replay = intent && await store.get<string>(intent);
      if (replay) {
        const p = await store.get<SellerPayoutRecord>(payoutKey(replay));
        if (!p || p.ownerId !== ownerId || p.amountUsd !== amountUsd || p.destination !== expectedDestination?.toLowerCase() ||
          (p.nativeSettlement?.chain ?? "base") !== (chain ?? "base")) {
          throw new Error("payout_status_conflict");
        }
        return p;
      }
      const native = this.nativePayouts();
      if (!native && paymentProvider(this.env) === "native") throw new Error("payout_network_unavailable");
      if (native && (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV)) throw new Error("atomic_storage_required");
      if (native && (this.env.CONTEXTKIT_KV || !expectedDestination || !intent || amountUsd === undefined)) {
        throw new Error("payout_confirmation_required");
      }
      if (!native && chain && chain !== "base") throw new Error("payout_network_unavailable");
      const settlement = native && chain ? nativePayoutConfig(chain, this.env) : null;
      if (native && !settlement) throw new Error("payout_network_unavailable");
      const summary = await this.summary(ownerId, store);
      if (!summary.wallet) throw new Error("payout_wallet_required");
      if (expectedDestination && normalizeAddress(expectedDestination) !== summary.wallet.address.toLowerCase()) {
        throw new Error("payout_wallet_changed");
      }
      const amount = amountUsd ?? summary.availableUsd;
      const units = positiveUsdcMicros(amount);
      if (units === null) throw new Error("payout_invalid_amount");
      if (amount > summary.availableUsd) throw new Error("payout_insufficient_balance");
      if (native && !validReceiver(summary.wallet.address)) throw new Error("invalid_wallet_address");
      if (settlement && settlement.sender === summary.wallet.address.toLowerCase()) throw new Error("invalid_wallet_address");
      if (await store.get(`seller-payout-cooldown:${ownerId}`)) throw new Error("payout_request_in_progress");

      const now = new Date().toISOString();
      const payout: SellerPayoutRecord = {
        id: createId("payout"),
        ownerId,
        destination: summary.wallet.address,
        amountUsd: amount,
        amountUnits: String(units),
        status: "requested",
        ...(settlement && { nativeSettlement: { chain: settlement.chain, asset: settlement.asset, sender: settlement.sender } }),
        createdAt: now,
        updatedAt: now
      };
      if (intent) await store.set(intent, payout.id);
      await store.set(`seller-payout-cooldown:${ownerId}`, true, 120);
      return savePayout(store, payout, "payout.requested");
    });
  }

  async adminList() {
    const payouts = await this.kv.getMany<SellerPayoutRecord>("seller-payout-admin:");
    return payouts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async approve(payoutId: string, note?: string) {
    const payout = await this.kv.get<SellerPayoutRecord>(payoutKey(payoutId));
    if (!payout) throw new Error("payout_not_found");
    if (!payout.nativeSettlement) return this.updateStatus(payoutId, "approved", note);
    if (payout.status !== "requested" || payout.automatic) throw new Error("payout_status_conflict");
    const config = nativePayoutConfig(payout.nativeSettlement.chain, this.env);
    if (!config || config.asset !== payout.nativeSettlement.asset || config.sender !== payout.nativeSettlement.sender) throw new Error("payout_network_unavailable");
    let afterBlock: string;
    try { afterBlock = await nativePayoutCheckpoint(config.chain, config.rpcUrl); }
    catch { throw new Error("payout_network_unavailable"); }
    return this.updateStatus(payoutId, "approved", note, afterBlock);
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
    const native = payout.nativeSettlement;
    const transactionClaimKey = native?.chain === "robinhood" ? `seller-payout-tx:eip155:4663:${txHash}` : `seller-payout-tx:${txHash}`;
    if (await this.kv.get(transactionClaimKey) !== null) throw new Error("transaction_already_used");
    const env = readEnv({ env: this.env });
    let verified: boolean;
    if (native) {
      if (!native.afterBlock || native.asset !== nativeX402Chains[native.chain]?.asset) throw new Error("payout_not_approved");
      const rpcUrl = native.chain === "base" ? env.creditBaseRpcUrl
        : String(this.env.CONTEXTKIT_ROBINHOOD_RPC_URL ?? process.env.CONTEXTKIT_ROBINHOOD_RPC_URL ?? nativeX402Chains.robinhood.rpcUrl);
      try { verified = await verifyNativePayoutReceipt({ chain: native.chain, sender: native.sender, recipient: payout.destination,
        amountUnits: payout.amountUnits, afterBlock: native.afterBlock, rpcUrl, txHash }); }
      catch { throw new Error("payout_network_unavailable"); }
    } else {
      verified = await verifyBaseUsdcTransfer({ rpcUrl: env.creditBaseRpcUrl, txHash, payTo: payout.destination,
        tokenContract: env.creditUsdcContract, minimumUnits: BigInt(payout.amountUnits) });
    }
    if (!verified) throw new Error("payout_transaction_not_verified");

    return this.kv.withLock(payoutLock, async store => {
      const current = await store.get<SellerPayoutRecord>(payoutKey(payoutId));
      if (current?.status === "paid" && current.txHash === txHash) return current;
      if (current?.status !== "approved" || current.automatic || current.destination !== payout.destination || current.amountUnits !== payout.amountUnits ||
        current.nativeSettlement?.chain !== native?.chain || current.nativeSettlement?.sender !== native?.sender ||
        current.nativeSettlement?.asset !== native?.asset || current.nativeSettlement?.afterBlock !== native?.afterBlock) throw new Error("payout_status_conflict");
      if (await store.get(transactionClaimKey) !== null) throw new Error("transaction_already_used");
      const now = new Date().toISOString();
      const paid: SellerPayoutRecord = {
        ...current,
        status: "paid",
        txHash,
        paidAt: now,
        updatedAt: now
      };
      await store.set(transactionClaimKey, payoutId);
      return savePayout(store, paid, "payout.paid");
    });
  }

  private async updateStatus(payoutId: string, status: "approved" | "rejected", note?: string, afterBlock?: string) {
    return this.kv.withLock(payoutLock, async store => {
      const payout = await store.get<SellerPayoutRecord>(payoutKey(payoutId));
      if (!payout) throw new Error("payout_not_found");
      const safelyUnsent = status === "rejected" && payout.status === "approved" && payout.automatic?.phase === "queued" &&
        !payout.automatic.dispatchedAt && !payout.automatic.afterBlock && !payout.txHash;
      if (!safelyUnsent && (payout.automatic || payout.status !== "requested")) throw new Error("payout_status_conflict");
      if (payout.nativeSettlement && status === "approved" && !afterBlock) throw new Error("payout_network_unavailable");
      const now = new Date().toISOString();
      const updated: SellerPayoutRecord = {
        ...payout,
        status,
        ...(safelyUnsent && { automatic: { phase: "complete" as const } }),
        ...(payout.nativeSettlement && afterBlock && { nativeSettlement: { ...payout.nativeSettlement, afterBlock } }),
        note: note?.trim().slice(0, 500),
        approvedAt: status === "approved" ? now : undefined,
        rejectedAt: status === "rejected" ? now : undefined,
        updatedAt: now
      };
      return savePayout(store, updated, `payout.${status}`);
    });
  }

  private nativePayouts() {
    return String(this.env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED ?? process.env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED) === "true";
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
