import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import type { SignupInput } from "@/types/api";
import { createId } from "@/utils/id";
import { randomSecret, sha256 } from "@/utils/crypto";
import type { ApiKeyRecord } from "@/services/api-key-service";
import { GoogleWorkspaceError, GoogleWorkspaceService } from "@/services/google-workspace";

export type AccountRecord = {
  id: string;
  email: string;
  name: string;
  company?: string;
  passwordHash: string;
  createdAt: string;
  emailVerifiedAt?: string;
  sessionVersion: number;
  defaultEnvironment: "test" | "live";
  identity?: { provider: "google" | "wallet"; subject: string };
  walletAddress?: string;
};

export type SocialAuthIntent = "login" | "signup";
export type SocialIdentity = NonNullable<AccountRecord["identity"]> & { email?: string; name?: string };
type AccountProfile = { name?: string; company?: string };
type AccountProfileUpdate = AccountProfile & { showMarketplaceEmail?: boolean };
const marketplaceEmailKey = (id: string) => `account-marketplace-email:${id}`;

const codeLifetimeMs = 15 * 60 * 1000;
const maxCodeAttempts = 5;
type EmailChallenge = {
  accountId: string;
  codeHash: string;
  createdAt: string;
  attempts?: number;
  expiresAt?: string;
  resetId?: string;
  usedAt?: string;
};

async function consumeCode(store: Pick<AppKV, "get" | "set" | "delete">, key: string, hash: string) {
  const challenge = await store.get<EmailChallenge>(key);
  if (!challenge?.accountId || !challenge.codeHash || challenge.usedAt) return null;

  // Older verification records have createdAt but may have had their KV TTL refreshed.
  const issuedDeadline = Date.parse(challenge.createdAt) + codeLifetimeMs;
  const deadline = Math.min(issuedDeadline, challenge.expiresAt ? Date.parse(challenge.expiresAt) : issuedDeadline);
  const attempts = challenge.attempts ?? 0;
  if (!Number.isFinite(deadline) || deadline <= Date.now() ||
      !Number.isInteger(attempts) || attempts < 0 || attempts >= maxCodeAttempts) return null;

  if (hash !== challenge.codeHash) {
    if (attempts + 1 === maxCodeAttempts) await store.delete(key);
    else await store.set(key, { ...challenge, attempts: attempts + 1 }, new Date(deadline));
    return null;
  }
  await store.delete(key);
  return challenge;
}

export class SocialAccountNotFoundError extends Error {
  constructor() {
    super("social_account_not_found");
  }
}

export class SocialAccountExistsError extends Error {
  constructor() {
    super("social_account_exists");
  }
}

export class AccountService {
  private readonly kv: AppKV;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  googleWorkspaces() {
    return new GoogleWorkspaceService(this.kv, {
      mailboxEnabled: Boolean(readBinding(this.env, "RESEND_API_KEY") && readBinding(this.env, "CONTEXTKIT_EMAIL_FROM")),
      passwordMatches: async (password, stored) => (await verifyPassword(password, stored)).ok,
      generateCode: verificationCode,
      sendCode: async (email, code) => {
        const sent = await sendTransactionalEmail({
          env: this.env, to: email, subject: "Confirm your ContextKit workspace",
          title: "Use Google and email for the same workspace",
          body: `Your confirmation code is ${code}. Enter it only in the ContextKit window where you chose Google. It expires in 10 minutes. If you did not start this request, ignore this message.`
        }).catch(() => false);
        if (!sent) throw new GoogleWorkspaceError("google_confirmation_unavailable", 503);
      }
    });
  }

