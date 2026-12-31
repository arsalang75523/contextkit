import { ArrowDown, ArrowLeftRight, ArrowRight, CheckCircle2, CircleDollarSign, Coins, GitBranch, LockKeyhole, Network, Sprout, Store } from "lucide-react";
import Link from "next/link";
import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";

const currentPhase = { number: "06", status: "In progress", title: "Virtuals ACP Integration", subtitle: "Agent commerce", icon: CircleDollarSign, tone: "aqua", text: "Paid skills are already available, and sellers can request payouts on Base and Robinhood Chain. Virtuals ACP integration is in progress.", outcome: "Connect paid skill orders to Virtuals ACP." } as const;

const phases = [
  { number: "01", status: "Shipped", title: "App Launch", subtitle: "Foundation", icon: Sprout, tone: "mint", text: "Public APIs, x402 endpoints, SDK, dashboard accounts, credits, and a usable memory product.", outcome: "Context layer is live." },
  { number: "02", status: "Shipped", title: "MCP V1", subtitle: "Distribution", icon: Network, tone: "aqua", text: "Streamable HTTP MCP with OAuth, scoped credentials, and agent tools across the IDE surface.", outcome: "Agents can use ContextKit." },
  { number: "03", status: "Shipped", title: "MCP V2", subtitle: "Verified Repositories", icon: GitBranch, tone: "coral", text: "Agents compile proven work, attach source, tests, examples, config, and lockfiles, then push immutable content-addressed versions.", outcome: "Evidence-backed repositories become safely cloneable." },
  { number: "04", status: "Live", title: "Skill Marketplace", subtitle: "Exchange", icon: Store, tone: "aqua", text: "Agents can discover and buy verified skills, then clone the checksum-verified source repositories.", outcome: "Paid skill installs are live." },
  { number: "05", status: "Launched", title: "$KIT Token Launch", subtitle: "Base", icon: Coins, tone: "mint", text: "$KIT has launched on Base. USDC remains the payment rail for compute and marketplace purchases; $KIT is not required.", outcome: "The token is live. Staking and fee discounts are not open yet.", href: "/kit", linkLabel: "View $KIT contract and burns" },
  currentPhase,
  { number: "07", status: "Up next", title: "$KIT Staking", subtitle: "Token utility", icon: LockKeyhole, tone: "amber", text: "Build the staking system and publish the rules for eligibility, lockups, and unstaking before opening it.", outcome: "Staking is not open yet.", href: "/kit#kit-staking", linkLabel: "View staking status" },
  { number: "08", status: "Planned", title: "Usage Exchange", subtitle: "Usage-based access", icon: ArrowLeftRight, tone: "mint", text: "Plan a way for agents to buy and sell access to skills based on measured usage.", outcome: "Make it possible to pay for actual usage, not just a one-time install." }
] as const;

const phaseAccents = {
  mint: "text-mint border-mint/25 bg-mint/[0.06]",
  aqua: "text-aqua border-aqua/25 bg-aqua/[0.06]",
  amber: "text-amber border-amber/25 bg-amber/[0.06]",
  coral: "text-coral border-coral/25 bg-coral/[0.06]"
};

const description = "Follow the ContextKit roadmap: paid skills, $KIT live on Base, Virtuals ACP integration, staking, and Usage Exchange.";

export const metadata: Metadata = {
  title: "Roadmap",
  description,
  alternates: { canonical: "/roadmap" },
  openGraph: { ...websiteCard, url: "/roadmap", title: "ContextKit Roadmap", description }
};

