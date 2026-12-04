import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import type { SignupInput } from "@/types/api";
import { createId } from "@/utils/id";
import { randomSecret, sha256 } from "@/utils/crypto";
import type { ApiKeyRecord } from "@/services/api-key-service";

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

    await Promise.all([
      this.kv.set(`account:${account.id}`, account),
      this.kv.set(`account-email:${email}`, account.id)
    ]);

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
    if (input.email && input.code) {
      return this.verifyEmailCode(input.email, input.code);
    }

    const token = input.token;
    if (!token) return null;
    const tokenHash = await sha256(token);
    const verification = await this.kv.get<{ accountId: string }>(`email-verification:${tokenHash}`);
    if (!verification?.accountId) return null;

    const account = await this.kv.get<AccountRecord>(`account:${verification.accountId}`);
    if (!account) return null;
    const verified: AccountRecord = {
      ...account,
      emailVerifiedAt: account.emailVerifiedAt ?? new Date().toISOString(),
      sessionVersion: account.sessionVersion ?? 1
    };
    await Promise.all([
      this.kv.set(`account:${account.id}`, verified),
      this.kv.set(`email-verification:${tokenHash}`, { ...verification, usedAt: new Date().toISOString() }, 1)
    ]);
    return this.toPublicAccount(verified);
  }

  private async verifyEmailCode(emailInput: string, code: string) {
    const email = normalizeEmail(emailInput);
    const accountId = await this.kv.get<string>(`account-email:${email}`);
    if (!accountId) return null;
    const account = await this.kv.get<AccountRecord>(`account:${accountId}`);
    if (!account) return null;

    const verification = await this.kv.get<{ accountId: string; codeHash: string; attempts?: number }>(`email-verification-code:${email}`);
    const validStoredCode = verification?.accountId === accountId && verification.codeHash === await sha256(`contextkit-email-code-v1:${email}:${code}`);

    if (!validStoredCode) {
      if (verification) {
        await this.kv.set(`email-verification-code:${email}`, { ...verification, attempts: (verification.attempts ?? 0) + 1 }, 15 * 60);
      }
      return null;
    }

    const verified: AccountRecord = {
      ...account,
      emailVerifiedAt: account.emailVerifiedAt ?? new Date().toISOString(),
      sessionVersion: account.sessionVersion ?? 1
    };
    await Promise.all([
      this.kv.set(`account:${account.id}`, verified),
      this.kv.set(`email-verification-code:${email}`, { accountId, usedAt: new Date().toISOString() }, 1)
    ]);
    return this.toPublicAccount(verified);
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
    const resetId = createId("rst");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await this.kv.set(`password-reset-code:${email}`, {
      resetId,
      accountId,
      codeHash,
      attempts: 0,
      createdAt: new Date().toISOString(),
      expiresAt
    }, 15 * 60);

    await sendPasswordResetEmail(this.env, email, code);
    return genericResponse;
  }

  async verifyPasswordResetCode(emailInput: string, code: string) {
    const email = normalizeEmail(emailInput);
    const resetKey = `password-reset-code:${email}`;
    const reset = await this.kv.get<{
      resetId: string;
      accountId: string;
      codeHash: string;
      attempts?: number;
      expiresAt: string;
      usedAt?: string;
    }>(resetKey);

    if (!reset?.accountId || reset.usedAt || Date.parse(reset.expiresAt) <= Date.now() || (reset.attempts ?? 0) >= 5) {
      return null;
    }

    const validCode = reset.codeHash === await passwordResetCodeHash(email, code);
    if (!validCode) {
      const attempts = (reset.attempts ?? 0) + 1;
      const ttlSeconds = Math.max(1, Math.ceil((Date.parse(reset.expiresAt) - Date.now()) / 1000));
      await this.kv.set(resetKey, { ...reset, attempts }, ttlSeconds);
      return null;
    }

    const token = `ck_reset_${randomSecret(32)}`;
    const tokenHash = await sha256(token);
    await Promise.all([
      this.kv.set(`password-reset:${tokenHash}`, {
        resetId: reset.resetId,
        accountId: reset.accountId,
        createdAt: new Date().toISOString()
      }, 10 * 60),
      this.kv.set(resetKey, { ...reset, usedAt: new Date().toISOString() }, 1)
    ]);
    return token;
  }

  async resetPassword(token: string, password: string) {
    const tokenHash = await sha256(token);
    const resetKey = `password-reset:${tokenHash}`;
    const reset = await this.kv.get<{ accountId: string; usedAt?: string }>(resetKey);
    if (!reset?.accountId || reset.usedAt) return false;

    const account = await this.kv.get<AccountRecord>(`account:${reset.accountId}`);
    if (!account) return false;

    const passwordHash = await hashPassword(password);
    await this.kv.set(resetKey, { ...reset, usedAt: new Date().toISOString() }, 1);
    await this.kv.set(`account:${account.id}`, {
      ...account,
      passwordHash,
      sessionVersion: (account.sessionVersion ?? 1) + 1
    });
    return true;
  }

  async get(id: string) {
    const account = await this.kv.get<AccountRecord>(`account:${id}`);
    return account ? this.toPublicAccount(account) : null;
  }

  async updateProfile(id: string, input: AccountProfile) {
    const account = await this.kv.get<AccountRecord>(`account:${id}`);
    if (!account) return null;
    // Keep profile writes separate from credentials and session version changes.
    const key = `account-profile:${id}`;
    const existing = await this.kv.get<AccountProfile>(key);
    const profile = { name: input.name ?? existing?.name, company: input.company ?? existing?.company };
    await this.kv.set(key, profile);
    return publicAccount(account, profile);
  }

  private async toPublicAccount(account: AccountRecord) {
    return publicAccount(account, await this.kv.get<AccountProfile>(`account-profile:${account.id}`));
  }

  // Identity accounts deliberately have no password or email index. Linking an
  // existing password account requires a separate, authenticated linking flow.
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
      return { apiKeyId: key.id, accountId: undefined, scopes: key.scopes, createdAt: session.createdAt };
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

  private async sendEmailVerification(account: AccountRecord) {
    const code = await verificationCode();
    const codeHash = await sha256(`contextkit-email-code-v1:${account.email}:${code}`);

    await this.kv.set(`email-verification-code:${account.email}`, {
      accountId: account.id,
      codeHash,
      createdAt: new Date().toISOString()
    }, 15 * 60);

    await sendTransactionalEmail({
      env: this.env,
      to: account.email,
      subject: "Verify your ContextKit email",
      title: "Verify your ContextKit email",
      body: `Your ContextKit verification code is ${code}. It expires in 15 minutes. Paste this code into the ContextKit verification form.`
    });
  }
}

function publicAccount(account: AccountRecord, profile?: AccountProfile | null) {
  return {
    id: account.id,
    email: account.email,
    name: profile?.name ?? account.name,
    company: (profile?.company ?? account.company) || undefined,
    createdAt: account.createdAt,
    emailVerifiedAt: account.emailVerifiedAt,
    defaultEnvironment: account.defaultEnvironment,
    authProvider: account.identity?.provider ?? "email",
    walletAddress: account.walletAddress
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
    return;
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
    return;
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
