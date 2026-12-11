import type { AccountRecord } from "@/services/account-service";
import { googleBindingKey, type GoogleBinding } from "@/services/google-workspace";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import { randomSecret, sha256 } from "@/utils/crypto";

type Session = { accountId?: string; apiKeyId?: string; sessionVersion?: number; createdAt: string };
type Review = {
  main: string; original: string; mainVersion: number; originalVersion: number;
  units: number; observedAt: number; expires: number;
};
export const creditReviewSeconds = 300;
export class CreditReviewUnavailable extends Error {}
const unavailable = () => new CreditReviewUnavailable("credit_review_unavailable");

async function linkedPair(store: LockedKV, main: string) {
  const binding = await store.get<GoogleBinding>(googleBindingKey(main));
  if (binding?.original !== true || !binding.subjectId || binding.subjectId === main) throw unavailable();
  const original = binding.subjectId;
  const account = await store.get<AccountRecord>("account:" + main);
  const google = await store.get<AccountRecord>("account:" + original);
  if (!account || !google || account.id !== main || google.id !== original || account.identity ||
      !account.passwordHash || account.passwordHash === "!social-only" || !account.emailVerifiedAt ||
      !google.emailVerifiedAt || !account.email || account.email !== google.email ||
      google.identity?.provider !== "google" || !google.identity.subject ||
      original !== "acct_" + await sha256("social-v1:google:" + google.identity.subject) ||
      await store.get("google-workspace-owner:" + original) !== main ||
      await store.get("account-email:" + account.email) !== main) throw unavailable();
  return { main, original, mainVersion: account.sessionVersion ?? 1, originalVersion: google.sessionVersion ?? 1 };
}

async function balanceUnits(store: LockedKV, owner: string) {
  const value = await store.get("credit-balance:" + owner);
  if (value === null) return 0;
  if (typeof value !== "number" || value < 0) throw unavailable();
  const units = Math.round(value * 1e6);
  if (!Number.isSafeInteger(units) || units / 1e6 !== value) throw unavailable();
  return units;
}

export class LinkedCreditReview {
  constructor(private readonly kv: AppKV) {}

  async start(session: Session | null | undefined) {
    if (!session?.accountId || session.apiKeyId) throw unavailable();
    const main = session.accountId;
    const ticket = randomSecret(32);
    const key = "linked-credit-review:" + await sha256(ticket);
    await this.kv.withLock(key, async store => {
      const pair = await linkedPair(store, main);
      if ((session.sessionVersion ?? 1) !== pair.mainVersion) throw unavailable();
      const units = await balanceUnits(store, main);
      const observedAt = Date.now(), expires = observedAt + creditReviewSeconds * 1000;
      // Share this explicitly requested snapshot, never ongoing access to the main ledger.
      await store.set(key, { ...pair, units, observedAt, expires } satisfies Review, new Date(expires));
    });
    return ticket;
  }

  async finish(session: Session | null | undefined, ticket: string) {
    if (!session?.accountId || session.apiKeyId || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw unavailable();
    const key = "linked-credit-review:" + await sha256(ticket);
    return this.kv.withLock(key, async store => {
      const review = await store.get<Review>(key);
      const signedIn = Date.parse(session.createdAt);
      if (!review || review.expires <= Date.now() || session.accountId !== review.original ||
          !Number.isFinite(signedIn) || signedIn < review.observedAt) throw unavailable();
      const pair = await linkedPair(store, review.main);
      if (pair.original !== review.original || pair.originalVersion !== review.originalVersion ||
          pair.mainVersion !== review.mainVersion || (session.sessionVersion ?? 1) !== pair.originalVersion) throw unavailable();
      const units = await balanceUnits(store, review.original);
      const total = units + review.units;
      if (!Number.isSafeInteger(total)) throw unavailable();
      await store.delete(key);
      return {
        main: { amountUsd: review.units / 1e6, asOf: new Date(review.observedAt).toISOString() },
        original: { amountUsd: units / 1e6, asOf: new Date().toISOString() },
        combinedUsd: total / 1e6
      };
    });
  }
}
