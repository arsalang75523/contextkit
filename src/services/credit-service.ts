import { AppKV } from "@/storage/app-kv";
import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";

export type CreditEvent = {
  id: string;
  ownerId: string;
  type: "grant" | "debit" | "refund";
  amountUsd: number;
  balanceAfterUsd: number;
  route?: string;
  requestId?: string;
  apiKeyId?: string;
  note?: string;
  createdAt: string;
};

type CreditMutation = Omit<CreditEvent, "id" | "createdAt" | "balanceAfterUsd">;
type CreditTransaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

export async function changePostgresCreditBalance(tx: CreditTransaction, ownerId: string, amountUsd: number) {
  const key = balanceKey(ownerId);
  // PostgreSQL rechecks the balance predicate after waiting for a competing write.
  await tx.insert(kvStore).values({ key, value: 0 }).onConflictDoNothing();
  const current = sql`CASE WHEN ${kvStore.expiresAt} <= NOW() THEN 0
    ELSE round((${kvStore.value} #>> '{}')::numeric, 6) END`;
  const next = sql`round((${current}) + ${amountUsd}::numeric, 6)`;
  const [row] = await tx.update(kvStore).set({
    value: sql`to_jsonb(${next})`,
    expiresAt: null,
    updatedAt: sql`NOW()`
  }).where(and(eq(kvStore.key, key), sql`${next} >= 0`))
    .returning({ value: kvStore.value });
  if (!row) throw new Error("insufficient_credits");
  return Number(row.value);
}

export async function mutatePostgresCredits(tx: CreditTransaction, input: CreditMutation) {
  return insertPostgresCreditEvent(tx, input, await changePostgresCreditBalance(tx, input.ownerId, input.amountUsd));
}

export async function recordHeldPostgresCreditDebit(tx: CreditTransaction, input: CreditMutation & { type: "debit" }) {
  const available = await changePostgresCreditBalance(tx, input.ownerId, 0);
  return insertPostgresCreditEvent(tx, input, available);
}

async function insertPostgresCreditEvent(tx: CreditTransaction, input: CreditMutation, balanceAfterUsd: number) {
  const id = createId("cred");
  const event: CreditEvent = { ...input, id, createdAt: new Date().toISOString(), balanceAfterUsd };
  await tx.insert(kvStore).values([
    { key: `credit-event:${id}`, value: event },
    { key: `credit-event-index:${input.ownerId}:${id}`, value: { id } }
  ]);
  return event;
}

export class CreditService {
  private readonly kv: AppKV;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  async balance(ownerId: string) {
    return Number(((await this.kv.get<number>(balanceKey(ownerId))) ?? 0).toFixed(6));
  }

