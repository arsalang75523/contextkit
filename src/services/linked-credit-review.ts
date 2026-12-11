import type { AccountRecord } from "@/services/account-service";
import { googleBindingKey, type GoogleBinding } from "@/services/google-workspace";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import { randomSecret, sha256 } from "@/utils/crypto";

type Session = { accountId?: string; apiKeyId?: string; sessionVersion?: number; createdAt: string };
type Snapshot = { amountUsd: number; asOf: string };
export type CreditComparisonData = { main: Snapshot; original: Snapshot; combinedUsd: number };
type Review = {
  main: string; original: string; mainVersion: number; originalVersion: number;
  active: string; sessionHash: string; units: number; observedAt: number; expires: number;
  result?: CreditComparisonData;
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
  return { main, original, mainVersion: account.sessionVersion ?? 1, originalVersion: google.sessionVersion ?? 1,
    email: account.email, subject: google.identity.subject };
}

async function currentPair(store: LockedKV, review: Review) {
  const pair = await linkedPair(store, review.main);
  if (pair.original !== review.original || pair.mainVersion !== review.mainVersion ||
      pair.originalVersion !== review.originalVersion) throw unavailable();
  return pair;
}

async function reviewKey(ticket: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw unavailable();
  return "linked-credit-review:v2:" + await sha256(ticket);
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

  async start(session: Session | null | undefined, sessionId?: string) {
    if (!session?.accountId || session.apiKeyId || !sessionId) throw unavailable();
    const active = session.accountId;
    const ticket = randomSecret(32);
    const key = await reviewKey(ticket);
    const sessionHash = await sha256(sessionId);
    await this.kv.withLock(key, async store => {
      const main = await store.get<string>("google-workspace-owner:" + active) ?? active;
      const { original, mainVersion, originalVersion } = await linkedPair(store, main);
      if ((active !== main && active !== original) ||
          (session.sessionVersion ?? 1) !== (active === main ? mainVersion : originalVersion)) throw unavailable();
      const units = await balanceUnits(store, active);
      const observedAt = Date.now(), expires = observedAt + creditReviewSeconds * 1000;
      await store.set(key, { main, original, mainVersion, originalVersion, active, sessionHash,
        units, observedAt, expires } satisfies Review, new Date(expires));
    });
    return ticket;
  }

  // Only the verified Google OAuth callback can approve this read-only snapshot.
  async approve(ticket: string, identity: { sub: string; email: string }) {
    const key = await reviewKey(ticket);
    await this.kv.withLock(key, async store => {
      const review = await store.get<Review>(key);
      if (!review || review.expires <= Date.now() || review.result) throw unavailable();
      const pair = await currentPair(store, review);
      if (identity.sub !== pair.subject || identity.email.trim().toLowerCase() !== pair.email) throw unavailable();
      const fromMain = review.active === pair.main;
      const otherUnits = await balanceUnits(store, fromMain ? pair.original : pair.main);
      const total = otherUnits + review.units;
      if (!Number.isSafeInteger(total)) throw unavailable();
      const active = { amountUsd: review.units / 1e6, asOf: new Date(review.observedAt).toISOString() };
      const other = { amountUsd: otherUnits / 1e6, asOf: new Date().toISOString() };
      const result = { main: fromMain ? active : other, original: fromMain ? other : active, combinedUsd: total / 1e6 };
      await store.set(key, { ...review, result }, new Date(review.expires));
    });
  }

  async finish(session: Session | null | undefined, ticket: string, sessionId?: string) {
    if (!session?.accountId || session.apiKeyId || !sessionId) throw unavailable();
    const key = await reviewKey(ticket);
    const sessionHash = await sha256(sessionId);
    return this.kv.withLock(key, async store => {
      const review = await store.get<Review>(key);
      if (!review?.result || review.expires <= Date.now() || review.sessionHash !== sessionHash ||
          session.accountId !== review.active) throw unavailable();
      const pair = await currentPair(store, review);
      if ((session.sessionVersion ?? 1) !== (review.active === pair.main ? pair.mainVersion : pair.originalVersion)) throw unavailable();
      return review.result;
    });
  }
}
