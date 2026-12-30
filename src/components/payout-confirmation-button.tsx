"use client";

import { ArrowRight, Wallet, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

type PayoutReview = { amountUsd: number; destination: string; chain: "base" | "robinhood" };

export function PayoutConfirmationButton({
  amountUsd,
  destination,
  chain = "base",
  disabled,
  className,
  children,
  onConfirm
}: Omit<PayoutReview, "chain"> & { chain?: PayoutReview["chain"];
  disabled: boolean;
  className: string;
  children: ReactNode;
  onConfirm: () => void | Promise<void>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<PayoutReview | null>(null);
  const detailsChanged = review && (disabled || review.amountUsd !== amountUsd || review.destination !== destination || review.chain !== chain);
  const asset = review?.chain === "robinhood" ? "USDG" : "USDC";
  const network = review?.chain === "robinhood" ? "Robinhood Chain" : "Base";

  useEffect(() => {
    const modal = dialog.current;
    if (!review || !modal || modal.open) return;
    modal.showModal();
    cancel.current?.focus({ preventScroll: true });
  }, [review]);

  function dismiss() {
    dialog.current?.close();
  }

  function confirm() {
    if (!review || detailsChanged || !dialog.current?.open) return;
    dismiss();
    void onConfirm();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-controls={id}
        className={className}
        onClick={() => setReview({ amountUsd, destination, chain })}
      >
        {children}
      </button>
      <dialog
        id={id}
        ref={dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-carbon p-0 text-white shadow-[0_24px_90px_rgba(0,0,0,0.65)] backdrop:bg-ink/80 backdrop:backdrop-blur-sm"
        onClose={() => {
          setReview(null);
          trigger.current?.focus({ preventScroll: true });
        }}
        onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
      >
        {review ? (
          <div>
            <header className="flex items-start gap-3 border-b border-line bg-gradient-to-br from-amber/[0.11] via-carbon to-carbon p-4 sm:p-5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber/25 bg-amber/10 text-amber" aria-hidden="true"><Wallet className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber">Seller payout</p>
                <h2 id={`${id}-title`} className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">Confirm {asset} payout</h2>
              </div>
              <button type="button" onClick={dismiss} aria-label="Close payout review" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line text-white/75 transition hover:bg-white/[0.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>
            <div className="space-y-4 p-4 sm:p-5">
              <p id={`${id}-description`} className="text-sm leading-6 text-white/70">Check the amount and verified receiving wallet. The request is submitted only when you confirm.</p>
              <dl className="overflow-hidden rounded-xl border border-line bg-ink/55">
                <div className="flex flex-wrap items-end justify-between gap-3 p-3 sm:p-4">
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-white/65">Payout amount</dt>
                    <dd className="mt-1 flex items-baseline gap-2 font-mono tabular-nums"><span className="text-2xl font-semibold leading-none sm:text-3xl">{review.amountUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}</span><span className="text-xs font-semibold text-mint">{asset}</span></dd>
                  </div>
                  <div>
                    <dt className="sr-only">Network</dt>
                    <dd className="inline-flex items-center gap-1.5 rounded-full border border-aqua/25 bg-aqua/[0.08] px-2.5 py-1 text-xs font-medium text-aqua"><span className="h-1.5 w-1.5 rounded-full bg-aqua" aria-hidden="true" />{network}</dd>
                  </div>
                </div>
                <div className="border-t border-line p-3 sm:p-4">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-white/65">Receiving wallet</dt>
                  <dd className="mt-1 select-text break-all font-mono text-sm leading-6 text-white/90" dir="ltr">{review.destination}</dd>
                </div>
              </dl>
              {detailsChanged ? <p role="status" className="rounded-lg border border-amber/25 bg-amber/[0.08] px-3 py-2 text-sm leading-5 text-amber">Payout details changed. Close this window and review the updated request.</p> : null}
            </div>
            <footer className="grid grid-cols-[1fr_1.25fr] gap-2 border-t border-line bg-ink/40 p-4 sm:gap-3 sm:px-5">
              <button ref={cancel} type="button" onClick={dismiss} className="min-h-11 rounded-lg border border-line px-2 py-2 text-sm font-medium text-white/85 transition hover:bg-white/[0.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber sm:px-3">Cancel</button>
              <button type="button" disabled={Boolean(detailsChanged)} onClick={confirm} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-amber px-2 py-2 text-sm font-semibold text-ink transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45 sm:px-3">
                Confirm payout <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </footer>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
