import { AppKV } from "@/storage/app-kv";

export type LiveSurface = "playground" | "demo";
const limit = 3;

export async function reserveLiveQuota(kv: AppKV, surface: LiveSurface, accountId: string, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const key = `${surface}-quota:${accountId}:${day}`;
  const reset = new Date(now);
  reset.setUTCHours(24, 0, 0, 0);
  const expires = new Date(reset.getTime() + 12 * 60 * 60 * 1000);

  const quota = await kv.withLock(key, async (store) => {
    const current = await store.get<number>(key) ?? 0;
    if (!Number.isSafeInteger(current) || current < 0) throw new Error("invalid_live_quota");
    const allowed = current < limit;
    const used = allowed ? current + 1 : current;
    if (allowed) await store.set(key, used, expires);
    return { allowed, used, remaining: Math.max(0, limit - used), limit, resetAt: reset.toISOString() };
  });

  // Never debit a new day's allowance when an in-flight request crosses midnight.
  let refundable = quota.allowed;
  async function refund() {
    if (!refundable) return;
    refundable = false;
    await kv.withLock(key, async (store) => {
      const used = await store.get<number>(key);
      if (used !== null && used > 0) await store.set(key, used - 1, expires);
    });
  }
  return { quota, refund };
}
