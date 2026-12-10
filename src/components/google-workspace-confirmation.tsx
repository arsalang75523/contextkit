"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { accountReturnTo } from "@/lib/account-access";

type Details = { id: string; email: string; kind: "password" | "mailbox"; original: boolean };
const endpoint = "/api/dashboard/auth/google/confirmation";

export function GoogleWorkspaceConfirmation() {
  const [details, setDetails] = useState<Details>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [continuation, setContinuation] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      setDetails(await response.json());
    }).catch(() => { if (!controller.signal.aborted) setError("This confirmation is no longer available. Start again from Sign in."); });
    return () => controller.abort();
  }, []);
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details || busy) return;
    const form = event.currentTarget;
    const answer = new FormData(form).get("answer");
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: details.id, answer }) });
      const body = await response.json() as { ok?: boolean; returnTo?: string; error?: { code?: string } };
      if (!response.ok || body.ok !== true) {
        setError(body.error?.code === "google_confirmation_invalid" ? "That password or code did not match. Try again."
          : response.status === 429 ? "Too many attempts. Wait a few minutes, then start again."
          : "This confirmation expired or the account changed. Start again from Sign in.");
        return;
      }
      form.reset();
      const target = accountReturnTo(body.returnTo, "login") ?? "/dashboard/profile";
      setContinuation("/api/dashboard/auth/google?" + new URLSearchParams({ returnTo: target }));
    } catch { setError("Could not reach ContextKit. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  const password = details?.kind === "password";
  return <main className="mx-auto w-full max-w-lg px-4 py-10 sm:py-16">
    <section className="ck-surface space-y-5 p-6 sm:p-8" aria-labelledby="confirm-workspace">
      <p className="ck-kicker flex items-center gap-2 text-mint"><KeyRound aria-hidden="true" className="h-4 w-4" /> Workspace access</p>
      <h1 className="text-3xl font-semibold" id="confirm-workspace">{continuation ? "One workspace, two ways in" : "Confirm your workspace"}</h1>
      {!details && !error ? <p role="status">Loading confirmation...</p> : null}
      {details ? <p className="break-words text-sm text-muted-ink">{details.email}</p> : null}
      {continuation ? <>
        <p role="status">Your sign-in methods are connected. {password ? "Your email workspace is now the default for Google sign-in." : "To choose a password later, use Set or reset password in Profile."}</p>
        <button type="button" onClick={() => window.location.assign(continuation)} className="ck-button ck-button--primary">Continue with Google</button>
      </> : details ? <form onSubmit={confirm} className="grid gap-4">
        <p className="text-sm leading-6">{password ? "Enter your ContextKit password, not your Google password. This connects Google to the workspace that owns your skills and sales."
          : "Enter the six-digit code sent to this inbox to enable email sign-in for this Google workspace. The code expires in 10 minutes."}</p>
        {password && details.original ? <p className="text-sm text-muted-ink">Nothing moves between workspaces. If you have items in an older Google workspace, you can still open it separately.</p> : null}
        <label className="grid gap-2 text-sm font-medium">{password ? "ContextKit password" : "Email confirmation code"}
          <input className="ck-field px-3 text-base" name="answer" type={password ? "password" : "text"}
            inputMode={password ? undefined : "numeric"} autoComplete={password ? "current-password" : "one-time-code"}
            pattern={password ? undefined : "[0-9]{6}"} maxLength={password ? 128 : 6} required />
        </label>
        <button className="ck-button ck-button--primary" disabled={busy}>{busy ? "Confirming..." : "Connect sign-in methods"}</button>
        {password && details.original ? <button type="button" className="text-sm underline" onClick={() => window.location.assign("/api/dashboard/auth/google?workspace=original")}>Keep using my original Google workspace instead</button> : null}
      </form> : null}
      {error ? <p role="alert" className="text-sm text-coral">{error}</p> : null}
      <Link href="/dashboard/login" className="inline-block text-sm underline">Back to sign in</Link>
    </section>
  </main>;
}
