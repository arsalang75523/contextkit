import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { SocialAuthService, safeDashboardReturnTo, verifyGoogleIdToken } from "./social-auth-service";
import { AccountService } from "./account-service";
import { ApiKeyService } from "./api-key-service";
import { AppKV } from "@/storage/app-kv";
import { dashboardSessionRoutes } from "@/routes/dashboard-session";
import type { AppBindings } from "@/types/bindings";

// These tests never connect to an operator's production database or provider.
Object.assign(process.env, { DATABASE_URL: "", NODE_ENV: "test", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", CONTEXTKIT_BASE_URL: "" });
const origin = "https://auth.example.com";
const originalCwd = process.cwd();
let testDirectory = "";
before(async () => {
  testDirectory = await mkdtemp(join(tmpdir(), "contextkit-social-auth-"));
  process.chdir(testDirectory);
});
after(async () => {
  process.chdir(originalCwd);
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
});
const env = { CONTEXTKIT_BASE_URL: origin, GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret" };
const wallet = privateKeyToAccount(`0x${"12".repeat(32)}`);
const other = privateKeyToAccount(`0x${"34".repeat(32)}`);
const app = new Hono<AppBindings>().basePath("/api").route("/", dashboardSessionRoutes);
const request = (path: string, init?: RequestInit) => app.request(origin + "/api/dashboard/" + path, init, env);
const post = (path: string, body: unknown, cookie = "", requestOrigin = origin) => request(path, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: requestOrigin, Cookie: cookie }, body: JSON.stringify(body)
});

test("provider readiness fails closed for Google credentials, origin, and non-atomic production storage", async () => {
  assert.deepEqual(new SocialAuthService({ CONTEXTKIT_BASE_URL: origin }).providers(origin), { google: false, wallet: true });
  assert.deepEqual(new SocialAuthService(env).providers(origin), { google: true, wallet: true });
  assert.deepEqual(new SocialAuthService(env).providers("https://evil.example"), { google: false, wallet: false });
  assert.equal((await request("auth/providers")).status, 200);
  Object.assign(process.env, { NODE_ENV: "production" });
  try { assert.deepEqual(new SocialAuthService(env).providers(origin), { google: false, wallet: false }); }
  finally { Object.assign(process.env, { NODE_ENV: "test" }); }
  await assert.rejects(new SocialAuthService({ CONTEXTKIT_BASE_URL: origin }).startGoogle(origin), /google_not_configured/);
});

test("returnTo permits only local dashboard and exact MCP authorization routes", () => {
  for (const value of ["https://evil.example", "//evil.example", "/\\evil.example", "/dashboard/../../evil", "/oauth/authorize/evil", "/api/dashboard/logout"]) {
    assert.equal(safeDashboardReturnTo(value, origin), "/dashboard");
  }
  assert.equal(safeDashboardReturnTo("/oauth/authorize?client_id=test", origin), "/oauth/authorize?client_id=test");
  assert.equal(safeDashboardReturnTo("/dashboard/settings?tab=keys", origin), "/dashboard/settings?tab=keys");
});

test("the HTTPS proxy can reach wallet login using the configured public Host", async () => {
  const providerUrl = "https://127.0.0.1:3038/api/dashboard/auth/providers";
  const host = new URL(origin).host;
  const headers = { Host: host };
  assert.deepEqual(await (await app.request(providerUrl, { headers }, env)).json(), { google: true, wallet: true });

  for (const [url, untrustedHeaders] of [
    [providerUrl, { Host: "wrong.example", "X-Forwarded-Host": host }],
    [providerUrl.replace("https:", "http:"), headers],
    [origin + "/api/dashboard/auth/providers", { Host: "wrong.example" }]
  ] as const) {
    assert.deepEqual(await (await app.request(url, { headers: untrustedHeaders }, env)).json(), { google: false, wallet: false });
  }

  const challengeUrl = providerUrl.replace("/providers", "/wallet/challenge");
  const challenge = await app.request(challengeUrl, {
    method: "POST",
    headers: { ...headers, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ address: wallet.address })
  }, env);
  assert.equal(challenge.status, 200);
  assert.match(challenge.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Strict/);
  const payload = await challenge.json() as { message: string };
  assert.equal(parseSiweMessage(payload.message).domain, host);
});

