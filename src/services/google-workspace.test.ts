import test, { after, before, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { AccountService, type AccountRecord } from "./account-service";
import { GoogleProofRequired } from "./google-workspace";
import { AppKV } from "@/storage/app-kv";

const cwd = process.cwd();
let scratch: string;
before(async () => {
  Object.assign(process.env, { DATABASE_URL: "", NODE_ENV: "test", RESEND_API_KEY: "", CONTEXTKIT_EMAIL_FROM: "" });
  scratch = await mkdtemp(join(tmpdir(), "ck-google-workspaces-"));
  process.chdir(scratch);
});
after(async () => { process.chdir(cwd); await rm(scratch, { recursive: true, force: true }); });
const accounts = new AccountService();
const kv = new AppKV();
const workspaces = accounts.googleWorkspaces();
const password = "Example-workspace-password";

async function emailOwner(email: string, verified = true) {
  const { id } = await accounts.signup({ email, password, name: "Original seller" });
  if (verified) {
    const record = await kv.get<AccountRecord>("account:" + id);
    await kv.set("account:" + id, { ...record!, emailVerifiedAt: new Date().toISOString() });
  }
  return id;
}

async function proof(pending: Promise<unknown>) {
  try { await pending; } catch (error) {
    if (error instanceof GoogleProofRequired) return { ticket: error.ticket, ...await workspaces.describe(error.ticket) };
    throw error;
  }
  assert.fail("Expected an explicit confirmation, not a login");
}

test("linking a legacy Google + password pair keeps the seller owner, old sessions, and original workspace", async () => {
  const identity = { subject: "legacy-pair", email: "seller@example.test" };
  const id = await emailOwner(identity.email);
  const google = await accounts.socialLogin({ provider: "google", ...identity }, "signup");
  const session = await accounts.createSession(google.id);
  assert.equal(await workspaces.methods(google), "separate");
  const sale = { id: "example-sale", sellerId: id, status: "pending" };
  await kv.set("seller-sale:" + id + ":example-sale", sale);
  const link = await proof(workspaces.resolve(identity, "login"));
  assert.equal(link.kind, "password");
  assert.equal(link.original, true);
  const confirmed = await Promise.allSettled([1, 2].map(() => workspaces.confirm(link.ticket, link.id, password)));
  assert.equal(confirmed.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await workspaces.resolve(identity, "login")).id, id);
  assert.equal((await accounts.login(identity.email, password))?.id, id);
  assert.equal((await accounts.getSession(session))?.accountId, google.id);
  assert.equal(await workspaces.methods(google), "original-linked");
  assert.equal((await workspaces.resolve(identity, "login", { workspace: "original" })).id, google.id);
  assert.deepEqual(await kv.getMany("seller-sale:" + id + ":"), [sale]);
  assert.deepEqual(await kv.getMany("seller-sale:" + google.id + ":"), []);
  await assert.rejects(workspaces.resolve({ ...identity, subject: "different" }, "login"), /google_workspace_conflict/);
});

test("an email-first workspace links without creating another account, and requires fresh valid proof", async () => {
  const identity = { subject: "email-first", email: "email-first@example.test" };
  const id = await emailOwner(identity.email);
  const link = await proof(workspaces.resolve(identity, "login"));
  assert.equal(link.original, false);
  await assert.rejects(workspaces.confirm(link.ticket, "stale-tab", password), /expired/);
  await assert.rejects(workspaces.confirm(link.ticket, link.id, "incorrect"), /invalid/);
  for (let i = 1; i < 5; i++) await assert.rejects(workspaces.confirm(link.ticket, link.id, "incorrect"), /invalid/);
  await assert.rejects(workspaces.confirm(link.ticket, link.id, password), /expired/);
  const retry = await proof(workspaces.resolve(identity, "login"));
  assert.equal((await workspaces.confirm(retry.ticket, retry.id, password)).ownerId, id);
  assert.equal((await workspaces.resolve(identity, "login")).id, id);
  await assert.rejects(workspaces.resolve(identity, "login", { workspace: "original" }), /social_account_not_found/);
  await assert.rejects(workspaces.resolve(identity, "signup"), /social_account_exists/);
});

test("an unverified local workspace cannot be claimed by a matching Google email", async () => {
  const email = "unverified@example.test";
  await emailOwner(email, false);
  await assert.rejects(workspaces.resolve({ subject: "unverified", email }, "login"), /verify_password_account/);
});

