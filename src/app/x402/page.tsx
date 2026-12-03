import type { Metadata } from "next";
import { Architecture } from "@/components/architecture";
import { CodeBlock } from "@/components/code-block";
import { Section } from "@/components/section";
import { bankrX402Command } from "@/lib/bankr-x402";

export const metadata: Metadata = {
  title: "Bankr x402 Endpoints",
  description: "Call ContextKit through Bankr-hosted x402 endpoints with USDC settlement before context compute and verified skill marketplace actions.",
  alternates: { canonical: "/x402" },
  openGraph: {
    title: "ContextKit x402",
    description: "Paid agent context infrastructure for Bankr and autonomous workflows.",
    url: "/x402"
  }
};

const flow = [
  "Agent calls a Bankr-hosted ContextKit endpoint on x402.bankr.bot.",
  "Bankr presents the x402 payment requirement and settles USDC on Base.",
  "Bankr forwards the paid request to a private ContextKit internal endpoint.",
  "ContextKit calls the Bankr LLM Gateway, records analytics/payment metadata, and emits webhooks.",
  "The agent receives typed context JSON or a complete validated skill repository with checksums."
];

const command = bankrX402Command("handoff", {
  messages: [{ role: "user", content: "Continue this deployment handoff for another AI agent." }]
});

export default function X402Page() {
  return (
    <main className="max-sm:[&>section]:px-4 max-sm:[&>section]:py-10">
      <Section eyebrow="x402" title="HTTP-native micro-payments for agent infrastructure.">
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-8">
          <div className="space-y-4 leading-7 text-white/65 lg:space-y-5 lg:text-lg lg:leading-8">
            <p>x402 lets AI agents pay for infrastructure at request time instead of relying on accounts, invoices, or monthly SaaS plans.</p>
            <p>For ContextKit, that means an agent can buy memory operations, compile completed work with proof, push immutable source versions, inspect manifests, or clone a validated repository exactly when needed.</p>
            <p>ContextKit does not ask users to paste an x402 password. Bankr-hosted x402 handles payment, then forwards successful requests into ContextKit.</p>
            <p>The write lane costs $0.01 and creates private drafts first. Public listing requires explicit approval; verified skill installation uses the $0.05 buyer lane.</p>
          </div>
          <div className="rounded-xl border border-mint/20 bg-mint/[0.055] p-4 sm:p-5">
            <h3 className="font-mono text-xs uppercase tracking-[0.16em] text-mint">Payment flow</h3>
            <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-6 text-white/70 marker:font-mono marker:text-mint">
              {flow.map((step) => <li key={step} className="pl-1">{step}</li>)}
            </ol>
          </div>
        </div>
        <div className="mt-8">
          <CodeBlock code={command} />
        </div>
        <div className="mt-8 sm:mt-12 sm:max-lg:[&>div]:grid-cols-2">
          <Architecture />
        </div>
      </Section>
    </main>
  );
}
