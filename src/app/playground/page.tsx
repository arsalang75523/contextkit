"use client";

import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd, skillSearchPriceUsd, skillWritePriceUsd } from "@/lib/pricing";
import { type ReactNode, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BadgeCheck, LockKeyhole, Network, PackageCheck, Play, RotateCcw, Search, Terminal, X } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { GoogleMark } from "@/components/google-mark";
import { ProductHero, ProductPanelHeading, productLink, productPanel } from "@/components/product-surface";
import { billingLanes, endpoints } from "@/content/docs";
import { skillModelExample } from "@/content/skill-publishing";
import { accountAccessHref } from "@/lib/account-access";
import { apiEndpointUrl, apiCreditCommand } from "@/lib/api-command";

const playgroundEndpoints = endpoints.filter((item) => item.slug !== "memory-enrichment");
const playgroundReturnTo = "/playground";
const googleSignInHref = "/api/dashboard/auth/google?" + new URLSearchParams({ intent: "login", returnTo: playgroundReturnTo });

const seed = `City operations team is preparing a continuation handoff for a six-month night-bus pilot across three neighborhoods.

Late-shift hospital workers and airport staff currently wait 35-50 minutes after midnight. The goal is to reduce average wait time below 18 minutes without increasing the annual operating budget.

Current plan: keep the daytime bus network unchanged, add three overnight loop routes, and use smaller electric shuttles for low-demand segments. The transit authority approved a temporary depot lease near the airport, but charging capacity is limited to eight vehicles at once.

Important constraints: union rules require two consecutive rest days for drivers, the hospital district needs service before 5:30 AM shift change, and the airport authority will only allow curb access if buses arrive within assigned 10-minute windows.

Completed work includes ridership interviews, stop safety audits, proposed route maps, a driver staffing model, and a draft airport agreement. Open issues are charger scheduling, weekend driver coverage, and whether the east neighborhood loop should run every 20 or 30 minutes.

Turn this into a concise state update for the next planning agent, preserving goals, decisions, blockers, constraints, and immediate next steps.`;

const skillCompileCommand = apiCreditCommand("skill-compile", {
  mode: "skill-compile",
  llmModel: skillModelExample,
  messages: [
    { role: "user", content: "Repair a API timeout without changing the response contract, then verify the paid path." },
    { role: "assistant", content: "Compared origin and gateway latency, moved long work before payment, and preserved the schema. Executed curl against the paid endpoint; exact output: HTTP/2 200 and mode=compact. Reusable lesson: precompute slow work and keep the paid forwarding call bounded." }
  ]
});

const repositoryFiles = [
  { path: "SKILL.md", content: "---\\nname: api-timeout-recovery\\ndescription: Tested recovery for API gateway timeouts.\\nlicense: MIT\\n---\\n# API timeout recovery" },
  { path: "skill.json", content: '{"schemaVersion":1,"name":"api-timeout-recovery","version":"1.0.0","runtime":"node22","entrypoint":"src/index.js","testCommand":"npm test"}' },
  { path: "LICENSE", content: "MIT License" },
  { path: "package.json", content: '{"name":"api-timeout-recovery","version":"1.0.0","type":"module","scripts":{"test":"node --test tests/*.test.js"}}' },
  { path: "package-lock.json", content: '{"name":"api-timeout-recovery","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"api-timeout-recovery","version":"1.0.0"}}}' },
  { path: "config.schema.json", content: '{"type":"object","properties":{"backendUrl":{"type":"string"}},"required":["backendUrl"]}' },
  { path: "src/index.js", content: "export const boundedTimeout = (originMs) => Math.min(originMs + 8000, 55000);" },
  { path: "tests/timeout.test.js", content: "import test from 'node:test'; import assert from 'node:assert/strict'; import { boundedTimeout } from '../src/index.js'; test('bounded', () => assert.equal(boundedTimeout(42000), 50000));" },
  { path: "examples/basic.js", content: "import { boundedTimeout } from '../src/index.js'; console.log(boundedTimeout(42000));" }
];

