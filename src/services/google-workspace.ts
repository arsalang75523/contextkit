import type { AccountRecord, SocialAuthIntent } from "@/services/account-service";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import { randomSecret, sha256 } from "@/utils/crypto";
import { accountDestination } from "@/lib/account-access";

type GoogleIdentity = { subject: string; email: string; name?: string };
export type GoogleWorkspaceOptions = { workspace?: "original" | "connect"; expectedOwner?: string; returnTo?: string };
type Proof = {
  id: string; kind: "password" | "mailbox"; identity: GoogleIdentity; subjectId: string;
  target: string; version: number; returnTo: string; original: boolean; attempts: number;
  expires: number; codeHash?: string;
};
type Dependencies = {
  mailboxEnabled: boolean;
  passwordMatches: (password: string, hash: string) => Promise<boolean>;
  sendCode: (email: string, code: string) => Promise<void>;
  generateCode: () => Promise<string>;
};
const proofTTL = 600;
const ownerKey = (id: string) => `google-workspace-owner:${id}`;
export const googleBindingKey = (id: string) => `workspace-google-subject:${id}`;
export type GoogleBinding = { subjectId: string; original: boolean };
const emailKey = (email: string) => `account-email:${email}`;

export class GoogleWorkspaceError extends Error {
  constructor(readonly code: string, readonly status: 401 | 409 | 429 | 503 = 409) { super(code); }
}
export class GoogleProofRequired extends Error {
  constructor(readonly ticket: string) { super("google_confirmation_required"); }
}
const conflict = () => new GoogleWorkspaceError("google_workspace_conflict");
const expired = () => new GoogleWorkspaceError("google_confirmation_expired", 401);

function newGoogleOwner(id: string, identity: GoogleIdentity): AccountRecord {
  const now = new Date().toISOString();
  return {
    id, email: identity.email, name: identity.name?.trim().slice(0, 120) || "Google account",
    passwordHash: "!social-only", createdAt: now, emailVerifiedAt: now, sessionVersion: 1,
    defaultEnvironment: "live", identity: { provider: "google", subject: identity.subject }
  };
}

function passwordOwner(record: AccountRecord | null, email: string) {
  return record && !record.identity && record.email === email && record.emailVerifiedAt &&
    record.passwordHash && record.passwordHash !== "!social-only";
}

async function googleOwner(store: LockedKV, id: string, subject: string) {
  const account = await store.get<AccountRecord>(`account:${id}`);
  if (account && (account.id !== id || account.identity?.provider !== "google" || account.identity.subject !== subject)) throw conflict();
  return account;
}

export class GoogleWorkspaceService {
  constructor(private readonly kv: AppKV, private readonly deps: Dependencies) {}

  async methods(account: { id: string; authProvider: string; email: string }) {
    if (account.authProvider === "wallet") return undefined;
    if (account.authProvider === "google") {
      if (await this.kv.get(ownerKey(account.id))) return "original-linked";
      const indexed = await this.kv.get<string>(emailKey(account.email));
      if (indexed === account.id) return "both";
      if (indexed && passwordOwner(await this.kv.get<AccountRecord>(`account:${indexed}`), account.email)) return "separate";
      return "google";
    }
    const link = await this.kv.get<GoogleBinding>(googleBindingKey(account.id));
    return link ? (link.original ? "both-with-original" : "both") : "email";
  }

