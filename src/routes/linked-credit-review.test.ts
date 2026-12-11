import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import postgres from "postgres";
import { dashboardSessionRoutes } from "./dashboard-session";
import { AccountService, type AccountRecord } from "@/services/account-service";
import { CreditService } from "@/services/credit-service";
import { LinkedCreditReview } from "@/services/linked-credit-review";
import { GoogleProofRequired, googleBindingKey } from "@/services/google-workspace";
import { AppKV } from "@/storage/app-kv";

const cwd = process.cwd(), base = "https://credits.example.test";
let scratch: string;
before(async () => {
  Object.assign(process.env, { DATABASE_URL: "", NODE_ENV: "test", RESEND_API_KEY: "", CONTEXTKIT_EMAIL_FROM: "", CONTEXTKIT_BASE_URL: base });
  scratch = await mkdtemp(join(tmpdir(), "ck-credit-comparison-")); process.chdir(scratch);
});
after(async () => { process.chdir(cwd); await rm(scratch, { recursive: true, force: true }); });
const kv = new AppKV(), accounts = new AccountService(), credits = new CreditService(), review = new LinkedCreditReview(kv);
async function pair(tag: string, linked = true) {
  const password = "Local-fixture-password", email = tag + "@example.test";
  const main = (await accounts.signup({ email, password, name: "Example" })).id;
  const account = (await kv.get<AccountRecord>("account:" + main))!;
  await kv.set("account:" + main, { ...account, emailVerifiedAt: new Date().toISOString() });
  const identity = { subject: tag, email };
  const original = (await accounts.socialLogin({ provider: "google", ...identity }, "signup")).id;
  if (linked) {
    const ws = accounts.googleWorkspaces();
    try { await ws.resolve(identity, "login"); assert.fail("Expected confirmation"); }
    catch (e) {
      if (!(e instanceof GoogleProofRequired)) throw e;
      const { id } = await ws.describe(e.ticket);
      await ws.confirm(e.ticket, id, password);
    }
  }
  return { main, original, identity: { sub: identity.subject, email } };
}
const session = (accountId: string) => ({ accountId, createdAt: new Date().toISOString() });
const http = (stage: string, cookie: string, origin = base) => dashboardSessionRoutes.request(base + "/dashboard/credits/linked-review/" + stage,
  { method: "POST", headers: { origin, cookie } }, { GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret" });

test("the browser compares only two confirmed workspaces; looking does not change spendable credits or history", async () => {
  const { main, original, identity } = await pair("browser");
  await credits.grant({ ownerId: main, amountUsd: 2 });
  await credits.debit({ ownerId: main, amountUsd: 0.30, requestId: "local-example", route: "/example" });
  await credits.grant({ ownerId: original, amountUsd: 2 });
  const mainHistory = await credits.summary(main), googleHistory = await credits.summary(original);
  const signedIn = "ck_session=" + await accounts.createSession(main);
  assert.equal((await http("start", "")).status, 401);
  assert.equal((await http("start", signedIn, "https://other.example.test")).status, 403);
  const start = await http("start", signedIn);
  assert.equal(start.status, 200);
  assert.equal(start.headers.get("cache-control"), "private, no-store");
  const { authorizationUrl } = await start.json() as { authorizationUrl: string };
  assert.equal(new URL(authorizationUrl).origin, "https://accounts.google.com");
  assert.equal((await http("finish", signedIn)).status, 204);
  const setCookie = start.headers.get("set-cookie")!;
  for (const attr of ["HttpOnly", "SameSite=Strict", "Secure", "Path=/api/dashboard/credits/linked-review"]) assert.ok(setCookie.includes(attr));
  const ticket = setCookie.match(/ck_credit_review=([A-Za-z0-9_-]{43})/)![0];
  assert.equal((await http("finish", signedIn + "; " + ticket)).status, 409);
  await review.approve(ticket.split("=")[1], identity);
  const verified = signedIn + "; " + ticket;
  const finished = await http("finish", verified);
  assert.equal(finished.status, 200);
  const shown = await finished.json() as { main: { amountUsd: number; asOf: string }; original: { amountUsd: number; asOf: string }; combinedUsd: number };
  assert.deepEqual([shown.main.amountUsd, shown.original.amountUsd, shown.combinedUsd], [1.7, 2, 3.7]);
  assert.ok(Date.parse(shown.original.asOf) >= Date.parse(shown.main.asOf));
  assert.deepEqual(await (await http("finish", verified)).json(), shown);
  assert.equal((await http("finish", "ck_session=" + await accounts.createSession(main) + "; " + ticket)).status, 409);
  assert.equal((await http("finish", "ck_session=" + await accounts.createSession(original) + "; " + ticket)).status, 409);
  assert.deepEqual(await credits.summary(main), mainHistory);
  assert.deepEqual(await credits.summary(original), googleHistory);
});

test("requires the linked Google identity, the initiating account session and an unchanged binding", async () => {
  const unlinked = await pair("unlinked", false);
  await assert.rejects(review.start(session(unlinked.main), "sid"), /unavailable/);
  const { main, original, identity } = await pair("proof");
  await assert.rejects(review.start({ ...session(main), apiKeyId: "local-key" }, "sid"), /unavailable/);
  const ticket = await review.start(session(main), "sid");
  await assert.rejects(review.approve(ticket, { ...identity, sub: "different" }), /unavailable/);
  await assert.rejects(review.approve(ticket, { ...identity, email: "different@example.test" }), /unavailable/);
  await review.approve(ticket, identity);
  await assert.rejects(review.approve(ticket, identity), /unavailable/);
  await assert.rejects(review.finish(session(unlinked.original), ticket, "sid"), /unavailable/);
  await assert.rejects(review.finish(session(main), ticket, "different-session"), /unavailable/);
  await assert.rejects(review.finish({ ...session(main), apiKeyId: "local-key" }, ticket, "sid"), /unavailable/);
  await kv.set(googleBindingKey(main), { subjectId: original, original: false });
  await assert.rejects(review.finish(session(main), ticket, "sid"), /unavailable/);
});

test("comparison preserves micro-dollar precision, captures only the consented main snapshot and expires", async t => {
  const { main, original, identity } = await pair("precision");
  await credits.grant({ ownerId: main, amountUsd: 0.000001 });
  const ticket = await review.start(session(main), "sid");
  await credits.grant({ ownerId: main, amountUsd: 1 });
  await review.approve(ticket, identity);
  const result = await review.finish(session(main), ticket, "sid");
  assert.deepEqual([result.main.amountUsd, result.original.amountUsd, result.combinedUsd], [0.000001, 0, 0.000001]);
  const expiring = await review.start(session(original), "other-sid");
  await review.approve(expiring, identity);
  const reversed = await review.finish(session(original), expiring, "other-sid");
  assert.deepEqual([reversed.main.amountUsd, reversed.original.amountUsd], [1.000001, 0]);
  const later = Date.now() + 301000;
  t.mock.method(Date, "now", () => later);
  await assert.rejects(review.finish(session(original), expiring, "other-sid"), /unavailable/);
});

test("invalid balances are unavailable, not zero; changing the password invalidates the consented comparison", async () => {
  const { main, identity } = await pair("changed");
  await kv.set("credit-balance:" + main, "not-a-number");
  await assert.rejects(review.start(session(main), "sid"), /unavailable/);
  await kv.set("credit-balance:" + main, 0);
  const ticket = await review.start(session(main), "sid");
  await review.approve(ticket, identity);
  const record = (await kv.get<AccountRecord>("account:" + main))!;
  await kv.set("account:" + main, { ...record, sessionVersion: record.sessionVersion + 1 });
  await assert.rejects(review.finish(session(main), ticket, "sid"), /unavailable/);
});

test("Postgres comparison and the read-only operator report agree without modifying either ledger",
  { skip: !process.env.LINKED_CREDIT_TEST_DATABASE_URL }, async () => {
    const url = new URL(process.env.LINKED_CREDIT_TEST_DATABASE_URL!);
    assert.ok(!url.host && process.env.PGHOST?.startsWith("/") && url.pathname === "/ck_credit_review_test",
      "Use a disposable local Unix-socket ck_credit_review_test database");
    process.env.DATABASE_URL = url.toString();
    const database = postgres(url.toString(), { max: 1 });
    const report = async (id: string) => {
      const { stdout } = await promisify(execFile)("psql", ["-XqAt", "-F", "|", "-d", url.toString(),
        "-v", "main_owner=" + id, "-f", join(cwd, "scripts/audit-workspace-credits.sql")]);
      return stdout.trim().split("\n").map(line => line.split("|"));
    };
    try {
      await database`CREATE TABLE IF NOT EXISTS kv_store (key text PRIMARY KEY, value jsonb NOT NULL,
        expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`;
      const { main, original, identity } = await pair(crypto.randomUUID());
      await credits.grant({ ownerId: main, amountUsd: 2 });
      await credits.debit({ ownerId: main, amountUsd: 0.59, route: "/example", requestId: "test-debit" });
      await credits.refund({ ownerId: main, amountUsd: 0.29, route: "/example", requestId: "test-refund" });
      const ticket = await review.start(session(main), "pg-session");
      await review.approve(ticket, identity);
      const shown = await review.finish(session(main), ticket, "pg-session");
      const [m, g] = await report(main);
      assert.deepEqual(m.slice(1, 5).map(Number), [shown.main.amountUsd, 2, 0.59, 0.29]);
      assert.equal(m[5], "MATCH"); assert.equal(shown.main.amountUsd, 1.7);
      assert.equal(Number(g[1]), shown.original.amountUsd); assert.equal(shown.original.amountUsd, 0); assert.equal(g[5], "MATCH");
      const current = await credits.summary(main), old = await credits.summary(original);
      assert.equal(current.balanceUsd, 1.7);
      assert.equal(current.events.length, 3);
      assert.ok(current.events.every(e => e.ownerId === main));
      assert.equal(current.events.reduce((sum, e) => sum + Math.round(e.amountUsd * 1e6), 0), 1700000);
      assert.deepEqual(old, { ownerId: original, balanceUsd: 0, events: [] });
      // An opening balance without a matching event is for operator review, never automatic repair.
      await kv.set("credit-balance:" + original, 0.000001);
      assert.equal((await report(main))[1][5], "REVIEW");
      const absent = await pair(crypto.randomUUID(), false);
      assert.deepEqual((await report(absent.main))[1], ["Original Google", "", "", "", "", "NOT_FOUND_OR_NOT_LINKED"]);
    } finally { delete process.env.DATABASE_URL; await database.end(); }
});