  async summary(ownerId: string) {
    if (!this.env.CONTEXTKIT_KV && hasDatabaseUrl()) {
      // Keep the balance and the indexed events at the same instant even during a refund.
      return db().transaction(async tx => {
        const [balance] = await tx.select({ value: kvStore.value }).from(kvStore)
          .where(and(eq(kvStore.key, balanceKey(ownerId)), sql`(${kvStore.expiresAt} IS NULL OR ${kvStore.expiresAt} > now())`));
        if (balance && (typeof balance.value !== "number" || !Number.isFinite(balance.value) || balance.value < 0))
          throw new Error("credit_balance_unavailable");
        const event = alias(kvStore, "credit_event");
        const rows = await tx.select({ value: event.value }).from(kvStore)
          .innerJoin(event, sql`${event.key} = 'credit-event:' || (${kvStore.value}->>'id')`)
          .where(sql`starts_with(${kvStore.key}, ${"credit-event-index:" + ownerId + ":"})
            AND ${event.value}->>'ownerId' = ${ownerId}
            AND ${kvStore.key} = ${"credit-event-index:" + ownerId + ":"} || (${kvStore.value}->>'id')
            AND ${event.value}->>'id' = ${kvStore.value}->>'id'
            AND (${kvStore.expiresAt} IS NULL OR ${kvStore.expiresAt} > now())
            AND (${event.expiresAt} IS NULL OR ${event.expiresAt} > now())`)
          .orderBy(sql`${event.value}->>'createdAt' DESC, ${event.key} DESC`);
        return { ownerId, balanceUsd: Number(balance?.value ?? 0), events: rows.map(row => row.value as CreditEvent) };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    }
    return {
      ownerId,
      balanceUsd: await this.balance(ownerId),
      events: await this.events(ownerId)
    };
  }

  async grant(input: { ownerId: string; amountUsd: number; note?: string }) {
    const amountUsd = normalizeAmount(input.amountUsd);
    if (amountUsd <= 0) throw new Error("invalid_credit_amount");
    return this.mutate({
      ownerId: input.ownerId,
      type: "grant",
      amountUsd,
      note: input.note
    });
  }

  async canDebit(ownerId: string, amountUsd: number) {
    if (amountUsd === 0) return (await this.balance(ownerId)) >= 0;
    const amount = normalizeAmount(amountUsd);
    return (await this.balance(ownerId)) >= amount;
  }

  async debit(input: { ownerId: string; amountUsd: number; route: string; requestId: string; apiKeyId?: string }) {
    const amountUsd = normalizeAmount(input.amountUsd);
    return this.mutate({
      ownerId: input.ownerId,
      type: "debit",
      amountUsd: -amountUsd,
      route: input.route,
      requestId: input.requestId,
      apiKeyId: input.apiKeyId
    });
  }

  async refund(input: { ownerId: string; amountUsd: number; route: string; requestId: string; apiKeyId?: string; note?: string }) {
    const amountUsd = normalizeAmount(input.amountUsd);
    if (amountUsd <= 0) throw new Error("invalid_credit_amount");
    return this.mutate({
      ownerId: input.ownerId,
      type: "refund",
      amountUsd,
      route: input.route,
      requestId: input.requestId,
      apiKeyId: input.apiKeyId,
      note: input.note
    });
  }

  async events(ownerId: string) {
    const index = await this.kv.getMany<{ id: string }>(`credit-event-index:${ownerId}:`);
    const events = await Promise.all(index.map((item) => this.kv.get<CreditEvent>(`credit-event:${item.id}`)));
    return events
      .filter((event): event is CreditEvent => event?.ownerId === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private async mutate(input: CreditMutation) {
    if (!this.env.CONTEXTKIT_KV && hasDatabaseUrl()) {
      return db().transaction((tx) => mutatePostgresCredits(tx, input));
    }

    const id = createId("cred");
    const createdAt = new Date().toISOString();
    const key = balanceKey(input.ownerId);

    const production = process.env.NODE_ENV === "production";
    const test = process.env.NODE_ENV === "test" || Boolean(process.env.NODE_TEST_CONTEXT);
    if (production || (this.env.CONTEXTKIT_KV && !test)) {
      throw new Error("atomic_credit_storage_required");
    }

    // Development/test only: this is NOT a distributed lock or a durable transaction.
    return withLocalCreditLock(async () => {
      const previous = await this.kv.get<number>(key);
      const current = await this.balance(input.ownerId);
      const next = Number((current + input.amountUsd).toFixed(6));
      if (next < 0) throw new Error("insufficient_credits");
      const event: CreditEvent = { ...input, id, createdAt, balanceAfterUsd: next };
      try {
        await this.kv.set(key, next);
        await this.kv.set(`credit-event:${id}`, event);
        await this.kv.set(`credit-event-index:${input.ownerId}:${id}`, { id });
      } catch (error) {
        // Best-effort compensation; production must use the transaction above.
        await this.kv.delete(`credit-event-index:${input.ownerId}:${id}`);
        await this.kv.delete(`credit-event:${id}`);
        if (previous === null) await this.kv.delete(key);
        else await this.kv.set(key, previous);
        throw error;
      }
      return event;
    });
  }
}

function balanceKey(ownerId: string) {
  return `credit-balance:${ownerId}`;
}

function normalizeAmount(amount: number) {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 1e6))) {
    throw new Error("invalid_credit_amount");
  }
  const normalized = Number(amount.toFixed(6));
  if (normalized <= 0) throw new Error("invalid_credit_amount");
  return normalized;
}

let localCreditTail = Promise.resolve();

async function withLocalCreditLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = localCreditTail;
  let release!: () => void;
  localCreditTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}
