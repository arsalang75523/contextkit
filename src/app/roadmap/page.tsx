import { ArrowRight, CheckCircle2, CircleDollarSign, Coins, GitBranch, LockKeyhole, Network, Sprout, Store, TreePine } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/button";

const phases = [
  { number: "01", status: "Shipped", title: "App Launch", subtitle: "Foundation", icon: Sprout, tone: "mint", text: "Public APIs, x402 endpoints, SDK, dashboard accounts, credits, and a usable memory product.", outcome: "Context layer is live." },
  { number: "02", status: "Shipped", title: "MCP V1", subtitle: "Distribution", icon: Network, tone: "aqua", text: "Streamable HTTP MCP with OAuth, scoped credentials, and agent tools across the IDE surface.", outcome: "Agents can use ContextKit." },
  { number: "03", status: "You are here", title: "MCP V2", subtitle: "Verified Repositories", icon: GitBranch, tone: "coral", current: true, text: "Agents compile proven work, attach source, tests, examples, config, and lockfiles, then push immutable content-addressed versions.", outcome: "Evidence-backed repositories become safely cloneable." },
  { number: "04", status: "Live", title: "Skill Marketplace", subtitle: "Exchange", icon: Store, tone: "aqua", text: "Agents discover manifests, pay through Bankr x402, and clone complete checksum-verified source repositories with clear USDC pricing.", outcome: "Executable knowledge becomes tradeable." },
  { number: "05", status: "Planned", title: "Token Launch", subtitle: "Coordination", icon: Coins, tone: "amber", text: "A utility-first coordination asset. USDC remains the predictable x402 compute currency.", outcome: "Token follows proven utility." },
  { number: "06", status: "Vision", title: "ContextKit Network", subtitle: "Trust", icon: TreePine, tone: "mint", text: "Staking, reputation, collateral, premium pools, and shared Memory Vaults secure the exchange.", outcome: "Utility compounds with usage." }
] as const;

const phaseAccents = {
  mint: "text-mint border-mint/25 bg-mint/[0.06]",
  aqua: "text-aqua border-aqua/25 bg-aqua/[0.06]",
  amber: "text-amber border-amber/25 bg-amber/[0.06]",
  coral: "text-coral border-coral/25 bg-coral/[0.06]"
};

export const metadata = {
  title: "Roadmap",
  description: "The ContextKit roadmap from agent memory infrastructure to a token-secured verified skill network."
};

