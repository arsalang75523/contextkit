"use client";

import { type ReactNode, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, Clock, Coins, FileOutput, Gauge, Play, RotateCcw, Workflow } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { LiveRequestSignIn } from "@/components/live-request-sign-in";
import { ProductHero, ProductPanelHeading, productLink, productPanel } from "@/components/product-surface";
import { liveRequestNeedsSignIn } from "@/lib/account-access";
import { apiCreditCommand } from "@/lib/api-command";

const starter = `user: We are coordinating a six-month night-bus pilot for late-shift hospital workers, airport staff, and hospitality employees across three neighborhoods.
assistant: The project goal is to reduce average wait time after midnight from 35-50 minutes to under 18 minutes without increasing the approved annual transit budget.
user: The current plan keeps the daytime bus network unchanged, adds three overnight loop routes, and uses smaller electric shuttles for low-demand segments.
assistant: The transit authority approved a temporary depot lease near the airport, but charging capacity is limited to eight vehicles at once and must be scheduled carefully.
user: Driver scheduling is constrained by union rules requiring two consecutive rest days, and weekend coverage is still unresolved for the east neighborhood loop.
assistant: The hospital district needs reliable arrivals before the 5:30 AM shift change. The airport authority will only allow curb access if shuttles arrive inside assigned 10-minute windows.
user: Completed work includes ridership interviews, stop safety audits, proposed route maps, a driver staffing model, and a draft airport curb-access agreement.
assistant: Open decisions include whether the east loop should run every 20 or 30 minutes, whether to reserve two vehicles for airport overflow, and how to handle charger priority during cold weather.
user: The operations lead prefers concise weekly updates with clear risks, short action lists, and no long policy background unless a decision requires it.
assistant: Immediate next steps are to finalize charger scheduling, confirm weekend driver coverage, negotiate the airport window penalties, and prepare a city council briefing for next Tuesday.
user: Create a concise demo output that summarizes, compresses, hands off, and extracts durable planning memory from this transit pilot conversation.`;

type DemoResult = {
  requestId?: string;
  outputs?: {
    summary?: unknown;
    compression?: { compressedContext?: string; [key: string]: unknown };
    handoff?: unknown;
    profile?: unknown;
    memory?: unknown;
  };
  metrics?: {
    inputTokens?: number;
    compressedTokens?: number;
    outputTokens?: number;
    compressionReductionPercent?: number;
    fullOutputReductionPercent?: number;
    latencyMs?: number;
    totalX402CostUsd?: number;
  };
  quota?: { used?: number; remaining?: number; limit?: number; resetAt?: string };
  error?: unknown;
};

const outputNames = { summary: "Summary", compression: "Compression", handoff: "Handoff", profile: "Profile", memory: "Memory" } as const;
type DemoOutput = keyof typeof outputNames;