  async signup(input: SignupInput) {
    const email = normalizeEmail(input.email);
    const existingId = await this.kv.get<string>(`account-email:${email}`);
    if (existingId) {
      throw new Error("account_exists");
    }

    const account: AccountRecord = {
      id: createId("acct"),
      email,
      name: input.name,
      company: input.company,
      passwordHash: await hashPassword(input.password),
      createdAt: new Date().toISOString(),
      sessionVersion: 1,
      defaultEnvironment: "live"
    };

    const index = `account-email:${email}`;
    await this.kv.withLock(index, async (store) => {
      if (await store.get(index)) throw new Error("account_exists");
      await store.set(`account:${account.id}`, account);
      await store.set(index, account.id);
    });

    await this.sendEmailVerification(account);
    return publicAccount(account);
  }

  async login(emailInput: string, password: string) {
    const email = normalizeEmail(emailInput);
    const id = await this.kv.get<string>(`account-email:${email}`);
    if (!id) return null;
    const account = await this.kv.get<AccountRecord>(`account:${id}`);
    if (!account) return null;
    const verification = await verifyPassword(password, account.passwordHash);
    if (!verification.ok) return null;
    if (verification.needsRehash) {
      await this.kv.set(`account:${account.id}`, {
        ...account,
        passwordHash: await hashPassword(password)
      });
    }
    if (!account.emailVerifiedAt) {
      throw new Error("email_not_verified");
    }
    return this.toPublicAccount(account);
  }

  async resendVerification(emailInput: string) {
    const email = normalizeEmail(emailInput);
    const accountId = await this.kv.get<string>(`account-email:${email}`);
    const genericResponse = {
      ok: true,
      message: "If this email belongs to an unverified ContextKit account, a verification email will be sent."
    };
    if (!accountId) return genericResponse;
    const account = await this.kv.get<AccountRecord>(`account:${accountId}`);
    if (!account || account.emailVerifiedAt) return genericResponse;
    await this.sendEmailVerification(account);
    return genericResponse;
  }

  async verifyEmail(input: { token?: string; email?: string; code?: string }) {
    const email = input.email && input.code ? normalizeEmail(input.email) : "";
    if (!email && !input.token) return null;
    const hash = await sha256(email ? `contextkit-email-code-v1:${email}:${input.code}` : input.token!);
    const key = email ? `email-verification-code:${email}` : `email-verification:${hash}`;
    const verified = await this.kv.withLock(key, async (store) => {
      const proof = email
        ? await consumeCode(store, key, hash)
        : await store.get<{ accountId: string; usedAt?: string }>(key);
      if (!proof?.accountId || proof.usedAt) return null;
      if (email && await store.get<string>(`account-email:${email}`) !== proof.accountId) return null;
      const accountKey = `account:${proof.accountId}`;
      const account = await store.get<AccountRecord>(accountKey);
      if (!account || account.emailVerifiedAt || (email && account.email !== email)) return null;
      if (!email) await store.delete(key);
      const updated = { ...account, emailVerifiedAt: new Date().toISOString(), sessionVersion: account.sessionVersion ?? 1 };
      await store.set(accountKey, updated);
      return updated;
    });
    return verified ? this.toPublicAccount(verified) : null;
  }

  async createPasswordReset(emailInput: string) {
    const email = normalizeEmail(emailInput);
    const accountId = await this.kv.get<string>(`account-email:${email}`);
    const genericResponse = {
      ok: true,
      message: "If this email belongs to a ContextKit account, a 6-digit password reset code will be sent."
    };

    if (!accountId) {
      return genericResponse;
    }

    const code = await verificationCode();
    const codeHash = await passwordResetCodeHash(email, code);
    await this.issueCode(`password-reset-code:${email}`, { accountId, codeHash, resetId: createId("rst") });

    await sendPasswordResetEmail(this.env, email, code);
    return genericResponse;
  }

  async verifyPasswordResetCode(emailInput: string, code: string) {
    const email = normalizeEmail(emailInput);
    const resetKey = `password-reset-code:${email}`;
    const hash = await passwordResetCodeHash(email, code);
    return this.kv.withLock(resetKey, async (store) => {
      const reset = await consumeCode(store, resetKey, hash);
      if (!reset?.resetId || await store.get<string>(`account-email:${email}`) !== reset.accountId) return null;
      const token = `ck_reset_${randomSecret(32)}`;
      await store.set(`password-reset:${await sha256(token)}`, {
        resetId: reset.resetId,
        accountId: reset.accountId,
        createdAt: new Date().toISOString()
      }, 10 * 60);
      return token;
    });
  }

