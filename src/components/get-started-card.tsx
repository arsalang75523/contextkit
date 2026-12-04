import { Package, Terminal } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { bankrX402Command } from "@/lib/bankr-x402";

const installSample = `npm install @basedchef/contextkit

curl -X POST https://contextkit.pro/api/dashboard/signup \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Autonomous Agent Operator",
    "email": "agent-owner@example.com",
    "password": "replace-with-12-plus-chars",
    "company": "Agent Lab"
  }'`;

const hostedSample = bankrX402Command("summarize", {
  messages: [{ role: "user", content: "Summarize this deployment context for another agent." }]
});

export function GetStartedCard() {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-5">
      <article className="min-w-0 rounded-md border border-line bg-white/[0.035] p-4 sm:p-6">
        <div className="grid h-11 w-11 place-items-center rounded-md border border-mint/25 bg-mint/10">
          <Package className="h-5 w-5 text-mint" />
        </div>
        <h3 className="mt-4 text-xl font-semibold text-white sm:mt-6 sm:text-2xl">Three ways to use ContextKit.</h3>
        <p className="mt-3 leading-7 text-muted-ink sm:mt-4">
          Bankr-hosted x402 is the public pay-per-call path. API keys are for dashboard operations and credit-backed SDK calls. The SDK can run paid endpoints without Bankr when the account has credits.
        </p>
        <ol role="list" className="mt-5 grid min-w-0 gap-2.5 text-sm leading-6 text-muted-ink sm:mt-6 sm:gap-3">
          <li className="flex gap-2 rounded border border-line bg-ink/65 p-3 sm:p-4">
            <span aria-hidden="true" className="shrink-0 font-mono text-mint">1.</span><span>Simple users and agents: run the Bankr-hosted x402 command. No ContextKit API key, npm package, or SDK is required.</span>
          </li>
          <li className="flex gap-2 rounded border border-line bg-ink/65 p-3 sm:p-4">
            <span aria-hidden="true" className="shrink-0 font-mono text-mint">2.</span><span>Dashboard workflows: use API keys for analytics, usage, webhooks, token estimates, credits, memory enrichment, and key management.</span>
          </li>
          <li className="flex gap-2 rounded border border-line bg-ink/65 p-3 sm:p-4">
            <span aria-hidden="true" className="shrink-0 font-mono text-mint">3.</span><span>Developers: use the SDK with an API key and account credits. Add an x402 payer only as an optional fallback.</span>
          </li>
        </ol>
      </article>
      <div className="grid min-w-0 gap-3 sm:gap-4">
        <article className="min-w-0 rounded-md border border-mint/20 bg-carbon/72 p-3 shadow-glow sm:p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm text-mint sm:mb-4">
            <Terminal className="h-4 w-4 shrink-0" />
            Bankr-hosted x402 command
          </h3>
          <CodeBlock code={hostedSample} />
        </article>
        <article className="min-w-0 rounded-md border border-aqua/20 bg-carbon/72 p-3 shadow-glow sm:p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm text-aqua sm:mb-4">
            <Package className="h-4 w-4 shrink-0" />
            SDK/API bootstrap
          </h3>
          <CodeBlock code={installSample} />
        </article>
      </div>
    </div>
  );
}
