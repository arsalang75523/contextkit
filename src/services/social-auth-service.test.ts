import test, { before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import postgres from "postgres";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { SocialAuthService, verifyGoogleIdToken } from "./social-auth-service";
import { AccountService } from "./account-service";
import { ApiKeyService } from "./api-key-service";
import { CreditService } from "./credit-service";
import { AppKV } from "@/storage/app-kv";
import { dashboardSessionRoutes } from "@/routes/dashboard-session";
import { marketplaceRoutes } from "@/routes/marketplace";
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
const env = { CONTEXTKIT_BASE_URL: origin, GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret",
  RESEND_API_KEY: "", CONTEXTKIT_EMAIL_FROM: "" };
const wallet = privateKeyToAccount(`0x${"12".repeat(32)}`);
const other = privateKeyToAccount(`0x${"34".repeat(32)}`);
const app = new Hono<AppBindings>().basePath("/api").route("/", dashboardSessionRoutes).route("/", marketplaceRoutes);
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
  const challenge = await service.walletChallenge(origin, wallet.address, undefined, "signup");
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
  assert.deepEqual(Object.keys(await verified.json() as object).sort(), ["account", "ok", "returnTo"]);
  const sessionHeader = verified.headers.get("set-cookie") ?? "";
  const session = sessionHeader.match(/ck_session=[^; ,]+/)?.[0];
  assert.ok(session);
  const me = await request("me", { headers: { Cookie: session } });
  assert.equal((await me.json() as { authenticated: boolean }).authenticated, true);
  assert.equal((await post("auth/wallet/verify", { challengeId: challenge.challengeId, signature }, cookie)).status, 401);
});

test("wallet intent is bound to verified SIWE; login never creates, signup returns the profile destination", async () => {
  const signer = privateKeyToAccount(`0x${"56".repeat(32)}`);
  const accounts = new AccountService();
  const original = await accounts.socialLogin({ provider: "wallet", subject: wallet.address.toLowerCase() }, "login");
  const originalSession = await accounts.createSession(original.id);
  const previousCookie = `ck_session=${originalSession}`;
  const start = async (intent?: "login" | "signup", returnTo?: string) => {
    const response = await post("auth/wallet/challenge", { address: signer.address, intent, returnTo });
    assert.equal(response.status, 200);
    const { challengeId, message } = await response.json() as { challengeId: string; message: string };
    return { challengeId, message, cookie: `${response.headers.get("set-cookie")!.split(";")[0]}; ${previousCookie}` };
  };
  assert.equal((await post("auth/wallet/challenge", { address: signer.address, intent: "register" })).status, 400);
  const login = await start();
  assert.match(login.message, /Sign in to ContextKit/);
  const body = { challengeId: login.challengeId, signature: await signer.signMessage({ message: login.message }) };
  assert.equal((await post("auth/wallet/verify", { ...body, intent: "signup" }, login.cookie)).status, 400);
  const badSignature = await post("auth/wallet/verify", { ...body, signature: await other.signMessage({ message: login.message }) }, login.cookie);
  assert.equal((await badSignature.json() as { error: { code: string } }).error.code, "invalid_wallet_signature");
  const missing = await post("auth/wallet/verify?intent=signup", body, login.cookie);
  assert.equal(missing.status, 401);
  assert.equal((await missing.json() as { error: { code: string } }).error.code, "social_account_not_found");
  assert.equal(missing.headers.get("set-cookie"), null);
  assert.equal((await accounts.getSession(originalSession))?.accountId, original.id);
  const repeated = await start("login");
  const stillMissing = await post("auth/wallet/verify", {
    challengeId: repeated.challengeId, signature: await signer.signMessage({ message: repeated.message })
  }, repeated.cookie);
  assert.equal((await stillMissing.json() as { error: { code: string } }).error.code, "social_account_not_found");

  const complete = async (intent: "login" | "signup", returnTo?: string) => {
    const challenge = await start(intent, returnTo);
    assert.match(challenge.message, intent === "signup" ? /Create a ContextKit account/ : /Sign in to ContextKit/);
    return post("auth/wallet/verify", {
      challengeId: challenge.challengeId, signature: await signer.signMessage({ message: challenge.message })
    }, challenge.cookie);
  };
  const authenticate = async (intent: "login" | "signup", returnTo?: string) => {
    const response = await complete(intent, returnTo);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie") ?? "", /ck_session=.+HttpOnly; Secure; SameSite=Strict/);
    return response.json() as Promise<{ account: { id: string; authProvider: string; walletAddress: string }; returnTo: string }>;
  };
  const signedUp = await authenticate("signup", "//untrusted.example");
  assert.equal(signedUp.returnTo, "/dashboard/profile");
  assert.equal(signedUp.account.authProvider, "wallet");
  assert.equal(signedUp.account.walletAddress, signer.address.toLowerCase());
  const duplicate = await complete("signup");
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json() as { error: { code: string } }).error.code, "social_account_exists");
  assert.doesNotMatch(duplicate.headers.get("set-cookie") ?? "", /ck_session=/);
  const mcp = "/oauth/authorize?client_id=test";
  const loggedIn = await authenticate("login", mcp);
  assert.equal(loggedIn.returnTo, mcp);
  assert.equal(loggedIn.account.id, signedUp.account.id);
  const replay = await post("auth/wallet/verify", body, login.cookie);
  assert.equal((await replay.json() as { error: { code: string } }).error.code, "challenge_used");
  assert.equal((await accounts.getSession(originalSession))?.accountId, undefined);
});