  async resetPassword(token: string, password: string) {
    const tokenHash = await sha256(token);
    const resetKey = `password-reset:${tokenHash}`;
    const reset = await this.kv.get<{ accountId: string; usedAt?: string }>(resetKey);
    if (!reset?.accountId || reset.usedAt) return false;

    const passwordHash = await hashPassword(password);
    return this.kv.withLock(resetKey, async (store) => {
      const current = await store.get<{ accountId: string; usedAt?: string }>(resetKey);
      if (current?.accountId !== reset.accountId || current.usedAt) return false;
      const accountKey = `account:${reset.accountId}`;
      const account = await store.get<AccountRecord>(accountKey);
      if (!account) return false;
      await store.delete(resetKey);
      await store.set(accountKey, { ...account, passwordHash, sessionVersion: (account.sessionVersion ?? 1) + 1 });
      return true;
    });
  }

  async get(id: string) {
    const account = await this.kv.get<AccountRecord>(`account:${id}`);
    return account ? this.toPublicAccount(account) : null;
  }

  async updateProfile(id: string, input: AccountProfileUpdate) {
    const account = await this.kv.get<AccountRecord>(`account:${id}`);
    if (!account) return null;
    const gmail = verifiedMarketplaceEmail(account);
    if (input.showMarketplaceEmail && !gmail) throw new Error("marketplace_gmail_not_verified");
    // Keep profile writes separate from credentials and session version changes.
    if (input.name !== undefined || input.company !== undefined) {
      const key = `account-profile:${id}`;
      const existing = await this.kv.get<AccountProfile>(key);
      await this.kv.set(key, { name: input.name ?? existing?.name, company: input.company ?? existing?.company });
    }
    // Ordinary profile edits must not carry forward an old consent value.
    if (input.showMarketplaceEmail === true && gmail) await this.kv.set(marketplaceEmailKey(id), gmail);
    if (input.showMarketplaceEmail === false) await this.kv.delete(marketplaceEmailKey(id));
    return this.toPublicAccount(account);
  }

  private async toPublicAccount(account: AccountRecord) {
    const gmail = verifiedMarketplaceEmail(account);
    const [profile, consentAddress] = await Promise.all([
      this.kv.get<AccountProfile>(`account-profile:${account.id}`),
      gmail ? this.kv.get<string>(marketplaceEmailKey(account.id)) : null
    ]);
    return publicAccount(account, profile, !!gmail && consentAddress === gmail);
  }

  // Raw provider identities never acquire a password account. Google callbacks
  // must use googleWorkspaces() for the separate, explicitly confirmed link.
  async socialLogin(identity: SocialIdentity, intent: SocialAuthIntent) {
    const id = `acct_${await sha256(`social-v1:${identity.provider}:${identity.subject}`)}`;
    const existing = await this.kv.get<AccountRecord>(`account:${id}`);
    if (existing) {
      if (existing.identity?.provider !== identity.provider || existing.identity.subject !== identity.subject) {
        throw new Error("identity_mismatch");
      }
      if (intent === "signup") throw new SocialAccountExistsError();
      return this.toPublicAccount(existing);
    }
    if (intent !== "signup") throw new SocialAccountNotFoundError();
    const account: AccountRecord = {
      id,
      email: identity.email ? normalizeEmail(identity.email) : "",
      name: identity.name?.trim().slice(0, 120) || (identity.provider === "wallet" ? `Wallet ${identity.subject.slice(0, 8)}` : "Google account"),
      passwordHash: "!social-only",
      createdAt: new Date().toISOString(),
      ...(identity.email ? { emailVerifiedAt: new Date().toISOString() } : {}),
      sessionVersion: 1,
      defaultEnvironment: "live",
      identity: { provider: identity.provider, subject: identity.subject },
      ...(identity.provider === "wallet" ? { walletAddress: identity.subject } : {})
    };
    if (!await this.kv.insertIfAbsent(`account:${id}`, account)) throw new SocialAccountExistsError();
    return publicAccount(account);
  }

