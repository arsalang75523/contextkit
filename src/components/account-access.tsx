"use client";

import Link from "next/link";
import { ArrowRight, Check, Eye, EyeOff, Fingerprint, KeyRound, LoaderCircle, Mail, ShieldCheck } from "lucide-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { dashboardPrincipal, type DashboardBrowserKey } from "@/components/dashboard-identity";
import { PasswordRecoveryDialog } from "@/components/password-recovery-dialog";
import { SocialLogin } from "@/components/social-login";
import { accountAccessHref, accountDestination, type AccessMode } from "@/lib/account-access";

const copy = {
  login: { number: "01", label: "Returning member", title: "Sign in to ContextKit", description: "Access your workspace, agent keys, and activity.", submit: "Sign in" },
  signup: { number: "02", label: "New workspace", title: "Create your account", description: "Choose how to register. After verification, we’ll open your profile.", submit: "Sign up with email" },
  "api-key": { number: "03", label: "Developer access", title: "Sign in with an API key", description: "Open a scoped session with an existing ContextKit key.", submit: "Continue with key" }
} as const;

const inputStyle = "min-h-12 w-full min-w-0 rounded-lg border border-line bg-ink/80 px-3.5 text-base text-white outline-none placeholder:text-white/35 focus:border-mint focus:ring-1 focus:ring-mint/60 sm:text-sm";
const primaryStyle = "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-mint px-4 text-sm font-semibold text-ink transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mint disabled:cursor-wait disabled:opacity-60";
const textLinkStyle = "rounded text-mint underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-mint";

class AccessError extends Error {
  constructor(readonly code?: string) { super(code); }
}

async function submitAccount(path: string, body: Record<string, string>) {
  const response = await fetch("/api/dashboard/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
    throw new AccessError(payload?.error?.code);
  }
  return response;
}

function accessErrorMessage(error: unknown) {
  if (!(error instanceof AccessError)) return "Could not connect to ContextKit. Please try again.";
  switch (error.code) {
    case "invalid_login": return "That email or password is incorrect.";
    case "account_exists": return "An account already exists for this email. Use the sign-in page instead.";
    case "invalid_verification_token": return "That code is incorrect or expired. Check the code or request a new one.";
    case "unauthorized":
    case "invalid_api_key": return "That API key is invalid or has been revoked.";
    case "rate_limited":
    case "auth_rate_limited": return "Too many attempts. Wait a few minutes before trying again.";
    default: return "We could not complete the request. Check your details and try again.";
  }
}