test("profile linking is scoped to its signed-in owner, and changing the password invalidates outstanding proof", async () => {
  const identity = { subject: "changed-credential", email: "changed-password@example.test" };
  const id = await emailOwner(identity.email);
  await assert.rejects(workspaces.resolve(identity, "login", { workspace: "connect", expectedOwner: "another-account" }), /conflict/);
  const link = await proof(workspaces.resolve(identity, "login", { workspace: "connect", expectedOwner: id }));
  const record = await kv.get<AccountRecord>("account:" + id);
  await kv.set("account:" + id, { ...record!, sessionVersion: record!.sessionVersion + 1 });
  await assert.rejects(workspaces.confirm(link.ticket, link.id, password), /expired/);
});

test("deployments without mail retain Google-only signup but cannot enable password recovery", async () => {
  const identity = { subject: "no-mail", email: "no-mail@example.test" };
  const owner = await workspaces.resolve(identity, "signup");
  assert.equal((await workspaces.resolve(identity, "login")).id, owner.id);
  assert.equal(await kv.get("account-email:" + identity.email), null);
  await assert.rejects(workspaces.resolve(identity, "login", { workspace: "connect", expectedOwner: owner.id }), /confirmation_unavailable/);
  assert.equal(await kv.get("account-email:" + identity.email), null);
});

test("Google-first enrollment and password setup use the same owner and require inbox proof", async (t: TestContext) => {
  const identity = { subject: "google-first", email: "google-first@example.test" };
  const sender = new AccountService({ RESEND_API_KEY: "test-only", CONTEXTKIT_EMAIL_FROM: "test@example.test" });
  const google = sender.googleWorkspaces();
  let code = "";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.resend.com/emails");
    const message = JSON.parse(String(init.body));
    assert.equal(message.to, identity.email);
    code = message.html.match(/code is (\d{6})\./)[1];
    return Response.json({ id: "fake-delivery" });
  });
  const link = await proof(google.resolve(identity, "signup"));
  assert.equal(link.kind, "mailbox");
  assert.equal(await kv.get("account-email:" + identity.email), null);
  await assert.rejects(google.confirm(link.ticket, link.id, "not-a-code"), /invalid/);
  const { ownerId } = await google.confirm(link.ticket, link.id, code);
  assert.equal((await google.resolve(identity, "login")).id, ownerId);
  await assert.rejects(sender.signup({ email: identity.email, password, name: "Duplicate" }), /account_exists/);
  await sender.createPasswordReset(identity.email);
  const token = await sender.verifyPasswordResetCode(identity.email, code);
  assert.ok(token);
  assert.equal(await sender.resetPassword(token, password), true);
  assert.equal((await sender.login(identity.email, password))?.id, ownerId);
  assert.equal((await google.resolve(identity, "login")).id, ownerId);
});

test("Postgres serializes competing Google subjects for one password owner", { skip: !process.env.GOOGLE_WORKSPACE_TEST_DATABASE_URL }, async () => {
  const url = new URL(process.env.GOOGLE_WORKSPACE_TEST_DATABASE_URL!);
  const localSocket = !url.hostname && process.env.PGHOST?.startsWith("/");
  assert.ok((localSocket || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) && url.pathname === "/ck_workspace_test",
    "Requires a disposable local ck_workspace_test database");
  process.env.DATABASE_URL = url.toString();
  const sql = postgres(url.toString(), { max: 1 });
  try {
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    const tag = crypto.randomUUID(), email = tag + "@example.test";
    const owner = await emailOwner(email);
    const subjects = [tag + "-1", tag + "-2"].map(subject => ({ subject, email }));
    const proofs = await Promise.all(subjects.map(identity => proof(workspaces.resolve(identity, "login"))));
    const result = await Promise.allSettled(proofs.map(link => workspaces.confirm(link.ticket, link.id, password)));
    const winners = result.filter(r => r.status === "fulfilled");
    assert.equal(winners.length, 1);
    assert.equal(winners[0].value.ownerId, owner);
    const loser = result.findIndex(r => r.status === "rejected");
    assert.equal((await workspaces.resolve(subjects[1-loser], "login")).id, owner);
    await assert.rejects(workspaces.resolve(subjects[loser], "login"), /google_workspace_conflict/);
  } finally {
    delete process.env.DATABASE_URL;
    await sql.end();
  }
});
