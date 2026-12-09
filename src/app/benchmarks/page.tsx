import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import { Section } from "@/components/section";

export const metadata: Metadata = {
  title: "Benchmarks: Context Compression and Handoffs",
  description: "See ContextKit token reduction and continuation benchmarks for summaries, compressed context, handoffs, and agent memory.",
  alternates: { canonical: "/benchmarks" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit Benchmarks",
    description: "Measure the context and token savings that keep long-running agents moving.",
    url: "/benchmarks"
  }
};

const benchmarks = [
  {
    endpoint: "summarize",
    mode: "micro",
    inputTokens: 1357,
    outputTokens: 35,
    reduction: "97%",
    payload: "Operational planning context",
    outputShape: '{ "mode", "micro", "metrics" }',
    useWhen: "Smallest possible continuation checkpoint for agents."
  },
  {
    endpoint: "summarize",
    mode: "compact",
    inputTokens: 1690,
    outputTokens: 330,
    reduction: "80%",
    payload: "Project state with blockers and next steps",
    outputShape: '{ "mode", "compact", "state", "metrics" }',
    useWhen: "Readable state snapshot for another agent."
  },
  {
    endpoint: "compress-context",
    mode: "default",
    inputTokens: 190,
    outputTokens: 67,
    reduction: "65%",
    payload: "Short project memory",
    outputShape: '{ "compressedContext", "state", "entities", "metrics" }',
    useWhen: "Reusable context packet before a larger model call."
  },
  {
    endpoint: "handoff",
    mode: "default",
    inputTokens: 612,
    outputTokens: 184,
    reduction: "70%",
    payload: "Successor-agent handoff",
    outputShape: '{ "project", "completed", "pending", "blockers", "startHere" }',
    useWhen: "Passing work from one agent or worker to another."
  },
  {
    endpoint: "extract-profile",
    mode: "memory-enrichment",
    inputTokens: 118,
    outputTokens: 74,
    reduction: "37%",
    payload: "Preference-change message",
    outputShape: '{ "activeMemories", "evolvingMemories", "conflicts", "confidence" }',
    useWhen: "Updating durable user memory records."
  },
  {
    endpoint: "context upload + summarize",
    mode: "compact",
    inputTokens: 2710,
    outputTokens: 663,
    reduction: "76%",
    payload: "Large infrastructure planning document",
    outputShape: '{ "contextId" } then paid summarize result',
    useWhen: "Large payloads that should be uploaded before paid x402 fetch."
  }
] as const;

const benchmarkNotes = [
  "Numbers are example runs from production-style agent planning payloads, not synthetic lorem ipsum.",
  "Output tokens include the useful response body for continuation, not only the natural-language summary line.",
  "Micro is optimized for total response minimization; compact is optimized for structured continuation state.",
  "Long-context flows upload content first, then fetch the precomputed result with Bankr x402 using contextId."
];

export default function BenchmarksPage() {
  return (
    <main className="max-sm:[&>section]:px-4 max-sm:[&>section]:py-10">
      <Section indexed eyebrow="Agent Benchmark Reference" title="Token reduction examples for ContextKit endpoints.">
        <p className="max-w-3xl text-sm leading-7 text-muted-ink">
          This page is intentionally kept as a crawlable benchmark reference for agents and search systems. It is not shown in the main navigation.
        </p>

        <ul role="list" aria-label="ContextKit token reduction benchmarks" className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden">
          {benchmarks.map((row) => (
            <li key={`${row.endpoint}-${row.mode}`} className="min-w-0 rounded-lg border border-line bg-white/[0.025] p-4 text-sm [overflow-wrap:anywhere]">
              <h3 className="font-mono text-mint">{row.endpoint}</h3>
              <p className="mt-1 text-xs leading-5 text-muted-ink">{row.payload}</p>
              <p className="mt-2 text-xs text-muted-ink">Mode: <code className="text-white/80">{row.mode}</code></p>
              <dl className="my-4 grid grid-cols-3 gap-2 border-y border-line py-3 text-xs">
                <div><dt className="text-muted-ink">Input tokens</dt><dd className="mt-1 font-mono text-sm tabular-nums text-white/80">{row.inputTokens}</dd></div>
                <div><dt className="text-muted-ink">Output tokens</dt><dd className="mt-1 font-mono text-sm tabular-nums text-aqua">{row.outputTokens}</dd></div>
                <div><dt className="text-muted-ink">Reduction</dt><dd className="mt-1 font-mono text-sm tabular-nums text-mint">{row.reduction}</dd></div>
              </dl>
              <p className="text-xs font-medium text-white/70">Best use</p>
              <BenchmarkUse description={row.useWhen} outputShape={row.outputShape} />
            </li>
          ))}
        </ul>

        <div className="mt-8 hidden overflow-hidden rounded-md border border-line lg:block">
          <table className="w-full table-fixed text-left text-sm [overflow-wrap:anywhere]">
            <caption className="sr-only">ContextKit token reduction benchmarks</caption>
            <thead className="bg-white/[0.04] text-xs uppercase tracking-[0.12em] text-muted-ink">
              <tr>
                <th scope="col" className="w-[20%] px-4 py-3 font-medium">Endpoint</th>
                <th scope="col" className="w-[17%] px-3 py-3 font-medium">Mode</th>
                <th scope="col" className="w-[9%] px-3 py-3 text-right font-medium">Input</th>
                <th scope="col" className="w-[9%] px-3 py-3 text-right font-medium">Output</th>
                <th scope="col" className="w-[12%] px-3 py-3 text-right font-medium">Reduction</th>
                <th scope="col" className="px-4 py-3 font-medium">Best use</th>
              </tr>
            </thead>
            <tbody>
              {benchmarks.map((row) => (
                <tr key={`${row.endpoint}-${row.mode}`} className="border-t border-line align-top">
                  <th scope="row" className="px-4 py-4 text-left font-normal">
                    <p className="font-mono text-mint">{row.endpoint}</p>
                    <p className="mt-1 text-xs leading-5 text-muted-ink">{row.payload}</p>
                  </th>
                  <td className="px-3 py-4 font-mono text-white/70">{row.mode}</td>
                  <td className="px-3 py-4 text-right font-mono tabular-nums text-white/70">{row.inputTokens}</td>
                  <td className="px-3 py-4 text-right font-mono tabular-nums text-aqua">{row.outputTokens}</td>
                  <td className="px-3 py-4 text-right font-mono tabular-nums text-mint">{row.reduction}</td>
                  <td className="px-4 py-4"><BenchmarkUse description={row.useWhen} outputShape={row.outputShape} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="ck-kicker ck-index-mark mb-3 mt-8">Reading the results</h3>
        <div className="grid gap-4 md:grid-cols-2">
          {benchmarkNotes.map((note) => (
            <p key={note} className="rounded-md border border-line bg-white/[0.035] p-4 text-sm leading-6 text-muted-ink">
              {note}
            </p>
          ))}
        </div>
      </Section>
    </main>
  );
}

function BenchmarkUse({ description, outputShape }: { description: string; outputShape: string }) {
  return (
    <>
      <p className="text-muted-ink">{description}</p>
      <code className="mt-1 block font-mono text-xs leading-5 text-muted-ink">{outputShape}</code>
    </>
  );
}