test("wallet validation returns a stable error and replacement failure does not revoke the active session", async (t) => {
  const accounts = new AccountService();
  const account = await accounts.socialLogin({ provider: "wallet", subject: wallet.address.toLowerCase() }, "login");
  const priorSession = await accounts.createSession(account.id);
  const malformed = await request("auth/wallet/challenge", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{"
  });
  for (const response of [malformed, await post("auth/wallet/challenge", { address: wallet.address, intent: "unexpected" })]) {
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { error: { code: string } }).error.code, "invalid_auth_input");
  }
  const init = await post("auth/wallet/challenge", { address: wallet.address, intent: "login" });
  const { challengeId, message } = await init.json() as { challengeId: string; message: string };
  const authCookie = init.headers.get("set-cookie")!.split(";")[0];
  t.mock.method(AccountService.prototype, "createSession", async () => { throw new Error("session storage unavailable"); });
  const verification = await post("auth/wallet/verify", {
    challengeId, signature: await wallet.signMessage({ message })
  }, `${authCookie}; ck_session=${priorSession}`);
  assert.equal(verification.status, 503);
  assert.doesNotMatch(verification.headers.get("set-cookie") ?? "", /ck_session=/);
  assert.equal((await accounts.getSession(priorSession))?.accountId, account.id);
});

async function mockGoogle(t: TestContext) {
  env.RESEND_API_KEY = "mock-delivery";
  env.CONTEXTKIT_EMAIL_FROM = "test@example.test";
  t.after(() => { env.RESEND_API_KEY = ""; env.CONTEXTKIT_EMAIL_FROM = ""; });
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  let claims: Record<string, unknown> = {};
  const sign = async (values: Record<string, unknown>, algorithm = "RS256") => {
    const body = [Buffer.from(JSON.stringify({ alg: algorithm, kid: "test-key" })).toString("base64url"), Buffer.from(JSON.stringify(values)).toString("base64url")].join(".");
    return body + "." + Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(body))).toString("base64url");
  };
  let verifier = "";
  let mailboxCode = "";
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "https://api.resend.com/emails") {
      mailboxCode = JSON.parse(String(init?.body)).html.match(/code is (\d{6})\./)[1];
      return Response.json({ id: "mock-message" });
    }
    if (String(input) === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    assert.equal(String(input), "https://oauth2.googleapis.com/token");
    const params = new URLSearchParams(String(init?.body));
    verifier = params.get("code_verifier") ?? "";
    assert.equal(params.get("redirect_uri"), origin + "/api/dashboard/auth/google/callback");
    if (params.get("code") === "bad-exchange") return new Response(null, { status: 502 });
    if (params.get("code") === "unavailable") throw new Error("unexpected failure");
    return Response.json({ id_token: await sign(claims) });
  });
  return { sign, get verifier() { return verifier; }, get code() { return mailboxCode; }, setClaims: (values: Record<string, unknown>) => { claims = values; } };
}

