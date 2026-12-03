import { ArrowRight, Bot, CreditCard, Database, FileClock, Webhook } from "lucide-react";

const nodes = [
  { icon: Bot, title: "Agent", text: "Bankr, CrewAI, LangChain, AutoGen" },
  { icon: CreditCard, title: "x402", text: "Per-request settlement before compute" },
  { icon: Database, title: "ContextKit API", text: "Summarize, compress, handoff, profile" },
  { icon: Webhook, title: "Webhooks", text: "Signed events for async automation" },
  { icon: FileClock, title: "Audit Trails", text: "appKV metrics and ctx.files snapshots" }
];

export function Architecture() {
  return (
    <ol role="list" className="grid gap-4 lg:grid-cols-5">
      {nodes.map((node, index) => (
        <li key={node.title} className="relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-md border border-line bg-white/[0.035] p-3 sm:p-4 lg:block lg:p-5">
          <node.icon aria-hidden="true" className="h-6 w-6 text-mint lg:mb-5" />
          <div className="min-w-0">
            <h3 className="font-semibold text-white">{node.title}</h3>
            <p className="mt-1.5 text-sm leading-6 text-white/58 lg:mt-2">{node.text}</p>
          </div>
          {index < nodes.length - 1 ? (
            <ArrowRight aria-hidden="true" className="pointer-events-none absolute -bottom-4 left-4 z-10 h-4 w-4 rotate-90 text-mint/70 sm:left-5 lg:-right-5 lg:left-auto lg:top-1/2 lg:h-5 lg:w-5 lg:-translate-y-1/2 lg:rotate-0" />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
