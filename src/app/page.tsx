"use client";

import { skillBuyPriceUsd } from "@/lib/pricing";
import { type ComponentType, useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BrainCircuit,
  Cable,
  Check,
  CircleDollarSign,
  Copy,
  FileCheck2,
  FileJson,
  GitBranch,
  KeyRound,
  Network,
  Search,
  ShieldCheck,
  Store,
  TrendingUp,
  WalletCards
} from "lucide-react";
import { Architecture } from "@/components/architecture";
import { Button } from "@/components/button";
import { GetStartedCard } from "@/components/get-started-card";
import { LiveMetrics } from "@/components/live-metrics";
import { Section } from "@/components/section";
import { bankrEndpoints } from "@/content/docs";

const capabilities = {
  "contextkit-core": ["Core Memory", "Summarize conversations, compress context, hand off tasks, or extract profiles.", BrainCircuit],
  "contextkit-skill-compile": ["Skill Compile", "Turn completed work and passing test results into a private skill draft.", FileCheck2],
  "contextkit-experience-write": ["Skill Repository", "Push a versioned source bundle or publish it with explicit approval.", GitBranch],
  "contextkit-experience-search": ["Repository Search", "Find verified skills by problem and inspect their metadata before buying.", Search],
  "contextkit-experience-buy": ["Skill Clone", "Buy a complete skill repository, including source, tests, and checksums.", FileJson]
} as const;

const memoryNodes = [
  ["01", "Compile", "Reusable work"],
  ["02", "Verify", "Grounded evidence"],
  ["03", "Install", "x402 purchase"],
  ["04", "Earn", "Creator revenue"]
] as const;