async function confirmEnrollment(response: Response, answer: string, kind: string, existingSession = "") {
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/dashboard/login?confirmGoogle=1");
  const cookies = response.headers.get("set-cookie") ?? "";
  assert.doesNotMatch(cookies, /ck_session=/);
  const ticket = cookies.match(/ck_google_workspace=[A-Za-z0-9_-]{43}/)?.[0];
  assert.ok(ticket);
  const endpoint = "auth/google/confirmation";
  const details = await request(endpoint, { headers: { Cookie: ticket } });
  assert.equal(details.headers.get("cache-control"), "no-store");
  const info = await details.json() as { id: string; kind: string };
  assert.equal(info.kind, kind);
  assert.deepEqual(Object.keys(info).sort(), ["email", "id", "kind", "original"]);
  assert.equal((await post(endpoint, { id: info.id, answer }, ticket, "https://elsewhere.example")).status, 403);
  assert.equal((await post(endpoint, { id: info.id, answer }, existingSession)).status, 401);
  const result = await post(endpoint, { id: info.id, answer }, [ticket, existingSession].filter(Boolean).join("; "));
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.headers.get("set-cookie") ?? "", /ck_session=/);
  assert.equal((await request(endpoint, { headers: { Cookie: ticket } })).status, 401);
  return result.json() as Promise<{ ok: boolean; returnTo: string }>;
}

test("Google flow uses state, PKCE and nonce; verifies signature and every identity claim before issuing session", async (t) => {
  const google = await mockGoogle(t);
  const response = await request("auth/google?intent=signup&returnTo=" + encodeURIComponent("/oauth/authorize?client_id=test"));
  assert.equal(response.status, 302);
  const url = new URL(response.headers.get("location")!);
  const state = url.searchParams.get("state")!;
  const nonce = url.searchParams.get("nonce")!;
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("prompt"), "select_account consent");
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly; Secure; SameSite=Lax/);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  assert.ok(cookie.startsWith(`ck_google_auth_${state}=`));
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://accounts.google.com", aud: "test-client", sub: "google-test-subject", exp: now + 600, iat: now, nonce, email: "test@gmail.com", email_verified: true };
  google.setClaims(claims);
  assert.equal((await request(`auth/google/callback?state=${state}&code=test`)).status, 401);
  assert.equal((await request(`auth/google/callback?state=${"x".repeat(43)}&code=test`, { headers: { Cookie: cookie } })).status, 401);
  const completed = await request(`auth/google/callback?state=${state}&code=test`, { headers: { Cookie: cookie } });
  assert.deepEqual(await confirmEnrollment(completed, google.code, "mailbox"), { ok: true, returnTo: "/oauth/authorize?client_id=test" });
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(google.verifier))).toString("base64url");
  assert.equal(digest, url.searchParams.get("code_challenge"));
  const replay = await request(`auth/google/callback?state=${state}&code=test`, { headers: { Cookie: cookie } });
  assert.equal(replay.status, 302);
  assert.match(replay.headers.get("location") ?? "", /authError=invalid_challenge/);
  for (const override of [{ iss: "https://evil.example" }, { aud: "evil-client" }, { exp: now - 1 }, { nonce: "wrong" }, { email_verified: false }, { sub: "" }, { iat: now + 3600 }, { aud: ["test-client", "other"], azp: "other" }]) {
    await assert.rejects(verifyGoogleIdToken(await google.sign({ ...claims, ...override }), "test-client", nonce), /invalid_google_token/);
  }
  await assert.rejects(verifyGoogleIdToken(await google.sign(claims, "none"), "test-client", nonce), /invalid_google_token/);
  const token = await google.sign(claims);
  const parts = token.split(".");
  parts[1] = Buffer.from(JSON.stringify({ ...claims, sub: "attacker" })).toString("base64url");
  await assert.rejects(verifyGoogleIdToken(parts.join("."), "test-client", nonce), /invalid_google_token/);
  const denied = await request("auth/google/callback?error=access_denied");
  assert.equal(denied.status, 401);
  assert.equal((await denied.json() as { error: { code: string } }).error.code, "google_authorization_denied");
});

