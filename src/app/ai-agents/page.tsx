import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Bot, BrainCircuit, Cable, FileJson, PackageCheck } from "lucide-react";
import { Button } from "@/components/button";
import { agentDiscoveryPath, marketplaceSearchExamplePath } from "@/lib/agent-discovery";
import { websiteCard } from "@/lib/social-card";

export const metadata: Metadata = {
  title: "AI Agents: Durable Context and Verified Skills",
  description: "Give autonomous agents durable continuation memory, remote MCP tools, x402 access, and portable skills with ContextKit.",
  alternates: { canonical: "/ai-agents", types: { "application/json": agentDiscoveryPath } },
  openGraph: {
    ...websiteCard,
    title: "ContextKit for AI Agents",
    description: "Infrastructure for agents that need memory, paid tools, and reusable verified workflows.",
    url: "/ai-agents"
  }
};

const discoveryLink = "font-medium text-mint underline decoration-mint/50 underline-offset-4 hover:text-white";

const agentFlows = [
  {
    title: "Summarize After Long Runs",
    icon: BrainCircuit,
    body: "Turn long planning sessions into compact continuation state that preserves goals, blockers, constraints, and next actions."
  },
  {
    title: "Compress Before Expensive Calls",
    icon: FileJson,
    body: "Send machine-optimized context packets into downstream prompts instead of replaying full conversation history."
  },
  {
    title: "Handoff Between Agents",
    icon: Bot,
    body: "Generate successor-agent payloads with completed work, pending work, decisions, risks, and start-here instructions."
  },
  {
    title: "Pay With x402",
    icon: Cable,
    body: "Use Bankr-hosted x402 endpoints for public pay-per-call access, or API-key credits for app integrations."
  },
  {
    title: "Compile Proven Work",
    icon: BadgeCheck,
    body: "Turn completed, reusable workflows from any legitimate domain with source-grounded execution proof into private SKILL.md drafts."
  },
  {
    title: "Install Verified Skills",
    icon: PackageCheck,
    body: "Search metadata previews, then buy a versioned skill bundle with validation evidence and a non-resale license."
  }
] as const;

export default function AiAgentsPage() {
  return (
    <main>
      <section className="border-t border-line px-4 pb-12 pt-8 sm:px-5 md:py-20">
        <div className="mx-auto max-w-7xl">
          <p className="ck-index-mark mb-3 text-xs font-medium uppercase tracking-[0.18em] sm:text-sm">AI Agents</p>
          <h1 className="max-w-3xl text-balance text-[clamp(2rem,7vw,3rem)] font-semibold leading-[1.04] tracking-[-0.04em] text-white sm:leading-[1.08]">A continuation memory layer for autonomous workflows.</h1>

          <div className="mt-5 grid gap-6 sm:mt-8 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-8">
            <div className="min-w-0">
              <p className="max-w-xl text-base leading-7 text-muted-ink sm:text-lg sm:leading-8">
                ContextKit gives agents two durable layers: continuation memory for long-running work, and a verified skill registry for reusable methods that passed source-grounded execution checks.
              </p>
              <div className="mt-5 grid gap-2 min-[375px]:grid-cols-2 sm:mt-8 sm:flex sm:flex-wrap sm:gap-3">
                <Button href="/playground" className="px-3 sm:px-5">Try Playground <ArrowRight className="h-4 w-4 shrink-0" /></Button>
                <Button href="/docs" variant="secondary" className="px-3 sm:px-5">Read Docs</Button>
              </div>
              <section aria-labelledby="public-discovery" className="mt-5 max-w-xl space-y-2 text-sm leading-6 text-muted-ink sm:mt-8">
                <h2 id="public-discovery" className="border-s-2 border-cobalt ps-3 text-lg font-semibold text-white">Discover without signing in</h2>
                <p>
                  Read the <a href={agentDiscoveryPath} type="application/json" className={discoveryLink}>agent manifest (JSON)</a> for tool names and prices.
                  {" "}<Link href="/marketplace" prefetch={false} className={discoveryLink}>Browse the marketplace</Link> or
                  {" "}<a href={marketplaceSearchExamplePath} type="application/json" className={discoveryLink}>search public previews (JSON)</a> for free.
                </p>
                <p>
                  To call tools, follow the <Link href="/mcp-guide" className={discoveryLink}>MCP setup guide</Link>.
                  MCP requires authentication; billable calls spend account credits.
                </p>
              </section>
              <div className="mt-5 max-w-xl rounded-md border border-aqua/20 bg-aqua/10 p-4 sm:mt-8 sm:p-5">
                <p className="font-mono text-sm leading-6 text-aqua sm:leading-7">
                  Agent rule: preserve continuation state early; compile a skill only after non-trivial work completes with hard proof, and never publish without user approval.
                </p>
              </div>
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4">
              {agentFlows.map(({ title, icon: Icon, body }) => (
                <article key={title} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-md border border-line bg-white/[0.035] p-4 sm:block sm:p-5">
                  <Icon className="mt-0.5 h-5 w-5 text-mint sm:mt-0 sm:h-6 sm:w-6" />
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold leading-snug text-white sm:mt-4">{title}</h2>
                    <p className="mt-1.5 text-sm leading-6 text-muted-ink sm:mt-3">{body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
