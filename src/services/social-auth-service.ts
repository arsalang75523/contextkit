import { getAddress, verifyMessage, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { AccountService, SocialAccountExistsError, SocialAccountNotFoundError, type SocialAuthIntent, type SocialIdentity } from "@/services/account-service";
import { accountDestination } from "@/lib/account-access";
import type { GoogleWorkspaceOptions } from "@/services/google-workspace";
import { LinkedCreditReview } from "@/services/linked-credit-review";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { randomSecret, sha256 } from "@/utils/crypto";

const ttl = 600;
const callbackPath = "/api/dashboard/auth/google/callback";
export const googleBrowserState = /^(?:cr\.)?[A-Za-z0-9_-]{43}$/;
type Challenge = { origin: string; browserHash: string; expiresAt: number; intent: SocialAuthIntent; returnTo: string };
type GoogleOptions = Pick<GoogleWorkspaceOptions, "workspace" | "expectedOwner"> | { creditReviewTicket: string };
type GoogleChallenge = Challenge & { verifier: string; nonce: string; creditReviewTicket?: string } & Pick<GoogleWorkspaceOptions, "workspace" | "expectedOwner">;
const reviewReturn = (outcome: "ready" | "cancelled" | "unavailable") => ({ kind: "credit-review" as const, outcome });
type WalletChallenge = Challenge & { address: Hex; message: string };

export class SocialAuthError extends Error {
  constructor(public readonly code: string, public readonly status: 400 | 401 | 403 | 409 | 503 = 401) {
    super(code);
  }
}

export class GoogleCallbackError extends Error {
  constructor(public readonly intent: SocialAuthIntent, public readonly returnTo: string, cause: unknown) {
    super("Google callback failed", { cause });
  }
}

export class SocialAuthService {
  private readonly kv: AppKV;
  private readonly config;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
    this.config = readEnv({ env });
  }

  origin(requestUrl: string, hostHeader?: string) {
    const request = new URL(requestUrl);
    const configured = this.config.contextkitBaseUrl;
    if (!configured && process.env.NODE_ENV === "production") throw new SocialAuthError("auth_not_configured", 503);
    const url = new URL(configured || request.origin);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
      throw new SocialAuthError("auth_not_configured", 503);
    }
    const requestOriginMatches = request.origin === url.origin;
    // Next.js can supply its listener URL after an HTTPS reverse proxy forwards the request.
    const internalListener = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"].includes(request.hostname);
    const hostMatches = hostHeader?.trim().toLowerCase() === url.host.toLowerCase();
    const proxyOriginMatches = Boolean(configured) && internalListener && hostMatches && request.protocol === url.protocol;
    if ((!requestOriginMatches && !proxyOriginMatches) || (hostHeader !== undefined && !hostMatches)) {
      throw new SocialAuthError("invalid_auth_origin", 403);
    }
    return url.origin;
  }

  providers(requestUrl: string, hostHeader?: string) {
    try {
      this.origin(requestUrl, hostHeader);
      this.requireAtomicStorage();
      return { google: Boolean(this.config.googleClientId && this.config.googleClientSecret), wallet: true };
    } catch {
      return { google: false, wallet: false };
    }
  }

  private requireAtomicStorage() {
    // AppKV's Cloudflare KV increment is not atomic across isolates. Production
    // consumption uses a unique PostgreSQL key, never a read-then-delete in KV.
    if (this.env.CONTEXTKIT_KV || (!hasDatabaseUrl() && process.env.NODE_ENV === "production")) {
      throw new SocialAuthError("auth_storage_not_configured", 503);
    }
  }

  private async consume(kind: string, id: string) {
    this.requireAtomicStorage();
    const key = `social-auth-used:${kind}:${await sha256(id)}`;
    if (hasDatabaseUrl()) {
      const rows = await db().insert(kvStore).values({
        key, value: true, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      }).onConflictDoNothing().returning({ key: kvStore.key });
      if (rows.length !== 1) throw new SocialAuthError("challenge_used");
    } else if (await this.kv.increment(key, 24 * 60 * 60) !== 1) {
      throw new SocialAuthError("challenge_used");
    }
  }

  private async check<T extends Challenge>(challenge: T | null, requestUrl: string, browser: string) {
    if (!challenge || !browser || challenge.expiresAt <= Date.now() ||
      challenge.origin !== this.origin(requestUrl) || challenge.browserHash !== await sha256(browser)) {
      throw new SocialAuthError("invalid_challenge");
    }
    return challenge;
  }

  async startGoogle(requestUrl: string, returnTo?: string, intent: SocialAuthIntent = "login", options: GoogleOptions = {}) {
    this.requireAtomicStorage();
    const origin = this.origin(requestUrl);
    if (!this.config.googleClientId || !this.config.googleClientSecret) throw new SocialAuthError("google_not_configured", 503);
    const state = ("creditReviewTicket" in options ? "cr." : "") + randomSecret(32);
    const browser = randomSecret(32);
    const verifier = randomSecret(48);
    const nonce = randomSecret(32);
    await this.kv.set(`social-google:${await sha256(state)}`, {
      origin, browserHash: await sha256(browser), verifier, nonce, returnTo: accountDestination(intent, returnTo), intent,
      ...options, expiresAt: Date.now() + ttl * 1000
    } satisfies GoogleChallenge, ttl);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: this.config.googleClientId, redirect_uri: origin + callbackPath,
      response_type: "code", scope: "openid email profile", state, nonce,
      prompt: intent === "signup" ? "select_account consent" : "select_account",
      code_challenge_method: "S256", code_challenge: await pkceChallenge(verifier)
    }).toString();
    return { url: url.toString(), state, browser };
  }

  async finishGoogle(requestUrl: string, state: string, code: string, browser: string, authorizationDenied = false) {
    const denial = authorizationDenied ? new SocialAuthError("google_authorization_denied") : undefined;
    if (!googleBrowserState.test(state)) throw denial ?? new SocialAuthError("invalid_challenge");
    this.requireAtomicStorage();
    const stored = await this.kv.get<GoogleChallenge>(`social-google:${await sha256(state)}`);
    // Never turn a balance comparison (including an old in-flight one) into a sign-in.
    if (stored?.workspace === "original" && stored.returnTo === "/dashboard/credits?review=linked") return reviewReturn("unavailable");
    // The prefix only selects a safe failure page when the server-side challenge has expired.
    if (state.startsWith("cr.") && !stored?.creditReviewTicket) return reviewReturn("unavailable");
    let challenge: GoogleChallenge;
    try { challenge = await this.check(stored, requestUrl, browser); }
    catch (error) {
      if (stored?.creditReviewTicket) return reviewReturn("unavailable");
      if (denial && error instanceof SocialAuthError && error.code === "invalid_challenge") throw denial;
      throw error;
    }
    const intent = challenge.intent ?? "login";
    const returnTo = accountDestination(intent, challenge.returnTo);
    try {
      if (!denial && (!code || code.length > 4096)) throw new SocialAuthError("invalid_challenge");
      await this.consume("google", state);
      if (denial) throw denial;
      const claims = await this.exchangeGoogleCode(challenge, code);
      if (challenge.creditReviewTicket) {
        await new LinkedCreditReview(this.kv).approve(challenge.creditReviewTicket, claims);
        return reviewReturn("ready");
      }
      const accounts = new AccountService(this.env);
      const owner = await accounts.googleWorkspaces().resolve({
        subject: claims.sub, email: claims.email, name: claims.name
      }, intent, { workspace: challenge.workspace, expectedOwner: challenge.expectedOwner, returnTo });
      const account = await accounts.get(owner.id);
      if (!account) throw new SocialAuthError("social_account_not_found");
      return { kind: "login" as const, account, returnTo, intent };
    } catch (error) {
      if (challenge.creditReviewTicket) return reviewReturn(denial ? "cancelled" : "unavailable");
      throw new GoogleCallbackError(intent, returnTo, error);
    }
  }

  private async exchangeGoogleCode(challenge: GoogleChallenge, code: string) {
    if (!this.config.googleClientId || !this.config.googleClientSecret) throw new SocialAuthError("google_not_configured", 503);
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code, client_id: this.config.googleClientId,
        client_secret: this.config.googleClientSecret, redirect_uri: challenge.origin + callbackPath,
        code_verifier: challenge.verifier
      })
    });
    if (!response.ok) throw new SocialAuthError("google_exchange_failed");
    const tokens = await response.json() as { id_token?: unknown };
    if (typeof tokens.id_token !== "string") throw new SocialAuthError("invalid_google_token");
    return verifyGoogleIdToken(tokens.id_token, this.config.googleClientId, challenge.nonce);
  }

  async walletChallenge(requestUrl: string, addressInput: string, browser?: string, intent: SocialAuthIntent = "login", returnTo?: string) {
    this.requireAtomicStorage();
    const origin = this.origin(requestUrl);
    let address: Hex;
    try { address = getAddress(addressInput); } catch { throw new SocialAuthError("invalid_wallet_address", 400); }
    const browserSecret = browser && /^[A-Za-z0-9_-]{32,128}$/.test(browser) ? browser : randomSecret(32);
    const challengeId = randomSecret(32);
    const expiresAt = Date.now() + ttl * 1000;
    const message = createSiweMessage({
      address, chainId: 8453, domain: new URL(origin).host, uri: origin,
      version: "1", nonce: randomSecret(24).replace(/[^a-zA-Z0-9]/g, "0"),
      statement: intent === "signup"
        ? "Create a ContextKit account. This does not authorize any transaction."
        : "Sign in to ContextKit. This does not authorize any transaction.",
      issuedAt: new Date(), expirationTime: new Date(expiresAt)
    });
    await this.kv.set(`social-wallet:${await sha256(challengeId)}`, {
      origin, browserHash: await sha256(browserSecret), expiresAt, address, message, intent, returnTo: accountDestination(intent, returnTo)
    } satisfies WalletChallenge, ttl);
    return { challengeId, message, browser: browserSecret };
  }

  async verifyWallet(requestUrl: string, challengeId: string, signature: string, browser: string) {
    this.requireAtomicStorage();
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(challengeId) || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
      throw new SocialAuthError("invalid_wallet_signature", 400);
    }
    const stored = await this.kv.get<WalletChallenge>(`social-wallet:${await sha256(challengeId)}`);
    const challenge = await this.check(stored, requestUrl, browser);
    // Verify the exact server-issued SIWE bytes, not a client-supplied message.
    const valid = await verifyMessage({ address: challenge.address, message: challenge.message, signature: signature as Hex }).catch(() => false);
    if (!valid) throw new SocialAuthError("invalid_wallet_signature");
    await this.consume("wallet", challengeId);
    const intent = challenge.intent ?? "login";
    const account = await this.authenticateIdentity({ provider: "wallet", subject: challenge.address.toLowerCase() }, intent);
    return { account, returnTo: accountDestination(intent, challenge.returnTo) };
  }

  private async authenticateIdentity(identity: SocialIdentity, intent: SocialAuthIntent) {
    try {
      return await new AccountService(this.env).socialLogin(identity, intent);
    } catch (error) {
      if (error instanceof SocialAccountNotFoundError) throw new SocialAuthError("social_account_not_found");
      if (error instanceof SocialAccountExistsError) throw new SocialAuthError("social_account_exists", 409);
      throw error;
    }
  }
}

async function pkceChallenge(verifier: string) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
}

// Only Google's fixed JWKS endpoint is trusted; never follow a token's jku/x5u.
export async function verifyGoogleIdToken(token: string, clientId: string, nonce: string) {
  try {
    if (token.length > 16384) throw new Error();
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (header.alg !== "RS256" || typeof header.kid !== "string" || header.crit) throw new Error();
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const { keys } = await response.json() as { keys: Array<JsonWebKey & { kid?: string }> };
    const jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA" && (!key.use || key.use === "sig") && (!key.alg || key.alg === "RS256"));
    if (!jwk) throw new Error();
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(parts[2], "base64url"), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) throw new Error();
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) ||
      !audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId) ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.exp !== "number" || claims.exp <= now ||
      typeof claims.iat !== "number" || claims.iat > now + 60 || claims.iat > claims.exp ||
      (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now)) ||
      claims.nonce !== nonce || !nonce || typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255 ||
      claims.email_verified !== true || typeof claims.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email)) throw new Error();
    return { sub: claims.sub as string, email: claims.email as string, name: typeof claims.name === "string" ? claims.name : undefined };
  } catch {
    throw new SocialAuthError("invalid_google_token");
  }
}
