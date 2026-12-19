import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd } from "@/lib/pricing";
import Link from "next/link";
import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import type { ReactNode } from "react";
import { ArrowRight, CircleDollarSign, KeyRound, ShieldCheck, Terminal, Webhook } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { MobileDocToc } from "@/components/mobile-doc-toc";
import { bankrEndpoints, endpoints } from "@/content/docs";
import { skillModelExample } from "@/content/skill-publishing";
import { bankrHostedUrl, bankrX402Command } from "@/lib/bankr-x402";

export const metadata: Metadata = {
  title: "API Reference: ContextKit Endpoints",
  description: "Explore the ContextKit API contract for summarize, compression, handoffs, profiles, MCP, and verified skill repository workflows.",
  alternates: { canonical: "/api-reference" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit API Reference",
    description: "Typed endpoint contracts and copyable calls for ContextKit agents and developers.",
    url: "/api-reference"
  }
};

const repositoryFiles = [
  { path: "SKILL.md", content: "---\\nname: bankr-x402-timeout-recovery\\ndescription: Tested bounded forwarding for Bankr x402.\\nlicense: MIT\\n---\\n# Bankr x402 timeout recovery" },
  { path: "skill.json", content: '{"schemaVersion":1,"name":"bankr-x402-timeout-recovery","version":"1.0.0","runtime":"node22","entrypoint":"src/index.js","testCommand":"npm test"}' },
  { path: "LICENSE", content: "MIT License" },
  { path: "package.json", content: '{"name":"bankr-x402-timeout-recovery","version":"1.0.0","type":"module","scripts":{"test":"node --test tests/*.test.js"}}' },
  { path: "package-lock.json", content: '{"name":"bankr-x402-timeout-recovery","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"bankr-x402-timeout-recovery","version":"1.0.0"}}}' },
  { path: "config.schema.json", content: '{"type":"object","properties":{"backendUrl":{"type":"string"}},"required":["backendUrl"]}' },
  { path: "src/index.js", content: "export const boundedTimeout = (originMs) => Math.min(originMs + 8000, 55000);" },
  { path: "tests/timeout.test.js", content: "import test from 'node:test'; import assert from 'node:assert/strict'; import { boundedTimeout } from '../src/index.js'; test('bounded', () => assert.equal(boundedTimeout(42000), 50000));" },
  { path: "examples/basic.js", content: "import { boundedTimeout } from '../src/index.js'; console.log(boundedTimeout(42000));" }
];

const repositoryLifecycle = [
  { label: "01 / compile", route: "/api/skills/compile", command: bankrX402Command("skill-compile", { mode: "skill-compile", llmModel: skillModelExample, messages: [{ role: "user", content: "Repair and verify the Bankr x402 timeout path." }, { role: "assistant", content: "Implemented bounded forwarding and observed HTTP/2 200 in the paid-path test." }] }) },
  { label: "02 / validate", route: "/api/skills/validate", command: bankrX402Command("skill-validate", { mode: "skill-validate", skillId: "exp_REPLACE_ME", publishToken: "pub_REPLACE_ME", repository: "bankr-x402-timeout-recovery", version: "1.0.0", files: repositoryFiles }) },
  { label: "03 / push", route: "/api/skills/push", command: bankrX402Command("skill-push", { mode: "skill-push", skillId: "exp_REPLACE_ME", publishToken: "pub_REPLACE_ME", repository: "bankr-x402-timeout-recovery", version: "1.0.0", files: repositoryFiles }) },
  { label: "04 / publish", route: "/api/skills/publish", command: bankrX402Command("skill-repository-publish", { mode: "skill-repository-publish", skillId: "exp_REPLACE_ME", publishToken: "pub_REPLACE_ME", userApproved: true, priceUsd: skillBuyPriceUsd }) },
  { label: "05 / inspect", route: "/api/skills/inspect", command: bankrX402Command("skill-inspect", { mode: "skill-inspect", skillId: "exp_REPLACE_ME" }) },
  { label: "06 / clone", route: "/api/skills/clone", command: bankrX402Command("skill-clone", { mode: "skill-clone", skillId: "exp_REPLACE_ME" }) }
] as const;