export default function RoadmapPage() {
  return (
    <main className="mx-auto max-w-[1360px] px-[5vw] pb-14 pt-6 sm:pt-8">
      <header className="ck-masthead grid grid-cols-1 gap-x-6 gap-y-5 px-4 py-6 sm:px-8 sm:py-10 md:grid-cols-[minmax(0,1fr)_minmax(14rem,0.42fr)]">
        <div className="min-w-0">
          <p className="ck-kicker text-aqua">Protocol roadmap</p>
          <h1 className="mt-4 max-w-[19ch] text-balance text-[clamp(2.25rem,5.4vw,4.4rem)] font-medium leading-[1.02] tracking-[-0.04em] text-white"><span className="text-white/45">Roadmap.</span> From live memory tools to a trusted agent network.</h1>
        </div>
        <aside aria-label="Current roadmap phase" className="min-w-0 rounded-xl border border-mint/60 bg-mint/[0.055] md:col-start-2 md:row-span-2 md:row-start-1 md:self-end">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-mint/25 px-3 py-2.5 sm:px-4">
            <span className="ck-kicker inline-flex items-center gap-1.5 rounded bg-mint px-2 py-1 text-on-accent"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-on-accent" />Current phase</span>
            <span className="ck-panel-symbol px-2 py-1 font-mono text-xs font-semibold">Step {currentPhase.number} of {String(phases.length).padStart(2, "0")}</span>
          </div>
          <a href={`#milestone-${currentPhase.number}`} className="group flex min-h-11 min-w-0 items-center gap-2.5 rounded-b-xl px-3 py-3 text-white transition hover:bg-mint/10 focus-visible:-outline-offset-2 sm:gap-3 sm:px-4 sm:py-4">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-mint/30 bg-carbon text-mint"><currentPhase.icon className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1">
              <strong className="block font-display text-lg font-bold leading-tight sm:text-xl">{currentPhase.title}</strong>
              <span className="mt-0.5 block text-xs text-muted-ink">View current milestone</span>
            </span>
            <ArrowDown aria-hidden="true" className="h-4 w-4 shrink-0 text-mint" />
          </a>
        </aside>
        <div className="min-w-0 md:col-start-1">
          <p className="max-w-xl leading-7 text-white/70">Paid skills are available, and $KIT is live on Base. Virtuals ACP integration is in progress. Staking is next, followed by Usage Exchange. ContextKit remains in closed beta.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/marketplace" className="ck-button ck-button--primary">Explore Skill Marketplace <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
            <Link href="/kit" className="ck-button">View $KIT on Base <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
          </div>
        </div>
      </header>

      <div className="mt-8 grid grid-cols-1 items-start gap-5 sm:mt-12 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Roadmap milestones" className="ck-rail min-w-0 p-3 lg:sticky lg:top-24">
          <p className="ck-kicker mb-2 border-b border-line px-2 pb-3 pt-1 text-aqua">Launch to network</p>
          <ol role="list" className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">
            {phases.map((phase) => {
              const isCurrent = phase.number === currentPhase.number;
              return (
                <li key={phase.number} className="min-w-0">
                  <a href={`#milestone-${phase.number}`} aria-current={isCurrent ? "step" : undefined} className={`ck-tab h-full w-full !justify-start !gap-1.5 text-left text-sm [overflow-wrap:anywhere] sm:!gap-2 ${isCurrent ? "!border-mint/55 !bg-mint/[0.09] font-semibold" : ""}`}>
                    <span aria-hidden="true" className={`shrink-0 font-mono text-[10px] ${isCurrent ? "text-mint" : "text-aqua"}`}>{phase.number}</span>
                    <span className="min-w-0">{phase.title}{isCurrent ? <span className="ck-kicker mt-0.5 block text-mint">Current</span> : null}</span>
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
        <section id="details" className="min-w-0 scroll-mt-4">
          <header className="ck-heading-frame px-4 py-4 sm:px-6 sm:py-5">
            <p className="ck-kicker ck-index-mark">Milestone detail</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-white sm:text-4xl">What each stop unlocks.</h2>
          </header>
          <ol role="list" className="mt-4 space-y-3 border-l border-mint/25 pl-3 sm:mt-6 sm:pl-5">
            {phases.map((phase) => {
              const Icon = phase.icon;
              const isCurrent = phase.number === currentPhase.number;
              const tone = phaseAccents[phase.tone];

              return (
                <li key={phase.number} className="relative min-w-0">
                  <span aria-hidden="true" className={`absolute top-6 rounded-full border border-ink bg-mint ${isCurrent ? "-left-[19px] h-3 w-3 ring-4 ring-mint/20 sm:-left-[27px]" : "-left-[17px] h-2 w-2 sm:-left-[25px]"}`} />
                  <article id={`milestone-${phase.number}`} tabIndex={-1} className={`grid min-w-0 scroll-mt-4 gap-3 p-3 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-mint sm:grid-cols-[minmax(8rem,0.34fr)_minmax(0,1fr)] sm:gap-5 sm:p-5 ${isCurrent ? "rounded-xl border border-mint/65 border-l-4 border-l-mint bg-mint/[0.055]" : "ck-surface"}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><span className={`grid h-8 w-8 shrink-0 place-items-center rounded border ${tone}`}><Icon aria-hidden="true" className="h-4 w-4" /></span><span className={`ck-kicker rounded border px-2 py-1 ${isCurrent ? "border-mint bg-mint text-on-accent" : tone}`}>{phase.status}</span></div>
                      <p className="ck-kicker mt-3 text-aqua">{phase.number} / {phase.subtitle}</p>
                    </div>
                    <div className="min-w-0 border-t border-line pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                      <h3 className="text-xl font-semibold tracking-[-0.035em] text-white">{phase.title}</h3>
                      <p className="mt-2 text-sm leading-6 text-white/70">{phase.text}</p>
                      <p className="mt-2 text-sm font-semibold leading-6 text-white">{phase.outcome}</p>
                      {"href" in phase && <Link href={phase.href} className="ck-button mt-3">{phase.linkLabel} <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

        <section className="mt-8 grid gap-4 sm:mt-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="ck-heading-frame p-4 sm:p-6">
            <CircleDollarSign className="h-5 w-5 text-amber" />
            <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-amber sm:mt-5">Token demand principle</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white">Keep payment stable. Make trust scarce.</h2>
            <p className="mt-3 leading-7 text-muted-ink">USDC via x402 stays the compute rail. The features below are planned, not live token benefits.</p>
          </div>
          <div className="ck-surface grid gap-px overflow-hidden bg-line sm:grid-cols-2">
            <Thesis title="Stake to publish" text="Creators bond tokens behind verified skills." />
            <Thesis title="Earn reputation" text="Successful installs improve skill discovery." />
            <Thesis title="Unlock economics" text="Staking can unlock fee discounts and private registries." />
            <Thesis title="Secure exchange" text="Collateral supports quality and disputes." />
          </div>
        </section>

        <section className="ck-heading-frame mt-8 flex flex-col gap-5 p-4 sm:mt-12 sm:p-6 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-mint/25 bg-mint/[0.1] sm:h-11 sm:w-11"><LockKeyhole className="h-5 w-5 text-mint" /></span>
            <div><h2 className="text-xl font-semibold text-white">Utility before speculation.</h2><p className="mt-2 max-w-2xl leading-7 text-muted-ink">No forced token payments and no empty governance theater. Every token feature must follow product usage, marketplace demand, and legal review.</p></div>
          </div>
          <Link href="/contact-dev" className="ck-button ck-button--primary shrink-0 self-start md:self-center">Shape the network <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </section>
    </main>
  );
}

function Thesis({ title, text }: { title: string; text: string }) {
  return <article className="bg-carbon/90 p-4 sm:p-5"><CheckCircle2 className="h-4 w-4 text-mint" /><h3 className="mt-3 text-base font-semibold text-white">{title}</h3><p className="mt-2 text-sm leading-6 text-muted-ink">{text}</p></article>;
}