  async createSession(accountId: string) {
    const account = await this.kv.get<AccountRecord>(`account:${accountId}`);
    if (!account) throw new Error("account_not_found");
    const sessionId = createId("sess");
    await this.kv.set(`dashboard-session:${sessionId}`, {
      accountId,
      sessionVersion: account?.sessionVersion ?? 1,
      createdAt: new Date().toISOString()
    }, 60 * 60 * 12);
    return sessionId;
  }

  async getSession(sessionId?: string) {
    if (!sessionId) return null;
    const session = await this.kv.get<{ accountId?: string; apiKeyId?: string; scopes?: string[]; sessionVersion?: number; createdAt: string }>(`dashboard-session:${sessionId}`);
    if (session?.apiKeyId) {
      const hash = await this.kv.get<string>(`api-key-id:${session.apiKeyId}`);
      const key = hash ? await this.kv.get<ApiKeyRecord>(`api-key:${hash}`) : null;
      if (!key || key.revokedAt || key.id !== session.apiKeyId) return null;
      // Downgrade legacy key sessions too: ownerId is not proof of account login.
      return { apiKeyId: key.id, accountId: undefined, quotaOwnerId: key.ownerId, scopes: key.scopes, createdAt: session.createdAt };
    }
    if (!session?.accountId) return session;
    const account = await this.kv.get<AccountRecord>(`account:${session.accountId}`);
    if (!account) return null;
    if ((session.sessionVersion ?? 1) !== (account.sessionVersion ?? 1)) return null;
    return session;
  }

  async revokeSession(sessionId?: string) {
    if (!sessionId) return;
    await this.kv.set(`dashboard-session:${sessionId}`, { revokedAt: new Date().toISOString() }, 1);
  }

  private async issueCode(key: string, input: Pick<EmailChallenge, "accountId" | "codeHash" | "resetId">) {
    await this.kv.withLock(key, async (store) => {
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + codeLifetimeMs);
      await store.set(key, {
        ...input, attempts: 0, createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString()
      }, expiresAt);
    });
  }

  private async sendEmailVerification(account: AccountRecord) {
    const code = await verificationCode();
    const codeHash = await sha256(`contextkit-email-code-v1:${account.email}:${code}`);

    await this.issueCode(`email-verification-code:${account.email}`, { accountId: account.id, codeHash });

    await sendTransactionalEmail({
      env: this.env,
      to: account.email,
      subject: "Verify your ContextKit email",
      title: "Verify your ContextKit email",
      body: `Your ContextKit verification code is ${code}. It expires in 15 minutes. Paste this code into the ContextKit verification form.`
    });
  }
}

function verifiedMarketplaceEmail(account: AccountRecord) {
  if (!account.emailVerifiedAt || account.identity?.provider === "wallet" || typeof account.email !== "string") return;
  const email = normalizeEmail(account.email);
  return /^[^\s@]+@(?:gmail|googlemail)\.com$/.test(email) ? email : undefined;
}