export function AccountAccess({ mode, returnTo, authError, verified = false }: {
  mode: AccessMode;
  returnTo?: string;
  authError?: string;
  verified?: boolean;
}) {
  const content = copy[mode];
  const intent = mode === "signup" ? "signup" : "login";
  const isSignup = mode === "signup";
  const isKey = mode === "api-key";
  const destination = accountDestination(intent, returnTo);
  const loginHref = accountAccessHref("login", isSignup ? destination : returnTo);
  const signupHref = accountAccessHref("signup", returnTo);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [verification, setVerification] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const pendingRef = useRef(false);

  async function perform(action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause) {
      setError(accessErrorMessage(cause));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function enterDashboard(credential?: DashboardBrowserKey) {
    try {
      if (credential) window.localStorage.setItem("contextkit_api_key", JSON.stringify(credential));
      else window.localStorage.removeItem("contextkit_api_key");
    } catch {
      // Session authentication does not rely on local storage.
    }
    window.location.replace(destination);
  }

  async function sendForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await perform(async () => {
      if (isKey) {
        const key = apiKey.trim();
        const response = await submitAccount("session", { apiKey: key });
        const payload = await response.json().catch(() => ({})) as { apiKeyId?: string };
        const principal = dashboardPrincipal({ status: "api-key", id: payload?.apiKeyId });
        enterDashboard(principal ? { key, principal } : undefined);
      } else if (isSignup) {
        const organization = company.trim();
        await submitAccount("signup", { email: email.trim(), password, name: name.trim(), ...(organization ? { company: organization } : {}) });
        setVerification(true);
      } else {
        try {
          await submitAccount("login", { email: email.trim(), password });
          enterDashboard();
        } catch (cause) {
          if (!(cause instanceof AccessError) || cause.code !== "email_not_verified") throw cause;
          setVerification(true);
          setNotice("Enter the code from your verification email. If it expired, request a new one below.");
        }
      }
    });
  }

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await perform(async () => {
      await submitAccount("verify-email", { email: email.trim(), code });
      try {
        await submitAccount("login", { email: email.trim(), password });
        enterDashboard();
      } catch {
        const retryHref = accountAccessHref("login", returnTo ?? "/dashboard/profile");
        window.location.replace(retryHref + "&verified=1");
      }
    });
  }

  return (
    <main className="relative isolate min-h-[calc(100svh-63px)] overflow-hidden px-4 py-8 sm:px-6 lg:py-14">
      <div aria-hidden="true" className="agent-grid pointer-events-none absolute inset-0 -z-10 opacity-50" />
      <div className="mx-auto grid max-w-xl overflow-hidden rounded-2xl border border-line bg-carbon/95 shadow-[0_30px_110px_rgba(0,0,0,0.43)] lg:max-w-5xl lg:grid-cols-[0.85fr_1.15fr]">
        <aside className="relative hidden min-w-0 flex-col overflow-hidden border-r border-line bg-[radial-gradient(ellipse_at_10%_90%,#15362c_0%,#0d1b1a_45%,#0d1315_82%)] p-9 lg:flex">
          <div className="flex items-center justify-between border-b border-white/10 pb-5 font-mono text-[10px] uppercase tracking-[0.2em] text-white/60">
            <span>ContextKit / Access</span>
            <span className="text-mint">{content.number}</span>
          </div>
          <div className="my-auto py-14">
            <div aria-hidden="true" className="relative mb-8 grid h-[92px] w-[92px] place-items-center rounded-2xl border border-mint/35 bg-mint/5 text-mint shadow-[0_0_60px_rgba(115,243,195,0.13)]">
              <div className="absolute -inset-3 rounded-[1.3rem] border border-mint/10" />
              <Fingerprint className="h-10 w-10 stroke-[1.35]" />
              <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-mint" />
            </div>
            <p className="font-mono text-[11px] uppercase tracking-[0.20em] text-mint">Identity & access</p>
            <h2 className="mt-4 text-balance text-[clamp(2.05rem,3.2vw,3rem)] font-semibold leading-[1.02] tracking-[-0.06em] text-white">Your workspace starts here.</h2>
            <p className="mt-5 max-w-[29ch] text-sm leading-6 text-white/65">Manage your agent keys, verified skills, and usage from one account.</p>
          </div>
          <div className="flex items-center gap-2 border-t border-white/10 pt-5 text-sm text-white/60"><ShieldCheck aria-hidden="true" className="h-4 w-4 text-mint" /> Wallet sign-in never requests a payment.</div>
        </aside>

        <section className="min-w-0 p-5 sm:p-9 lg:p-11" aria-labelledby="account-access-heading">
          <nav aria-label="Account access" className="mb-7 flex items-center gap-5 border-b border-line text-sm">
            {([["login", "Sign in", loginHref], ["signup", "Create account", signupHref]] as const).map(([item, label, href]) => (
              <Link key={item} href={href} aria-current={intent === item && !isKey ? "page" : undefined} className={`min-h-10 rounded-t px-0.5 pb-2 pt-2 outline-mint focus-visible:outline focus-visible:outline-2 ${intent === item && !isKey ? "border-b-2 border-mint text-mint" : "text-white/60 hover:text-white"}`}>{label}</Link>
            ))}
          </nav>

          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mint">{verification ? "Email verification" : content.label}</p>
          <h1 id="account-access-heading" className="mt-2 text-balance text-[clamp(1.85rem,6vw,2.7rem)] font-semibold leading-tight tracking-[-0.055em] text-white">{verification ? "Check your email" : content.title}</h1>
          <p className="mt-2 text-sm leading-6 text-white/65">{verification ? <>Enter the 6-digit code we sent to <strong className="font-medium text-white [overflow-wrap:anywhere]">{email}</strong>.</> : content.description}</p>

          {verified && !verification ? <p role="status" className="mt-4 flex items-center gap-2 rounded-lg border border-mint/25 bg-mint/5 p-3 text-sm text-mint"><Check className="h-4 w-4 shrink-0" aria-hidden="true" /> Email verified. Sign in to open your profile.</p> : null}

          {!isKey && !verification ? <SocialLogin intent={intent} returnTo={returnTo} authError={authError} disabled={pending} /> : null}

          {verification ? (
            <form onSubmit={(event) => void verifyEmail(event)} aria-busy={pending} className="mt-5 grid gap-3">
              <Field id="verify-code" label="Verification code">
                <input id="verify-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} className={`${inputStyle} font-mono tracking-[0.35em]`} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" required />
              </Field>
              <button type="submit" className={primaryStyle} disabled={pending || code.length !== 6}>Verify and continue <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <button type="button" disabled={pending} className={`min-h-11 ${textLinkStyle}`} onClick={() => void perform(async () => {
                  await submitAccount("resend-verification", { email: email.trim() });
                  setNotice("If verification is pending, a fresh code is on its way.");
                })}>Send a new code</button>
                <button type="button" disabled={pending} className={`min-h-11 ${textLinkStyle}`} onClick={() => { setVerification(false); setCode(""); setError(""); setNotice(""); }}>Back to {isSignup ? "sign up" : "sign in"}</button>
              </div>
            </form>
          ) : (
            <form onSubmit={(event) => void sendForm(event)} aria-busy={pending} className="mt-5 grid gap-4">
              {isSignup ? <div className="grid gap-4 sm:grid-cols-2">
                <Field id="account-name" label="Full name"><input id="account-name" name="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required className={inputStyle} placeholder="Avery Chen" /></Field>
                <Field id="account-company" label="Company (optional)"><input id="account-company" name="company" autoComplete="organization" value={company} onChange={(event) => setCompany(event.target.value)} maxLength={120} className={inputStyle} placeholder="Agent Lab" /></Field>
              </div> : null}
              {!isKey ? <Field id="account-email" label="Email address"><input id="account-email" name="email" type="email" autoComplete={isSignup ? "email" : "username"} autoCapitalize="none" value={email} onChange={(event) => setEmail(event.target.value)} required className={inputStyle} placeholder="you@example.com" /></Field> : null}
              <Field id="account-secret" label={isKey ? "ContextKit API key" : "Password"} action={!isKey && !isSignup ? <button type="button" onClick={() => setRecoveryOpen(true)} className={textLinkStyle}>Forgot password?</button> : undefined}>
                <div className="relative">
                  <input id="account-secret" name={isKey ? "apiKey" : "password"} type={revealed ? "text" : "password"} autoComplete={isKey ? "off" : isSignup ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} value={isKey ? apiKey : password} onChange={(event) => (isKey ? setApiKey : setPassword)(event.target.value)} minLength={isSignup ? 12 : undefined} maxLength={isKey ? undefined : 128} required className={`${inputStyle} pr-[3.5rem] ${isKey ? "font-mono" : ""}`} placeholder={isKey ? "ck_live_..." : isSignup ? "At least 12 characters" : "Your password"} />
                  <button type="button" className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-lg text-white/60 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint" onClick={() => setRevealed(!revealed)} aria-label={`${revealed ? "Hide" : "Show"} ${isKey ? "API key" : "password"}`}>{revealed ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}</button>
                </div>
              </Field>
              <button type="submit" className={primaryStyle} disabled={pending}>{pending ? <><LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Please wait</> : <>{content.submit} <ArrowRight className="h-4 w-4" aria-hidden="true" /></>}</button>
            </form>
          )}

          {notice ? <p role="status" className="mt-3 text-sm leading-6 text-mint">{notice}</p> : null}
          {error ? <p role="alert" className="mt-3 rounded-lg border border-coral/30 bg-coral/10 p-3 text-sm leading-6 text-coral">{error}</p> : null}

          {!verification ? <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm text-white/60">
            {isSignup ? <p>Already registered? <Link href={loginHref} className={textLinkStyle}>Sign in</Link></p> : <p>New to ContextKit? <Link href={signupHref} className={textLinkStyle}>Create an account</Link></p>}
            {!isSignup ? <Link href={isKey ? loginHref : accountAccessHref("api-key", returnTo)} className={`inline-flex items-center gap-1.5 ${textLinkStyle}`}>{isKey ? <Mail size={14} aria-hidden="true" /> : <KeyRound size={14} aria-hidden="true" />}{isKey ? "Use email or wallet" : "Use an API key"}</Link> : null}
          </div> : null}
        </section>
      </div>
      <PasswordRecoveryDialog open={recoveryOpen} initialEmail={email} onClose={() => setRecoveryOpen(false)} />
    </main>
  );
}

function Field({ id, label, action, children }: { id: string; label: string; action?: ReactNode; children: ReactNode }) {
  return <div className="min-w-0">
    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-sm">
      <label htmlFor={id} className="font-medium text-white/85">{label}</label>
      {action}
    </div>
    {children}
  </div>;
}