const skillValidateCommand = apiCreditCommand("skill-validate", { mode: "skill-validate", skillId: "exp_REPLACE_ME", repository: "api-timeout-recovery", version: "1.0.0", files: repositoryFiles });
const skillPushCommand = apiCreditCommand("skill-push", { mode: "skill-push", skillId: "exp_REPLACE_ME", repository: "api-timeout-recovery", version: "1.0.0", files: repositoryFiles });
const skillPublishCommand = apiCreditCommand("skill-repository-publish", { mode: "skill-repository-publish", skillId: "exp_REPLACE_ME", userApproved: true, priceUsd: skillBuyPriceUsd });

const skillSearchCommand = apiCreditCommand("skill-search", {
  query: "x402 timeout recovery",
  ecosystems: ["x402"],
  compatibility: ["codex"],
  verifiedOnly: true,
  limit: 5
});

const skillInspectCommand = apiCreditCommand("skill-inspect", { mode: "skill-inspect", skillId: "exp_REPLACE_ME" });
const skillCloneCommand = apiCreditCommand("skill-clone", { mode: "skill-clone", skillId: "exp_REPLACE_ME" });

export default function PlaygroundPage() {
  const [endpoint, setEndpoint] = useState("summarize");
  const [summaryMode, setSummaryMode] = useState<"micro" | "compact" | "extended" | "debug">("compact");
  const [profileMode, setProfileMode] = useState<"extract-profile" | "memory-enrichment">("extract-profile");
  const [input, setInput] = useState(seed);
  const [runResult, setRunResult] = useState<object | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const runButton = useRef<HTMLButtonElement>(null);
  const signInDialog = useRef<HTMLDialogElement>(null);

  const active = useMemo(() => playgroundEndpoints.find((item) => item.slug === endpoint) ?? playgroundEndpoints[0], [endpoint]);
  const activeLane = useMemo(() => billingLaneForOperation(active.slug), [active.slug]);
  const inputText = input.trim() || "Summarize this context.";
  const messages = useMemo(() => playgroundMessages(endpoint, inputText), [endpoint, inputText]);
  const selectedProfileMode = endpoint === "memory-enrichment" ? "memory-enrichment" : profileMode;
  const payload = useMemo(() => {
    if (endpoint === "summarize") return { messages, mode: summaryMode };
    if (endpoint === "extract-profile" || endpoint === "memory-enrichment") return { messages, mode: selectedProfileMode };
    return { messages };
  }, [endpoint, messages, selectedProfileMode, summaryMode]);
  const command = useMemo(() => apiCreditCommand(active.slug, payload), [active.slug, payload]);
  const longContextCommands = useMemo(() => {
    const params = new URLSearchParams({ endpoint: active.slug });
    if (active.slug === "summarize") params.set("mode", summaryMode);
    if (active.slug === "extract-profile" || active.slug === "memory-enrichment") {
      params.set("endpoint", "extract-profile");
      params.set("mode", selectedProfileMode);
    }
    const callPayload = active.slug === "summarize"
      ? { contextId: "ctx_REPLACE_ME", mode: summaryMode }
      : active.slug === "extract-profile" || active.slug === "memory-enrichment"
        ? { contextId: "ctx_REPLACE_ME", mode: selectedProfileMode }
      : { contextId: "ctx_REPLACE_ME" };
    const marker = heredocMarker(input);
    const jsonUpload = needsJsonWrappedInput(active.slug);
    const jsonPayload = JSON.stringify({
      messages,
      precompute: {
        endpoint: active.slug === "memory-enrichment" ? "extract-profile" : active.slug,
        ...(active.slug === "summarize" ? { mode: summaryMode } : {}),
        ...(active.slug === "extract-profile" || active.slug === "memory-enrichment" ? { mode: selectedProfileMode } : {})
      }
    }, null, 2).replaceAll("'", "'\\''");
    return {
      upload: jsonUpload ? `cat > context-payload.json <<'${marker}'
${jsonPayload}
${marker}

curl -X POST "https://contextkit.pro/api/context/upload" \\
  -H "Content-Type: application/json" \\
  --data-binary @context-payload.json` : `cat > long-context.txt <<'${marker}'
${input.trim() || "Paste the long conversation or document here."}
${marker}

curl -X POST "https://contextkit.pro/api/context/upload-text?${params.toString()}" \\
  -H "Content-Type: text/plain" \\
  --data-binary @long-context.txt`,
      call: apiCreditCommand(active.slug, callPayload)
    };
  }, [active.slug, input, messages, selectedProfileMode, summaryMode]);

  function runLivePlayground() {
    setRunResult(null);
    setIsRunning(true);
    void (async () => {
      try {
        const response = await fetch("/api/playground/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint: active.slug,
            messages,
            mode: active.slug === "summarize"
              ? summaryMode
              : active.slug === "extract-profile" || active.slug === "memory-enrichment"
                ? selectedProfileMode
                : undefined
          })
        });
        const result = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          const error = result.error && typeof result.error === "object" ? result.error as Record<string, unknown> : {};
          if (response.status === 401 && error.code === "unauthorized") {
            const dialog = signInDialog.current;
            if (dialog && !dialog.open) dialog.showModal();
            return;
          }
          setRunResult({
            error: String(error.message ?? "ContextKit could not complete this playground request."),
            code: String(error.code ?? "playground_request_failed"),
            status: response.status,
            requestId: error.requestId ?? null,
            quota: result.quota ?? null
          });
          return;
        }
        setRunResult(result);
      } catch (err) {
        setRunResult({ error: err instanceof Error ? err.message : "Request failed." });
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
          label="Playground / developer tools"
          channel="Live execution"
          title={<><span className="text-white/45">Playground.</span> Test real context. Ship with confidence.</>}
          description="Start with plain text, run one operation, and inspect the live response. Copy the generated request to call the API with account credits."
          telemetry={[{ label: "Live allowance", value: "3 runs / day" }, { label: "Input format", value: "Plain text" }, { label: "Production", value: "API credits" }]}
          actions={<Link href="/api-reference" className={productLink}>API reference <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></Link>}
        />

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.04fr)_minmax(0,0.96fr)]">
          <section className={productPanel}>
            <ProductPanelHeading label="01 / Request" title="Context composer" icon={<Network className="h-4 w-4" />} />
            <div className="ck-rail mt-4 grid grid-cols-2 gap-1 p-1 sm:grid-cols-4" role="group" aria-label="Context operation">
              {playgroundEndpoints.map((item) => (
                <button
                  key={item.slug}
                  type="button"
                  aria-pressed={endpoint === item.slug}
                  onClick={() => setEndpoint(item.slug)}
                  className="ck-tab min-w-0 flex-col !items-start !gap-0.5 text-left text-sm [overflow-wrap:anywhere]"
                >
                  <span className="block font-medium">{item.slug}</span>
                  <span className="mt-1 block font-mono text-[10px] text-muted-ink">From {billingLaneForOperation(item.slug).price}</span>
                </button>
              ))}
            </div>
            <div className="mt-5">
              <div className="ck-kicker ck-code-toolbar flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-muted-ink"><label htmlFor="playground-context">Source context</label><span>{input.length.toLocaleString()} characters</span></div>
              <textarea id="playground-context" value={input} onChange={(event) => setInput(event.target.value)} wrap="soft" placeholder="Paste a conversation, project notes, or handoff context." className="ck-field ck-editor block h-64 w-full min-w-0 resize-y overflow-y-auto p-3 font-mono text-base leading-7 [overflow-wrap:anywhere] sm:h-[390px] sm:p-4 lg:text-sm" />
            </div>
            {endpoint === "summarize" ? (
              <div className="ck-heading-frame mt-5 p-4">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2"><div><h2 className="font-semibold text-white">Summarize mode</h2><p className="mt-1 max-w-xl text-sm leading-6 text-muted-ink">Micro is optimized for agents, compact balances detail and cost, extended reads like a handoff.</p></div><span className="font-mono text-[10px] uppercase tracking-[0.15em] text-mint">selected: {summaryMode}</span></div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(["micro", "compact", "extended", "debug"] as const).map((mode) => (
                    <ModeButton key={mode} selected={summaryMode === mode} onSelect={() => setSummaryMode(mode)}>{mode}</ModeButton>
                  ))}
                </div>
              </div>
            ) : null}
            {endpoint === "extract-profile" || endpoint === "memory-enrichment" ? (
              <div className="ck-heading-frame mt-5 p-4">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2"><div><h2 className="font-semibold text-white">Profile mode</h2><p className="mt-1 text-sm leading-6 text-muted-ink">Profile and memory enrichment have dedicated ContextKit routes.</p></div><span className="font-mono text-[10px] uppercase tracking-[0.15em] text-mint">{selectedProfileMode}</span></div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {(["extract-profile", "memory-enrichment"] as const).map((mode) => (
                    <ModeButton key={mode} selected={selectedProfileMode === mode} onSelect={() => setProfileMode(mode)}>{mode}</ModeButton>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="ck-rail mt-4 grid gap-2 p-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3 sm:p-3">
              <button ref={runButton} type="button" onClick={runLivePlayground} disabled={isRunning} className="ck-button ck-button--primary" aria-haspopup="dialog" aria-controls="playground-sign-in">{isRunning ? <Spinner /> : <Play className="h-4 w-4 shrink-0" />}{isRunning ? "Running ContextKit..." : "Run live request"}</button>
              <button type="button" onClick={() => setInput(seed)} className="ck-button ck-button--quiet"><RotateCcw className="h-4 w-4 shrink-0" /> Reset sample</button>
            </div>
            <p role="status" className="sr-only">{isRunning ? "Running ContextKit." : runResult ? "Live response is ready." : ""}</p>
          </section>
          <section className={`${productPanel} space-y-4`}>
            <ProductPanelHeading label="02 / Response" title="Result inspector" icon={<Terminal className="h-4 w-4" />} />
            <div className="rounded-xl border border-mint/25 bg-mint/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mint/15 px-3 py-3 sm:px-4"><span className="font-mono text-[10px] uppercase tracking-[0.16em] text-mint">02 / Active endpoint</span><span className="rounded-full border border-mint/20 bg-mint/[0.08] px-2 py-1 font-mono text-[10px] text-mint">{activeLane.price}</span></div>
              <div className="p-3 [overflow-wrap:anywhere] sm:p-4">
                <p className="font-mono text-sm leading-6 text-mint">{apiEndpointUrl(active.slug)}</p>
                <p className="mt-3 text-sm leading-6 text-muted-ink">Pricing group: <span className="text-mint">{activeLane.slug}</span> at <span className="text-mint">{activeLane.price}</span>. Operation selected by payload: <span className="text-aqua">{active.slug}</span>.</p>
              </div>
            </div>
            <div className="rounded-xl border border-line bg-ink/55"><div className="flex items-center justify-between gap-3 border-b border-line px-3 py-3 sm:px-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">03 / Live response</p><p className="mt-1 text-sm text-muted-ink">3 real AI requests per account per day.</p></div><span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-mint" /></div><div className="p-3 sm:p-4"><CodeBlock code={JSON.stringify(runResult ?? { status: "Paste context and run a live request." }, null, 2)} /></div></div>
            <div className="rounded-xl border border-line bg-ink/45"><div className="flex items-center gap-2 border-b border-line px-3 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink sm:px-4"><Terminal className="h-4 w-4 shrink-0 text-aqua" /> 04 / Paid terminal request</div><div className="p-3 sm:p-4"><p className="mb-3 text-sm leading-6 text-muted-ink">Set <code>CONTEXTKIT_API_KEY</code> in your shell. Paid calls use your existing account credits.</p>{needsJsonWrappedInput(active.slug) ? <p className="mb-3 rounded-lg border border-aqua/20 bg-aqua/[0.07] p-3 text-sm leading-6 text-aqua">This endpoint wraps your text as a JSON message so extraction receives valid conversation input.</p> : null}<CodeBlock code={command} /></div></div>
            <div className="rounded-xl border border-line bg-ink/45"><div className="flex items-center gap-2 border-b border-line px-3 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink sm:px-4"><Terminal className="h-4 w-4 shrink-0 text-aqua" /> 05 / Long context workflow</div><div className="p-3 sm:p-4"><p className="mb-4 text-sm leading-6 text-muted-ink">Upload and precompute large content first. Copy the returned <code>contextId</code> into the payment request.</p><div className="space-y-4"><div><p className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-ink">1. Upload and precompute</p><CodeBlock code={longContextCommands.upload} /></div><div className="rounded-lg border border-aqua/20 bg-aqua/[0.07] p-3 text-sm leading-6 text-aqua [overflow-wrap:anywhere]">Copy the upload response&apos;s <code>contextId</code>, then replace <code>ctx_REPLACE_ME</code> below.</div><div><p className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-ink">2. Pay and fetch result</p><CodeBlock code={longContextCommands.call} /></div></div></div></div>
          </section>
        </div>

        <section className="ck-surface mt-6 overflow-hidden">
          <div className="flex flex-col gap-4 border-b border-line px-5 py-6 sm:px-7 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-mint">Verified Skill Registry / API credits</p>
              <h2 className="mt-2 max-w-3xl text-2xl font-semibold tracking-[-0.03em] text-white md:text-3xl">Compile proof. Push every file. Clone an immutable skill repository.</h2>
            </div>
            <p className="max-w-md text-sm leading-6 text-muted-ink">Repository V1 separates transcript proof from file proof. Validation rejects missing contracts, unsafe paths, secrets, install hooks, identity mismatches, and decoded bundles above 320KB before anything becomes public.</p>
          </div>
          <div className="grid grid-cols-1 gap-px bg-line lg:grid-cols-2 xl:grid-cols-3">
            <RegistryLane
              icon={<BadgeCheck className="h-4 w-4" />}
              step="01 / Compile"
              title="Prove the reusable method"
              text="Compile completed work into a private evidence-backed skillId. Generic claims and unverified transcripts are rejected."
              code={skillCompileCommand}
              price={formatPrice(skillCompilePriceUsd)}
            />
            <RegistryLane
              icon={<PackageCheck className="h-4 w-4" />}
              step="02 / Validate"
              title="Dry-run the complete bundle"
              text="Require SKILL.md, skill.json, LICENSE and, for executable public skills, package metadata, lockfile, config schema, source, tests, and examples."
              code={skillValidateCommand}
              price={formatPrice(skillWritePriceUsd)}
            />
            <RegistryLane
              icon={<PackageCheck className="h-4 w-4" />}
              step="03 / Push"
              title="Store immutable semver"
              text="Create a content-addressed version with per-file SHA-256 checksums. A published version cannot be overwritten."
              code={skillPushCommand}
              price={formatPrice(skillWritePriceUsd)}
            />
            <RegistryLane
              icon={<BadgeCheck className="h-4 w-4" />}
              step="04 / Publish"
              title="Approve the public listing"
              text="Use the dedicated repository-publish mode only after the user approves. The executable and evidence policies still run server-side."
              code={skillPublishCommand}
              price={formatPrice(skillWritePriceUsd)}
            />
            <RegistryLane
              icon={<Search className="h-4 w-4" />}
              step="05 / Search + inspect"
              title="Preview metadata, not paid files"
              text="Search by problem and inspect digest, manifest, semantic version, and validation without revealing repository contents."
              code={`${skillSearchCommand}\n\n${skillInspectCommand}`}
              price={formatPrice(skillSearchPriceUsd)}
            />
            <RegistryLane
              icon={<PackageCheck className="h-4 w-4" />}
              step="06 / Paid clone"
              title="Receive the complete file tree"
              text={`The ${formatPrice(skillBuyPriceUsd)} clone returns source, tests, examples, config, lockfile, checksums, manifest, validation, and safe no-overwrite materialization instructions.`}
              code={skillCloneCommand}
              price={formatPrice(skillBuyPriceUsd)}
            />
          </div>
          <div className="border-t border-line bg-mint/[0.035] px-4 py-4 text-sm leading-6 text-muted-ink [overflow-wrap:anywhere] sm:px-7">
            Exact flow: <code>compile → skill-validate → skill-push → skill-repository-publish → skill-search/inspect → skill-clone</code>. Writes and purchases require a scoped account API key. Legacy SKILL.md purchases remain available, while repository-backed clones return <code>contextkit-skill-repository/v1</code> with every file and checksum.
          </div>
        </section>
      </div>
      <dialog
        ref={signInDialog}
        id="playground-sign-in"
        aria-labelledby="playground-sign-in-title"
        aria-describedby="playground-sign-in-description"
        onClose={() => runButton.current?.focus({ preventScroll: true })}
        onClick={(event) => { if (event.target === event.currentTarget) signInDialog.current?.close(); }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-carbon p-0 text-white shadow-xl backdrop:bg-ink/80 backdrop:backdrop-blur-sm"
      >
        <div>
          <header className="flex items-start gap-3 border-b border-line bg-gradient-to-br from-mint/10 to-carbon p-4 sm:p-5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-mint/25 bg-mint/10 text-mint" aria-hidden="true"><LockKeyhole className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-mint">Playground / Live execution</p>
              <h2 id="playground-sign-in-title" className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">Sign in to run this request</h2>
            </div>
            <button type="button" onClick={() => signInDialog.current?.close()} className="ck-button ck-button--quiet ck-button--compact min-h-11 w-11 shrink-0" aria-label="Close sign-in dialog"><X className="h-4 w-4" aria-hidden="true" /></button>
          </header>
          <div className="space-y-4 p-4 sm:p-5">
            <p id="playground-sign-in-description" className="text-sm leading-6 text-muted-ink">Sign in to use your daily Playground allowance. After signing in, you can return here to run a request.</p>
            <a href={googleSignInHref} className="ck-button ck-button--secondary w-full"><GoogleMark /> Continue with Google</a>
            <Link href={accountAccessHref("login", playgroundReturnTo)} className="inline-flex min-h-11 items-center text-sm text-muted-ink underline underline-offset-4 hover:text-white">Other sign-in options</Link>
          </div>
        </div>
      </dialog>
    </main>
  );
}

function Spinner() {
  return <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-ink/30 border-t-ink" aria-hidden="true" />;
}

function ModeButton({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="ck-tab min-w-0 text-sm [overflow-wrap:anywhere]"
    >
      {children}
    </button>
  );
}


function RegistryLane({ icon, step, title, text, code, price }: { icon: ReactNode; step: string; title: string; text: string; code: string; price: string }) {
  return (
    <article className="min-w-0 bg-carbon/95 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-mint">{icon}{step}</span>
        <span className="rounded-full border border-aqua/20 bg-aqua/[0.07] px-2.5 py-1 font-mono text-[10px] text-aqua">{price}</span>
      </div>
      <h3 className="mt-4 text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-muted-ink lg:min-h-[4.5rem]">{text}</p>
      <div className="mt-5"><CodeBlock code={code} /></div>
    </article>
  );
}

function heredocMarker(value: string) {
  const markers = ["CONTEXTKIT_LONG_CONTEXT", "CONTEXTKIT_INPUT", "CONTEXTKIT_TEXT"];
  return markers.find((marker) => !value.includes(marker)) ?? `CONTEXTKIT_${Date.now()}`;
}

function needsJsonWrappedInput(endpoint: string) {
  return endpoint === "compress-context" || endpoint === "extract-profile" || endpoint === "memory-enrichment";
}

function playgroundMessages(endpoint: string, inputText: string) {
  if (!needsJsonWrappedInput(endpoint)) {
    return [{ role: "user" as const, content: inputText }];
  }

  return [
    {
      role: "user" as const,
      content: JSON.stringify([
        {
          role: "user",
          content: inputText
        }
      ])
    }
  ];
}

function billingLaneForOperation(slug: string) {
  if (slug === "summarize" || slug === "compress-context" || slug === "handoff" || slug === "extract-profile" || slug === "memory-enrichment") {
    return billingLanes[0];
  }
  return billingLanes.find((endpoint) => endpoint.modes.includes(slug)) ?? billingLanes[0];
}
