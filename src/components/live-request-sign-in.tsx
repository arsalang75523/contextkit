"use client";

import Link from "next/link";
import { LockKeyhole, X } from "lucide-react";
import type { RefObject } from "react";
import { GoogleMark } from "@/components/google-mark";
import { accountAccessHref } from "@/lib/account-access";

type LiveSurface = "demo" | "playground";

export function LiveRequestSignIn({ surface, dialogRef, triggerRef }: {
  surface: LiveSurface;
  dialogRef: RefObject<HTMLDialogElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const id = `${surface}-sign-in`;
  const label = surface === "demo" ? "Demo" : "Playground";
  const returnTo = `/${surface}`;
  const googleHref = "/api/dashboard/auth/google?" + new URLSearchParams({ intent: "login", returnTo });

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onClose={() => triggerRef.current?.focus({ preventScroll: true })}
      onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-carbon p-0 text-white shadow-xl backdrop:bg-ink/80 backdrop:backdrop-blur-sm"
    >
      <div>
        <header className="flex items-start gap-3 border-b border-line bg-gradient-to-br from-mint/10 to-carbon p-4 sm:p-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-mint/25 bg-mint/10 text-mint" aria-hidden="true"><LockKeyhole className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-mint">{label} / Live execution</p>
            <h2 id={`${id}-title`} className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">Sign in to run this request</h2>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} className="ck-button ck-button--quiet ck-button--compact min-h-11 w-11 shrink-0" aria-label="Close sign-in dialog"><X className="h-4 w-4" aria-hidden="true" /></button>
        </header>
        <div className="space-y-4 p-4 sm:p-5">
          <p id={`${id}-description`} className="text-sm leading-6 text-muted-ink">Sign in to use your daily {label} allowance. After signing in, you can return here to run a request.</p>
          <a href={googleHref} className="ck-button ck-button--secondary w-full"><GoogleMark /> Continue with Google</a>
          <Link href={accountAccessHref("login", returnTo)} className="inline-flex min-h-11 items-center text-sm text-muted-ink underline underline-offset-4 hover:text-white">Other sign-in options</Link>
        </div>
      </div>
    </dialog>
  );
}