test("SIWE is domain/expiry/Base-bound, rejects wrong browser, wrong signer and replay including concurrent replay", async () => {
  const service = new SocialAuthService(env);
  const challenge = await service.walletChallenge(origin, wallet.address);
  const parsed = parseSiweMessage(challenge.message);
  assert.equal(parsed.chainId, 8453);
  assert.equal(parsed.domain, "auth.example.com");
  assert.equal(parsed.uri, origin);
  assert.ok(parsed.expirationTime && parsed.expirationTime.getTime() > Date.now());
  const signature = await wallet.signMessage({ message: challenge.message });
  await assert.rejects(service.verifyWallet(origin, challenge.challengeId, signature, "attacker"), /invalid_challenge/);
  await assert.rejects(service.verifyWallet("https://evil.example", challenge.challengeId, signature, challenge.browser), /invalid_auth_origin/);
  await assert.rejects(service.verifyWallet(origin, challenge.challengeId, await other.signMessage({ message: challenge.message }), challenge.browser), /invalid_wallet_signature/);
  const results = await Promise.allSettled([1, 2].map(() => service.verifyWallet(origin, challenge.challengeId, signature, challenge.browser)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(service.verifyWallet(origin, challenge.challengeId, signature, challenge.browser), /challenge_used/);
  const second = await service.walletChallenge(origin, wallet.address);
  const now = Date.now;
  Date.now = () => now() + 601000;
  try { await assert.rejects(service.verifyWallet(origin, second.challengeId, signature, second.browser), /invalid_challenge/); }
  finally { Date.now = now; }
});

test("wallet routes enforce Origin and HttpOnly cookie binding, create session, and reject replay", async () => {
  const rejected = await post("auth/wallet/challenge", { address: wallet.address }, "", "https://evil.example");
  assert.equal(rejected.status, 403);
  const noOrigin = await request("auth/wallet/challenge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address: wallet.address }) });
  assert.equal(noOrigin.status, 403);
  const response = await post("auth/wallet/challenge", { address: wallet.address });
  assert.equal(response.status, 200);
  const cookieHeader = response.headers.get("set-cookie") ?? "";
  assert.match(cookieHeader, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = cookieHeader.split(";")[0];
  const challenge = await response.json() as { challengeId: string; message: string };
  const signature = await wallet.signMessage({ message: challenge.message });
  assert.equal((await post("auth/wallet/verify", { challengeId: challenge.challengeId, signature })).status, 401);
  const verified = await post("auth/wallet/verify", { challengeId: challenge.challengeId, signature }, cookie);
  assert.equal(verified.status, 200);
  const sessionHeader = verified.headers.get("set-cookie") ?? "";
  const session = sessionHeader.match(/ck_session=[^; ,]+/)?.[0];
  assert.ok(session);
  const me = await request("me", { headers: { Cookie: session } });
  assert.equal((await me.json() as { authenticated: boolean }).authenticated, true);
  assert.equal((await post("auth/wallet/verify", { challengeId: challenge.challengeId, signature }, cookie)).status, 401);
});

test("Google flow uses state, PKCE and nonce; verifies signature and every identity claim before issuing session", async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  let claims: Record<string, unknown> = {};
  const sign = async (values: Record<string, unknown>, algorithm = "RS256") => {
    const body = [Buffer.from(JSON.stringify({ alg: algorithm, kid: "test-key" })).toString("base64url"), Buffer.from(JSON.stringify(values)).toString("base64url")].join(".");
    return body + "." + Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(body))).toString("base64url");
  };
  const originalFetch = globalThis.fetch;
  let verifier = "";
  globalThis.fetch = async (input, init) => {
    if (String(input) === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    assert.equal(String(input), "https://oauth2.googleapis.com/token");
    const params = new URLSearchParams(String(init?.body));
    verifier = params.get("code_verifier") ?? "";
    assert.equal(params.get("redirect_uri"), origin + "/api/dashboard/auth/google/callback");
    return Response.json({ id_token: await sign(claims) });
  };
  try {
    const response = await request("auth/google?returnTo=" + encodeURIComponent("/oauth/authorize?client_id=test"));
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("location")!);
    const state = url.searchParams.get("state")!;
    const nonce = url.searchParams.get("nonce")!;
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("scope"), "openid email profile");
    assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Lax/);
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const now = Math.floor(Date.now() / 1000);
    claims = { iss: "https://accounts.google.com", aud: "test-client", sub: "google-test-subject", exp: now + 600, iat: now, nonce, email: "test@gmail.com", email_verified: true };
    assert.equal((await request(`auth/google/callback?state=${state}&code=test`)).status, 401);
    assert.equal((await request(`auth/google/callback?state=${"x".repeat(43)}&code=test`, { headers: { Cookie: cookie } })).status, 401);
    const completed = await request(`auth/google/callback?state=${state}&code=test`, { headers: { Cookie: cookie } });
    assert.equal(completed.status, 302);
    assert.equal(completed.headers.get("location"), "/oauth/authorize?client_id=test");
    assert.match(completed.headers.get("set-cookie") ?? "", /ck_session=/);
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    assert.equal(digest, url.searchParams.get("code_challenge"));
    assert.equal((await request(`auth/google/callback?state=${state}&code=test`, { headers: { Cookie: cookie } })).status, 401);
    for (const override of [{ iss: "https://evil.example" }, { aud: "evil-client" }, { exp: now - 1 }, { nonce: "wrong" }, { email_verified: false }, { sub: "" }, { iat: now + 3600 }, { aud: ["test-client", "other"], azp: "other" }]) {
      await assert.rejects(verifyGoogleIdToken(await sign({ ...claims, ...override }), "test-client", nonce), /invalid_google_token/);
    }
    await assert.rejects(verifyGoogleIdToken(await sign(claims, "none"), "test-client", nonce), /invalid_google_token/);
    const token = await sign(claims);
    const parts = token.split(".");
    parts[1] = Buffer.from(JSON.stringify({ ...claims, sub: "attacker" })).toString("base64url");
    await assert.rejects(verifyGoogleIdToken(parts.join("."), "test-client", nonce), /invalid_google_token/);
  } finally { globalThis.fetch = originalFetch; }
});