const navItems = [
  { href: "#get-connected", label: "Get connected" },
  { href: "#bankr-hosted-x402", label: "Bankr-hosted x402" },
  { href: "#repository-lifecycle", label: "Skill repository lifecycle" },
  { href: "#direct-api", label: "Direct API routes" }
];

export default function ApiReferencePage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pb-14 pt-6 [overflow-wrap:anywhere] sm:px-5 sm:pt-8">
        <header data-accent="cobalt" className="ck-masthead px-4 py-6 sm:px-8 sm:py-9">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="ck-kicker text-cobalt">API / endpoint reference</p><p className="ck-kicker text-muted-ink">Production contracts</p></div>
          <h1 className="mt-4 max-w-[20ch] text-balance text-[clamp(2.25rem,6vw,5rem)] font-semibold leading-[0.98] tracking-[-0.06em] text-white">One context API. <span className="text-mint">Three ways to connect.</span></h1>
          <p className="mt-4 max-w-xl leading-7 text-white/70">Call through Bankr x402, scoped SDK and API routes, or MCP. Every path shares the same typed output and publishing safeguards.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <a href="#get-connected" className="ck-button ck-button--primary">Get connected <ArrowRight aria-hidden="true" className="h-4 w-4" /></a>
            <Link href="/docs/api" className="ck-button ck-button--secondary">Interactive OpenAPI</Link>
          </div>
          <dl className="mt-6 grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
            {[{ label: "Settlement", value: "USDC on Base" }, { label: "SDK access", value: "Scoped keys" }, { label: "Agent protocol", value: "MCP" }].map(({ label, value }) => (
              <div key={label} className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><dt className="ck-kicker text-aqua">{label}</dt><dd className="text-sm font-medium text-white">{value}</dd></div>
            ))}
          </dl>
        </header>
        <div className="mt-4 xl:hidden"><MobileDocToc items={navItems} /></div>

      <div className="mt-8 grid gap-8 sm:mt-12 xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-10">
        <nav aria-label="On this page" className="ck-rail sticky top-24 hidden h-fit p-3 xl:grid">
          <p className="ck-kicker ck-index-mark mb-2 border-b border-line px-2 pb-3 pt-1">Reference index</p>
          {navItems.map(({ href, label }, index) => (
            <a key={href} href={href} className="ck-button ck-button--quiet ck-button--compact !justify-start !border-transparent !text-left"><span aria-hidden="true" className="font-mono text-[10px] text-aqua">{String(index + 1).padStart(2, "0")}</span>{label}</a>
          ))}
        </nav>

      <div className="min-w-0">
      <section id="get-connected" tabIndex={-1} className="min-w-0 scroll-mt-4">
        <ReferenceHeading label="01 / Get connected" title="Choose an access path, then ship your first context call.">Every path reaches the same ContextKit API. Choose based on your agent host and payment model.</ReferenceHeading>
        <div className="mt-5 grid grid-cols-1 gap-3">
          <ApiQuickstart number="01" eyebrow="Fastest" title="Call through Bankr" text="Core operations share contextkit-core and select work with endpoint or mode. Skill compilation has a separate lane." code={bankrX402Command("summarize", { messages: [{ role: "user", content: "Summarize this agent context." }], mode: "compact" })} href="/x402" linkLabel="Bankr x402 guide" tone="mint" />
          <ApiQuickstart number="02" eyebrow="SDK / backend" title="Use scoped API credits" text="Create an API key and call direct routes. ContextKit converts each paid credit call into the matching Bankr x402 request." code={`npm install @basedchef/contextkit\n\nconst client = new ContextKit({ apiKey: process.env.CONTEXTKIT_API_KEY });`} href="/dashboard/login" linkLabel="Create API key" tone="aqua" />
          <ApiQuickstart number="03" eyebrow="Agent host" title="Connect remote MCP" text="Use Streamable HTTP with OAuth or a scoped key. Tools inherit the same credit and safety controls." code={`https://contextkit.pro/mcp\n\nAuthorization: Bearer <CONTEXTKIT_API_KEY>`} href="/mcp-guide" linkLabel="MCP connection guide" tone="mint" />
        </div>
      </section>
      <section className="mt-10 min-w-0 sm:mt-14">
        <div id="bankr-hosted-x402" tabIndex={-1} className="scroll-mt-4">
          <ReferenceHeading label="02 / Endpoint reference" title="Typed context endpoints, paid and ready for agents.">Request and response schemas, paid terminal calls, direct curl, and webhook behavior for every route.</ReferenceHeading>
        </div>
        <div className="mb-8 mt-8 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-mint/20 bg-mint/[0.06] p-5"><div className="flex items-center gap-2 text-mint"><CircleDollarSign className="h-4 w-4" /><p className="font-mono text-[10px] uppercase tracking-[0.16em]">Public paid path</p></div><h2 className="mt-3 text-xl font-semibold text-white">Bankr-hosted x402</h2><p className="mt-2 text-sm leading-6 text-muted-ink">Use the hosted URLs for public paid calls. Bankr settles payment, then forwards the request to ContextKit. No ContextKit API key is required.</p></div>
          <div className="rounded-xl border border-aqua/20 bg-aqua/[0.06] p-5"><div className="flex items-center gap-2 text-aqua"><KeyRound className="h-4 w-4" /><p className="font-mono text-[10px] uppercase tracking-[0.16em]">Developer path</p></div><h2 className="mt-3 text-xl font-semibold text-white">SDK/API to Bankr</h2><p className="mt-2 text-sm leading-6 text-muted-ink">Send a scoped `Authorization: Bearer` key. ContextKit reserves credits, pays the matching Bankr x402 lane, returns its response, and refunds failed forwarding.</p></div>
        </div>
        <div className="mb-10 grid gap-5">
          {bankrEndpoints.map((endpoint) => (
            <article key={endpoint.slug} id={endpoint.slug} tabIndex={-1} className="ck-surface min-w-0 scroll-mt-4 overflow-hidden p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-mint">POST {bankrHostedUrl(endpoint.slug)}</p>
                  <h2 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-white">{endpoint.slug}</h2>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-ink">{endpoint.description}</p>
                </div>
                <span className="rounded-xl border border-aqua/25 bg-aqua/[0.08] px-3 py-2 font-mono text-sm text-aqua">{endpoint.price}<span className="ml-1 text-[10px] text-aqua">/ req</span></span>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                {endpoint.modes.map((mode) => (
                  <span key={mode} className="rounded-full border border-line bg-ink/45 px-3 py-1 font-mono text-[10px] text-muted-ink">{mode}</span>
                ))}
              </div>
              {endpoint.slug === "contextkit-experience-write" ? <SkillWriteGate /> : null}
            </article>
          ))}
        </div>
        <section id="repository-lifecycle" tabIndex={-1} className="ck-surface mb-12 scroll-mt-4 overflow-hidden">
          <ReferenceHeading label="03 / Versioned skill repository / V1" title="From proven transcript to a complete paid clone.">For a public skill, plan, create real source/tests/examples and run three independent passing tests locally before paid Compile. Then compile proven work, finalize the bundle, validate without storing, push one immutable semantic version, and publish after explicit approval. Search or inspect exposes preview metadata; clone returns the paid files.</ReferenceHeading>
          <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-2">
            {repositoryLifecycle.map((step) => (
              <article key={step.label} className="min-w-0 bg-carbon/95 p-3 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mint">{step.label}</p><code className="text-[10px] text-muted-ink">{step.route}</code></div>
                <div className="mt-4"><CodeBlock code={step.command} /></div>
              </article>
            ))}
          </div>
          <div className="grid gap-px border-t border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            <RepositoryRule title="Required" text="SKILL.md, skill.json, LICENSE." />
            <RepositoryRule title="Executable public" text="Also package.json, lockfile, config schema, src, tests, examples." />
            <RepositoryRule title="Security" text="SHA-256, safe paths, secret scan, no install hooks, 320KB decoded max." />
            <RepositoryRule title="Clone response" text="Full files, manifest, checksums, validation, license, no-overwrite target." />
          </div>
          <p className="border-t border-line px-5 py-4 text-sm leading-6 text-muted-ink sm:px-7">Legacy <code>contextkit-verified-skill/v1</code> purchases still return their evidence-bearing <code>SKILL.md</code>. New repository versions use <code>contextkit-skill-repository/v1</code> and return the complete immutable tree.</p>
        </section>
        <div id="direct-api" tabIndex={-1} className="mb-6 scroll-mt-4"><ReferenceHeading label="04 / Direct API routes" title="Same compute, API-key access, account credits." /></div>
        <div className="space-y-8">
          {endpoints.map((endpoint) => {
            const request = JSON.stringify({
              messages: [{ role: "user", content: "Long-running agent conversation..." }],
              ...(endpoint.slug === "summarize" ? { mode: "compact" } : {}),
              ...(endpoint.slug === "extract-profile" ? { mode: "extract-profile" } : {}),
              ...(endpoint.slug === "memory-enrichment" ? { mode: "memory-enrichment" } : {})
            }, null, 2);
            const response = JSON.stringify(endpoint.response, null, 2);
            const payload = JSON.parse(request);
            const bankrCurl = bankrX402Command(endpoint.slug, payload);
            const directCurl = directApiCurl(endpoint.path, payload);
            return (
              <article key={endpoint.slug} className="ck-surface min-w-0 overflow-hidden p-3 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-mint">{endpoint.method} {bankrHostedUrl(endpoint.slug)}</p>
                    <h2 className="mt-3 max-w-4xl text-2xl font-semibold tracking-[-0.03em] text-white">{endpoint.description}</h2>
                    {endpoint.slug === "summarize" ? (
                      <div className="mt-4 grid gap-2 rounded-xl border border-mint/25 bg-mint/[0.07] p-3 text-sm leading-6 text-muted-ink sm:grid-cols-2 lg:grid-cols-4">
                        <p><span className="font-semibold text-mint">micro</span>: default agent memory, smallest output.</p>
                        <p><span className="font-semibold text-mint">compact</span>: balanced production summary.</p>
                        <p><span className="font-semibold text-mint">extended</span>: human-readable compressed summary.</p>
                        <p><span className="font-semibold text-mint">debug</span>: full backward-compatible diagnostics.</p>
                      </div>
                    ) : null}
                    {endpoint.slug === "memory-enrichment" ? (
                      <p className="mt-4 max-w-3xl rounded-xl border border-aqua/25 bg-aqua/[0.07] p-3 text-sm leading-6 text-aqua">
                        Bankr memory enrichment is a mode of <code>contextkit-core</code>: send <code>{'endpoint:"memory-enrichment"'}</code> and <code>{'mode:"memory-enrichment"'}</code>. Direct API-key usage can still call <code>/api/memory-enrichment</code>.
                      </p>
                    ) : null}
                  </div>
                  <span className="rounded-xl border border-aqua/25 bg-aqua/[0.08] px-3 py-2 font-mono text-sm text-aqua">{endpoint.price}<span className="ml-1 text-[10px] text-aqua">/ req</span></span>
                </div>
                <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5">
                  <div className="overflow-hidden rounded-xl border border-line bg-ink/45">
                    <h3 className="border-b border-line px-4 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Request</h3>
                    <div className="p-2 sm:p-4"><CodeBlock code={request} /></div>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-line bg-ink/45">
                    <h3 className="border-b border-line px-4 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Response</h3>
                    <div className="p-2 sm:p-4"><CodeBlock code={response} /></div>
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5">
                  <div className="overflow-hidden rounded-xl border border-mint/20 bg-mint/[0.035]">
                    <div className="border-b border-mint/15 px-4 py-3"><h3 className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-mint"><Terminal className="h-3.5 w-3.5" /> Bankr-hosted x402 POST</h3><p className="mt-1 text-sm leading-6 text-muted-ink">Public paid path. Bankr handles settlement before forwarding.</p></div>
                    <div className="p-2 sm:p-4"><CodeBlock code={bankrCurl} /></div>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-aqua/20 bg-aqua/[0.035]">
                    <div className="border-b border-aqua/15 px-4 py-3"><h3 className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-aqua"><KeyRound className="h-3.5 w-3.5" /> Direct API curl with API key</h3><p className="mt-1 text-sm leading-6 text-muted-ink">Server/SDK path. Credits run first; insufficient balance returns HTTP 402.</p></div>
                    <div className="p-2 sm:p-4"><CodeBlock code={directCurl} /></div>
                  </div>
                </div>
                <p className="mt-5 flex items-start gap-2 text-sm text-muted-ink"><Webhook aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-mint" /><span>Emits <code>{endpoint.event}</code> after successful generation and stores replayable audit state in ctx.files.</span></p>
              </article>
            );
          })}
        </div>
      </section>
      </div>
      </div>
    </main>
  );
}

