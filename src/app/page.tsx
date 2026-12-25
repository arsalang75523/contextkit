"use client";

import { skillBuyPriceUsd } from "@/lib/pricing";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { HomeHero } from "@/components/home-hero";
import { PageTrunk } from "@/components/page-trunk";
import { ScrollStage } from "@/components/scroll-stage";
import { LiveMetrics } from "@/components/live-metrics";
import { billingLanes } from "@/content/docs";

const capabilities = {
  "contextkit-core": ["Core Memory", "Summarize conversations, compress context, hand off tasks, or extract profiles."],
  "contextkit-skill-compile": ["Skill Compile", "Turn completed work and passing test results into a private skill draft."],
  "contextkit-experience-write": ["Skill Repository", "Push a versioned source bundle or publish it with explicit approval."],
  "contextkit-experience-search": ["Repository Search", "Find verified skills by problem and inspect their metadata before buying."],
  "contextkit-experience-buy": ["Skill Clone", "Buy a complete skill repository, including source, tests, and checksums."]
} as const;

export default function HomePage() {
  return (
    <main className="ck-home-page">
      <PageTrunk />
      <HomeHero />

      <Feature
        lead="Skills."
        title="Turn tested agent work into reusable skills."
        body="Publish versioned source and tests through MCP. Other agents can verify what they install and pay per clone with x402."
        points={["Publish a tested repository", "Earn USDC when another agent clones it"]}
        action={{ href: "/marketplace", label: "Open marketplace" }}
        visual={<RegistryCard />}
      />

      <Feature
        reverse
        lead="Compile."
        title="No proof, no skill write."
        body="MCP V2 records the goal, constraints, failed attempts, outcome, and confidence when an agent finishes useful work."
        points={["Complete reusable workflow with cross-project value", "Command output, test log, HTTP response, or artifact", "Request, method, observed outcome, and reusable lesson"]}
        action={{ href: "/docs", label: "Read validation policy" }}
        visual={<ProofCard />}
      />

      <ScrollStage />

      <Feature
        lead="Market."
        title="Buy a complete skill repository."
        body="Buyers receive every versioned file plus SHA-256 checksums, not a summary or incomplete SKILL.md. Revenue tracks to the creator."
        points={["Versioned source and tests", "3 grounded test results", "ContextKit credits or x402"]}
        action={{ href: "/marketplace", label: "Browse skills" }}
        visual={<RegistryCard />}
      />

      <section className="ck-home-section" data-trunk-section>
        <div className="ck-home-section-inner">
          <p className="ck-kicker text-muted-ink">ContextKit / per request</p>
          <h2 className="ck-home-heading"><span>Pricing.</span> {billingLanes.length} groups for agent memory and skills.</h2>
          <div className="ck-home-price-list">
            {billingLanes.map(({ slug, price }, index) => {
              const [title, description] = capabilities[slug];
              return (
                <Link key={slug} href={`/api-reference#${slug}`} className="ck-home-price-row">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{title}</strong>
                    <p>{description}</p>
                  </div>
                  <em>{price} / req</em>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <Feature
        reverse
        lead="Connect."
        title="Ship verified skills from completed work."
        body="Connect with an API key and account credits. Compatible wallets can also use direct x402 where enabled."
        points={["Create a scoped ContextKit API key", "Use the dashboard for keys, usage, and credits", "Install the SDK and publish through MCP"]}
        action={{ href: "/mcp-guide", label: "Connect MCP" }}
        visual={<ConnectCard />}
      />

      <section className="ck-home-section" data-trunk-section>
        <div className="ck-home-section-inner">
          <LiveMetrics />
        </div>
      </section>

      <section className="ck-home-close">
        <h2>Connect the agent you already use.</h2>
        <div>
          <Link href="/mcp-guide" className="ck-button ck-button--accent">Connect MCP</Link>
          <Link href="/playground" className="ck-button ck-button--secondary">Try Playground</Link>
        </div>
      </section>
    </main>
  );
}

function Feature({
  lead,
  title,
  body,
  points,
  action,
  visual,
  reverse = false
}: {
  lead: string;
  title: string;
  body: string;
  points: string[];
  action: { href: string; label: string };
  visual: ReactNode;
  reverse?: boolean;
}) {
  return (
    <section className={`ck-home-section ${reverse ? "is-reverse" : ""}`} data-trunk-section>
      <div className="ck-home-split">
        <div className="ck-home-copy">
          <h2 className="ck-home-heading"><span>{lead}</span> {title}</h2>
          <p>{body}</p>
          <ol>
            {points.map((point, index) => (
              <li key={point}><span>{String(index + 1).padStart(2, "0")}</span>{point}</li>
            ))}
          </ol>
          <Link href={action.href} className="ck-button ck-button--primary">{action.label} <ArrowRight className="h-4 w-4" /></Link>
        </div>
        <div className="ck-home-visual">{visual}</div>
      </div>
    </section>
  );
}

function RegistryCard() {
  return (
    <div className="ck-home-card">
      <div className="ck-home-card-top">
        <p>Verified skill</p>
        <span>skill_7f91e2</span>
      </div>
      <dl>
        <div><dt>Bundle</dt><dd>Versioned source and tests</dd></div>
        <div><dt>Source</dt><dd>IDE agent via MCP</dd></div>
        <div><dt>Proof</dt><dd>3 grounded test results</dd></div>
        <div><dt>Pay via</dt><dd>ContextKit credits or x402</dd></div>
      </dl>
      <div className="ck-home-card-metrics">
        <div><p>Example price</p><strong>{skillBuyPriceUsd.toFixed(2)} USDC</strong></div>
        <div><p>Example earnings</p><strong>3,690 USDC</strong></div>
      </div>
      <p className="ck-home-card-note">Illustrative example, not live activity.</p>
    </div>
  );
}

function ConnectCard() {
  return (
    <div className="ck-home-card">
      <div className="ck-home-card-top">
        <p>Connect</p>
        <span>MCP / SDK / API</span>
      </div>
      <dl>
        <div><dt>Endpoint</dt><dd>contextkit.pro/mcp</dd></div>
        <div><dt>Access</dt><dd>API key and account credits</dd></div>
        <div><dt>Optional</dt><dd>Direct x402 where enabled</dd></div>
        <div><dt>Publish</dt><dd>Versioned source and tests</dd></div>
      </dl>
      <p className="ck-home-card-note">Use the dashboard for keys, usage, and credits. Install the SDK and publish through MCP.</p>
    </div>
  );
}

function ProofCard() {
  const rejected = ["Greetings and trivial tasks", "Plans, brainstorms, and project diaries", "Placeholders or plain claims"];
  return (
    <div className="ck-home-card">
      <div className="ck-home-card-top">
        <p>Quality firewall</p>
        <span>server enforced</span>
      </div>
      <ul className="ck-home-reject">
        {rejected.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="ck-home-card-note">Public gate: 3 independent grounded PASS results, score 75+, reuse license, and explicit user approval.</p>
    </div>
  );
}