test("explicit Google intent controls account creation and same-origin callback redirects", async (t) => {
  const google = await mockGoogle(t);
  const accounts = new AccountService();
  const email = "shared-google@example.com";
  const passwordAccount = await accounts.signup({ email: "unverified-local@example.com", password: "test-password-12345", name: "Password user" });
  const now = Math.floor(Date.now() / 1000);
  const start = async (intent?: "login" | "signup", returnTo?: string, overrides?: Record<string, unknown>) => {
    const params = new URLSearchParams();
    if (intent) params.set("intent", intent);
    if (returnTo) params.set("returnTo", returnTo);
    const response = await request(`auth/google?${params}`);
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("location")!);
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.has("intent"), false);
    assert.equal(url.searchParams.get("prompt"), intent === "signup" ? "select_account consent" : "select_account");
    google.setClaims({ iss: "accounts.google.com", aud: "test-client", sub: "explicit-google-subject", exp: now + 600,
      iat: now, nonce: url.searchParams.get("nonce"), email, email_verified: true, ...overrides });
    return { state: url.searchParams.get("state")!, cookie: response.headers.get("set-cookie")!.split(";")[0] };
  };
  const finish = (challenge: { state: string; cookie: string }, params = "code=test") =>
    request(`auth/google/callback?state=${challenge.state}&${params}`, { headers: { Cookie: challenge.cookie } });
  const assertError = (res: Response, page: "login" | "signup", code: string, returnTo?: string) => {
    assert.equal(res.status, 302);
    const params = new URLSearchParams();
    if (returnTo) params.set("returnTo", returnTo);
    params.set("authError", code);
    assert.equal(res.headers.get("location"), `/dashboard/${page}?${params}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.match(res.headers.get("set-cookie") ?? "", /ck_google_auth_[A-Za-z0-9_-]{43}=;.+Max-Age=0/);
    assert.doesNotMatch(res.headers.get("set-cookie") ?? "", /ck_session=/);
  };
  const assertAccount = async (response: Response, destination: string) => {
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), destination);
    const session = response.headers.get("set-cookie")?.match(/ck_session=[^; ,]+/)?.[0];
    assert.ok(session);
    const { account } = await (await request("me", { headers: { Cookie: session } })).json() as {
      account: { id: string; authProvider: string; email: string };
    };
    return account;
  };

  const invalidIntent = await request("auth/google?intent=register");
  assert.equal(invalidIntent.status, 400);
  const login = await start("login", "https://evil.example/");
  const parallel = await request("auth/google?intent=login");
  const parallelCookie = parallel.headers.get("set-cookie")!.split(";")[0];
  assert.notEqual(parallelCookie.split("=")[0], login.cookie.split("=")[0]);
  const unbound = await finish({ state: login.state, cookie: "" }, "error=access_denied&intent=signup");
  assert.equal(unbound.status, 401);
  assert.equal(unbound.headers.get("location"), null);
  const differentAttempt = await finish({ state: login.state, cookie: parallelCookie });
  assert.equal(differentAttempt.status, 401);
  assert.equal(differentAttempt.headers.get("set-cookie"), null);
  assertError(await finish(login, "code=test&intent=signup&returnTo=https://evil.example"), "login", "social_account_not_found");
  assertError(await finish(login), "login", "invalid_challenge");
  assertError(await finish(await start("login")), "login", "social_account_not_found");
  assertError(await finish(await start()), "login", "social_account_not_found");

  const mcp = "/oauth/authorize?client_id=test&state=client-state";
  assertError(await finish(await start("signup", mcp), "error=unknown&error_description=untrusted"), "signup", "google_authorization_denied", mcp);
  assertError(await finish(await start("signup"), "code="), "signup", "invalid_challenge");
  assertError(await finish(await start("signup"), "code=bad-exchange"), "signup", "google_exchange_failed");
  assertError(await finish(await start("signup", undefined, { email_verified: false })), "signup", "google_exchange_failed");
  assertError(await finish(await start("signup"), "code=unavailable"), "signup", "auth_unavailable");

  assertError(await finish(await start("signup", undefined, { email: passwordAccount.email })), "signup", "google_verify_password_account");
  const enrollment = await finish(await start("signup", "//evil.example"));
  assert.equal((await confirmEnrollment(enrollment, google.code, "mailbox")).returnTo, "/dashboard/profile");
  const created = await assertAccount(await finish(await start("login", "/dashboard/profile")), "/dashboard/profile");
  assert.deepEqual({ provider: created.authProvider, email: created.email }, { provider: "google", email });
  assert.notEqual(created.id, passwordAccount.id);
  assertError(await finish(await start("signup", mcp)), "signup", "social_account_exists", mcp);
  assert.equal((await assertAccount(await finish(await start("login", mcp)), mcp)).id, created.id);
  assert.equal((await assertAccount(await finish(await start("login", "/playground")), "/playground")).id, created.id);
  assert.equal((await assertAccount(await finish(await start("login")), "/dashboard")).id, created.id);
  assert.equal((await assertAccount(await finish(await start()), "/dashboard")).id, created.id);
});

test("signup with a Gmail address through the email form does not open a session before verification", async () => {
  const input = { email: "contextkit-email-test@gmail.com", name: "Email only", password: "testing-email-password-42" };
  const signup = await post("signup", input);
  assert.equal(signup.status, 201);
  assert.equal((await signup.json() as { emailVerificationRequired: boolean }).emailVerificationRequired, true);
  assert.equal(signup.headers.get("set-cookie"), null);
  const login = await post("login", { email: input.email, password: input.password });
  assert.equal(login.status, 403);
  assert.equal((await login.json() as { error: { code: string } }).error.code, "email_not_verified");
  assert.equal(login.headers.get("set-cookie"), null);
});

test("both sign-in methods open the seller's recorded pending purchase without changing settlement or existing sessions", async (t) => {
  const google = await mockGoogle(t);
  const accounts = new AccountService(env);
  const email = "same-seller@example.test", password = "Example-seller-password";
  const owner = await accounts.signup({ email, password, name: "Seller" });
  await accounts.verifyEmail({ email, code: google.code });
  const legacy = await accounts.socialLogin({ provider: "google", subject: "old-google-owner", email }, "signup");
  const oldSession = await accounts.createSession(legacy.id);
  const oldCookie = "ck_session=" + oldSession;
  const kv = new AppKV(), skill = "exp_test_listing";
  await kv.set("experience:" + skill, { id: skill, ownerId: owner.id, title: "Example listing",
    kind: "verified-skill", visibility: "public", sales: 1, earnedUsd: 0, updatedAt: new Date().toISOString() });
  await kv.set("experience-owner:" + owner.id + ":" + skill, { id: skill });
  const sale = { id: "buy_example", experienceId: skill, sellerId: owner.id, bankrPayer: "example-payer", amountUsd: 0.99,
    sellerAmountUsd: 0.8, createdAt: new Date().toISOString() };
  const saleKey = "seller-sale:" + owner.id + ":" + sale.id;
  await kv.set(saleKey, sale);
  const totals = async (cookie: string) => {
    const response = await request("skills", { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    const { totals: value } = await response.json() as { totals: Record<string, number> };
    return [value.purchases, value.pendingSales, value.sales, value.revenueUsd];
  };
  const start = async (workspace?: "connect" | "original") => {
    const headers = { Cookie: oldCookie, "cf-connecting-ip": "test-seller" };
    const res = await request("auth/google" + (workspace ? "?workspace=" + workspace : ""), { headers });
    const target = new URL(res.headers.get("location")!);
    const now = Math.floor(Date.now() / 1000);
    google.setClaims({ iss: "accounts.google.com", aud: "test-client", sub: "old-google-owner", exp: now + 600, iat: now,
      nonce: target.searchParams.get("nonce"), email, email_verified: true });
    return request("auth/google/callback?code=test&state=" + target.searchParams.get("state"), {
      headers: { ...headers, Cookie: res.headers.get("set-cookie")!.split(";")[0] }
    });
  };
  assert.deepEqual(await totals(oldCookie), [0, 0, 0, 0]);
  await confirmEnrollment(await start("connect"), password, "password", oldCookie);
  assert.equal((await accounts.getSession(oldSession))?.accountId, legacy.id);
  const fresh = await start();
  const googleCookie = fresh.headers.get("set-cookie")?.match(/ck_session=[^; ,]+/)?.[0];
  assert.ok(googleCookie);
  const byPassword = await post("login", { email, password });
  const emailCookie = byPassword.headers.get("set-cookie")!.split(";")[0];
  for (const cookie of [googleCookie, emailCookie]) {
    const me = await (await request("me", { headers: { Cookie: cookie } })).json() as { account: { id: string }; signInOptions: string };
    assert.equal(me.account.id, owner.id);
    assert.equal(me.signInOptions, "both-with-original");
    assert.deepEqual(await totals(cookie), [1, 1, 0, 0]);
  }
  const original = await start("original");
  assert.deepEqual(await totals(original.headers.get("set-cookie")!.match(/ck_session=[^; ,]+/)![0]), [0, 0, 0, 0]);
  assert.deepEqual(await kv.get(saleKey), sale);

  await t.test("OAuth balance review returns to Credits without replacing the active dashboard or its seller data", async () => {
    const credit = new CreditService();
    await credit.grant({ ownerId: owner.id, amountUsd: 1.7 });
    await credit.grant({ ownerId: legacy.id, amountUsd: 2 });
    const balances = async () => [await credit.summary(owner.id), await credit.summary(legacy.id)];
    const before = await balances();
    for (const [active, outcome] of [[emailCookie, "ready"], [oldCookie, "ready"], [emailCookie, "cancelled"],
      [emailCookie, "unavailable"]] as const) {
      const existingTotals = await totals(active);
      const begun = await post("credits/linked-review/start", {}, active);
      assert.equal(begun.status, 200);
      const url = new URL((await begun.json() as { authorizationUrl: string }).authorizationUrl);
      const cookies = begun.headers.get("set-cookie")!;
      const browser = cookies.match(/ck_google_auth_[^=]+=[A-Za-z0-9_-]{43}/)![0];
      const review = cookies.match(/ck_credit_review=[A-Za-z0-9_-]{43}/)![0];
      const now = Math.floor(Date.now() / 1000);
      google.setClaims({ iss: "accounts.google.com", aud: "test-client", email, email_verified: true,
        sub: outcome === "unavailable" ? "different-account" : "old-google-owner", iat: now, exp: now + 600, nonce: url.searchParams.get("nonce") });
      // An email/password session is Strict: only the OAuth browser cookie needs to return from Google.
      const callback = await request("auth/google/callback?state=" + url.searchParams.get("state") +
        (outcome === "cancelled" ? "&error=access_denied" : "&code=test"), { headers: { Cookie: browser, "cf-connecting-ip": "review-test" } });
      assert.equal(callback.status, 200);
      assert.doesNotMatch(callback.headers.get("set-cookie") ?? "", /ck_session=/);
      assert.match(await callback.text(), new RegExp("url=/dashboard/credits[?]review=" + outcome));
      const read = () => post("credits/linked-review/finish", {}, active + "; " + review);
      const result = await read();
      if (outcome === "ready") {
        assert.equal(result.status, 200);
        const saved = await result.json() as { main: { amountUsd: number }; original: { amountUsd: number }; combinedUsd: number };
        assert.deepEqual([saved.main.amountUsd, saved.original.amountUsd, saved.combinedUsd], [1.7, 2, 3.7]);
        assert.deepEqual(await (await read()).json(), saved);
      } else assert.equal(result.status, 409);
      assert.deepEqual(await totals(active), existingTotals);
    }
    assert.deepEqual(await balances(), before);
    const stale = await request("auth/google?workspace=original&returnTo=" + encodeURIComponent("/dashboard/credits?review=linked"), { headers: { Cookie: emailCookie } });
    assert.equal(stale.headers.get("location"), "/dashboard/credits?review=unavailable");
    assert.doesNotMatch(stale.headers.get("set-cookie") ?? "", /ck_session=/);
    const expired = await request("auth/google/callback?state=cr." + "A".repeat(43), { headers: { "cf-connecting-ip": "review-test" } });
    assert.equal(expired.status, 200);
    assert.match(await expired.text(), /url=\/dashboard\/credits\?review=unavailable/);
    assert.doesNotMatch(expired.headers.get("set-cookie") ?? "", /ck_session=/);
  });
});

test("API-key sessions cannot mint keys or inherit owner privilege and track source revocation, including legacy sessions", async () => {
  const accounts = new AccountService();
  const account = await accounts.socialLogin({ provider: "wallet", subject: other.address.toLowerCase() }, "signup");
  const keys = new ApiKeyService();
  const key = await keys.create({ name: "restricted", environment: "test", scopes: ["analytics:read"] }, account.id);
  const login = await post("session", { apiKey: key.key });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const id = cookie.slice("ck_session=".length);
  assert.equal((await accounts.getSession(id))?.accountId, undefined);
  const mint = await post("create-key", { name: "escalated", environment: "live", scopes: ["context:write"] }, cookie);
  assert.equal(mint.status, 401);
  const patch = () => request("profile", { method: "PATCH", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Not the owner" }) });
  assert.equal((await patch()).status, 401);
  await new AppKV().set(`dashboard-session:${id}`, { accountId: account.id, apiKeyId: key.record.id, createdAt: new Date().toISOString() });
  assert.equal((await accounts.getSession(id))?.accountId, undefined);
  assert.equal((await patch()).status, 401);
  await keys.revoke(key.record.id);
  assert.equal(await accounts.getSession(id), null);
  const me = await request("me", { headers: { Cookie: cookie } });
  assert.equal((await me.json() as { authenticated: boolean }).authenticated, false);
});

test("owner sessions can edit only their own profile name and company", async () => {
  const accounts = new AccountService();
  const account = await accounts.socialLogin({ provider: "wallet", subject: `0x${"78".repeat(20)}` }, "signup");
  const otherAccount = await accounts.socialLogin({ provider: "google", subject: "other-profile-owner", name: "Another owner", email: "other-profile@example.com" }, "signup");
  const cookie = `ck_session=${await accounts.createSession(account.id)}`;
  const patch = (body: unknown, headers: Record<string, string> = {}) => request("profile", {
    method: "PATCH", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
  });
  assert.equal((await patch({ name: "Changed" }, { Cookie: "" })).status, 401);
  assert.equal((await patch({ name: "Changed" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await patch({ name: "Changed" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  for (const input of [{}, { name: "  " }, { name: "a\nb" }, { name: "a".repeat(81) }, { company: "a".repeat(121) },
    { name: "Changed", accountId: otherAccount.id }, { email: "changed@example.com" }, { authProvider: "google" }, { walletAddress: other.address }]) {
    assert.equal((await patch(input)).status, 400);
  }
  const updated = await patch({ name: " Updated Name ", company: " Example Co " });
  assert.equal(updated.status, 200);
  assert.equal(updated.headers.get("cache-control"), "no-store");
  const expected = { ...account, name: "Updated Name", company: "Example Co" };
  assert.deepEqual(await updated.json(), { ok: true, account: JSON.parse(JSON.stringify(expected)) });
  assert.deepEqual(await accounts.get(account.id), expected);
  assert.deepEqual(await accounts.get(otherAccount.id), otherAccount);
  assert.equal((await patch({ company: "" })).status, 200);
  assert.deepEqual(await accounts.get(account.id), { ...expected, company: undefined });
  assert.deepEqual(await accounts.socialLogin({ provider: "wallet", subject: account.walletAddress! }, "login"), { ...expected, company: undefined });
});

test("social signup is stable by provider subject, never merges by email, and session revocation remains effective", async () => {
  const accounts = new AccountService();
  const email = "separate-identities@example.com";
  const passwordAccount = await accounts.signup({ email, password: "test-password-12345", name: "Password user" });
  assert.equal(passwordAccount.authProvider, "email");
  const google = await accounts.socialLogin({ provider: "google", subject: "stable-subject", email, name: "Google user" }, "signup");
  const repeated = await accounts.socialLogin({ provider: "google", subject: "stable-subject", email: "changed@example.com" }, "login");
  const otherGoogle = await accounts.socialLogin({ provider: "google", subject: "another-subject", email }, "signup");
  assert.equal(google.id, repeated.id);
  assert.notEqual(google.id, passwordAccount.id);
  assert.notEqual(google.id, otherGoogle.id);
  assert.ok(google.emailVerifiedAt);
  const session = await accounts.createSession(google.id);
  assert.equal((await accounts.getSession(session))?.accountId, google.id);
  await accounts.revokeSession(session);
  assert.equal((await accounts.getSession(session))?.accountId, undefined);
  assert.equal(await accounts.login(email, "!social-only"), null);
});

test("concurrent first-time signup creates one social account and never overwrites its identity record", async () => {
  const accounts = new AccountService();
  const identity = { provider: "google", subject: "concurrent-google-subject", email: "parallel@example.com" } as const;
  const results = await Promise.allSettled(["First", "Second"].map((name) => accounts.socialLogin({ ...identity, name }, "signup")));
  const created = results.filter((result) => result.status === "fulfilled");
  assert.equal(created.length, 1);
  const conflicts = results.filter((result) => result.status === "rejected");
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].reason.message, "social_account_exists");
  assert.deepEqual(await accounts.socialLogin(identity, "login"), created[0].value);
});

test("Postgres creates one account from two independently authorized wallet signups", { skip: !process.env.SOCIAL_TEST_DATABASE_URL }, async () => {
  const url = process.env.SOCIAL_TEST_DATABASE_URL!;
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname), "Use a disposable LOCAL database only");
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  const sql = postgres(url, { max: 1 });
  try {
    await sql`CREATE TABLE IF NOT EXISTS kv_store (
      key text PRIMARY KEY, value jsonb NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    const signer = privateKeyToAccount(generatePrivateKey());
    const service = new SocialAuthService(env);
    const signups = await Promise.all([1, 2].map(async () => {
      const challenge = await service.walletChallenge(origin, signer.address, undefined, "signup");
      return { ...challenge, signature: await signer.signMessage({ message: challenge.message }) };
    }));
    const results = await Promise.allSettled(signups.map(
      ({ challengeId, signature, browser }) => service.verifyWallet(origin, challengeId, signature, browser)
    ));
    const winners = results.filter((result) => result.status === "fulfilled");
    assert.equal(winners.length, 1);
    assert.deepEqual(results.filter((result) => result.status === "rejected").map((result) => result.reason.code), ["social_account_exists"]);
    const account = winners[0].value.account;
    const [stored] = await sql`SELECT value FROM kv_store WHERE key = ${`account:${account.id}`}`;
    assert.equal(stored.value.createdAt, account.createdAt);
    assert.equal(stored.value.identity.subject, signer.address.toLowerCase());
  } finally {
    await sql.end();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