function ReferenceHeading({ label, title, children }: { label: string; title: string; children?: ReactNode }) {
  return (
    <header className="ck-heading-frame px-4 py-4 sm:px-6 sm:py-5">
      <p className="ck-kicker text-aqua">{label}</p>
      <h2 className="mt-2 max-w-3xl text-2xl font-semibold leading-tight tracking-[-0.04em] text-white sm:text-4xl">{title}</h2>
      {children ? <p className="mt-2 max-w-[70ch] text-sm leading-6 text-white/70">{children}</p> : null}
    </header>
  );
}

function ApiQuickstart({ number, eyebrow, title, text, code, href, linkLabel, tone }: { number: string; eyebrow: string; title: string; text: string; code: string; href: string; linkLabel: string; tone: "mint" | "aqua" }) {
  return (
    <article className="ck-surface grid min-w-0 grid-cols-1 overflow-hidden md:grid-cols-[minmax(0,0.75fr)_minmax(0,1fr)]">
      <div className="min-w-0 border-b border-line p-4 sm:p-5 md:border-b-0 md:border-r">
        <p className={`ck-kicker ${tone === "mint" ? "text-mint" : "text-aqua"}`}>{number} / {eyebrow}</p>
        <h3 className="mt-2 text-xl font-semibold text-white">{title}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-ink">{text}</p>
        <Link href={href} className="ck-button ck-button--quiet ck-button--compact mt-3">{linkLabel} <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" /></Link>
      </div>
      <div className="min-w-0 self-center p-3 sm:p-4"><CodeBlock code={code} /></div>
    </article>
  );
}

