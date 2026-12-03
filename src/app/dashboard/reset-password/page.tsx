"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<ResetPasswordShell />}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    setMessage("");
    if (password !== passwordConfirmation) {
      setError("New password and confirmation do not match.");
      return;
    }
    const response = await fetch("/api/dashboard/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password, passwordConfirmation })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setError(JSON.stringify(payload, null, 2));
      return;
    }
    setMessage("Password updated. You can login now.");
    setPassword("");
    setPasswordConfirmation("");
  }

  return (
    <main className="grid min-h-[calc(100svh-63px)] place-items-start justify-items-center px-4 py-6 sm:place-items-center sm:px-5 sm:py-16">
      <section className="w-full min-w-0 max-w-xl rounded-xl border border-line bg-white/[0.035] p-4 sm:p-6">
        <p className="text-sm uppercase tracking-[0.22em] text-mint">Password Reset</p>
        <h1 className="mt-4 text-balance text-2xl font-semibold leading-tight text-white sm:text-3xl">Set a new ContextKit password.</h1>
        <p className="mt-3 text-sm leading-6 text-white/55">
          This link expires in 15 minutes. If it is expired, request a new reset email from the login page.
        </p>
        <form className="mt-6 grid gap-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="grid gap-2 text-sm font-medium text-white/75">Reset token
            <input value={token} onChange={(event) => setToken(event.target.value)} placeholder="Token from email link" autoComplete="off" spellCheck={false} required className="h-11 w-full min-w-0 rounded-md border border-line bg-ink/80 px-3 font-mono text-base text-white outline-none focus:border-mint sm:text-sm" />
          </label>
          <div className="grid gap-2 text-sm font-medium text-white/75">
            <label htmlFor="reset-new-password">New password</label>
            <div className="flex min-w-0 overflow-hidden rounded-md border border-line bg-ink/80 focus-within:border-mint">
              <input id="reset-new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="12+ characters" type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={12} required className="h-11 min-w-0 flex-1 bg-transparent px-3 text-base text-white outline-none sm:text-sm" />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-pressed={showPassword} className="min-h-11 min-w-11 shrink-0 px-3 text-xs font-medium text-white/70 hover:text-mint focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-mint">
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          <label className="grid gap-2 text-sm font-medium text-white/75">Confirm new password
            <input value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} type={showPassword ? "text" : "password"} autoComplete="new-password" required className="h-11 w-full min-w-0 rounded-md border border-line bg-ink/80 px-3 text-base text-white outline-none focus:border-mint sm:text-sm" />
          </label>
          <button type="submit" className="h-11 rounded-md bg-mint px-5 text-sm font-medium text-ink">
            Reset password
          </button>
        </form>
        {message ? <p role="status" className="mt-4 rounded border border-mint/30 bg-mint/10 p-3 text-sm text-mint">{message}</p> : null}
        {error ? <pre role="alert" className="mt-4 whitespace-pre-wrap rounded border border-coral/40 bg-coral/10 p-3 text-xs text-coral [overflow-wrap:anywhere]">{error}</pre> : null}
      </section>
    </main>
  );
}

function ResetPasswordShell() {
  return (
    <main className="grid min-h-[calc(100svh-63px)] place-items-start justify-items-center px-4 py-6 sm:place-items-center sm:px-5 sm:py-16">
      <section className="w-full min-w-0 max-w-xl rounded-xl border border-line bg-white/[0.035] p-4 sm:p-6">
        <p className="text-sm uppercase tracking-[0.22em] text-mint">Password Reset</p>
        <h1 className="mt-4 text-3xl font-semibold text-white">Loading reset form...</h1>
      </section>
    </main>
  );
}