export default function DemoPage() {
  const [text, setText] = useState(starter);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [error, setError] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [output, setOutput] = useState<DemoOutput>("summary");
  const runButton = useRef<HTMLButtonElement>(null);
  const signInDialog = useRef<HTMLDialogElement>(null);

  const messages = useMemo(() => linesToMessages(text), [text]);
  const paidCommands = useMemo(() => [
    ["Summarize", apiCreditCommand("summarize", { messages })],
    ["Compress context", apiCreditCommand("compress-context", { messages })],
    ["Agent handoff", apiCreditCommand("handoff", { messages })],
    ["Extract profile", apiCreditCommand("extract-profile", { messages, mode: "extract-profile" })],
    ["Memory enrichment", apiCreditCommand("memory-enrichment", { messages, mode: "memory-enrichment" })]
  ], [messages]);
  const allEndpointsCommand = useMemo(() => paidCommands.map(([label, command]) => `# ${label}\n${command}`).join("\n\n"), [paidCommands]);
  const inputTokens = result?.metrics?.inputTokens ?? 0;
  const compressedTokens = result?.metrics?.compressedTokens ?? 0;
  const reduction = result?.metrics?.compressionReductionPercent ?? 0;
  const selectedOutput = output === "compression" ? result?.outputs?.compression?.compressedContext : result?.outputs?.[output];
  const outputText = typeof selectedOutput === "string" ? selectedOutput : JSON.stringify(selectedOutput ?? { status: "Run the demo to inspect this output." }, null, 2);

  function runDemo() {
    setError("");
    setResult(null);
    setIsRunning(true);
    void (async () => {
      try {
        const response = await fetch("/api/demo/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages })
        });
        const payload = (await response.json()) as DemoResult;
        if (!response.ok) {
          if (liveRequestNeedsSignIn(response.status, payload)) {
            const dialog = signInDialog.current;
            if (dialog && !dialog.open) dialog.showModal();
            return;
          }
          setError(JSON.stringify(payload, null, 2));
          return;
        }
        setResult(payload);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Demo request failed.");
      } finally {
        setIsRunning(false);
      }
    })();
  }

  return (
    <main className="relative min-h-screen px-[5vw] py-6 sm:py-8 md:py-10">
      <div className="relative mx-auto max-w-7xl">
        <ProductHero
          compact
          label="Demo / continuity pipeline"
          channel="Live execution"
          accent="aqua"
          title={<>One conversation. <span className="text-aqua">Five reusable outputs.</span></>}
          description="See a real conversation become a summary, compressed context, an agent handoff, a profile, and durable memory."
          telemetry={[{ label: "Pipeline input", value: "Conversation" }, { label: "Outputs", value: "5 artifacts" }, { label: "Production lane", value: "contextkit-core" }]}
          actions={<Link href="/playground" className={productLink}>Test a single operation <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
        />

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <section className={`${productPanel} space-y-4`}>
            <ProductPanelHeading label="01 / Request" title="Source conversation" icon={<Workflow className="h-4 w-4" />} action={
              <button type="button" onClick={() => setText(starter)} className="ck-button ck-button--quiet ck-button--compact shrink-0">
                <RotateCcw className="h-4 w-4" /> Reset
              </button>
            } />
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink"><label htmlFor="demo-conversation">Conversation text</label><span>{messages.length} messages</span></div>
              <textarea id="demo-conversation" value={text} onChange={(event) => setText(event.target.value)} wrap="soft" className="ck-field ck-editor block h-72 w-full min-w-0 resize-y overflow-y-auto p-3 font-mono text-base leading-7 [overflow-wrap:anywhere] sm:h-[32.5rem] sm:p-4 lg:text-sm" />
            </div>
            <button ref={runButton} type="button" onClick={runDemo} disabled={isRunning} className="ck-button ck-button--primary w-full" aria-haspopup="dialog" aria-controls="demo-sign-in">
              {isRunning ? <Spinner /> : <Play className="h-4 w-4 shrink-0" />} {isRunning ? "Running full pipeline..." : "Run full ContextKit demo"}<ArrowRight className="h-4 w-4 shrink-0" />
            </button>
            <p role="status" className="sr-only">{isRunning ? "Running the demo." : error ? "Demo request failed. See demo error details." : result ? "Pipeline results are ready." : ""}</p>
            {error ? <pre role="region" aria-label="Demo error details" tabIndex={0} className="max-h-64 max-w-full overflow-auto overscroll-contain whitespace-pre-wrap rounded border border-coral/40 bg-coral/10 p-3 text-xs leading-5 text-coral [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-coral/60">{error}</pre> : null}
          </section>

          <section className={productPanel}>
            <ProductPanelHeading label="02 / Response" title="Pipeline results" icon={<FileOutput className="h-4 w-4" />} />
            <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
              <Metric icon={<Activity className="h-4 w-4" />} label="Original" value={inputTokens} />
              <Metric icon={<Gauge className="h-4 w-4" />} label="Compressed" value={compressedTokens} />
              <Metric icon={<Clock className="h-4 w-4" />} label="Latency" value={`${result?.metrics?.latencyMs ?? 0}ms`} />
              <Metric icon={<Coins className="h-4 w-4" />} label="API value" value={`$${result?.metrics?.totalX402CostUsd ?? "0.000"}`} />
            </div>

            <div className="ck-console mt-5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm [overflow-wrap:anywhere]">
                <span className="text-muted-ink">Compression reduction</span>
                <span className="font-semibold text-mint">{reduction}%</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-mint transition-all" style={{ width: `${Math.min(100, Math.max(0, reduction))}%` }} />
              </div>
              <p className="mt-3 text-xs text-muted-ink">
                Quota: {result?.quota?.used ?? 0}/{result?.quota?.limit ?? 3} used today. Remaining: {result?.quota?.remaining ?? 3}.
              </p>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4">
              <div className="ck-rail flex flex-wrap gap-1 p-1" role="group" aria-label="Pipeline output">
                {(Object.keys(outputNames) as DemoOutput[]).map((name) => (
                  <button type="button" key={name} aria-pressed={name === output} onClick={() => setOutput(name)} className="ck-tab flex-auto text-sm">{outputNames[name]}</button>
                ))}
              </div>
              <Panel key={output} title={`${outputNames[output]} output`} value={outputText} scrollable />
              <div>
                <h2 className="mb-3 text-sm uppercase tracking-[0.18em] text-muted-ink">Run every endpoint</h2>
                <p className="mb-3 text-sm leading-6 text-muted-ink">
                  Each example uses its dedicated API route and a scoped ContextKit key.
                </p>
                <Panel title="Full pipeline command" value={allEndpointsCommand} />
                <p className="mt-3 text-xs leading-5 text-muted-ink">
                  For single-endpoint commands, use the Playground or API reference. This demo keeps one copy of the full pipeline command to avoid repeated endpoint blocks.
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>
      <LiveRequestSignIn surface="demo" dialogRef={signInDialog} triggerRef={runButton} />
    </main>
  );
}

function linesToMessages(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [role, ...content] = line.split(":");
      const normalizedRole = role === "assistant" || role === "system" || role === "tool" ? role : "user";
      return { role: normalizedRole, content: content.join(":").trim() || line };
    });
}

function Spinner() {
  return <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-ink/30 border-t-ink" aria-hidden="true" />;
}

function Metric({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 bg-ink/70 p-3 [overflow-wrap:anywhere] sm:p-4">
      <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-ink">
        <span className="shrink-0 text-mint">{icon}</span> {label}
      </div>
      <p className="mt-2 text-xl font-semibold tabular-nums tracking-[-0.025em] text-white">{value}</p>
    </div>
  );
}

function Panel({ title, value, scrollable = false }: { title: string; value: string; scrollable?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-ink/45">
      <h2 className="border-b border-line px-3 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink sm:px-4">{title}</h2>
      <div className="p-3 sm:p-4"><CodeBlock code={value} scrollLabel={scrollable ? title : undefined} /></div>
    </div>
  );
}
