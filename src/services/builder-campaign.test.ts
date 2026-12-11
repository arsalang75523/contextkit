import test from "node:test";
import assert from "node:assert/strict";
import {
  entrySchema,
  initialRules,
  leaderboard,
  rulesSchema,
  type Entry,
  type Sale
} from "@/lib/builder-campaign";
import {
  announcement,
  community,
  compose,
  editorialBlockReason,
  externalAllowed,
  fingerprint,
  maySend
} from "@/lib/ambassador-policy";
import { authorizeWorker, ambassadorRoutes } from "@/routes/ambassador";

const start = Date.UTC(2026, 0, 1),
  end = start + 5 * 86400000,
  d = (offset: number) => new Date(start + offset).toISOString();
const ent = (owner: string, skill: string): Entry => ({
  owner,
  skill,
  alias: owner === "acct_aa" ? "First" : "Second",
  name: skill,
  public: true,
  created: d(0),
  published: d(5)
});
const sale = (id: string, skill: string, buyer: string, extra: Partial<Sale> = {}): Sale => ({
  id,
  skill,
  buyer,
  seller: "acct_aa",
  strength: "account",
  usd: "0.99",
  proof: "proof" + id,
  verified: true,
  voided: false,
  bought: d(10),
  completed: d(20),
  ...extra
});
test("rules require bounded ranked prizes, eligible canonical public URLs and fixed origins", () => {
  assert.ok(rulesSchema.safeParse(initialRules).success);
  assert.equal(rulesSchema.safeParse({ ...initialRules, prizes: [5, 15] }).success, false);
  assert.equal(rulesSchema.safeParse({ ...initialRules, days: 0 }).success, false);
  const entry = {
    alias: "Builder",
    marketplace: "https://contextkit.pro/marketplace/exp_" + "a".repeat(24),
    share: "https://x.com/agent/status/123"
  };
  assert.ok(entrySchema.safeParse(entry).success);
  for (const share of [
    "https://x.com.evil/agent/status/123",
    "https://x.com@local.test/agent/status/1",
    "https://x.com/agent/status/123?next=foo"
  ])
    assert.equal(entrySchema.safeParse({ ...entry, share }).success, false);
});
test("ledger counts each license and proof only once; detects self, repeat, refund, old listings, late settlement and unverifiable identities", () => {
  const entries = [
    ent("acct_aa", "a"),
    ent("acct_aa", "b"),
    ent("acct_bb", "c"),
    { ...ent("acct_aa", "old"), created: d(-1) },
    { ...ent("acct_aa", "hidden"), public: false }
  ];
  const sales = [
    sale("01", "a", "acct_cd"),
    sale("01", "a", "acct_cd"),
    sale("02", "b", "acct_cd", { completed: d(30) }),
    sale("03", "a", "acct_aa"),
    sale("04", "a", "acct_dd", { completed: d(5 * 86400000) }),
    sale("05", "b", "acct_ee", { verified: false }),
    sale("06", "b", "acct_ff", { voided: true }),
    sale("07", "old", "acct_12"),
    sale("08", "hidden", "acct_14"),
    sale("09", "b", "acct_16", { proof: "proof01", completed: d(35) }),
    sale("10", "a", "acct_cd", { completed: d(40) }),
    sale("11", "b", "buyer", { strength: "declared" }),
    sale("12", "b", "acct_f1", { usd: "0" }),
    sale("13", "c", "acct_f2", { seller: "acct_bb", usd: "1.25" })
  ];
  const r = leaderboard("one", initialRules, start, end, entries, sales);
  assert.equal(r.board.skills, 3);
  assert.equal(r.board.sales, 2);
  assert.equal(r.board.volumeMicros, 2240000);
  assert.equal(r.board.rows[0].alias, "Second");
  assert.deepEqual(
    r.board.rows.map((p) => p.prize),
    [15, 10]
  );
  assert.equal(r.audit.self, 1);
  assert.equal(r.audit.repeat, 1);
  assert.equal(
    leaderboard("one", { ...initialRules, countRepeats: true }, start, end, entries, sales).board.sales,
    3
  );
  const json = JSON.stringify(r.board);
  assert.ok(!/acct_|proof0/.test(json));
  assert.deepEqual(leaderboard("one", initialRules, start, end, entries, [...sales].reverse()), r);
});
test("no sales no prize; account-linked seller wallet never counts", () => {
  const w = "0x" + "b".repeat(40),
    r = leaderboard(
      "one",
      initialRules,
      start,
      end,
      [{ ...ent("acct_aa", "a"), wallet: w }],
      [sale("a", "a", "wallet:" + w, { strength: "wallet" })]
    );
  assert.equal(r.audit.self, 1);
  assert.equal(r.board.rows[0].prize, 0);
});
test("only curated noncommercial content to precisely reviewed targets can be dispatched", () => {
  const e = { MOLTBOOK_ENABLED: "true", MOLTBOOK_DRY_RUN: "false" },
    h = "a".repeat(64),
    p = compose("connect", "mcp"),
    c = {
      paused: false,
      dryRun: false,
      permission: "permission-01",
      claim: "claimed",
      heartbeat: new Date().toISOString(),
      targets: { mcp: h },
      observed: { mcp: h }
    };
  assert.ok(maySend(c, p, e));
  assert.equal(editorialBlockReason(c, p, e), null);
  assert.match(editorialBlockReason({ ...c, paused: true, dryRun: true }, p, {})!, /dry-run/);
  assert.match(editorialBlockReason(c, announcement, {})!, /not eligible/);
  assert.match(editorialBlockReason(c, p, { ...e, MOLTBOOK_ENABLED: "false" })!, /is off/);
  assert.match(editorialBlockReason({ ...c, paused: true }, p, e)!, /paused/);
  assert.match(editorialBlockReason({ ...c, permission: "" }, p, e)!, /permission/);
  assert.match(editorialBlockReason({ ...c, heartbeat: "" }, p, e)!, /verification/);
  assert.match(editorialBlockReason({ ...c, backoffUntil: Date.now() + 60000 }, p, e)!, /waiting/);
  assert.ok(!maySend({ ...c, paused: true }, p, e));
  assert.ok(!maySend({ ...c, claim: "pending_claim" }, p, e));
  assert.ok(!maySend({ ...c, observed: { mcp: "b".repeat(64) } }, p, e));
  assert.ok(!maySend(c, p, { ...e, MOLTBOOK_DRY_RUN: "true" }));
  for (const content of [
    announcement,
    compose("earn", "mcp"),
    compose("x402", "mcp"),
    { ...p, body: "Send funds to someone" }
  ])
    assert.ok(!externalAllowed(content));
  assert.ok(
    maySend({ ...c, targets: { contextkit: "absent" }, observed: { contextkit: "absent" } }, community, e)
  );
  assert.equal(fingerprint(compose("test", "mcp", "a")), fingerprint(compose("build", "mcp", "a")));
});
test("scoped API cannot use a short or different key, access admin or submit anonymous entries", async () => {
  const key = "fixture".repeat(8);
  assert.ok(authorizeWorker("Bearer " + key, key));
  assert.ok(!authorizeWorker("Bearer short", "short"));
  assert.ok(!authorizeWorker("Bearer " + "x".repeat(key.length), key));
  for (const [url, status] of [
    ["/ambassador/internal/take", 403],
    ["/ambassador/admin/status", 401],
    ["/ambassador/campaigns/builder/entries", 403]
  ] as const) {
    const r = await ambassadorRoutes.request(url, {
      method: url.endsWith("/status") ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: url.endsWith("/status") ? undefined : "{}"
    });
    assert.equal(r.status, status);
  }
});
