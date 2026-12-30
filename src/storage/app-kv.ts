import { and, eq, gt, isNull, like, or, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";

type StoredValue = unknown;

const memoryKV = new Map<string, { value: StoredValue; expiresAt?: number }>();
const incrementLocks = new Map<string, Promise<void>>();
const localStoragePath = ".contextkit/local-kv.json";

export type LockedKV = Pick<AppKV, "get" | "getMany" | "set" | "delete">;
export type KVTransaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

export class AtomicStorageRequired extends Error {}

export class AppKV {
  private tx?: Pick<ReturnType<typeof db>, "select" | "insert" | "delete">;

  constructor(private readonly kv?: KVNamespace) {}

  async withLock<T>(key: string, work: (store: LockedKV, tx?: KVTransaction) => Promise<T>): Promise<T> {
    return this.withLocks([key], work);
  }

  async withLocks<T>(keys: string[], work: (store: LockedKV, tx?: KVTransaction) => Promise<T>): Promise<T> {
    const ordered = [...new Set(keys)].sort();
    if (!this.kv && hasDatabaseUrl()) {
      return db().transaction(async (tx) => {
        // Identity reservations can touch an absent email and subject at the same time.
        for (const key of ordered) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
        const store = new AppKV();
        store.tx = tx;
        return work(store, tx);
      });
    }
    if (process.env.NODE_ENV === "production") throw new AtomicStorageRequired("atomic_storage_required");
    const acquire = (i: number): Promise<T> => i === ordered.length
      ? work(this) : withIncrementLock(ordered[i], () => acquire(i + 1));
    return acquire(0);
  }

  async get<T extends StoredValue>(key: string): Promise<T | null> {
    if (this.kv) {
      return this.kv.get<T>(key, "json");
    }

    if (hasDatabaseUrl()) {
      const query = (this.tx ?? db())
        .select({ value: kvStore.value })
        .from(kvStore)
        .where(and(eq(kvStore.key, key), or(isNull(kvStore.expiresAt), gt(kvStore.expiresAt, new Date()))))
        .limit(1);
      const [row] = await (this.tx ? query.for("update") : query);
      return row ? (row.value as T) : null;
    }

    const entry = memoryKV.get(key);
    if (!entry) {
      await hydrateLocalKV();
    }
    const hydratedEntry = memoryKV.get(key);
    if (!hydratedEntry) return null;
    if (hydratedEntry.expiresAt && hydratedEntry.expiresAt < Date.now()) {
      memoryKV.delete(key);
      await persistLocalKV();
      return null;
    }
    return hydratedEntry.value as T;
  }

  async set(key: string, value: StoredValue, ttl?: number | Date) {
    const expiresAt = ttl instanceof Date ? ttl : ttl ? new Date(Date.now() + ttl * 1000) : null;
    if (this.kv) {
      const ttlSeconds = ttl instanceof Date ? Math.max(1, Math.ceil((ttl.getTime() - Date.now()) / 1000)) : ttl;
      await this.kv.put(key, JSON.stringify(value), ttlSeconds ? { expirationTtl: ttlSeconds } : undefined);
      return;
    }

    if (hasDatabaseUrl()) {
      await (this.tx ?? db())
        .insert(kvStore)
        .values({ key, value, expiresAt, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: kvStore.key,
          set: {
            value,
            expiresAt,
            updatedAt: new Date()
          }
        });
      return;
    }

    memoryKV.set(key, {
      value,
      expiresAt: expiresAt?.getTime()
    });
    await persistLocalKV();
  }

  async insertIfAbsent(key: string, value: StoredValue) {
    if (this.kv) throw new Error("kv_atomic_insert_not_supported");
    if (hasDatabaseUrl()) {
      const rows = await db().insert(kvStore).values({ key, value })
        .onConflictDoNothing({ target: kvStore.key }).returning({ key: kvStore.key });
      return rows.length === 1;
    }
    return withIncrementLock(key, async () => {
      if (await this.get(key) !== null) return false;
      await this.set(key, value);
      return true;
    });
  }

  async replacePostgresValue(key: string, previous: StoredValue, value: StoredValue) {
    if (this.kv || !hasDatabaseUrl()) throw new Error("kv_atomic_replace_requires_postgres");
    const rows = await db().update(kvStore).set({ value, updatedAt: new Date() })
      .where(and(eq(kvStore.key, key), sql`${kvStore.value} = ${JSON.stringify(previous)}::jsonb`))
      .returning({ key: kvStore.key });
    return rows.length === 1;
  }

  async increment(key: string, ttlSeconds?: number) {
    if (!this.kv && hasDatabaseUrl()) {
      const expiresAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null;
      const expiresAtIso = expiresAt?.toISOString();
      const expired = sql`${kvStore.expiresAt} IS NOT NULL AND ${kvStore.expiresAt} <= NOW()`;
      const [row] = await db()
        .insert(kvStore)
        .values({ key, value: 1, expiresAt, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: kvStore.key,
          set: {
            value: sql`CASE
              WHEN ${expired} THEN '1'::jsonb
              ELSE to_jsonb(COALESCE((${kvStore.value} #>> '{}')::bigint, 0) + 1)
            END`,
            expiresAt: ttlSeconds && expiresAtIso
              ? sql`CASE WHEN ${expired} THEN ${expiresAtIso}::timestamptz ELSE COALESCE(${kvStore.expiresAt}, ${expiresAtIso}::timestamptz) END`
              : kvStore.expiresAt,
            updatedAt: sql`NOW()`
          }
        })
        .returning({ value: kvStore.value });
      return Number(row?.value ?? 1);
    }

    return withIncrementLock(key, async () => {
      const current = (await this.get<number>(key)) ?? 0;
      const next = current + 1;
      await this.set(key, next, ttlSeconds);
      return next;
    });
  }

  async delete(key: string) {
    if (this.kv) {
      await this.kv.delete(key);
      return;
    }

    if (hasDatabaseUrl()) {
      await (this.tx ?? db()).delete(kvStore).where(eq(kvStore.key, key));
      return;
    }

    await hydrateLocalKV();
    memoryKV.delete(key);
    await persistLocalKV();
  }

  async list(prefix: string) {
    if (this.kv) {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const result = await this.kv.list({ prefix, ...(cursor ? { cursor } : {}) });
        keys.push(...result.keys.map((key: { name: string }) => key.name));
        if (result.list_complete) break;
        if (!result.cursor || result.cursor === cursor) throw new Error("kv_list_cursor_invalid");
        cursor = result.cursor;
      } while (cursor);
      return keys;
    }

    if (hasDatabaseUrl()) {
      const rows = await db()
        .select({ key: kvStore.key })
        .from(kvStore)
        .where(and(like(kvStore.key, `${prefix}%`), or(isNull(kvStore.expiresAt), gt(kvStore.expiresAt, new Date()))));
      return rows.map((row) => row.key);
    }

    await hydrateLocalKV();
    return Array.from(memoryKV.keys()).filter((key) => key.startsWith(prefix));
  }

  async getMany<T extends StoredValue>(prefix: string, owner?: { ownerId: string }): Promise<T[]> {
    if (!this.kv && hasDatabaseUrl()) {
      const rows = await (this.tx ?? db())
        .select({ value: kvStore.value })
        .from(kvStore)
        .where(and(sql`starts_with(${kvStore.key}, ${prefix})`,
          owner ? sql`${kvStore.value}->>'ownerId' = ${owner.ownerId}` : undefined,
          or(isNull(kvStore.expiresAt), gt(kvStore.expiresAt, new Date()))));
      return rows.flatMap(({ value }) => value === null ? [] : [value as T]);
    }

    const keys = await this.list(prefix);
    const values: T[] = [];
    for (const key of keys) {
      const value = await this.get<T>(key);
      if (value !== null && (!owner || (typeof value === "object" && "ownerId" in value && value.ownerId === owner.ownerId))) {
        values.push(value);
      }
    }
    return values;
  }
}

async function withIncrementLock<T>(key: string, operation: () => Promise<T>) {
  const previous = incrementLocks.get(key) ?? Promise.resolve();
  let release = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  incrementLocks.set(key, tail);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (incrementLocks.get(key) === tail) incrementLocks.delete(key);
  }
}

async function hydrateLocalKV() {
  if (typeof process === "undefined") return;
  const { readFile } = await import("node:fs/promises");
  try {
    const raw = await readFile(localStoragePath, "utf8");
    const parsed = JSON.parse(raw) as Array<[string, { value: StoredValue; expiresAt?: number }]>;
    parsed.forEach(([key, value]) => memoryKV.set(key, value));
  } catch {
    // Local persistence is best-effort; production should bind durable KV.
  }
}

async function persistLocalKV() {
  if (typeof process === "undefined") return;
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  await mkdir(dirname(localStoragePath), { recursive: true });
  await writeFile(localStoragePath, JSON.stringify(Array.from(memoryKV.entries())), "utf8");
}