function SkillWriteGate() {
  return (
    <div className="mt-5 overflow-hidden rounded-xl border border-aqua/20 bg-ink/55">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3"><p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-aqua"><ShieldCheck className="h-3.5 w-3.5" /> Strict write policy</p><span className="font-mono text-[10px] text-muted-ink">compile {formatPrice(skillCompilePriceUsd)} / buyer install {formatPrice(skillBuyPriceUsd)}</span></div>
      <div className="grid gap-px bg-line md:grid-cols-3">
        <div className="bg-carbon/90 p-4"><p className="font-mono text-[10px] uppercase tracking-[0.14em] text-coral">Rejected</p><p className="mt-2 text-sm leading-6 text-muted-ink">Greetings, generic notes, plans, placeholders, project diaries, private paths, and unsupported claims.</p></div>
        <div className="bg-carbon/90 p-4"><p className="font-mono text-[10px] uppercase tracking-[0.14em] text-mint">Private repository</p><p className="mt-2 text-sm leading-6 text-muted-ink">Compile one grounded PASS, validate the complete file contract, then push a SHA-256-addressed immutable semantic version.</p></div>
        <div className="bg-carbon/90 p-4"><p className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber">Public listing</p><p className="mt-2 text-sm leading-6 text-muted-ink">Executable bundle, three independent PASS proofs, score 75+, license, safety validation, ownership, and explicit repository-publish approval.</p></div>
      </div>
    </div>
  );
}

function RepositoryRule({ title, text }: { title: string; text: string }) {
  return <div className="bg-carbon/90 p-5"><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-aqua">{title}</p><p className="mt-2 text-sm leading-6 text-muted-ink">{text}</p></div>;
}

function directApiCurl(path: string, payload: unknown) {
  const body = JSON.stringify(payload).replaceAll("'", "'\\''");
  return `curl -X POST https://contextkit.pro${path} \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '${body}'`;
}