function publicAccount(account: AccountRecord, profile?: AccountProfile | null, showMarketplaceEmail = false) {
  return {
    id: account.id,
    email: account.email,
    name: profile?.name ?? account.name,
    company: (profile?.company ?? account.company) || undefined,
    createdAt: account.createdAt,
    emailVerifiedAt: account.emailVerifiedAt,
    defaultEnvironment: account.defaultEnvironment,
    authProvider: account.identity?.provider ?? "email",
    walletAddress: account.walletAddress,
    canShowMarketplaceEmail: Boolean(verifiedMarketplaceEmail(account)),
    showMarketplaceEmail
  };
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

async function hashPassword(password: string) {
  const { randomBytes } = await import("node:crypto");
  const salt = randomBytes(16).toString("base64url");
  const key = await scryptKey(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$v1$16384$8$1$${salt}$${key.toString("base64url")}`;
}

async function verifyPassword(password: string, storedHash: string) {
  if (storedHash.startsWith("scrypt$v1$")) {
    const parts = storedHash.split("$");
    const [, , nRaw, rRaw, pRaw, salt, expected] = parts;
    const { timingSafeEqual } = await import("node:crypto");
    const key = await scryptKey(password, salt, 64, {
      N: Number(nRaw),
      r: Number(rRaw),
      p: Number(pRaw),
      maxmem: 64 * 1024 * 1024
    });
    const expectedBuffer = Buffer.from(expected, "base64url");
    return {
      ok: expectedBuffer.length === key.length && timingSafeEqual(expectedBuffer, key),
      needsRehash: false
    };
  }

  const legacyHash = await sha256(`contextkit-password-v1:${password}`);
  return {
    ok: legacyHash === storedHash,
    needsRehash: legacyHash === storedHash
  };
}

async function scryptKey(password: string, salt: string, keyLength: number, options: { N: number; r: number; p: number; maxmem: number }) {
  const { scrypt } = await import("node:crypto");
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

async function verificationCode() {
  const { randomInt } = await import("node:crypto");
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

async function passwordResetCodeHash(email: string, code: string) {
  return sha256(`contextkit-password-reset-code-v1:${email}:${code}`);
}

async function sendPasswordResetEmail(env: AppBindings["Bindings"], to: string, code: string) {
  await sendTransactionalEmail({
    env,
    to,
    subject: "Reset your ContextKit password",
    title: "Reset your ContextKit password",
    body: `Your ContextKit password reset code is ${code}. It expires in 15 minutes. If you did not request this, you can ignore this email.`
  });
}

async function sendTransactionalEmail(input: {
  env: AppBindings["Bindings"];
  to: string;
  subject: string;
  title: string;
  body: string;
  actionUrl?: string;
  actionText?: string;
}) {
  const { env } = input;
  const resendApiKey = readBinding(env, "RESEND_API_KEY");
  const emailFrom = readBinding(env, "CONTEXTKIT_EMAIL_FROM");

  if (!resendApiKey || !emailFrom) {
    console.warn(JSON.stringify({
      level: "warn",
      message: "Transactional email skipped because Resend env is missing",
      hasResendApiKey: Boolean(resendApiKey),
      hasEmailFrom: Boolean(emailFrom),
      to: input.to,
      subject: input.subject
    }));
    return false;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: emailFrom,
      to: input.to,
      subject: input.subject,
      html: `
        <div style="font-family:Inter,Arial,sans-serif;line-height:1.6;color:#111827">
          <h2>${escapeHtml(input.title)}</h2>
          <p>${escapeHtml(input.body)}</p>
          ${input.actionUrl && input.actionText ? `<p><a href="${escapeHtml(input.actionUrl)}" style="display:inline-block;background:#8fffd2;color:#07110d;padding:12px 16px;border-radius:8px;text-decoration:none">${escapeHtml(input.actionText)}</a></p>` : ""}
        </div>
      `
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.warn(JSON.stringify({
      level: "warn",
      message: "Resend transactional email failed",
      status: response.status,
      body
    }));
    return false;
  }

  const body = await response.text().catch(() => "");
  console.log(JSON.stringify({
    level: "info",
    message: "Resend transactional email accepted",
    to: input.to,
    from: emailFrom,
    subject: input.subject,
    body
  }));
  return true;
}

function readBinding(env: AppBindings["Bindings"], key: keyof AppBindings["Bindings"]) {
  const processEnv: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {};
  return String(env[key] ?? processEnv[key] ?? "");
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
