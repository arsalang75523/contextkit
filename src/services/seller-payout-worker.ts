import { and, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { payoutTreasury, payoutUsdc, validReceiver } from "@/lib/legacy-payout-proof";
import { inspectPayoutReceipt, normalizeTxHash } from "@/lib/base-usdc";
import { log } from "@/lib/logger";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import { payoutKey, payoutLock, savePayout, workPrefix } from "./payout-ledger";
import type { SellerPayoutRecord as Payout } from "./seller-payout-service";

const kv = new AppKV();
const later = (ms: number) => new Date(Date.now() + ms);
const rpc = () => process.env.CREDIT_BASE_RPC_URL || "https://mainnet.base.org";
const transferKey = (hash: string) => "seller-payout-tx:" + hash;

async function change<T>(id: string, f: (store: LockedKV, p: Payout) => Promise<T>) {
  return kv.withLock(payoutLock, async store => {
    const p = await store.get<Payout>(payoutKey(id));
    if (!p?.automatic) throw new Error("payout_status_conflict");
    return f(store, p);
  });
}

function review(store: LockedKV, p: Payout, note: string) {
  return savePayout(store, { ...p, updatedAt: new Date().toISOString(), note,
    automatic: { ...p.automatic, phase: "review" } }, "payout.review");
}

async function checkReceipt(p: Payout, hash: string) {
  if (!p.automatic?.afterBlock || !validReceiver(p.destination)) throw new Error("payout_status_conflict");
  return inspectPayoutReceipt({ rpcUrl: rpc(), hash, from: payoutTreasury, to: p.destination,
    token: payoutUsdc, units: p.amountUnits, afterBlock: p.automatic.afterBlock });
}

async function finish(id: string, hash: string, outcome: "paid" | "reverted") {
  return change(id, async (store, p) => {
    if (p.status === "paid" && p.txHash === hash) return p;
    if (p.status !== "approved" || !["review", "confirming"].includes(p.automatic!.phase)
        || (p.txHash && p.txHash !== hash) || (outcome === "reverted" && p.txHash !== hash)) throw new Error("payout_status_conflict");
    const assigned = await store.get(transferKey(hash));
    if (assigned !== null && assigned !== p.id) throw new Error("transaction_already_used");
    await store.set(transferKey(hash), p.id);
    const now = new Date().toISOString();
    return savePayout(store, { ...p, txHash: hash, updatedAt: now, automatic: { ...p.automatic, phase: "complete" },
      ...(outcome === "paid" ? { status: "paid", paidAt: now, note: "Confirmed on Base." }
        : { status: "rejected", rejectedAt: now, note: "Transfer reverted on Base; reservation released." })
    }, "payout." + outcome);
  });
}

// Operator recovery only accepts a provable successful transfer. It never submits or releases money.
export async function reconcilePayout(id: string, txHash: string) {
  const hash = normalizeTxHash(txHash);
  const p = await kv.get<Payout>(payoutKey(id));
  if (!p?.automatic || p.status !== "approved" || !["review", "confirming"].includes(p.automatic.phase)
      || (p.txHash && p.txHash !== hash)) throw new Error("payout_status_conflict");
  if (await checkReceipt(p, hash) !== "paid") throw new Error("payout_transaction_not_verified");
  return finish(id, hash, "paid");
}

export async function processPayout(id: string) {
  if (!hasDatabaseUrl()) return;
  const p = await kv.get<Payout>(payoutKey(id));
  if (!p?.automatic || p.status !== "approved") return;
  if (p.automatic.phase === "sending") {
    // The process may have crashed after the previous dispatcher accepted the transfer but before persisting its hash.
    if (Date.parse(p.automatic.dispatchedAt!) + 120_000 <= Date.now()) {
      await change(id, async (s, v) => {
        if (v.automatic!.phase === "sending") await review(s, v, "Submission outcome unknown. Do not send again.");
      });
    }
    return;
  }
  if (p.automatic.phase === "confirming" && p.txHash) {
    const result = await checkReceipt(p, p.txHash).catch(() => "pending" as const);
    if (result === "paid" || result === "reverted") { await finish(id, p.txHash, result); return; }
    await change(id, async (s, v) => {
      if (v.automatic!.phase !== "confirming") return;
      if (result === "mismatch" || Date.now() - Date.parse(v.automatic!.dispatchedAt!) > 86_400_000) {
        await review(s, v, "Base receipt needs reconciliation. Do not send again.");
      } else await s.set(workPrefix + id, { due: later(60_000).toISOString() });
    });
    return;
  }
  if (p.automatic.phase === "queued") {
    // Never submit a historical queued claim. Only an operator can release
    // the reservation after confirming it was never dispatched.
    await change(id, async (store, current) => {
      if (current.automatic!.phase === "queued") await store.delete(workPrefix + id);
    });
  }
}

let started = false;
export function startSellerPayoutWorker() {
  if (started || process.env.CONTEXTKIT_SETTLEMENT_WORKER_ENABLED !== "true") return;
  started = true;
  const tick = async () => {
    try {
      if (!hasDatabaseUrl()) throw new Error();
      const due = sql<string>`${kvStore.value}->>'due'`;
      const rows = await db().select({ key: kvStore.key }).from(kvStore)
        .where(and(like(kvStore.key, workPrefix + "%"), sql`${due} <= ${new Date().toISOString()}`)).orderBy(due).limit(10);
      for (const row of rows) {
        const id = row.key.slice(workPrefix.length);
        try { await processPayout(id); } catch { log("warn", "Payout processing deferred", { payoutId: id }); }
      }
    } catch { log("warn", "Payout queue unavailable"); }
    finally { setTimeout(tick, 15_000).unref(); }
  };
  setTimeout(tick, 5_000).unref();
}