  // Called only after the OAuth callback verifies the ID token, nonce and browser.
  async resolve(input: GoogleIdentity, intent: SocialAuthIntent, options: GoogleWorkspaceOptions = {}) {
    const identity = { ...input, email: input.email.trim().toLowerCase() };
    if (!identity.subject || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(identity.email)) throw conflict();
    const sid = `acct_${await sha256(`social-v1:google:${identity.subject}`)}`;
    const index = emailKey(identity.email);
    const result = await this.kv.withLocks([index, ownerKey(sid)], async store => {
      const original = await googleOwner(store, sid, identity.subject);
      if (options.workspace === "original") {
        if (!original || intent !== "login") throw new GoogleWorkspaceError("social_account_not_found", 401);
        return { account: original };
      }
      const linked = await store.get<string>(ownerKey(sid));
      const indexed = await store.get<string>(index);
      if (options.workspace === "connect" && (!options.expectedOwner ||
          (options.expectedOwner !== sid && options.expectedOwner !== (linked ?? indexed)))) throw conflict();
      if (linked) {
        const owner = await store.get<AccountRecord>(`account:${linked}`);
        const back = await store.get<GoogleBinding>(googleBindingKey(linked));
        if (!owner || owner.id !== linked || owner.identity || back?.subjectId !== sid) throw conflict();
        if (intent === "signup") throw new GoogleWorkspaceError("social_account_exists");
        return { account: owner };
      }
      if (original && intent === "signup") throw new GoogleWorkspaceError("social_account_exists");
      // A renamed Google address must not acquire another workspace or recovery index.
      if (original && original.email !== identity.email) {
        if (options.workspace === "connect") throw conflict();
        return { account: original };
      }
      if (indexed === sid) {
        if (!original) throw conflict();
        return { account: original };
      }
      let target = original;
      if (indexed) {
        target = await store.get<AccountRecord>(`account:${indexed}`);
        if (original && intent === "login" && !options.workspace &&
            (!passwordOwner(target, identity.email) || await store.get(googleBindingKey(indexed)))) return { account: original };
        if (!target || target.id !== indexed || target.identity || target.email !== identity.email) throw conflict();
        if (!passwordOwner(target, identity.email)) throw new GoogleWorkspaceError("google_verify_password_account");
        if (await store.get(googleBindingKey(indexed))) throw conflict();
      } else {
        if (!original && intent !== "signup") throw new GoogleWorkspaceError("social_account_not_found", 401);
        // Legacy Google-only accounts retain their original access. Never enable
        // password recovery on an existing account just because OAuth returned its email.
        if (original && options.workspace !== "connect") return { account: original };
        // An installation without mail can still offer Google-only signup. It
        // must not enable password recovery without independent mailbox proof.
        if (!this.deps.mailboxEnabled) {
          if (original || intent !== "signup") throw new GoogleWorkspaceError("google_confirmation_unavailable", 503);
          const account = newGoogleOwner(sid, identity);
          await store.set(`account:${sid}`, account);
          return { account };
        }
      }
      const ticket = randomSecret(32);
      const kind = indexed ? "password" : "mailbox";
      const code = kind === "mailbox" ? await this.deps.generateCode() : undefined;
      const expires = Date.now() + proofTTL * 1000;
      if (code) {
        const throttle = `google-mailbox-sent:${identity.email}`;
        if (await store.get(throttle)) throw new GoogleWorkspaceError("google_confirmation_limited", 429);
        await store.set(throttle, true, 60);
      }
      const proof: Proof = {
        id: randomSecret(16), kind, identity, subjectId: sid, target: indexed ?? sid,
        version: target?.sessionVersion ?? 1, returnTo: accountDestination(intent, options.returnTo),
        original: Boolean(original), attempts: 0, expires,
        ...(code ? { codeHash: await sha256(`${ticket}:${code}`) } : {})
      };
      await store.set(`google-workspace-proof:${await sha256(ticket)}`, proof, new Date(expires));
      return { ticket, code };
    });
    if ("account" in result && result.account) return result.account;
    if (result.code) await this.deps.sendCode(identity.email, result.code);
    throw new GoogleProofRequired(result.ticket!);
  }

  private async proof(ticket: string) {
    if (!/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw expired();
    const key = `google-workspace-proof:${await sha256(ticket)}`;
    const proof = await this.kv.get<Proof>(key);
    if (!proof || proof.expires <= Date.now()) throw expired();
    return { key, proof };
  }

  async describe(ticket: string) {
    const { proof } = await this.proof(ticket);
    return { id: proof.id, kind: proof.kind, email: proof.identity.email, original: proof.original };
  }

  async confirm(ticket: string, id: string, answer: string) {
    const { key, proof } = await this.proof(ticket);
    const index = emailKey(proof.identity.email);
    const sid = proof.subjectId;
    const result = await this.kv.withLocks([index, ownerKey(sid), key], async store => {
      const current = await store.get<Proof>(key);
      if (!current || current.id !== id || current.expires <= Date.now() || current.attempts >= 5) throw expired();
      const indexed = await store.get<string>(index);
      const original = await googleOwner(store, sid, proof.identity.subject);
      if (Boolean(original) !== proof.original || await store.get(ownerKey(sid))) throw conflict();
      const target = await store.get<AccountRecord>(`account:${proof.target}`);
      if ((target?.sessionVersion ?? 1) !== proof.version) throw expired();
      if (proof.kind === "password") {
        if (!target || target.id !== indexed || indexed !== proof.target || !passwordOwner(target, proof.identity.email) ||
            await store.get(googleBindingKey(target.id))) throw conflict();
      } else if (indexed || (target && target.email !== proof.identity.email)) throw conflict();
      const failureKey = `google-proof-fail:${proof.target}:${Math.floor(Date.now() / 900000)}`;
      const failures = await store.get<number>(failureKey) ?? 0;
      if (failures >= 10) throw new GoogleWorkspaceError("google_confirmation_limited", 429);
      const valid = proof.kind === "password" ? await this.deps.passwordMatches(answer, target!.passwordHash)
        : /^\d{6}$/.test(answer) && proof.codeHash === await sha256(`${ticket}:${answer}`);
      if (!valid) {
        await store.set(failureKey, failures + 1, 900);
        if (current.attempts + 1 >= 5) await store.delete(key);
        else await store.set(key, { ...current, attempts: current.attempts + 1 }, new Date(current.expires));
        return null; // Commit attempt counters before reporting the rejected proof.
      }
      await store.delete(key);
      if (proof.kind === "password") {
        await store.set(ownerKey(sid), target!.id);
        await store.set(googleBindingKey(target!.id), { subjectId: sid, original: Boolean(original) } satisfies GoogleBinding);
      } else {
        if (!original) await store.set(`account:${sid}`, newGoogleOwner(sid, proof.identity));
        await store.set(index, sid);
      }
      return { ownerId: proof.target, returnTo: proof.returnTo };
    });
    if (!result) throw new GoogleWorkspaceError("google_confirmation_invalid", 401);
    return result;
  }
}
