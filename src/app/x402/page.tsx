import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd } from "@/lib/pricing";
import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Architecture } from "@/components/architecture";
import { CodeBlock } from "@/components/code-block";
import { apiCreditCommand } from "@/lib/api-command";

export const metadata: Metadata = {
  title: "ContextKit x402",
  description: "Direct ContextKit x402 on Base USDC and Robinhood USDG where enabled.",
  alternates: { canonical: "/x402" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit x402",
    description: "Paid agent context infrastructure for autonomous workflows.",
    url: "/x402"
  }
};

const flow = [
  "The agent requests a ContextKit quote on an enabled route.",
  "The agent signs the exact quoted amount on Base USDC or Robinhood USDG.",
  "ContextKit tracks the original operation and checks the on-chain receipt.",
  "Resume the funded operation with its original token, without paying again.",
  "The agent receives typed context JSON or a complete validated skill repository with checksums."
];

const stages = ["Request", "Settlement", "Receipt", "Resume", "Delivery"] as const;

const command = apiCreditCommand("handoff", {
  messages: [{ role: "user", content: "Continue this deployment handoff for another AI agent." }]
});

export default function X402Page() {
  return (
    <main className="mx-auto max-w-[1360px] px-[5vw] pb-14 pt-6 [overflow-wrap:anywhere] sm:pt-8">
      <header className="ck-masthead grid grid-cols-1 items-end gap-6 px-4 py-6 sm:px-8 sm:py-9 md:grid-cols-[minmax(0,1fr)_minmax(12rem,0.42fr)]">
        <div className="min-w-0">
          <p className="ck-kicker ck-index-mark">x402 / agent payments</p>
          <h1 className="mt-4 max-w-[17ch] text-balance text-[clamp(2.25rem,5.4vw,4.4rem)] font-medium leading-[1.02] tracking-[-0.04em] text-white"><span className="text-white/45">x402.</span> Payment is part of the request.</h1>
          <p className="mt-4 max-w-xl leading-7 text-white/70">When x402 is enabled, ContextKit verifies settlement before running the operation.</p>
          <Link href="/pricing" className="ck-button ck-button--primary mt-5">View endpoint pricing <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
        <div className="ck-console min-w-0 p-4">
          <p className="ck-kicker border-b border-line pb-3 text-aqua">Direct checkout</p>
          <dl className="divide-y divide-line text-sm">
            {[{ label: "Payment rail", value: "x402" }, { label: "Settlement", value: "Base USDC / Robinhood USDG" }, { label: "Response", value: "Typed JSON" }].map(({ label, value }) => (
              <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5"><dt className="text-muted-ink">{label}</dt><dd className="font-medium text-white">{value}</dd></div>
            ))}
          </dl>
        </div>
      </header>
      <section className="mt-8 sm:mt-12">
        <header className="ck-heading-frame px-4 py-4 sm:px-6 sm:py-5">
          <p className="ck-kicker text-aqua">01 / Settlement</p>
          <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-[-0.04em] text-white sm:text-4xl">From payment challenge to typed response.</h2>
        </header>
        <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,0.78fr)_minmax(0,1.22fr)]">
          <div className="ck-surface min-w-0 space-y-4 p-4 leading-7 text-white/70 sm:p-6">
            <p>x402 lets AI agents pay for infrastructure at request time instead of relying on accounts, invoices, or monthly SaaS plans.</p>
            <p>For ContextKit, that means an agent can buy memory operations, compile completed work with proof, push immutable source versions, inspect manifests, or clone a validated repository exactly when needed.</p>
            <p>ContextKit does not ask users to paste an x402 password. Wallet-only access is available for Core and Search where enabled. Marketplace writes and purchases need a ContextKit account key.</p>
            <p className="border-t border-line pt-4 text-sm leading-6 text-white/75">Compile a private draft for {formatPrice(skillCompilePriceUsd)}. Public listing requires explicit approval; verified Skill installation costs {formatPrice(skillBuyPriceUsd)} once.</p>
          </div>
          <div className="ck-rail min-w-0 overflow-hidden">
            <h3 className="ck-kicker border-b border-line px-4 py-3 text-aqua sm:px-5">Payment flow</h3>
            <ol className="divide-y divide-line">
              {flow.map((step, index) => (
                <li key={step} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 px-4 py-3.5 sm:px-5">
                  <span aria-hidden="true" className="font-mono text-xs text-mint">{String(index + 1).padStart(2, "0")}</span>
                  <div><p className="ck-kicker text-aqua">{stages[index]}</p><p className="mt-1 text-sm leading-6 text-white/75">{step}</p></div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>
      <section className="ck-console mt-7 min-w-0 p-3 sm:mt-10 sm:p-5">
        <p className="ck-kicker ck-index-mark">02 / Account credit alternative</p>
        <h2 className="mb-4 mt-2 text-xl font-semibold text-white">Make a paid handoff.</h2>
        <CodeBlock code={command} />
      </section>
      <section className="ck-surface mt-7 grid gap-3 p-4 sm:mt-10 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-5">
        <div><p className="ck-kicker text-aqua">Native x402 / preview</p><h2 className="mt-2 text-xl font-semibold text-white">Base USDC and Robinhood USDG</h2>
          <p className="mt-2 text-sm leading-6 text-muted-ink">Check the live catalog before making a wallet payment. If checkout is disabled, use an account key with available credits.</p></div>
        <div className="flex flex-wrap gap-3"><Link href="/api/public/native-x402" className="ck-button">Service catalog</Link><Link href="/native-x402.md" className="ck-button">Agent guide</Link></div>
      </section>
      <section className="mt-7 min-w-0 sm:mt-10">
        <h2 className="ck-kicker mb-3 border-t border-line pt-4 text-aqua">03 / Request architecture</h2>
        <Architecture />
      </section>
    </main>
  );
}
