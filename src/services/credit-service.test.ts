import assert from "node:assert/strict";
import { test } from "node:test";
import postgres from "postgres";
import { CreditService } from "./credit-service";

function memoryNamespace() {
  const values = new Map<string, string>();
  let failLedger = false;
  const kv = {
    async get(key: string) { return values.has(key) ? JSON.parse(values.get(key)!) : null; },
    async put(key: string, value: string) {
      if (failLedger && key.startsWith("credit-event-index:")) {
        failLedger = false;
        throw new Error("ledger_write_failed");
      }
      values.set(key, value);
    },
    async delete(key: string) { values.delete(key); },
    async list({ prefix }: { prefix: string }) {
      return { list_complete: true, keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })) };
    }
  } as unknown as KVNamespace;
  return { kv, values, failNextLedger: () => { failLedger = true; } };
}

async function assertConcurrency(first: CreditService, second: CreditService, owner: string) {
  await first.grant({ ownerId: owner, amountUsd: 0.03 });
  const charge = { ownerId: owner, amountUsd: 0.03, route: "test", requestId: "race" };
  const results = await Promise.allSettled([first.debit(charge), second.debit(charge)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected?.status === "rejected");
  assert.match(String(rejected.reason), /insufficient_credits/);
  assert.equal(await first.balance(owner), 0);
  assert.equal((await first.events(owner)).filter((event) => event.type === "debit").length, 1);

  await Promise.all(Array.from({ length: 40 }, (_, index) => index % 2
    ? first.grant({ ownerId: owner, amountUsd: 0.01 })
    : second.refund({ ...charge, amountUsd: 0.01 })));
  assert.equal(await first.balance(owner), 0.4);
  const events = await first.events(owner);
  assert.equal(events.length, 42);
  assert.equal(Number(events.reduce((sum, event) => sum + event.amountUsd, 0).toFixed(6)), 0.4);
}

test("local concurrent credits serialize across service instances", async () => {
  const { kv } = memoryNamespace();
  await assertConcurrency(new CreditService({ CONTEXTKIT_KV: kv }), new CreditService({ CONTEXTKIT_KV: kv }), "local");
});

test("local ledger failure compensates and releases lock", async () => {
  const storage = memoryNamespace();
  const service = new CreditService({ CONTEXTKIT_KV: storage.kv });
  await service.grant({ ownerId: "rollback", amountUsd: 0.03 });
  storage.failNextLedger();
  await assert.rejects(service.debit({ ownerId: "rollback", amountUsd: 0.03, route: "test", requestId: "failed" }), /ledger_write_failed/);
  assert.equal(await service.balance("rollback"), 0.03);
  assert.equal((await service.events("rollback")).length, 1);
  assert.equal(storage.values.size, 3);
  await service.debit({ ownerId: "rollback", amountUsd: 0.03, route: "test", requestId: "retry" });
  assert.equal(await service.balance("rollback"), 0);
});

test("invalid mutations fail without writes; zero affordability stays compatible", async () => {
  const storage = memoryNamespace();
  const service = new CreditService({ CONTEXTKIT_KV: storage.kv });
  assert.equal(await service.canDebit("invalid", 0), true);
  for (const amountUsd of [0, -0.03, NaN, Infinity, -Infinity, 0.0000001, Number.MAX_VALUE]) {
    await assert.rejects(service.grant({ ownerId: "invalid", amountUsd }), /invalid_credit_amount/);
    await assert.rejects(service.refund({ ownerId: "invalid", amountUsd, route: "test", requestId: "invalid" }), /invalid_credit_amount/);
    await assert.rejects(service.debit({ ownerId: "invalid", amountUsd, route: "test", requestId: "invalid" }), /invalid_credit_amount/);
  }
  assert.equal(storage.values.size, 0);
});

test("production KV fails closed even when a database URL exists", async () => {
  const env = process.env as Record<string, string | undefined>;
  const original = env.NODE_ENV;
  const originalUrl = process.env.DATABASE_URL;
  env.NODE_ENV = "production";
  process.env.DATABASE_URL = "postgres://unused.invalid/unused";
  const storage = memoryNamespace();
  try {
    const service = new CreditService({ CONTEXTKIT_KV: storage.kv });
    await assert.rejects(service.grant({ ownerId: "prod", amountUsd: 1 }), /atomic_credit_storage_required/);
    await assert.rejects(service.refund({ ownerId: "prod", amountUsd: 1, route: "test", requestId: "prod" }), /atomic_credit_storage_required/);
    await assert.rejects(service.debit({ ownerId: "prod", amountUsd: 1, route: "test", requestId: "prod" }), /atomic_credit_storage_required/);
    delete process.env.DATABASE_URL;
    await assert.rejects(new CreditService().grant({ ownerId: "prod", amountUsd: 1 }), /atomic_credit_storage_required/);
    assert.equal(storage.values.size, 0);
  } finally {
    if (original === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = original;
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
  }
});

// Opt in ONLY with a disposable local database: this test creates its KV table.
test("Postgres conditional updates and ledger rollback", { skip: !process.env.CREDIT_TEST_DATABASE_URL }, async () => {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(process.env.CREDIT_TEST_DATABASE_URL!).hostname), "Use a disposable LOCAL database only");
  const originalUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.CREDIT_TEST_DATABASE_URL;
  const sql = postgres(process.env.CREDIT_TEST_DATABASE_URL!, { max: 1 });
  try {
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    const owner = `pg-${crypto.randomUUID()}`;
    const first = new CreditService();
    await assertConcurrency(first, new CreditService(), owner);
    const fresh = `pg-fresh-${crypto.randomUUID()}`;
    await Promise.all(Array.from({ length: 20 }, () => new CreditService().grant({ ownerId: fresh, amountUsd: 0.01 })));
    assert.equal(await first.balance(fresh), 0.2);
    assert.equal((await first.events(fresh)).length, 20);
    await sql`ALTER TABLE kv_store ADD CONSTRAINT credit_test_ledger_failure
      CHECK (value->>'note' IS DISTINCT FROM 'credit-test-reject-ledger') NOT VALID`;
    try {
      await assert.rejects(first.grant({ ownerId: owner, amountUsd: 1, note: "credit-test-reject-ledger" }));
      assert.equal(await first.balance(owner), 0.4);
      assert.equal((await first.events(owner)).length, 42);
    } finally {
      await sql`ALTER TABLE kv_store DROP CONSTRAINT credit_test_ledger_failure`;
    }
    const empty = `pg-empty-${crypto.randomUUID()}`;
    await assert.rejects(first.debit({ ownerId: empty, amountUsd: 0.03, route: "test", requestId: "empty" }), /insufficient_credits/);
    assert.equal((await sql`SELECT key FROM kv_store WHERE key = ${`credit-balance:${empty}`}`).length, 0);
  } finally {
    await sql.end();
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
  }
});