test("API-key sessions cannot mint keys or inherit owner privilege and track source revocation, including legacy sessions", async () => {
  const accounts = new AccountService();
  const account = await accounts.socialLogin({ provider: "wallet", subject: other.address.toLowerCase() });
  const keys = new ApiKeyService();
  const key = await keys.create({ name: "restricted", environment: "test", scopes: ["analytics:read"] }, account.id);
  const login = await post("session", { apiKey: key.key });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const id = cookie.slice("ck_session=".length);
  assert.equal((await accounts.getSession(id))?.accountId, undefined);
  const mint = await post("create-key", { name: "escalated", environment: "live", scopes: ["context:write"] }, cookie);
  assert.equal(mint.status, 401);
  await new AppKV().set(`dashboard-session:${id}`, { accountId: account.id, apiKeyId: key.record.id, createdAt: new Date().toISOString() });
  assert.equal((await accounts.getSession(id))?.accountId, undefined);
  await keys.revoke(key.record.id);
  assert.equal(await accounts.getSession(id), null);
  const me = await request("me", { headers: { Cookie: cookie } });
  assert.equal((await me.json() as { authenticated: boolean }).authenticated, false);
});

test("social signup is stable by provider subject, never merges by email, and session revocation remains effective", async () => {
  const accounts = new AccountService();
  const email = "separate-identities@example.com";
  const passwordAccount = await accounts.signup({ email, password: "test-password-12345", name: "Password user" });
  const google = await accounts.socialLogin({ provider: "google", subject: "stable-subject", email, name: "Google user" });
  const repeated = await accounts.socialLogin({ provider: "google", subject: "stable-subject", email: "changed@example.com" });
  assert.equal(google.id, repeated.id);
  assert.notEqual(google.id, passwordAccount.id);
  assert.ok(google.emailVerifiedAt);
  const session = await accounts.createSession(google.id);
  assert.equal((await accounts.getSession(session))?.accountId, google.id);
  await accounts.revokeSession(session);
  assert.equal((await accounts.getSession(session))?.accountId, undefined);
  assert.equal(await accounts.login(email, "!social-only"), null);
});
