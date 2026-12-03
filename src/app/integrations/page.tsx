import type { Metadata } from "next";
import { CodeBlock } from "@/components/code-block";
import { Section } from "@/components/section";
import { integrationGuides } from "@/content/docs";
import { bankrX402Command } from "@/lib/bankr-x402";

export const metadata: Metadata = {
  title: "Integrations: Bankr, MCP, SDK, and Agent Hosts",
  description: "Connect ContextKit to Bankr agents, remote MCP hosts, TypeScript backends, and the agent tools your team already uses.",
  alternates: { canonical: "/integrations" },
  openGraph: {
    title: "ContextKit Integrations",
    description: "Add durable context and evidence-backed skills to the agent hosts you already run.",
    url: "/integrations"
  }
};

export default function IntegrationsPage() {
  return (
    <main className="max-sm:[&>section]:px-4 max-sm:[&>section]:py-10">
      <Section eyebrow="Integration Guides" title="Drop ContextKit into the agent frameworks teams already use.">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:gap-5">
          {integrationGuides.map((guide) => (
            <article key={guide} className="min-w-0 rounded-md border border-line bg-white/[0.035] p-3 sm:p-6">
              <h2 className="text-2xl font-semibold text-white">{guide}</h2>
              <p className="mt-3 leading-7 text-white/62">
                Add ContextKit as a context lifecycle and verified-skill tool: preserve continuation state, then compile completed reusable work from any legitimate domain with source-grounded execution proof. Publishing always remains approval-gated.
              </p>
              <div className="mt-5">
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
      </Section>
    </main>
  );
}