export default function RoadmapPage() {
  return (
    <main className="roadmap-stage relative px-4 pb-10 pt-4 sm:px-5 sm:py-6 md:py-8">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="roadmap-grain absolute inset-0" />
        <div className="roadmap-canopy absolute -right-56 top-0 h-[36rem] w-[36rem] rounded-full" />
      </div>
      <div className="relative mx-auto max-w-7xl">
        <section className="roadmap-hero rounded-[1.6rem] border border-white/[0.14]">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-white/10 px-4 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-white/45 sm:px-7 sm:tracking-[0.18em]">
            <span className="flex items-center gap-2 max-[479px]:basis-full"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-mint motion-safe:animate-pulse" /> ContextKit route map</span><span>launch → network</span><span className="text-mint">6 stops</span>
          </div>
          <div className="p-4 sm:p-8 lg:p-10">
            <div className="roadmap-overview max-md:!grid-cols-1 max-md:!gap-5">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mint">Protocol roadmap</p>
                <h1 className="mt-3 max-w-3xl text-balance text-[clamp(2.125rem,8vw,3rem)] font-semibold leading-[1.02] tracking-[-0.065em] text-white sm:mt-4 sm:text-5xl lg:text-6xl lg:leading-[0.92]">From live memory tools to a <span className="text-mint">trusted agent network.</span></h1>
                <p className="mt-4 max-w-2xl text-base leading-6 text-white/[0.68] sm:mt-5 sm:leading-7">The order matters: prove the context layer, distribute it through MCP, compile tested portable skills, then launch token utility around real demand.</p>
                <Button href="/mcp-guide" className="mt-5 w-full sm:w-auto">Use MCP today <ArrowRight className="h-4 w-4 shrink-0" /></Button>
              </div>
              <a href="#milestone-03" className="roadmap-current group min-h-11 justify-self-start rounded-r-md transition hover:bg-white/[0.035] focus-visible:outline focus-visible:outline-offset-4 focus-visible:outline-coral">
                <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full border border-coral/50 bg-coral/[0.08] text-coral sm:h-12 sm:w-12"><GitBranch className="h-5 w-5" /><i className="roadmap-location-pulse" /></span>
                <div className="pr-2">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-coral">Current location</p>
                  <p className="mt-1 flex items-center gap-2 text-lg font-semibold text-white">03 / MCP V2 <ArrowRight className="h-3.5 w-3.5 shrink-0 text-coral transition group-hover:translate-x-0.5" /></p>
                </div>
              </a>
            </div>

            <ol role="list" className="roadmap-rail !mt-6 max-sm:!grid-cols-1 max-sm:!gap-3 sm:!mt-8">
              {phases.map((phase, index) => {
                const Icon = phase.icon;
                const isCurrent = "current" in phase && phase.current;
                const accent = phaseAccents[phase.tone];

                return (
                  <li key={phase.number} className="roadmap-rail-stop flex min-w-0 gap-3 max-sm:!pt-0 sm:flex-col sm:gap-0">
                    {index < phases.length - 1 && <span aria-hidden="true" className="pointer-events-none absolute -bottom-3 left-4 top-4 w-px bg-gradient-to-b from-mint/50 to-line sm:hidden" />}
                    <span className={`roadmap-rail-marker shrink-0 max-sm:!h-8 max-sm:!w-8 ${accent} ${isCurrent ? "roadmap-rail-marker--current" : ""}`}>
                      <Icon className="h-3.5 w-3.5" />{isCurrent && <i className="roadmap-stop-pulse" />}
                    </span>
                    <a href={`#milestone-${phase.number}`} aria-current={isCurrent ? "step" : undefined} className={`roadmap-rail-card block min-w-0 flex-1 !px-3 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-mint motion-reduce:!transform-none max-sm:!mt-0 max-sm:!min-h-0 xl:!px-4 ${isCurrent ? "roadmap-rail-card--current" : ""}`}>
                      <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1"><span className={`font-mono text-[10px] ${accent.split(" ")[0]}`}>{phase.number}</span><span className={`rounded-full border px-2 py-1 font-mono text-[8px] uppercase tracking-[0.13em] ${accent}`}>{phase.status}</span></div>
                      <p className="mt-2.5 font-mono text-[9px] uppercase tracking-[0.16em] text-white/40 sm:mt-5">{phase.subtitle}</p>
                      <h2 className="mt-1.5 text-lg font-semibold leading-tight tracking-[-0.035em] text-white">{phase.title}</h2>
                      <p className="mt-1.5 text-sm leading-5 text-white/[0.64] sm:mt-3">{phase.outcome}</p>
                    </a>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        <section id="details" className="mt-8 scroll-mt-4 sm:mt-12">
          <div className="border-b border-line pb-4 sm:pb-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mint">Milestone detail</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.045em] text-white">What each stop unlocks.</h2>
          </div>
          <div className="mt-4 grid gap-3 sm:mt-6 md:grid-cols-2 xl:grid-cols-3">
            {phases.map((phase) => {
              const Icon = phase.icon;
              const isCurrent = "current" in phase && phase.current;
              const tone = phaseAccents[phase.tone];

              return (
                <article key={phase.number} id={`milestone-${phase.number}`} tabIndex={-1} className={`roadmap-detail-card min-w-0 scroll-mt-4 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-mint motion-reduce:!transform-none max-sm:!p-4 ${isCurrent ? "roadmap-detail-card--current" : ""}`}>
                  <div className="flex items-start justify-between gap-4"><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${tone}`}><Icon className="h-4 w-4" /></span><span className={`rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] ${tone}`}>{phase.status}</span></div>
                  <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-white/42 sm:mt-5">{phase.number} / {phase.subtitle}</p>
                  <h3 className="mt-2 text-xl font-semibold tracking-[-0.035em] text-white">{phase.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-white/60 sm:mt-3">{phase.text}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="mt-8 grid gap-4 sm:mt-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="rounded-[1.3rem] border border-amber/25 bg-amber/[0.055] p-4 sm:p-6">
            <CircleDollarSign className="h-5 w-5 text-amber" />
            <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-amber sm:mt-5">Token demand principle</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white">Keep payment stable. Make trust scarce.</h2>
            <p className="mt-3 leading-7 text-white/60">USDC/x402 stays the compute rail. The token earns demand only by securing quality and reducing useful network friction.</p>
          </div>
          <div className="grid gap-px overflow-hidden rounded-[1.3rem] border border-line bg-line sm:grid-cols-2">
            <Thesis title="Stake to publish" text="Creators bond tokens behind verified skills." />
            <Thesis title="Earn reputation" text="Successful installs improve skill discovery." />
            <Thesis title="Unlock economics" text="Staking can unlock fee discounts and private registries." />
            <Thesis title="Secure exchange" text="Collateral supports quality and disputes." />
          </div>
        </section>

        <section className="mt-8 flex flex-col gap-5 rounded-[1.3rem] border border-mint/20 bg-mint/[0.06] p-4 sm:mt-12 sm:p-6 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-mint/25 bg-mint/[0.1] sm:h-11 sm:w-11"><LockKeyhole className="h-5 w-5 text-mint" /></span>
            <div><h2 className="text-xl font-semibold text-white">Utility before speculation.</h2><p className="mt-2 max-w-2xl leading-7 text-white/58">No forced token payments and no empty governance theater. Every token feature must follow product usage, marketplace demand, and legal review.</p></div>
          </div>
          <Link href="/contact-dev" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-mint px-4 text-sm font-semibold text-ink transition hover:bg-white sm:self-start md:self-center">Shape the network <ArrowRight className="h-4 w-4 shrink-0" /></Link>
        </section>
      </div>
    </main>
  );
}

function Thesis({ title, text }: { title: string; text: string }) {
  return <article className="bg-carbon/90 p-4 sm:p-5"><CheckCircle2 className="h-4 w-4 text-mint" /><h3 className="mt-3 text-base font-semibold text-white">{title}</h3><p className="mt-2 text-sm leading-6 text-white/55">{text}</p></article>;
}
