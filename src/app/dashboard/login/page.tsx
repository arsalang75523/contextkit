"use client";

import { type ReactNode, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, LockKeyhole, Mail, ShieldCheck, Sparkles } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { PasswordRecoveryDialog } from "@/components/password-recovery-dialog";
import { SocialLogin } from "@/components/social-login";

type Mode = "login" | "signup" | "api-key";
type ResultMode = Mode | "verification";

export default function DashboardLoginPage() {
  const [mode, setMode] = useState<Mode>("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [result, setResult] = useState<object | null>(null);
  const [resultMode, setResultMode] = useState<ResultMode | null>(null);
  const [error, setError] = useState("");
  const [unverifiedEmail, setUnverifiedEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  async function perform(action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await action();
    } catch {
      setError("Could not connect to ContextKit. Check your connection and try again.");
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setResult(null);
    setResultMode(null);
    setError("");
    setUnverifiedEmail("");
    setVerificationCode("");
    setPassword("");
    setShowPassword(false);
  }

  async function submit() {
    setError("");
    setResult(null);
    setResultMode(null);
    const endpoint = mode === "signup" ? "/api/dashboard/signup" : mode === "login" ? "/api/dashboard/login" : "/api/dashboard/session";
    const body = mode === "signup"
      ? { email, password, name: name.trim(), ...(company.trim() ? { company: company.trim() } : {}) }
      : mode === "login" ? { email, password } : { apiKey };
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      if (payload.error && typeof payload.error === "object" && "code" in payload.error && payload.error.code === "email_not_verified") {
        setUnverifiedEmail(email);
      }
      setError(JSON.stringify(payload, null, 2));
      return;
    }
    if (mode === "api-key") {
      window.localStorage.setItem("contextkit_api_key", apiKey);
    }
    if (mode === "signup") {
      setUnverifiedEmail(email);
      setResult(payload);
      setResultMode(mode);
      return;
    }
    window.location.href = authenticationDestination();
  }

  function resendVerification() { return perform(resendVerificationRequest); }
  function verifyCode() { return perform(verifyCodeRequest); }

  async function resendVerificationRequest() {
    setError("");
    setResult(null);
    const response = await fetch("/api/dashboard/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: unverifiedEmail || email })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setError(JSON.stringify(payload, null, 2));
      return;
    }
    setResult(payload);
    setResultMode("verification");
  }

  async function verifyCodeRequest() {
    setError("");
    const response = await fetch("/api/dashboard/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: unverifiedEmail || email, code: verificationCode })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setError(JSON.stringify(payload, null, 2));
      return;
    }
    setResult({ ...payload, message: "Email verified. You can login now." });
    setResultMode("login");
    setMode("login");
    setPassword("");
    setVerificationCode("");
    setUnverifiedEmail("");
  }

  const modeCopy = {
    signup: {
      eyebrow: "Create workspace",
      title: "Start with a secure context workspace.",
      description: "Verify your email, create scoped keys, and run memory plus evidence-gated skill tools.",
      action: "Create account"
    },
    login: {
      eyebrow: "Dashboard access",
      title: "Continue your agent operations.",
      description: "Sign in to manage keys, credits, usage, webhooks, and production context workflows.",
      action: "Sign in"
    },
    "api-key": {
      eyebrow: "API key session",
      title: "Use an existing scoped key.",
      description: "Enter a ContextKit API key to open a local dashboard session on this device.",
      action: "Continue with key"
    },
  } as const;
  const activeCopy = modeCopy[mode];

  return (
    <main className="relative min-h-[calc(100svh-63px)] overflow-hidden px-3 py-5 sm:px-5 sm:py-8 lg:py-12">
      <div className="agent-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -left-40 top-20 h-[32rem] w-[32rem] rounded-full bg-mint/10 blur-[100px]" />
      <div className="pointer-events-none absolute -right-40 bottom-0 h-[28rem] w-[28rem] rounded-full bg-aqua/[0.08] blur-[100px]" />
      <section className="relative mx-auto grid w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.13] bg-carbon/80 shadow-[0_30px_100px_rgba(0,0,0,0.4)] backdrop-blur-xl sm:rounded-[1.6rem] lg:min-h-[min(720px,calc(100vh-8rem))] lg:max-w-6xl lg:grid-cols-[0.84fr_1.16fr]">
        <aside className="relative hidden overflow-hidden border-r border-line p-12 lg:block">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(115,243,195,0.12),transparent_25rem)]" />
          <div className="relative flex h-full flex-col">
            <Link href="/" className="inline-flex w-fit items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-white/48 transition hover:text-mint"><ArrowLeft className="h-3.5 w-3.5" /> ContextKit</Link>
            <div className="mt-12 max-w-sm lg:mt-16">
              <div className="grid h-12 w-12 place-items-center rounded-2xl border border-mint/30 bg-mint/10"><Sparkles className="h-5 w-5 text-mint" /></div>
              <p className="mt-7 font-mono text-[11px] uppercase tracking-[0.18em] text-mint">Agent workspace</p>
              <h2 className="mt-4 text-balance text-3xl font-semibold leading-[1.02] tracking-[-0.045em] text-white sm:text-4xl">The control plane for agent memory and verified skills.</h2>
              <p className="mt-5 leading-7 text-white/58">Keys, credits, usage, OAuth, and proof-gated skill compilation in one operational surface.</p>
            </div>
            <div className="mt-8 space-y-3">
              <TrustItem text="Scoped keys for production agents" />
              <TrustItem text="Email verification before access" />
              <TrustItem text="Private drafts first; public only after approval" />
            </div>
          </div>
        </aside>

        <div className="relative min-w-0 p-4 sm:p-8 lg:p-12">
          <div className="mx-auto min-w-0 max-w-md">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-aqua">{activeCopy.eyebrow}</p>
              <span className="hidden items-center gap-2 rounded-full border border-mint/20 bg-mint/[0.06] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-mint sm:inline-flex"><span className="h-1.5 w-1.5 rounded-full bg-mint motion-safe:animate-pulse" /> Secure</span>
            </div>
            <h1 className="mt-3 text-balance text-[clamp(1.65rem,6.5vw,2.25rem)] font-semibold leading-tight tracking-[-0.04em] text-white">{activeCopy.title}</h1>
            <p className="mt-2 max-w-sm text-sm leading-6 text-white/65 sm:mt-3 sm:text-base sm:leading-7">{activeCopy.description}</p>

            <div className="mt-5 grid grid-cols-3 gap-1 rounded-xl border border-line bg-ink/55 p-1 sm:mt-7" role="group" aria-label="Account access method">
              {[["signup", "Sign up"], ["login", "Sign in"], ["api-key", "API key"]].map(([key, label]) => (
                <button key={key} type="button" aria-pressed={mode === key} disabled={pending} onClick={() => switchMode(key as Mode)} className={`min-h-11 rounded-lg px-1 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint disabled:opacity-65 ${mode === key ? "bg-mint text-ink shadow-[0_8px_20px_rgba(115,243,195,0.15)]" : "text-white/70 hover:bg-white/[0.06] hover:text-white"}`}>
                  {label}
                </button>
              ))}
            </div>
            {mode !== "api-key" ? <SocialLogin /> : null}

            <form className="mt-4 grid min-w-0 gap-4 sm:mt-6" aria-busy={pending} onSubmit={(event) => { event.preventDefault(); void perform(submit); }}>
              {mode !== "api-key" ? (
                <>
                  {mode === "signup" ? <div className="grid gap-4 sm:grid-cols-2"><Field id="account-name" label="Your name"><input id="account-name" name="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Avery Chen" autoComplete="name" maxLength={80} required className="auth-input" /></Field><Field id="account-company" label="Company or project (optional)"><input id="account-company" name="company" value={company} onChange={(event) => setCompany(event.target.value)} placeholder="Agent Lab" autoComplete="organization" maxLength={120} className="auth-input" /></Field></div> : null}
                  <Field id="account-email" label="Work email" icon={<Mail className="h-4 w-4" />}><input id="account-email" name="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" autoComplete={mode === "login" ? "username" : "email"} autoCapitalize="none" spellCheck={false} type="email" required className="auth-input" /></Field>
                  <Field id="account-password" label="Password" icon={<LockKeyhole className="h-4 w-4" />}><div className="flex min-w-0 items-center"><input id="account-password" name="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "signup" ? "12+ characters" : "Your password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={mode === "signup" ? 12 : undefined} maxLength={128} type={showPassword ? "text" : "password"} required className="auth-input border-0 bg-transparent pr-0 focus:border-0" /><button type="button" onClick={() => setShowPassword((value) => !value)} className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-white/65 transition hover:bg-white/[0.07] hover:text-mint focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-mint" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></Field>
                  {mode === "login" ? <button type="button" onClick={() => setRecoveryOpen(true)} className="-my-2 inline-flex min-h-11 w-fit items-center rounded-md text-sm text-aqua transition hover:text-mint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint">Forgot password?</button> : null}
                </>
              ) : null}
              {mode === "api-key" ? <Field id="account-api-key" label="ContextKit API key" icon={<KeyRound className="h-4 w-4" />}><input id="account-api-key" name="apiKey" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="ck_live_..." autoComplete="off" autoCapitalize="none" spellCheck={false} required className="auth-input font-mono" /></Field> : null}
              <button type="submit" disabled={pending} className="mt-2 inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-mint px-5 text-sm font-semibold text-ink transition hover:bg-white focus:outline-none focus:ring-2 focus:ring-mint focus:ring-offset-2 focus:ring-offset-carbon disabled:cursor-wait disabled:opacity-60">{pending ? "Please wait…" : activeCopy.action}<ArrowRight className="h-4 w-4" /></button>
            </form>

            {mode === "signup" ? <p className="mt-5 text-sm leading-6 text-white/48">Email verification is required before dashboard access or API-key creation.</p> : null}
            {unverifiedEmail ? (
              <div className="mt-6 rounded-xl border border-aqua/25 bg-aqua/[0.07] p-4">
                <div className="flex gap-3">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-aqua" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Verify your email</p>
                    <p className="mt-1 text-sm leading-6 text-white/65 [overflow-wrap:anywhere]">Enter the 6-digit code sent to {unverifiedEmail}.</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:flex">
                  <input value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, "").slice(0, 6))} aria-label="Email verification code" autoComplete="one-time-code" placeholder="000000" inputMode="numeric" className="col-span-2 h-11 min-w-0 flex-1 rounded-lg border border-aqua/25 bg-ink/80 px-3 font-mono text-sm tracking-[0.28em] text-white outline-none focus:border-aqua" />
                  <button type="button" onClick={verifyCode} disabled={pending || verificationCode.length !== 6} className="min-h-11 rounded-lg bg-aqua px-4 text-sm font-medium text-ink disabled:opacity-60">Verify</button>
                  <button type="button" onClick={resendVerification} disabled={pending} className="min-h-11 rounded-lg border border-aqua/35 px-4 text-sm text-aqua transition hover:bg-aqua/10 disabled:opacity-60">Resend</button>
                </div>
              </div>
            ) : null}
            {result ? <div className="mt-6 rounded-xl border border-mint/25 bg-mint/[0.06] p-4"><div className="flex gap-3"><Check className="mt-0.5 h-4 w-4 text-mint" /><p className="text-sm leading-6 text-mint">{resultMode === "signup" ? "Account created. Check your email for the verification code." : resultMode === "login" ? "Email verified. You can sign in now." : "A fresh verification code was requested."}</p></div><details className="mt-3"><summary className="cursor-pointer text-xs text-white/45 hover:text-white/70">View response details</summary><div className="mt-3"><CodeBlock code={JSON.stringify(result, null, 2)} /></div></details></div> : null}
            {error ? <div role="alert" className="mt-5 rounded-xl border border-coral/35 bg-coral/[0.08] p-4"><p className="text-sm font-medium text-coral">The request could not be completed.</p><pre className="mt-2 whitespace-pre-wrap font-mono text-xs leading-5 text-coral/80 [overflow-wrap:anywhere]">{error}</pre></div> : null}
          </div>
        </div>
      </section>
      <PasswordRecoveryDialog open={recoveryOpen} initialEmail={email} onClose={() => setRecoveryOpen(false)} />
    </main>
  );
}

function Field({ id, label, icon, children }: { id: string; label: string; icon?: ReactNode; children: ReactNode }) {
  return <div className="min-w-0"><label htmlFor={id} className="mb-2 flex items-center gap-2 text-sm font-medium text-white/72">{icon ? <span className="text-mint" aria-hidden="true">{icon}</span> : null}{label}</label><div className="overflow-hidden rounded-xl border border-line bg-ink/70 transition focus-within:border-mint/65 focus-within:shadow-[0_0_0_3px_rgba(115,243,195,0.08)]">{children}</div></div>;
}

function TrustItem({ text }: { text: string }) {
  return <div className="flex items-center gap-3 text-sm text-white/62"><span className="grid h-5 w-5 place-items-center rounded-full border border-mint/25 bg-mint/[0.07]"><ShieldCheck className="h-3 w-3 text-mint" /></span>{text}</div>;
}

function authenticationDestination() {
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  // OAuth redirects are the only non-dashboard destination accepted here.
  return returnTo?.startsWith("/oauth/authorize?") ? returnTo : "/dashboard";
}
