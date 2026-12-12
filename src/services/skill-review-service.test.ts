import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import postgres from "postgres";
import { CreditService } from "./credit-service";
import { AppKV } from "@/storage/app-kv";
import {
  assertSkillReviewPassed, skillReviewBudgetMicros, skillReviewKey, skillReviewPolicy,
  SkillReviewService, type SkillReviewLedger
} from "./skill-review-service";
import type { StoredSkillBundle } from "./skill-bundle-service";

const digest = `sha256:${"a".repeat(64)}`;
const alternateDigest = `sha256:${"b".repeat(64)}`;
const env = {
  CONTEXTKIT_SKILL_REVIEW_REQUIRED: "true",
  CONTEXTKIT_SKILL_REVIEW_WORKER_URL: "https://review-worker.invalid/",
  CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN: "test-worker-token-not-a-real-credential"
};
const bundle: StoredSkillBundle = {
  manifest: {
    format: "contextkit-skill-repository/v1", digest, repository: "fixture-skill", version: "1.0.0",
    fileCount: 0, totalBytes: 0, createdAt: "2026-01-01T00:00:00Z",
    skill: { name: "fixture-skill", version: "1.0.0", ecosystem: "bankr", license: "MIT" }, files: []
  },
  files: [],
  validation: {
    valid: true, writeEligible: true, publishEligible: true, policyVersion: "skill-repository-v1", warnings: [], findings: [],
    limits: { maxFiles: 128, maxFileBytes: 240_000, maxBundleBytes: 320_000 },
    checks: {
      safePaths: true, secretScan: true, requiredFiles: true, executableContract: true, identityMatch: true, immutableVersion: true
    }
  }
};
const target = { ownerId: "review-test", bundle };

function fakeLedger(): SkillReviewLedger {
  const states = new Map<string, Awaited<ReturnType<SkillReviewLedger["get"]>>>();
  const get = (key: string) => states.get(key) ?? { status: "empty" as const };
  return {
    async get(key) { return get(key); },
    async reserve(key, reservation) {
      const current = get(key);
      if (current.status === "running" || current.status === "completed") return { started: false, state: current };
      const state = { status: "running", reservation } as const;
      states.set(key, state);
      return { started: true, state };
    },
    async finish(key, id, report) {
      const state = get(key);
      if (state.status !== "running" || state.reservation.id !== id) return state;
      const next = report ? { status: "completed", report } as const : { status: "failed", id } as const;
      states.set(key, next);
      return next;
    }
  };
}

function fakeWorker(options: { quoteCost?: number; reportCost?: number; modelApproved?: boolean; pause?: () => Promise<void> } = {}) {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(String(url), env.CONTEXTKIT_SKILL_REVIEW_WORKER_URL);
    assert.equal(init?.redirect, "error");
    const body = JSON.parse(String(init?.body));
    calls.push(body.action);
    assert.equal(body.maxCostMicros, skillReviewBudgetMicros);
    assert.equal(body.policy, skillReviewPolicy);
    const result = { digest: body.digest, policy: body.policy };
    if (body.action === "quote") {
      assert.equal(body.bundle, undefined);
      return Response.json({ ...result, quoteId: "quote_test", estimatedCostMicros: options.quoteCost ?? 200_000 });
    }
    assert.equal(body.quoteId, "quote_test");
    await options.pause?.();
    return Response.json({
      ...result, requestId: body.requestId, costMicros: options.reportCost ?? 210_000,
      testsPassed: true, testsRun: 3, modelApproved: options.modelApproved ?? true, findings: []
    });
  };
  return { calls, fetcher };
}

test("changed digests and over-budget quotes never start a review", async () => {
  const worker = fakeWorker({ quoteCost: 250_001 });
  const ledger = fakeLedger();
  ledger.reserve = async () => { throw new Error("review must not reserve credits"); };
  const service = new SkillReviewService(env, worker.fetcher, ledger);
  assert.equal((await service.quote(target)).status, "custom_quote_required");
  await assert.rejects(service.submit(target, alternateDigest), /skill_review_digest_changed/);
  await assert.rejects(service.submit(target, digest), /skill_review_custom_quote_required/);
  assert.deepEqual(worker.calls, ["quote", "quote"]);
});

test("completed rejection is free, private to the owner, and never authorizes publish", async () => {
  const worker = fakeWorker({ modelApproved: false });
  const ledger = fakeLedger();
  const service = new SkillReviewService(env, worker.fetcher, ledger);
  const quote = await service.quote(target);
  assert.ok(quote.status === "quoted" && quote.priceUsd === 0);
  const result = await service.submit(target, digest);
  assert.equal(result.chargedUsd, 0);
  assert.ok(result.status === "completed" && !result.publishApproved);
  assert.equal((await service.submit(target, digest)).chargedUsd, 0);
  assert.equal((await service.statusByDigest("different-owner", digest)).status, "not_reviewed");
  assert.deepEqual(worker.calls, ["quote", "quote", "run"]);
  const kv = {
    async get(key: string) { return ledger.get(key); }
  } as unknown as KVNamespace;
  assert.notEqual(skillReviewKey(target.ownerId, digest), skillReviewKey("another-owner", digest));
  await assert.rejects(assertSkillReviewPassed({ ...env, CONTEXTKIT_KV: kv }, target.ownerId, digest), /skill_review_required/);
});

