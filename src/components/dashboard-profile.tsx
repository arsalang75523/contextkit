import Link from "next/link";
import { ArrowRight, Building2, CalendarDays, KeyRound, LockKeyhole, Mail, Pencil, ShieldCheck, UserRound, Wallet } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { accountIdentity, type DashboardSession } from "@/components/dashboard-identity";
import { PasswordRecoveryDialog } from "@/components/password-recovery-dialog";

const panel = "ck-surface min-w-0 overflow-hidden";
const eyebrow = "ck-kicker text-mint";
const secondaryButton = "ck-button ck-button--secondary";
const profileInput = "ck-field mt-1 block w-full min-w-0 px-3 text-base sm:text-sm";
export type ProfileChanges = { name?: string; company?: string; showMarketplaceEmail?: boolean };

export function AccountAvatar({ isWallet, large = false }: { isWallet: boolean; large?: boolean }) {
  const Icon = isWallet ? Wallet : UserRound;
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-md border border-mint/25 bg-alloy text-mint ${large ? "h-14 w-14 sm:h-16 sm:w-16" : "h-9 w-9"}`}>
      <Icon className={large ? "h-7 w-7" : "h-4 w-4"} strokeWidth={1.75} />
    </span>
  );
}

export function DashboardProfile({ session, onRetry, onSave }: {
  session: DashboardSession;
  onRetry: () => void;
  onSave: (changes: ProfileChanges) => Promise<void>;
}) {
  if (session.status === "loading") {
    return (
      <section className={`${panel} p-5 sm:p-7`} role="status">
        <p className="text-sm text-white/70">Loading your account profile…</p>
        <div aria-hidden="true" className="mt-5 grid max-w-md gap-3 motion-safe:animate-pulse">
          <div className="h-9 w-2/3 rounded-lg bg-white/[0.06]" /><div className="h-9 w-full rounded-lg bg-white/[0.06]" />
        </div>
      </section>
    );
  }

  if (session.status !== "account") {
    const failed = session.status === "error";
    const keySession = session.status === "api-key";
    return (
      <section className={`${panel} p-5 sm:p-7`}>
        <LockKeyhole aria-hidden="true" className="mb-4 h-5 w-5 text-mint" />
        <h2 className="text-lg font-semibold">{failed ? "Profile unavailable" : keySession ? "You’re using an API key session" : "Sign in to see your profile"}</h2>
        <p className="mt-2 max-w-lg text-sm leading-6 text-muted-ink">
          {failed ? "We couldn’t load your account. Try again to check your session." : keySession ? "API key sessions can access scoped tools but don’t have a personal profile. Sign in to your account to view its details." : "Your dashboard session is no longer active."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {failed ? <button type="button" onClick={onRetry} className={secondaryButton}>Retry</button> : <Link href="/dashboard/login" className={secondaryButton}>Sign in <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
        </div>
      </section>
    );
  }

  const identity = accountIdentity(session.account);
  return (
    <div className="space-y-4 sm:space-y-5">
      <section className="ck-heading-frame relative isolate overflow-hidden" aria-label="Account summary">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-7">
          <div className="flex min-w-0 items-center gap-4">
            <AccountAvatar isWallet={identity.isWallet} large />
            <div className="min-w-0">
              <p className={eyebrow}>Your account</p>
              <h2 className="mt-1 text-3xl font-bold leading-none tracking-[-0.045em] [overflow-wrap:anywhere] sm:text-[2.65rem]">{identity.label}</h2>
              {identity.secondary ? <p className="mt-1 text-sm text-white/70 [overflow-wrap:anywhere]">{identity.secondary}</p> : null}
            </div>
          </div>
          <span className="ck-kicker inline-flex items-center gap-1.5 self-start rounded-md border border-mint/25 bg-ink/70 px-2.5 py-1.5 text-mint"><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" /> Signed in</span>
        </div>
      </section>

      <div className="grid gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <AccountDetails key={session.id} identity={identity} onSave={onSave} />
        <section className={panel} aria-labelledby="profile-sign-in">
          <div className="border-b border-line p-4 sm:px-5">
            <p className={eyebrow}>Access</p>
            <h2 id="profile-sign-in" className="mt-1 text-lg font-semibold">Sign-in details</h2>
          </div>
          <dl className="divide-y divide-line px-4 sm:px-5">
            <ProfileField label="Account created with" icon={LockKeyhole}>{identity.method ?? <Missing>Not available</Missing>}</ProfileField>
            {identity.email ? <ProfileField label="Email verification" icon={ShieldCheck}>{identity.verified ? <span className="text-mint">Verified {identity.verified}</span> : <Missing>Not verified</Missing>}</ProfileField> : null}
            {identity.walletAddress ? <ProfileField label="Sign-in wallet" icon={Wallet}><code className="select-all text-[12px] text-mint">{identity.walletAddress}</code></ProfileField> : null}
          </dl>
          {identity.email && session.signInOptions ? <WorkspaceSignIn email={identity.email} options={session.signInOptions} /> : null}
          <div className="flex flex-wrap gap-2 border-t border-line p-4 sm:px-5">
            <Link href="/dashboard/keys" scroll={false} className={secondaryButton}><KeyRound aria-hidden="true" className="h-4 w-4" /> API keys</Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function WorkspaceSignIn({ email, options }: { email: string; options: NonNullable<Extract<DashboardSession, { status: "account" }>["signInOptions"]> }) {
  const [recover, setRecover] = useState(false);
  const linked = options === "both" || options === "both-with-original";
  return <div className="space-y-3 border-t border-line p-4 sm:px-5">
    <p className="text-sm">{linked ? "Google and email are connected to this workspace."
      : options === "original-linked" ? "You are viewing your original Google workspace. Your email workspace is now the default."
      : options === "separate" ? "This Google workspace is separate from your email workspace. Confirm your ContextKit password to use the same workspace with either sign-in."
      : "Use Google and a password for the same workspace."}</p>
    <div className="flex flex-wrap gap-2">
      {!linked ? <button type="button" onClick={() => window.location.assign("/api/dashboard/auth/google?workspace=connect&returnTo=%2Fdashboard%2Fprofile")} className={secondaryButton}>
        {options === "original-linked" ? "Open connected workspace" : options === "separate" ? "Use my email workspace" : options === "google" ? "Connect email sign-in" : "Connect Google"}
      </button> : null}
      {linked ? <button type="button" className={secondaryButton} onClick={() => setRecover(true)}>Set or reset password</button> : null}
      {options === "both-with-original" ? <button type="button" onClick={() => window.location.assign("/api/dashboard/auth/google?workspace=original")} className={secondaryButton}>Open original Google workspace</button> : null}
    </div>
    {recover ? <PasswordRecoveryDialog open initialEmail={email} onClose={() => setRecover(false)} /> : null}
  </div>;
}

function AccountDetails({ identity, onSave }: { identity: ReturnType<typeof accountIdentity>; onSave: (changes: ProfileChanges) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [showMarketplaceEmail, setShowMarketplaceEmail] = useState(false);
  const currentName = identity.displayName ?? "";
  const currentCompany = identity.company ?? "";
  const nameChanged = name.trim() !== currentName;
  const companyChanged = company.trim() !== currentCompany;
  const marketplaceEmailChanged = identity.canShowMarketplaceEmail && showMarketplaceEmail !== identity.showMarketplaceEmail;
  const changed = nameChanged || companyChanged || marketplaceEmailChanged;

  function beginEdit() {
    setName(currentName);
    setCompany(currentCompany);
    setShowMarketplaceEmail(identity.showMarketplaceEmail);
    setNotice("");
    setError("");
    setEditing(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !changed) return;
    if (nameChanged && (!name.trim() || name.trim().length > 80)) {
      setError("Enter a name between 1 and 80 characters.");
      return;
    }
    if (companyChanged && company.trim().length > 120) {
      setError("Company must be 120 characters or fewer.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await onSave({
        ...(nameChanged ? { name: name.trim() } : {}),
        ...(companyChanged ? { company: company.trim() } : {}),
        ...(marketplaceEmailChanged ? { showMarketplaceEmail } : {})
      });
      setEditing(false);
      setNotice("Profile saved.");
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Couldn’t save your profile. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={panel} aria-labelledby="profile-details">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4 sm:px-5">
        <div>
          <p className={eyebrow}>Identity</p>
          <h2 id="profile-details" className="mt-1 text-lg font-semibold">Account details</h2>
        </div>
        {!editing ? <button type="button" onClick={beginEdit} className={secondaryButton}><Pencil aria-hidden="true" className="h-3.5 w-3.5" /> Edit profile</button> : null}
      </div>
      {editing ? (
        <form onSubmit={save} className="grid gap-4 p-4 sm:px-5" aria-label="Edit account details">
          <label className="text-sm text-white/75">Name
            <input name="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} disabled={saving} className={profileInput} />
          </label>
          <label className="text-sm text-white/75">Company <span className="text-muted-ink">(optional)</span>
            <input name="company" autoComplete="organization" value={company} onChange={(event) => setCompany(event.target.value)} disabled={saving} className={profileInput} />
          </label>
          {identity.canShowMarketplaceEmail ? (
            <label className="flex items-start gap-2 rounded-md border border-line p-3 text-sm">
              <input type="checkbox" checked={showMarketplaceEmail} onChange={(event) => setShowMarketplaceEmail(event.target.checked)} disabled={saving} className="mt-1 h-4 w-4 shrink-0 accent-mint" />
              <span>Show my verified Gmail on Marketplace listings I publish
                <span className="mt-1 block text-xs leading-5 text-muted-ink">Anyone who visits your listings can see this address. You can hide it again here.</span>
              </span>
            </label>
          ) : null}
          {error ? <p role="alert" className="text-sm text-coral">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving || !changed} className="ck-button ck-button--primary">{saving ? "Saving…" : "Save"}</button>
            <button type="button" disabled={saving} onClick={() => setEditing(false)} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <dl className="divide-y divide-line px-4 sm:px-5">
            <ProfileField label="Name" icon={UserRound}>{identity.displayName ?? <Missing>Not provided</Missing>}</ProfileField>
            <ProfileField label="Email" icon={Mail}>{identity.email ?? <Missing>No email on file</Missing>}</ProfileField>
            {identity.canShowMarketplaceEmail ? <ProfileField label="Marketplace email" icon={Mail}>{identity.showMarketplaceEmail ? "Visible on your listings" : "Private"}</ProfileField> : null}
            <ProfileField label="Company" icon={Building2}>{identity.company ?? <Missing>Not provided</Missing>}</ProfileField>
            <ProfileField label="Member since" icon={CalendarDays}>{identity.joined ?? <Missing>Not available</Missing>}</ProfileField>
          </dl>
          {notice ? <p role="status" className="border-t border-line px-4 py-3 text-sm text-mint sm:px-5">{notice}</p> : null}
        </>
      )}
    </section>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="text-muted-ink">{children}</span>;
}

function ProfileField({ label, icon: Icon, children }: { label: string; icon: typeof UserRound; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-2 py-3.5 sm:grid-cols-[8.75rem_minmax(0,1fr)] sm:gap-3">
      <dt className="flex items-center gap-2 text-xs text-muted-ink"><Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-ink" /> {label}</dt>
      <dd className="min-w-0 pl-6 text-sm text-white/90 [overflow-wrap:anywhere] sm:pl-0">{children}</dd>
    </div>
  );
}