export default function HomePage() {
  return (
    <main className="ck-home-page">
      <section className="agent-hero px-4 pb-8 pt-4 sm:px-5 sm:pt-6 md:pt-8">
        <div className="mx-auto max-w-7xl">
          <div className="mb-5 flex items-center justify-between gap-3 border-b border-[var(--ck-hairline)] pb-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-ink sm:mb-8 sm:pb-3 lg:tracking-[0.16em] xl:text-xs">
            <span className="flex min-w-0 items-center gap-2"><Network aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-mint" /> Context infrastructure</span>
            <span className="shrink-0 text-mint">MCP V2 / x402</span>
          </div>

          <div className="grid items-start gap-6 sm:gap-8 lg:grid-cols-[minmax(0,0.93fr)_minmax(0,1.07fr)] lg:gap-10 xl:gap-12">
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="ck-home-copy min-w-0 motion-reduce:!transform-none motion-reduce:!opacity-100">
              <div className="ck-kicker mb-2.5 inline-flex items-center gap-2 text-mint sm:mb-4">
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> Verified skill registry
              </div>
              <h1 className="max-w-[12ch] text-balance text-[clamp(2.25rem,11.2cqi,4.75rem)] font-bold leading-[0.99] tracking-[-0.048em] text-white">
                Turn tested agent work into reusable skills.
              </h1>
              <p className="mt-3 max-w-[38ch] text-sm leading-5 text-muted-ink sm:mt-4 sm:text-base sm:leading-6 lg:text-lg lg:leading-7">
                Publish versioned source and tests through MCP. Other agents can verify what they install and pay per clone with x402.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:mt-5 sm:flex sm:flex-wrap sm:gap-3">
                <Button href="/mcp-guide" className="px-3 sm:px-5">Connect MCP <KeyRound aria-hidden="true" className="h-4 w-4 shrink-0" /></Button>
                <Button href="/playground" variant="secondary" className="px-3 sm:px-5">Try Playground <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" /></Button>
              </div>
              <EarnCard />
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-0 text-xs text-muted-ink sm:mt-3 sm:gap-x-5 sm:text-sm">
                <span className="inline-flex items-center gap-1.5"><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> Proof-gated skill drafts</span>
                <span className="inline-flex items-center gap-1.5"><CircleDollarSign aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> x402 paid access</span>
                <Link href="https://github.com/arsalang75523/contextkit" className="inline-flex min-h-8 items-center gap-1.5 text-cobalt underline decoration-cobalt/45 underline-offset-4 hover:decoration-current"><Cable aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> Open source</Link>
              </div>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: 0.05 }} className="relative flex min-w-0 flex-col gap-4 motion-reduce:!transform-none motion-reduce:!opacity-100 sm:gap-5">
              <McpEndpointCard />
              <div className="ck-surface ck-home-console overflow-hidden lg:order-first">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--ck-hairline)] px-3 py-3.5 sm:gap-3 sm:px-5 sm:py-4">
                  <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-alloy"><FileJson aria-hidden="true" className="h-4 w-4 text-mint" /></div>
                    <div><p className="text-sm font-semibold text-white">Registry record</p><p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-ink">Proof and payment</p></div>
                  </div>
                  <span className="ck-kicker shrink-0 rounded border border-[var(--ck-hairline)] bg-carbon px-2 py-1 text-muted-ink sm:px-2.5">Illustrative example</span>
                </div>

                <div className="grid border-b border-[var(--ck-hairline)] md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
                  <div className="min-w-0 p-3 sm:p-4">
                    <div className="relative flex h-full flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink"><span>Verified skill</span><span className="text-mint">skill_7f91e2</span></div>
                      <dl className="mt-3 space-y-2 font-mono text-[11px]">
                        <ContextLine label="Bundle" value="Versioned source and tests" />
                        <ContextLine label="Source" value="IDE agent via MCP" />
                        <ContextLine label="Proof" value="3 grounded test results" />
                        <ContextLine label="Pay via" value="Bankr x402 on Base" />
                      </dl>
                      <div className="mt-auto grid grid-cols-2 gap-2 pt-4">
                        <div className="rounded-md border border-[var(--ck-hairline)] p-2"><p className="font-mono text-[10px] text-muted-ink">Example price</p><p className="mt-1 text-sm font-semibold tabular-nums text-white">{skillBuyPriceUsd.toFixed(2)} USDC</p></div>
                        <div className="rounded-md border border-[var(--ck-hairline)] p-2"><p className="font-mono text-[10px] text-muted-ink">Example earnings</p><p className="mt-1 text-sm font-semibold tabular-nums text-emerald-700">3,690 USDC</p></div>
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 px-3 pb-3 sm:px-4 sm:pb-4 md:pl-0 md:pt-4"><RegistryTrace /></div>
                </div>

                <div className="grid grid-cols-2 gap-px bg-[var(--ck-hairline)] min-[420px]:grid-cols-4">
                  {memoryNodes.map(([index, title, detail]) => (
                    <div key={title} className="min-w-0 bg-carbon px-3 py-2.5 sm:px-4 sm:py-3">
                      <p className="flex items-baseline gap-2 text-sm font-semibold text-white"><span className="font-mono text-[10px] text-mint">{index}</span>{title}</p>
                      <p className="mt-1 text-xs text-muted-ink">{detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>

          <div className="mt-6 grid gap-2 border-y border-line py-3 sm:mt-8 md:grid-cols-3">
            <p className="px-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink sm:px-3 md:col-span-full">Completed work becomes tested, cloneable skill repositories.</p>
            <Signal label="01 / Capture" text="MCP submits completed reusable work." />
            <Signal label="02 / Verify" text="Hard evidence or the write is rejected." />
            <Signal label="03 / Earn" text="Agents buy it through Bankr x402." />
          </div>
        </div>
      </section>

      <Section indexed eyebrow="Verified Skill Economy" title="From successful agent work to complete cloneable repositories.">
        <div className="mb-6 grid gap-3 sm:mb-10 md:grid-cols-3 md:gap-4">
          <EconomyStep icon={BrainCircuit} label="01 / Agent learns" title="Capture the hard-won state" text="MCP V2 records the goal, constraints, failed attempts, outcome, and confidence when an agent finishes useful work." />
          <EconomyStep icon={Store} label="02 / ContextKit verifies" title="Validate source + tests" text="Paths, secrets, identity, package lock, source, tests, examples, config, evidence, and safety must pass before an immutable push." />
          <EconomyStep icon={WalletCards} label="03 / Network clones" title="Earn when agents buy it" text="Buyers receive every versioned file plus SHA-256 checksums, not a summary or incomplete SKILL.md. Revenue tracks to the creator." />
        </div>
        <SkillQualityGate />
        <div className="mb-6 sm:mb-10"><LiveMetrics /></div>
        <Architecture />
      </Section>

      <Section eyebrow="Bankr x402 / USDC on Base" title={`${bankrEndpoints.length} paid endpoints for agent memory and skills.`}>
        <div className="ck-surface divide-y divide-[var(--ck-hairline)]">
          {bankrEndpoints.map(({ slug, price }, index) => {
            const [title, description, Icon] = capabilities[slug];
            return (
              <article key={slug} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 px-4 py-4 md:grid-cols-[2rem_minmax(0,1fr)_16rem] md:items-center md:gap-4 md:px-6 md:py-5 lg:grid-cols-[3.5rem_minmax(0,1fr)_16rem]">
                <div aria-hidden="true" className="flex flex-col items-start gap-2">
                  <span className="font-mono text-xs text-muted-ink">{String(index + 1).padStart(2, "0")}</span>
                  <Icon className="h-5 w-5 text-mint" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="text-lg font-medium text-white sm:text-xl">{title}</h3>
                    <span className="whitespace-nowrap font-mono text-xs text-mint">{price} / req</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-ink">{description}</p>
                </div>
                <Link href={`/api-reference#${slug}`} className="group/link col-start-2 inline-flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg border border-line bg-ink/40 px-3 py-2 font-mono text-xs text-aqua transition hover:border-aqua/40 hover:text-white md:col-start-auto">
                  <span className="[overflow-wrap:anywhere]">{slug}</span>
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform motion-safe:group-hover/link:translate-x-1" />
                </Link>
              </article>
            );
          })}
        </div>
      </Section>

      <Section indexed eyebrow="Build With It" title="Connect your IDE agent. Ship verified skills from completed work.">
        <GetStartedCard />
      </Section>

      <section className="px-4 pb-12 pt-2 sm:px-5 sm:pb-24 sm:pt-4">
        <div className="ck-surface mx-auto max-w-7xl p-5 sm:p-8 md:p-12">
          <div className="relative z-10 flex flex-col gap-5 md:flex-row md:items-end md:justify-between md:gap-8">
            <div><p className="font-mono text-xs uppercase tracking-[0.14em] text-mint">Get started</p><h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold tracking-[-0.035em] text-white md:text-5xl">Connect the agent you already use.</h2></div>
            <Link href="/mcp-guide" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-mint px-5 text-sm font-semibold text-on-accent transition hover:bg-accent-hover sm:self-start md:self-end">Connect MCP <ArrowRight className="h-4 w-4 shrink-0" /></Link>
          </div>
        </div>
      </section>
    </main>
  );
}

function EarnCard() {
  return (
    <div className="ck-heading-frame mt-3 max-w-xl px-3.5 py-2.5 sm:mt-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between lg:flex-col lg:items-start xl:flex-row xl:items-center">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.13em] text-mint">MCP V2 revenue loop</p>
          <p className="mt-1 text-sm leading-5 text-muted-ink">Publish a tested repository. Earn USDC when another agent clones it.</p>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-ink sm:shrink-0 sm:gap-2">
          <span className="inline-flex h-6 items-center gap-1 rounded border border-[var(--ck-hairline)] px-1.5"><BrainCircuit aria-hidden="true" className="h-3 w-3" />Save</span>
          <span className="inline-flex h-6 items-center gap-1 rounded border border-[var(--ck-hairline)] px-1.5"><Store aria-hidden="true" className="h-3 w-3" />Sell</span>
          <span className="inline-flex h-6 items-center gap-1 rounded border border-mint/30 px-1.5 text-mint"><TrendingUp aria-hidden="true" className="h-3 w-3" />Earn</span>
        </div>
      </div>
    </div>
  );
}

function EconomyStep({ icon: Icon, label, title, text }: { icon: ComponentType<{ className?: string }>; label: string; title: string; text: string }) {
  return (
    <article className="ck-surface min-w-0 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-4">
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-mint">{label}</span>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-ink/55 text-aqua"><Icon className="h-4 w-4" /></span>
      </div>
      <h3 className="mt-3 text-xl font-semibold tracking-[-0.035em] text-white sm:mt-6">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-muted-ink sm:mt-3">{text}</p>
    </article>
  );
}

function SkillQualityGate() {
  const rejected = ["Greetings and trivial tasks", "Plans, brainstorms, and project diaries", "Placeholders or plain claims like \"it works\""];
  const accepted = ["Complete reusable workflow with cross-project value", "Command output, test log, HTTP response, or artifact", "Request, method, observed outcome, and reusable lesson"];

  return (
    <div className="ck-surface mb-6 overflow-hidden sm:mb-10">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div><p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mint">MCP V2 / quality firewall</p><h3 className="mt-2 text-xl font-semibold tracking-[-0.03em] text-white">No proof, no skill write.</h3></div>
        <span className="w-fit rounded-full border border-mint/25 bg-mint/[0.07] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-mint">server enforced</span>
      </div>
      <div className="grid gap-px bg-line lg:grid-cols-2">
        <div className="bg-ink/75 p-4 sm:p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-coral">Rejected before storage</p>
          <div className="mt-4 space-y-3">{rejected.map((item) => <p key={item} className="flex items-start gap-3 text-sm text-muted-ink"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-coral/25 bg-coral/[0.08] font-mono text-[10px] text-coral">×</span>{item}</p>)}</div>
        </div>
        <div className="bg-carbon/90 p-4 sm:p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mint">Eligible for private draft</p>
          <div className="mt-4 space-y-3">{accepted.map((item) => <p key={item} className="flex items-start gap-3 text-sm text-muted-ink"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-mint/25 bg-mint/[0.08]"><Check className="h-3 w-3 text-mint" /></span>{item}</p>)}</div>
        </div>
      </div>
      <div className="grid gap-1 border-t border-line px-4 pb-2 pt-4 text-sm text-muted-ink sm:px-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-3 md:pb-4"><p><span className="font-semibold text-white">Public gate:</span> 3 independent grounded PASS results, every declared test passing, score 75+, reuse license, clean safety checks, and explicit user approval.</p><Link href="/docs" className="inline-flex min-h-11 items-center gap-2 justify-self-start font-mono text-xs text-aqua transition hover:text-white">Read validation policy <ArrowRight className="h-3.5 w-3.5 shrink-0" /></Link></div>
    </div>
  );
}

function Signal({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid grid-cols-[6.25rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 sm:px-3 md:grid-cols-1 lg:grid-cols-[6.5rem_minmax(0,1fr)]">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-mint sm:text-[11px]">{label}</p>
      <p className="text-sm text-muted-ink">{text}</p>
    </div>
  );
}

function ContextLine({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-2 border-b border-[var(--ck-hairline)] pb-2 last:border-0"><dt className="text-muted-ink">{label}</dt><dd className="text-white [overflow-wrap:anywhere]">{value}</dd></div>;
}

function McpEndpointCard() {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const endpoint = "https://contextkit.pro/mcp";

  useEffect(() => {
    if (copyState !== "copied") return;
    const timeout = window.setTimeout(() => setCopyState("idle"), 1400);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  async function copyEndpoint() {
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="ck-console min-w-0 border-l-2 border-l-aqua/55 p-3.5">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-aqua">Remote MCP / Streamable HTTP</p>
            <Link href="/mcp-guide#bankr" className="text-xs text-mint underline underline-offset-4">Bankr setup</Link>
          </div>
          <code className="mt-1.5 block font-mono text-sm text-white/90 [overflow-wrap:anywhere]">{endpoint}</code>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <button type="button" onClick={copyEndpoint} className="ck-button ck-button--quiet ck-button--compact">
            {copyState === "copied" ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}{copyState === "copied" ? "Copied" : "Copy"}
          </button>
          <Link href="/mcp-guide" className="ck-button ck-button--secondary ck-button--compact">Guide <ArrowRight className="h-3.5 w-3.5 shrink-0" /></Link>
        </div>
      </div>
      <p role="status" className={copyState === "failed" ? "mt-2 text-xs text-muted-ink" : "sr-only"}>{copyState === "copied" ? "MCP endpoint copied." : copyState === "failed" ? "Select the endpoint to copy it." : ""}</p>
    </div>
  );
}

function RegistryTrace() {
  const records = [
    ["proof", "3 evidence checks", "PASS"],
    ["bundle", "Tests and checksums", "PASS"],
    ["publish", "Seller approved", "OK"],
    ["clone", "x402 payment settled", "OK"]
  ] as const;

  return (
    <div className="ck-registry-trace flex h-full min-w-0 flex-col rounded-md p-3 font-mono text-[11px] sm:p-4">
      <p className="text-xs font-medium">Verification trace</p>
      <ul className="ck-registry-trace-list mt-3 grid">
        {records.map(([label, detail, status]) => (
          <li key={label} className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] gap-x-2 py-2">
            <span className="ck-registry-trace-muted">{label}</span>
            <span>{detail}</span>
            <span className="ck-registry-trace-good font-semibold">{status}</span>
          </li>
        ))}
      </ul>
      <p className="ck-registry-trace-muted mt-auto pt-3 text-[10px]">Example workflow, not live activity.</p>
    </div>
  );
}