test("over-cap worker report fails closed and clears the reservation", async () => {
  const worker = fakeWorker({ reportCost: 250_001 });
  const service = new SkillReviewService(env, worker.fetcher, fakeLedger());
  await assert.rejects(service.submit(target, digest), /skill_review_worker_failed/);
  assert.equal((await service.status(target)).status, "failed");
});

test("Postgres deduplicates included reviews, checks the digest, and only refunds legacy charges", {
  skip: !process.env.CREDIT_TEST_DATABASE_URL,
  timeout: 15_000
}, async () => {
  const url = process.env.CREDIT_TEST_DATABASE_URL!;
  const host = new URL(url).hostname;
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(host) ||
    (!host && /^\/private\/tmp\/[\w.-]+$/.test(process.env.PGHOST ?? "")), "Use a disposable local database");
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  const sql = postgres(url, { max: 1 });
  try {
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    const credits = new CreditService();
    const ownerId = `review-${randomUUID()}`;
    await credits.grant({ amountUsd: 1, ownerId });
    const paidTarget = { ...target, ownerId };
    const worker = fakeWorker();
    const first = new SkillReviewService(env, worker.fetcher);
    const second = new SkillReviewService(env, worker.fetcher);
    const results = await Promise.all([first.submit(paidTarget, digest), second.submit(paidTarget, digest)]);
    assert.equal(results.reduce((sum, result) => sum + result.chargedUsd, 0), 0);
    assert.equal(worker.calls.filter((call) => call === "run").length, 1);
    assert.equal(await credits.balance(ownerId), 1);
    await assertSkillReviewPassed(env, ownerId, digest);
    await assert.rejects(assertSkillReviewPassed(env, ownerId, alternateDigest), /skill_review_required/);
    await assert.rejects(assertSkillReviewPassed(env, "different-owner", digest), /skill_review_required/);

    const alternateTarget = { ownerId, bundle: { ...bundle, manifest: { ...bundle.manifest, digest: alternateDigest } } };
    const failing = new SkillReviewService(env, fakeWorker({ reportCost: 250_001 }).fetcher);
    await assert.rejects(failing.submit(alternateTarget, alternateDigest), /skill_review_worker_failed/);
    assert.equal(await credits.balance(ownerId), 1);
    const events = await credits.events(ownerId);
    assert.equal(events.filter((event) => event.type === "refund" || event.type === "debit").length, 0);

    const empty = { ...paidTarget, ownerId: `review-empty-${randomUUID()}` };
    assert.equal((await first.submit(empty, digest)).status, "completed");
    assert.equal(await credits.balance(empty.ownerId), 0);
    assert.equal((await credits.events(empty.ownerId)).length, 0);

    const leaseOwner = `review-lease-${randomUUID()}`;
    await credits.grant({ amountUsd: 1, ownerId: leaseOwner });
    let started!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const blocked = new Promise<void>((resolve) => { resume = resolve; });
    const slow = new SkillReviewService(env, fakeWorker({ pause: async () => { started(); await blocked; } }).fetcher);
    const late = assert.rejects(slow.submit({ ...target, ownerId: leaseOwner }, digest), /skill_review_worker_failed/);
    await entered;
    try {
      await sql`UPDATE kv_store SET value = jsonb_set(value, '{reservation,expiresAt}', '0')
        WHERE key = ${skillReviewKey(leaseOwner, digest)}`;
      assert.equal((await second.statusByDigest(leaseOwner, digest)).status, "failed");
      assert.equal(await credits.balance(leaseOwner), 1);
    } finally {
      resume();
      await late;
    }
    assert.equal((await credits.events(leaseOwner)).filter((event) => event.type === "refund").length, 0);
    await assert.rejects(assertSkillReviewPassed(env, leaseOwner, digest), /skill_review_required/);

    const kv = new AppKV();
    const legacyOwner = `legacy-${randomUUID()}`;
    await kv.set(skillReviewKey(legacyOwner, digest), { status: "running", reservation: {
      id: "rev_legacy", ownerId: legacyOwner, amountUsd: 0.49, expiresAt: 0
    } });
    assert.equal((await first.statusByDigest(legacyOwner, digest)).status, "failed");
    assert.equal((await first.statusByDigest(legacyOwner, digest)).status, "failed");
    assert.equal(await credits.balance(legacyOwner), 0.49);
    const record = `review-cas:${randomUUID()}`;
    await kv.set(record, { revision: 1 });
    const writes = await Promise.all([
      kv.replacePostgresValue(record, { revision: 1 }, { revision: 2 }),
      kv.replacePostgresValue(record, { revision: 1 }, { revision: 3 })
    ]);
    assert.equal(writes.filter(Boolean).length, 1);
  } finally {
    await sql.end();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
