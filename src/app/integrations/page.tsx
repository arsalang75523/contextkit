import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { integrationGuides } from "@/content/docs";
import { bankrX402Command } from "@/lib/bankr-x402";

export const metadata: Metadata = {
  title: "Integrations: Bankr, MCP, SDK, and Agent Hosts",
  description: "Connect ContextKit to Bankr agents, remote MCP hosts, TypeScript backends, and the agent tools your team already uses.",
  alternates: { canonical: "/integrations" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit Integrations",
    description: "Add durable context and evidence-backed skills to the agent hosts you already run.",
    url: "/integrations"
  }
};

const guides = integrationGuides.map((name) => ({
  name,
  id: name.toLowerCase().replaceAll(" ", "-")
}));

export default function IntegrationsPage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pb-14 pt-6 [overflow-wrap:anywhere] sm:px-5 sm:pt-8">
      <header className="ck-masthead grid grid-cols-1 items-end gap-6 px-4 py-6 sm:px-8 sm:py-9 md:grid-cols-[minmax(0,1fr)_minmax(12rem,0.38fr)]">
        <div className="min-w-0">
          <p className="ck-kicker text-aqua">Integrations / agent hosts</p>
          <h1 className="mt-4 max-w-[17ch] text-balance text-[clamp(2.25rem,6vw,5rem)] font-semibold leading-[0.98] tracking-[-0.06em] text-white">Keep your agent. <span className="text-mint">Give it context.</span></h1>
          <p className="mt-4 max-w-xl leading-7 text-white/70">Add ContextKit where your agents already work, from a Bankr session to a custom agent framework.</p>
          <Link href="/mcp-guide" className="ck-button ck-button--primary mt-5">Connect through MCP <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
        <div className="border-t border-line pt-4 md:border-l md:border-t-0 md:pl-5 md:pt-0">
          <p className="ck-kicker ck-index-mark">Bring your own host</p>
          <dl className="mt-2 divide-y divide-line text-sm">
            {[{ label: "Agent hosts", value: guides.length }, { label: "Remote protocol", value: "MCP" }, { label: "Typed client", value: "TypeScript SDK" }].map(({ label, value }) => (
              <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5"><dt className="text-muted-ink">{label}</dt><dd className="font-medium text-white">{value}</dd></div>
            ))}
          </dl>
        </div>
      </header>
      <section className="mt-8 grid grid-cols-1 items-start gap-5 sm:mt-12 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Integration guides" className="ck-rail p-3 lg:sticky lg:top-24">
          <p className="ck-kicker mb-2 border-b border-line px-2 pb-3 pt-1 text-aqua">Host index</p>
          <ul role="list" className="grid grid-cols-2 gap-1 lg:grid-cols-1">
            {guides.map(({ id, name }, index) => (
              <li key={id} className="min-w-0"><a href={`#${id}`} className="ck-button ck-button--quiet ck-button--compact w-full !justify-start !border-transparent !text-left sm:!gap-2"><span aria-hidden="true" className="hidden font-mono text-[10px] text-aqua sm:inline">{String(index + 1).padStart(2, "0")}</span>{name}</a></li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-4">
          <header className="ck-heading-frame px-4 py-4 sm:px-6 sm:py-5">
            <p className="ck-kicker ck-index-mark">Integration guides</p>
            <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-[-0.04em] text-white sm:text-4xl">Choose where to connect.</h2>
          </header>
          {guides.map(({ id, name: guide }, index) => (
            <article key={id} id={id} tabIndex={-1} className="ck-surface grid min-w-0 scroll-mt-4 grid-cols-1 overflow-hidden md:grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)]">
              <div className="min-w-0 border-b border-line p-4 sm:p-5 md:border-b-0 md:border-r">
                <p className="ck-kicker text-aqua">Host {String(index + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">{guide}</h3>
                <p className="mt-3 text-sm leading-6 text-white/70">
                  Add ContextKit as a context lifecycle and verified-skill tool: preserve continuation state, then compile completed reusable work from any legitimate domain with source-grounded execution proof. Publishing always remains approval-gated.
                </p>
                {guide === "Bankr Agents" && (
                  <p className="mt-3 text-sm leading-6 text-muted-ink">For MCP tools in Bankr chat, follow the <Link href="/mcp-guide#bankr" className="text-mint underline underline-offset-4">custom MCP connector setup</Link> (HTTP with OAuth). The CLI example uses x402 instead.</p>
                )}
              </div>
              <div className="min-w-0 self-center p-3 sm:p-4">
                <p className="ck-kicker mb-2 text-aqua">{guide === "Bankr Agents" ? "Bankr terminal" : "Tool definition"}</p>
                <CodeBlock
                  code={
                    guide === "Bankr Agents"
                      ? bankrX402Command("handoff", { messages: [{ role: "user", content: "Create an agent handoff for this workflow." }] })
                      : `const contextkitTool = {
  name: "contextkit_handoff",
  description: "Buy a paid ContextKit handoff through Bankr-hosted x402.",
  command: ${JSON.stringify(bankrX402Command("handoff", { messages: [{ role: "user", content: "Create an agent handoff for this workflow." }] }))}
};`
                  }
                />
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
