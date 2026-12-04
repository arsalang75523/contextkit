"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<VerifyShell title="Verifying email..." />}>
      <VerifyEmailForm />
    </Suspense>
  );
}

function VerifyEmailForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("Check your email for the verification code.");
  const [error, setError] = useState("");
  const [verified, setVerified] = useState(false);
  const requestedToken = useRef("");

  useEffect(() => {
    const token = searchParams.get("token") ?? "";
    if (!token || requestedToken.current === token) return;
    requestedToken.current = token;

    void (async () => {
      const response = await fetch("/api/dashboard/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      if (!response.ok) {
        setError("This verification link is invalid or expired. You can enter the code below.");
        setStatus("");
        return;
      }
      setVerified(true);
      setStatus("Email verified");
    })().catch(() => setError("Could not connect to ContextKit. Try again."));
  }, [searchParams]);

  async function submitCode() {
    setError("");
    const response = await fetch("/api/dashboard/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code })
    });
    if (!response.ok) {
      setError("That code is incorrect or expired. Check the code and try again.");
      return;
    }
    setVerified(true);
    setStatus("Email verified");
  }

  return (
    <main className="grid min-h-[calc(100svh-63px)] place-items-start justify-items-center px-4 py-6 sm:place-items-center sm:px-5 sm:py-16">
      <section className="w-full min-w-0 max-w-xl rounded-xl border border-line bg-white/[0.035] p-4 sm:p-6">
        <p className="text-sm uppercase tracking-[0.22em] text-mint">Email Verification</p>
        <h1 className="mt-4 text-balance text-2xl font-semibold leading-tight text-white sm:text-3xl" aria-live="polite">{status || "Verification failed"}</h1>
        {!verified ? <form className="mt-6 grid min-w-0 gap-3" onSubmit={(event) => { event.preventDefault(); void submitCode().catch(() => setError("Could not connect to ContextKit. Try again.")); }}>
          <label className="grid gap-2 text-sm font-medium text-white/75">Email address
            <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" placeholder="you@company.com" required className="h-11 w-full min-w-0 rounded-md border border-line bg-ink/80 px-3 text-base text-white outline-none focus:border-mint sm:text-sm" />
          </label>
          <label className="grid gap-2 text-sm font-medium text-white/75">Verification code
            <input value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" pattern="[0-9]{6}" required className="h-11 w-full min-w-0 rounded-md border border-line bg-ink/80 px-3 font-mono text-base tracking-[0.35em] text-white outline-none focus:border-mint sm:text-sm" />
          </label>
          <button type="submit" className="h-11 rounded-md bg-mint px-5 text-sm font-medium text-ink">
            Verify code
          </button>
        </form> : <p className="mt-3 text-sm text-white/70">Sign in with your password to open your profile.</p>}
        {error ? <p role="alert" className="mt-4 rounded border border-coral/40 bg-coral/10 p-3 text-sm text-coral">{error}</p> : null}
        <a href={verified ? "/dashboard/login?verified=1&returnTo=%2Fdashboard%2Fprofile" : "/dashboard/login"} className="mt-6 inline-flex h-11 items-center rounded-md border border-mint/40 px-5 text-sm text-mint">
          {verified ? "Sign in and open profile" : "Go to sign in"}
        </a>
      </section>
    </main>
  );
}

function VerifyShell({ title }: { title: string }) {
  return (
    <main className="grid min-h-[calc(100svh-63px)] place-items-start justify-items-center px-4 py-6 sm:place-items-center sm:px-5 sm:py-16">
      <section className="w-full min-w-0 max-w-xl rounded-xl border border-line bg-white/[0.035] p-4 sm:p-6">
        <p className="text-sm uppercase tracking-[0.22em] text-mint">Email Verification</p>
        <h1 className="mt-4 text-3xl font-semibold text-white">{title}</h1>
      </section>
    </main>
  );
}
