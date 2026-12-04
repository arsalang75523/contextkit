import assert from "node:assert/strict";
import test from "node:test";
import { accountIdentity, dashboardPrincipal, matchingBrowserKey, parseDashboardSession } from "./dashboard-identity";

test("the profile uses persisted name, company, and verified email", () => {
  const session = parseDashboardSession({ authenticated: true, account: {
    name: "  Taylor Morgan  ", company: "Northstar Lab", email: "taylor@example.com",
    authProvider: "google", emailVerifiedAt: "2026-09-12T12:00:00Z"
  } });
  assert.equal(session.status, "account");
  if (session.status !== "account") return;
  const identity = accountIdentity(session.account);
  assert.equal(identity.label, "Taylor Morgan");
  assert.equal(identity.email, "taylor@example.com");
  assert.equal(identity.company, "Northstar Lab");
  assert.equal(identity.method, "Google");
  assert.ok(identity.verified);
});

test("wallet identities omit placeholder email and API-key sessions are not accounts", () => {
  const address = "0x1234567890abcdef1234567890abcdef12345678";
  const session = parseDashboardSession({ authenticated: true, account: {
    email: "placeholder@contextkit.local", walletAddress: address,
    name: `Wallet ${address.slice(0, 8)}`, authProvider: "wallet"
  } });
  assert.equal(session.status, "account");
  if (session.status !== "account") return;
  const identity = accountIdentity(session.account);
  assert.equal(identity.label, "Wallet account");
  assert.equal(identity.email, undefined);
  assert.equal(identity.walletAddress, address);
  assert.deepEqual(parseDashboardSession({ authenticated: true, mode: "api-key", account: { id: "key_fixture", email: "api-key@contextkit.local" } }), { status: "api-key", id: "key_fixture" });
});

test("saved keys are scoped to their account or API-key session", () => {
  const principal = dashboardPrincipal({ status: "api-key", id: "key_fixture" });
  const stored = JSON.stringify({ principal, key: "local-fixture-key" });
  assert.equal(matchingBrowserKey(stored, principal), "local-fixture-key");
  assert.equal(matchingBrowserKey(stored, "account:key_fixture"), "");
  assert.equal(matchingBrowserKey(stored, "api-key:other"), "");
  assert.equal(matchingBrowserKey("legacy-unscoped-key", principal), "");
});
