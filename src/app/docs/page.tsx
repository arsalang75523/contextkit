import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd, skillSearchPriceUsd, skillWritePriceUsd } from "@/lib/pricing";
import Link from "next/link";
import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { MobileDocToc } from "@/components/mobile-doc-toc";
import { billingLanes, endpoints } from "@/content/docs";
import { mcpToolNames } from "@/content/mcp-tools";
import { skillModelExample, skillPublishingGuidePath } from "@/content/skill-publishing";
import { apiCreditCommand } from "@/lib/api-command";

export const metadata: Metadata = {
  title: "Docs: Build With ContextKit",
  description: "Learn how to call ContextKit through ContextKit credits, the TypeScript SDK, API credits, MCP, and the evidence-gated skill marketplace.",
  alternates: { canonical: "/docs" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit Developer Docs",
    description: "Integration guides for context memory, MCP, x402 endpoints, and verified agent skill repositories.",
    url: "/docs"
  }
};

const samplePayload = {
  messages: [
    {
      role: "user",
      content: "Project Atlas is preparing a night-bus pilot. Preserve goal, status, blockers, constraints, decisions, and next actions."
    }
  ]
};

const summarizePayload = {
  ...samplePayload,
  mode: "compact"
};

const directApiExample = directApiCurl("/api/summarize", summarizePayload);

const sdkInstall = `npm install @basedchef/contextkit`;

const repositoryCli = `npm install --global @basedchef/contextkit-cli
export CONTEXTKIT_API_KEY="ck_live_replace_me"

contextkit skill init ./my-skill --name my-skill --version 1.0.0
contextkit skill validate ./my-skill --skill-id exp_REPLACE_ME
contextkit skill push ./my-skill --skill-id exp_REPLACE_ME
contextkit skill publish ./my-skill

contextkit skill search "x402 timeout"
contextkit skill inspect exp_REPLACE_ME
contextkit skill clone exp_REPLACE_ME ./installed-skill`;

const mcpConfig = `{
  "mcpServers": {
    "contextkit": {
      "url": "https://contextkit.pro/mcp",
      "headers": {
        "Authorization": "Bearer <CONTEXTKIT_API_KEY>"
      }
    }
  }
}`;

const sdkClient = `import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: process.env.CONTEXTKIT_API_KEY!,
  baseUrl: "https://contextkit.pro"
});`;

const sdkMethods = `${sdkClient}

await client.summarize({ messages, mode: "compact" });
await client.compressContext({ messages });
await client.handoff({ messages });
await client.extractProfile({ messages });
await client.extractProfile({ messages, mode: "memory-enrichment" });
await client.memoryEnrichment({ messages });
// Only after the real source and example exist and three independent tests pass.
// Use original test output in messages, permission for the fee, and the actual generating model.
const draft = await client.compileSkill({ messages, llmModel: "GPT-5", autoSave: true });
if (draft.experience?.id && draft.experience.skill && draft.validation?.eligible) {
  // Finalize SKILL.md and manifests from the draft, then rerun tests before collecting files.
  const bundle = {
    skillId: draft.experience.id,
    repository: draft.experience.skill.name,
    version: draft.experience.skill.version,
    files
  };
  const dryRun = await client.validateSkillBundle(bundle);
  if (dryRun.validation.publishEligible) {
    // With permission for the push fee, use these exact validated files.
    const stored = await client.pushSkillBundle(bundle);
    console.log(stored.repository.digest);
  }
  // Stop here. Wait for required review and explicit approval of the exact
  // version and its LLM model before calling client.publishSkillVersion({ skillId: bundle.skillId }).
}
const matches = await client.searchSkillRepositories({ query: "x402 timeout", compatibility: ["codex"] });
await client.inspectSkillRepository({ skillId: matches.results[0].id });
const clone = await client.cloneSkillVersion({ skillId: matches.results[0].id });
await client.estimateTokens({ modelFamily: "openai", input: messages });
await client.credits();`;

const skillRepositoryFiles = [
  { path: "SKILL.md", content: "---\\nname: api-timeout-recovery\\ndescription: Recover bounded ContextKit credits forwarding without changing response contracts.\\nlicense: MIT\\n---\\n# ContextKit credits timeout recovery\\n\\nUse the tested source, verification, and rollback included in this repository." },
  { path: "skill.json", content: '{"schemaVersion":1,"name":"api-timeout-recovery","version":"1.0.0","runtime":"node22","entrypoint":"src/index.js","testCommand":"npm test"}' },
  { path: "LICENSE", content: "MIT License" },
  { path: "package.json", content: '{"name":"api-timeout-recovery","version":"1.0.0","type":"module","scripts":{"test":"node --test tests/*.test.js"}}' },
  { path: "package-lock.json", content: '{"name":"api-timeout-recovery","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"api-timeout-recovery","version":"1.0.0"}}}' },
  { path: "config.schema.json", content: '{"type":"object","properties":{"backendUrl":{"type":"string","format":"uri"}},"required":["backendUrl"],"additionalProperties":false}' },
  { path: "src/index.js", content: "export function boundedTimeout(originMs, gatewayMs) { return Math.max(1000, Math.min(originMs + gatewayMs, 55000)); }" },
  { path: "tests/timeout.test.js", content: "import test from 'node:test'; import assert from 'node:assert/strict'; import { boundedTimeout } from '../src/index.js'; test('keeps paid forwarding bounded', () => assert.equal(boundedTimeout(42000, 8000), 50000));" },
  { path: "examples/basic.js", content: "import { boundedTimeout } from '../src/index.js'; console.log(boundedTimeout(42000, 8000));" }
];

const skillCompile = apiCreditCommand("skill-compile", {
  mode: "skill-compile",
  llmModel: skillModelExample,
  messages: [
    { role: "user", content: "Repair the ContextKit credits timeout without changing the response contract, then verify the paid path." },
    { role: "assistant", content: "Compared origin and gateway latency, moved long work before payment, and preserved the schema. Executed curl against the paid endpoint; exact output: HTTP/2 200 and mode=compact. Reusable lesson: precompute slow work and keep the paid forwarding call bounded." }
  ]
});

const skillSearch = apiCreditCommand("skill-search", {
  query: "x402 timeout recovery",
  ecosystems: ["x402"],
  compatibility: ["codex"],
  verifiedOnly: true
});

const skillValidate = apiCreditCommand("skill-validate", {
  mode: "skill-validate",
  skillId: "exp_REPLACE_ME",
  publishToken: "pub_REPLACE_ME",
  repository: "api-timeout-recovery",
  version: "1.0.0",
  files: skillRepositoryFiles
});

const skillPush = apiCreditCommand("skill-push", {
  mode: "skill-push",
  skillId: "exp_REPLACE_ME",
  publishToken: "pub_REPLACE_ME",
  repository: "api-timeout-recovery",
  version: "1.0.0",
  files: skillRepositoryFiles
});

const skillRepositoryPublish = apiCreditCommand("skill-repository-publish", {
  mode: "skill-repository-publish",
  skillId: "exp_REPLACE_ME",
  publishToken: "pub_REPLACE_ME",
  userApproved: true,
  priceUsd: skillBuyPriceUsd
});

const skillInspect = apiCreditCommand("skill-inspect", { mode: "skill-inspect", skillId: "exp_REPLACE_ME" });
const skillClone = apiCreditCommand("skill-clone", { mode: "skill-clone", skillId: "exp_REPLACE_ME" });

const sdkCredits = `${sdkClient}

const credits = await client.credits();
console.log(credits.balanceUsd);`;

const optionalX402 = `const client = new ContextKit({
  apiKey: process.env.CONTEXTKIT_API_KEY!,
  baseUrl: "https://contextkit.pro",
  x402: async (challenge, request) => {
    return wallet.pay(challenge, request);
  }
});`;

const dashboardSignup = `curl -X POST https://contextkit.pro/api/dashboard/signup \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Autonomous Agent Operator",
    "email": "agent-owner@example.com",
    "password": "replace-with-12-plus-chars",
    "company": "Agent Lab"
  }'`;

const dashboardLogin = `curl -i -X POST https://contextkit.pro/api/dashboard/login \\
  -H "Content-Type: application/json" \\
  -d '{
    "email": "agent-owner@example.com",
    "password": "replace-with-12-plus-chars"
  }'`;

const operationsProbes = `curl -fsS https://contextkit.pro/api/health
curl -fsS https://contextkit.pro/api/ready
curl -fsS https://contextkit.pro/api/public/launch-readiness`;

const sellerBetaConfig = `CONTEXTKIT_MARKETPLACE_BETA_MODE=true
CONTEXTKIT_BETA_SELLERS=acct_REPLACE_ME,acct_SECOND_SELLER

curl -X POST https://contextkit.pro/api/admin/marketplace/beta-sellers \\
  -H "Authorization: Bearer <CONTEXTKIT_ADMIN_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{"ownerId":"acct_REPLACE_ME","allowed":true}'`;

const tokenEstimate = directApiCurl("/api/tokens/estimate", {
  modelFamily: "openai",
  input: [{ role: "user", content: "Long context to estimate." }],
  compressed: "Compressed context."
});

const creditsCurl = `curl https://contextkit.pro/api/auth/credits \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>"`;

const webhookRegister = `curl -X POST https://contextkit.pro/api/webhooks/register \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/contextkit/webhook",
    "events": ["request.completed", "summarization.completed", "context.compressed", "handoff.generated", "profile.extracted"]
  }'`;

const webhookVerify = `import { verifyContextKitWebhook } from "@basedchef/contextkit";

const valid = await verifyContextKitWebhook({
  payload: rawBody,
  signature: request.headers.get("ContextKit-Signature")!,
  secret: process.env.CONTEXTKIT_WEBHOOK_SECRET!
});`;

const longContextUpload = `cat > long-context.txt <<'EOF'
Paste the long conversation or document here.
EOF

curl -X POST "https://contextkit.pro/api/context/upload-text?endpoint=summarize&mode=compact" \\
  -H "Content-Type: text/plain" \\
  --data-binary @long-context.txt`;

const accountContextIdCall = apiCreditCommand("summarize", { contextId: "ctx_REPLACE_ME", mode: "compact" });

const longContextExamples = [
  {
    title: "Summarize",
    upload: uploadTextCommand("summarize", "compact"),
    call: accountContextCommand("summarize", '{"contextId":"ctx_REPLACE_ME","mode":"compact"}')
  },
  {
    title: "Compress context",
    upload: uploadTextCommand("compress-context"),
    call: accountContextCommand("compress-context", '{"contextId":"ctx_REPLACE_ME"}')
  },
  {
    title: "Agent handoff",
    upload: uploadTextCommand("handoff"),
    call: accountContextCommand("handoff", '{"contextId":"ctx_REPLACE_ME"}')
  },
  {
    title: "Extract profile",
    upload: uploadTextCommand("extract-profile", "extract-profile"),
    call: accountContextCommand("extract-profile", '{"contextId":"ctx_REPLACE_ME","mode":"extract-profile"}')
  },
  {
    title: "Memory enrichment",
    upload: uploadTextCommand("extract-profile", "memory-enrichment"),
    call: accountContextCommand("extract-profile", '{"contextId":"ctx_REPLACE_ME","mode":"memory-enrichment"}'),
    note: "Use /api/memory-enrichment for long-term memory."
  }
];

const sdkContextId = `${sdkClient}

const uploaded = await client.uploadContext({
  messages,
  ttlSeconds: 3600,
  precompute: { endpoint: "summarize", mode: "compact" }
});
const summary = await client.summarize({
  contextId: uploaded.contextId,
  mode: "compact"
});`;

const navItems = [
  "Introduction",
  "Access Paths",
  "Direct wallet or account credit",
  "Dashboard And Keys",
  "Operations",
  "MCP",
  "Skill Repositories",
  "Long Context",
  "API Credits",
  "Direct API",
  "SDK",
  "Endpoint Reference",
  "Webhooks",
  "Analytics",
  "Errors",
  "Checklist"
].map((label) => ({ label, href: `#${slugify(label)}` }));

export default function DocsPage() {
  return (
    <main className="px-[5vw] pb-14 pt-6 sm:pt-8">
      <div className="mx-auto max-w-[1360px]">
        <header className="ck-masthead grid min-w-0 gap-7 px-4 py-6 sm:px-8 sm:py-9 md:grid-cols-[minmax(0,1fr)_minmax(12rem,0.38fr)] md:items-end">
          <div className="min-w-0">
            <p className="ck-kicker ck-index-mark">Documentation / integration guide</p>
            <h1 className="mt-4 max-w-[17ch] text-balance text-[clamp(2.25rem,6vw,4.4rem)] font-medium leading-[1.02] tracking-[-0.04em] text-white"><span className="text-white/45">Docs.</span> Preserve agent context. Share proven skills.</h1>
            <p className="mt-4 max-w-xl leading-7 text-white/70">Connect through ContextKit credits, account credits, the TypeScript SDK, or MCP. Learn the path from reusable agent memory to verified skill installation.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/playground" className="ck-button ck-button--primary">Try playground <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
              <Link href="/api-reference" className="ck-button ck-button--secondary">API reference <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
            </div>
          </div>
          <div className="min-w-0 border-t border-line pt-4 md:border-l md:border-t-0 md:pl-5 md:pt-0">
            <p className="ck-kicker text-aqua">Developer reference</p>
            <dl className="mt-2 divide-y divide-line text-sm">
              {[{ label: "Public calls", value: "ContextKit credits" }, { label: "Scoped access", value: "SDK + credits" }, { label: "Agent hosts", value: "Remote MCP" }].map(({ label, value }) => (
                <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5"><dt className="text-muted-ink">{label}</dt><dd className="font-medium text-white">{value}</dd></div>
              ))}
            </dl>
          </div>
        </header>
        <div className="mt-4 xl:hidden"><MobileDocToc items={navItems} /></div>

        <div className="mt-8 grid grid-cols-1 gap-8 sm:mt-12 xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-10">
          <aside className="ck-rail sticky top-24 hidden h-fit p-3 text-sm text-white/70 xl:block">
            <div className="border-b border-line px-2 pb-3 pt-1"><p className="ck-kicker ck-index-mark">On this page</p><p className="mt-1 text-xs text-muted-ink">{navItems.length} integration topics</p></div>
            <nav aria-label="On this page" className="mt-2 grid max-h-[calc(100dvh-12rem)] overflow-y-auto pr-1">
              {navItems.map(({ label, href }, index) => (
                <a key={href} href={href} className="ck-button ck-button--quiet ck-button--compact mb-0.5 !justify-start !border-transparent !text-left">
                  <span aria-hidden="true" className="font-mono text-[10px] text-aqua">{String(index + 1).padStart(2, "0")}</span><span>{label}</span>
                </a>
              ))}
            </nav>
          </aside>

          <div className="min-w-0 space-y-10 sm:space-y-12">
            <DocSection id="introduction" title="Introduction">
              <p>
                ContextKit is payable context and verified-skill infrastructure for autonomous agents. The ContextKit API covers core context operations, Skill compilation, push and publish, search, and one-time purchase.
              </p>
              <p className="mt-3">
                Use ContextKit API credits or check the native x402 catalog for wallet availability. API keys and the SDK are for dashboard operations, server integrations, credit-backed direct calls, MCP hosts, and advanced developer workflows.
              </p>
              <p className="mt-3">For machine-readable discovery, read the <a href="/.well-known/contextkit.json" type="application/json" className="text-cobalt underline decoration-cobalt/45 underline-offset-4 hover:decoration-current">ContextKit agent manifest (JSON)</a>.</p>
            </DocSection>

            <DocSection id="access-paths" title="Access Paths">
              <div className="grid gap-4 sm:grid-cols-2">
                <InfoCard title="the ContextKit API" body="Only when enabled: Core and Search accept compatible wallets without an API key. Marketplace writes and purchases need an account key." />
                <InfoCard title="API key + credits" body="Best for server integrations. Direct paid routes reserve and spend account credits locally." />
                <InfoCard title="TypeScript SDK" body="Best for app developers. The SDK wraps direct API routes, attaches API keys, returns typed JSON, verifies webhooks, and can optionally handle x402 fallback." />
                <InfoCard title="Hosted MCP" body="Best for agent hosts. Paid tools use account credits. Read-only utility tools remain free." />
              </div>
            </DocSection>

            <DocSection id="direct-checkout" title="Direct wallet or account credit">
              <p>
                ContextKit has {billingLanes.length} pricing groups. The examples below use credits and an account key. See the <Link href="/x402">x402 guide</Link> for wallet payments.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {billingLanes.map((endpoint) => (
                  <InfoCard key={endpoint.slug} title={`${endpoint.slug} ${endpoint.price}`} body={`${endpoint.description} Modes: ${endpoint.modes.join(", ")}.`} />
                ))}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4">
                {hostedExamples().map((item) => (
                  <div key={item.title}>
                    <h3 className="mb-2 font-semibold text-white">{item.title}</h3>
                    <CodeBlock code={item.code} />
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {["Account-owned API key", "No npm package required", "No SDK required", "Existing account credits"].map((item) => (
                  <div key={item} className="rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-white/70">
                    {item}
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-md border border-aqua/20 bg-aqua/10 p-4 text-sm leading-6 text-muted-ink">
                For large contexts, upload the message payload first and call the ContextKit API with the returned <code>contextId</code>. This keeps the paid x402 request small while ContextKit loads the full context server-side.
              </div>
            </DocSection>

            <DocSection id="dashboard-and-keys" title="Dashboard And Keys">
              <p>
                API keys are created from the dashboard and shown once. They identify accounts, scopes, usage, webhooks, analytics, credits, and SDK integrations. Do not hardcode real keys in public repos.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Signup</h3>
                  <CodeBlock code={dashboardSignup} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Login</h3>
                  <CodeBlock code={dashboardLogin} />
                </div>
              </div>
              <div className="mt-4 rounded-md border border-aqua/20 bg-aqua/10 p-4 text-sm leading-6 text-muted-ink">
                Create and revoke API keys in <code>/dashboard/keys</code>. Use API keys with <code>Authorization: Bearer &lt;CONTEXTKIT_API_KEY&gt;</code>.
              </div>
            </DocSection>

            <DocSection id="operations" title="Operations">
              <p>
                <Link href="/kit" className="text-mint underline">$KIT</Link> has launched on Base, so the public readiness endpoint reports <code>tokenLaunch: launched</code>. Marketplace access and reviewed seller payouts still settle in USDC on Base.
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <InfoCard title="Liveness" body="/api/health proves the process is running without querying storage or consuming normal request budgets." />
                <InfoCard title="Readiness" body="/api/ready reports storage, inference configuration and payment availability; storage failure returns HTTP 503." />
                <InfoCard title="Platform readiness" body="/api/public/launch-readiness tracks verified usage, quality, retention, and paid payouts separately from the $KIT launch. Token utilities such as staking remain locked." />
              </div>
              <div className="mt-4">
                <h3 className="mb-2 font-semibold text-white">Operational probes</h3>
                <CodeBlock code={operationsProbes} />
              </div>
              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Optional seller closed beta</h3>
                  <CodeBlock code={sellerBetaConfig} />
                </div>
                <div className="rounded-md border border-amber/25 bg-amber/[0.07] p-5 text-sm leading-6 text-muted-ink">
                  <h3 className="font-semibold text-white">Marketplace safety contract</h3>
                  <p className="mt-3">Sellers can delist, relist, or irreversibly archive their own listing. Administrators can suspend or restore discovery. Prior buyers keep permanent payment-free access through <code>/api/skills/access</code>.</p>
                  <p className="mt-3">Claim any positive available USDC amount with up to six decimal places to your verified wallet. A single confirmed $0.80 seller share is enough. Claims use manual review or automatic dispatch, depending on deployment settings; the ledger shows paid only after the Base transfer is verified.</p>
                </div>
              </div>
              <div className="mt-4 rounded-md border border-mint/20 bg-mint/[0.07] p-4 text-sm leading-6 text-muted-ink">
                The Readiness tab in Dashboard shows every public gate, whether seller beta mode is active, which utility is live, and which future utility concepts remain locked.
              </div>
            </DocSection>

            <DocSection id="mcp" title="MCP">
              <p>
                ContextKit exposes a secure, stateless Streamable HTTP MCP server at <code>https://contextkit.pro/mcp</code>. OAuth-capable Connector UIs can use Connect directly; ContextKit handles MCP OAuth discovery, dynamic registration, PKCE, dashboard sign-in, and account consent.
              </p>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <InfoCard title="1. Connector UI" body="Add https://contextkit.pro/mcp and select Connect. Sign in to ContextKit, review the requested permission, and approve it. No client ID is needed." />
                <InfoCard title="2. Add credits" body="Paid MCP tools spend the same account credits as direct API and SDK requests. Top up from Dashboard before long-running agent use." />
                <InfoCard title="3. CLI or backend" body="Use a dedicated API key with context:write in the Authorization header when your MCP host does not offer OAuth Connect." />
              </div>
              <div className="mt-4 rounded-md border border-amber/25 bg-amber/[0.08] p-4 text-sm leading-6 text-muted-ink">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber">MCP V2 auto-capture</p>
                <p className="mt-2">
                  Connected agents can read <code>contextkit://instructions</code> or call <code>contextkit_get_agent_instructions</code>. The policy tells them to call <code>contextkit_skill_compile</code> only after completed, non-trivial work with reusable cross-project value in any legitimate domain. Generic notes, plans, placeholders, project diaries, and plain claims are rejected. A private write requires a complete reusable workflow and at least one executed PASS backed by verbatim command output, test log, HTTP response, or artifact evidence. Public publishing requires three independent grounded PASS results, score 75+, safety checks, and user approval. Every proof is rendered into the skill&apos;s <code>Source evidence</code> and <code>Test evidence</code> sections. For enforced lifecycle capture, use the native adapters or VS Code-compatible runner in the <Link href="/mcp-guide" className="text-mint underline decoration-mint/30 underline-offset-4">MCP Guide</Link>.
                </p>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Connection configuration</h3>
                  <CodeBlock code={mcpConfig} />
                </div>
                <div className="rounded-md border border-line bg-white/[0.035] p-5 text-sm leading-6 text-muted-ink">
                  <h3 className="font-semibold text-white">Available tools ({mcpToolNames.length})</h3>
                  <ul className="mt-3 space-y-2 font-mono text-xs text-muted-ink">
                    {mcpToolNames.map(tool => <li key={tool}>{tool}</li>)}
                  </ul>
                </div>
              </div>
              <div className="mt-4 rounded-md border border-mint/20 bg-mint/10 p-4 text-sm leading-6 text-muted-ink">
                MCP accepts only scoped API keys and exposes no admin, internal-forwarder, payment-wallet, key-management, or webhook-write operation. Requests are stateless, rate limited, non-cacheable, and use ContextKit&apos;s existing API-key, credit, analytics, and 402 safeguards.
              </div>
            </DocSection>

            <DocSection id="skill-repositories" title="Skill Repositories">
              <p>
                ContextKit repositories turn proven agent work into immutable, cloneable skill versions. For a public skill, first plan the structure, create the real source, tests and example, and run three distinct passing tests. Later, with fee approval, use <code>compile → skill-validate → skill-push → skill-repository-publish</code>. Finalize the bundle from the compiled SKILL.md and rerun tests before validating its files. Publishing always requires a separate explicit approval.
              </p>
              <p className="mt-3"><Link href={skillPublishingGuidePath} className="text-mint underline decoration-mint/30 underline-offset-4">Follow the step-by-step publishing checklist</Link> to start or resume a draft without repeating paid calls.</p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <InfoCard title="Minimum repository" body="Every version requires SKILL.md, skill.json, and LICENSE. Repository name, skill identity, and semantic version must match exactly." />
                <InfoCard title="Executable repository" body="Public executable bundles also require package.json, package-lock.json, config.schema.json, meaningful src/, tests/, and examples/. Install lifecycle hooks are forbidden." />
                <InfoCard title="Content addressed" body="Files receive SHA-256 checksums and a deterministic bundle digest. A published semantic version is immutable; changes require a new version." />
                <InfoCard title="Security gate" body="ContextKit rejects traversal and absolute paths, secret-like values, private key material, build/vendor directories, unsafe install hooks, incomplete executable contracts, and decoded bundles above 320KB." />
                <InfoCard title="Paid clone" body={`After the ${formatPrice(skillBuyPriceUsd)} purchase, skill-clone returns every file with path, content, encoding, size, SHA-256, manifest, validation, license, and safe no-overwrite materialization instructions.`} />
                <InfoCard title="Legacy compatible" body="Older verified listings still return the evidence-bearing SKILL.md install format. Repository-backed versions add the complete source tree without breaking existing buyers." />
              </div>
              <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3 2xl:grid-cols-6">
                {["Compile proof", "Validate files", "Push version", "Approve publish", "Search / inspect", "Paid clone"].map((label, index) => (
                  <div key={label} className="bg-carbon/95 p-4"><span className="font-mono text-[10px] text-mint">{String(index + 1).padStart(2, "0")}</span><p className="mt-2 text-sm font-medium text-white">{label}</p></div>
                ))}
              </div>
              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
                <div><h3 className="mb-2 font-semibold text-white">Repository CLI</h3><CodeBlock code={repositoryCli} /></div>
                <div className="rounded-md border border-aqua/20 bg-aqua/[0.06] p-5 text-sm leading-6 text-muted-ink">
                  <h3 className="font-semibold text-white">Git-like, but paid and verified</h3>
                  <p className="mt-3">The CLI collects safe files, rejects symlinks and local secrets, preserves Git-style <code>0644/0755</code> modes, and verifies every checksum before clone writes anything. Direct CLI calls use dashboard API-key credits; the equivalent HTTP commands below use the same account credits.</p>
                </div>
              </div>
              <p className="mt-5 text-sm leading-6 text-muted-ink">These ContextKit examples show the request shape, not a ready-to-publish bundle or real test evidence. Do not send the example Compile request as-is: build the implementation, run the three tests and supply your actual passing tool output first. Use your returned draft ID, exact name/version and compiled <code>SKILL.md</code>. Use the free MCP/API dry run when working on an account-owned draft.</p>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div><h3 className="mb-2 font-semibold text-white">1. Compile evidence-backed draft</h3><CodeBlock code={skillCompile} /></div>
                <div><h3 className="mb-2 font-semibold text-white">2. Validate complete files</h3><CodeBlock code={skillValidate} /></div>
                <div><h3 className="mb-2 font-semibold text-white">3. Push immutable version</h3><CodeBlock code={skillPush} /></div>
                <div><h3 className="mb-2 font-semibold text-white">4. Explicit repository publish</h3><CodeBlock code={skillRepositoryPublish} /></div>
                <div><h3 className="mb-2 font-semibold text-white">5. Search then inspect manifest</h3><CodeBlock code={`${skillSearch}\n\n${skillInspect}`} /></div>
                <div><h3 className="mb-2 font-semibold text-white">6. Pay and clone every file</h3><CodeBlock code={skillClone} /></div>
              </div>
              <div className="mt-4 rounded-md border border-amber/25 bg-amber/[0.08] p-4 text-sm leading-6 text-muted-ink">
                Validate, push and publish with the same authenticated account that owns the draft. <code>skill-validate</code> never stores files; <code>skill-push</code> stores the immutable content-addressed version; only <code>skill-repository-publish</code> lists it. Compile costs <code>{formatPrice(skillCompilePriceUsd)}</code>; push and publish each cost <code>{formatPrice(skillWritePriceUsd)}</code>; search or inspect costs <code>{formatPrice(skillSearchPriceUsd)}</code>; one-time clone costs <code>{formatPrice(skillBuyPriceUsd)}</code>.
              </div>
            </DocSection>

            <DocSection id="long-context" title="Long Context">
              <p>
                If your input is large, do not build JSON by hand. Paste the text into a file, upload it to ContextKit, copy the returned <code>contextId</code>, then use that ID in the paid ContextKit call. The final response keeps the normal endpoint schema.
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <InfoCard title="1. Paste text" body="Put the long conversation or document into long-context.txt. No escaping, JSON formatting, or quote fixing required." />
                <InfoCard title="2. Copy contextId" body="The upload response returns a temporary ctx_... ID plus expiry and token count." />
                <InfoCard title="3. Pay with ContextKit" body="Call the ContextKit endpoint with contextId and a scoped API key. Uploads store input only; generation runs after credits are reserved." />
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Upload context</h3>
                  <CodeBlock code={longContextUpload} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Call ContextKit with contextId</h3>
                  <CodeBlock code={accountContextIdCall} />
                </div>
              </div>
              <div className="mt-6 grid grid-cols-1 gap-4">
                {longContextExamples.map((item) => (
                  <div key={item.title} className="rounded-md border border-line bg-white/[0.035] p-3 sm:p-5">
                    <h3 className="font-semibold text-white">{item.title}</h3>
                    {item.note ? <p className="mt-2 text-sm text-muted-ink">{item.note}</p> : null}
                    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div>
                        <p className="mb-2 text-xs uppercase tracking-[0.18em] text-muted-ink">Upload context</p>
                        <CodeBlock code={item.upload} />
                      </div>
                      <div>
                        <p className="mb-2 text-xs uppercase tracking-[0.18em] text-muted-ink">Call with contextId</p>
                        <CodeBlock code={item.call} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </DocSection>

            <DocSection id="api-credits" title="API Credits">
              <p>
                API, SDK and MCP calls debit the ContextKit ledger directly. Failed operations refund the original debit; use the same idempotency key after an ambiguous response. Insufficient balances return HTTP 402.
              </p>
              <CodeBlock code={creditsCurl} />
              <p className="mt-3">
                Users can buy credits from <code>/dashboard/credits</code>. Connect a browser wallet, use the default Robinhood USDG checkout or switch to Base USDC, choose an amount, and approve the exact transfer. The dashboard waits for confirmation and verifies the transaction automatically; no transaction-hash copy/paste is required.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {["Connects through Wagmi without custody", "Verifies the Base USDC or Robinhood USDG Transfer event", "Requires recipient and amount to match the invoice", "Blocks reused transaction hashes"].map((item) => (
                  <div key={item} className="rounded-md border border-line bg-white/[0.035] p-3 text-sm text-muted-ink">
                    {item}
                  </div>
                ))}
              </div>
            </DocSection>

            <DocSection id="direct-api" title="Direct API">
              <p>
                Direct API routes are for SDK and backend integrations. They require an API key. Paid routes debit account credits; unpaid utility routes stay free.
              </p>
              <CodeBlock code={directApiExample} />
              <p className="mt-4">Token estimates are API-key only and do not require ContextKit payment:</p>
              <CodeBlock code={tokenEstimate} />
            </DocSection>

            <DocSection id="sdk" title="SDK">
              <p>
                The SDK is a TypeScript wrapper around the direct API. It attaches API keys, sends typed requests, uses account credits, receives typed paid responses, exposes credit balance, verifies webhooks, and supports direct x402 handling when needed.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-4">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Install</h3>
                  <CodeBlock code={sdkInstall} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Client</h3>
                  <CodeBlock code={sdkClient} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Methods</h3>
                  <CodeBlock code={sdkMethods} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Long context with contextId</h3>
                  <CodeBlock code={sdkContextId} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Credits</h3>
                  <CodeBlock code={sdkCredits} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Optional x402 fallback</h3>
                  <CodeBlock code={optionalX402} />
                </div>
              </div>
            </DocSection>

            <DocSection id="endpoint-reference" title="Endpoint Reference">
              <div className="grid grid-cols-1 gap-5">
                {endpoints.map((endpoint) => {
                  const payload = endpoint.slug === "summarize" ? summarizePayload : endpoint.slug === "memory-enrichment" ? { ...samplePayload, mode: "memory-enrichment" } : samplePayload;
                  return (
                    <div key={endpoint.path} className="rounded-md border border-line bg-white/[0.035] p-3 sm:p-5">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="rounded bg-mint/10 px-2 py-1 font-mono text-xs text-mint">{endpoint.method}</span>
                        <span className="font-mono text-sm text-white">{endpoint.path}</span>
                        <span className="rounded bg-aqua/10 px-2 py-1 text-xs text-aqua">{endpoint.price}</span>
                      </div>
                      <p className="mt-3 text-sm text-muted-ink">{endpoint.description}</p>
                      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div>
                          <h3 className="mb-2 text-xs uppercase tracking-[0.18em] text-muted-ink">Account credits</h3>
                          <CodeBlock code={apiCreditCommand(endpoint.slug, payload)} />
                        </div>
                        <div>
                          <h3 className="mb-2 text-xs uppercase tracking-[0.18em] text-muted-ink">Direct API key curl</h3>
                          <CodeBlock code={directApiCurl(endpoint.path, payload)} />
                        </div>
                      </div>
                      <p className="mt-3 text-xs uppercase tracking-[0.2em] text-muted-ink">Webhook: {endpoint.event}</p>
                    </div>
                  );
                })}
              </div>
            </DocSection>

            <DocSection id="webhooks" title="Webhooks">
              <p>
                Webhooks notify your system after completed requests. Deliveries include <code>ContextKit-Signature</code>, <code>ContextKit-Event</code>, and <code>ContextKit-Request-Id</code> headers. Use replay endpoints for audit recovery.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-white">Register</h3>
                  <CodeBlock code={webhookRegister} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-white">Verify signature</h3>
                  <CodeBlock code={webhookVerify} />
                </div>
              </div>
            </DocSection>

            <DocSection id="analytics" title="Analytics">
              <p>
                API-key users can inspect usage, tokens, payments, request history, webhook deliveries, and credits from the dashboard. Public aggregate metrics are available for lightweight status displays.
              </p>
              <CodeBlock code={`curl https://contextkit.pro/api/analytics/overview \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>"

curl https://contextkit.pro/api/analytics/usage \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>"

curl https://contextkit.pro/api/public/metrics`} />
            </DocSection>

            <DocSection id="errors" title="Errors">
              <div className="grid gap-3">
                <ErrorRow code="401 invalid_api_key" text="API key is missing, invalid, or revoked." />
                <ErrorRow code="402 payment_required" text="Credits are insufficient or direct x402 payment is required." />
                <ErrorRow code="403 forbidden" text="The caller is authenticated but not allowed to perform the requested operation." />
                <ErrorRow code="409 skill_version_immutable" text="That semantic version already exists with a different digest. Bump the version; published artifacts cannot be overwritten." />
                <ErrorRow code="422 skill_bundle_invalid" text="Repository files failed path, secret, identity, required-file, executable-contract, or size validation." />
                <ErrorRow code="429 rate_limited" text="The caller exceeded the configured rate limit." />
                <ErrorRow code="503 internal_not_configured" text="Required server environment variable is missing." />
                <ErrorRow code="payment_not_verified" text="Credit top-up transaction did not match the invoice transfer requirements." />
              </div>
            </DocSection>

            <DocSection id="checklist" title="Checklist">
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  "Use the native payment catalog to check whether wallet payments are enabled.",
                  "Use dashboard-created API keys for server integrations.",
                  "Use a dedicated context:write API key for MCP; never put admin, internal, or ContextKit secrets in an MCP client.",
                  "Top up API credits before SDK paid endpoint calls.",
                  "Use <CONTEXTKIT_API_KEY> placeholders in public docs and repos.",
                  "Use /dashboard/keys for key creation and revocation.",
                  "Use /dashboard/credits for USDC or USDG credit purchases.",
                  "Use SDK only when building a TypeScript integration.",
                  "Configure webhook secrets before production webhooks.",
                  "Validate before push; push before skill-repository-publish; never reuse a published semantic version for different bytes.",
                  "Keep decoded repository bundles below 320KB and verify every SHA-256 before materializing a paid clone.",
                  "Never commit .env, real API keys, ContextKit keys, or GitHub tokens."
                ].map((item) => (
                  <div key={item} className="rounded-md border border-line bg-white/[0.035] p-3 text-sm text-muted-ink">
                    {item}
                  </div>
                ))}
              </div>
            </DocSection>
          </div>
        </div>
      </div>
    </main>
  );
}

function directApiCurl(path: string, payload: unknown) {
  const body = JSON.stringify(payload).replaceAll("'", "'\\''");
  return `curl -X POST https://contextkit.pro${path} \\
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '${body}'`;
}

function hostedExamples() {
  return [
    ["Summarize", "summarize", { ...samplePayload, mode: "compact" }],
    ["Compress context", "compress-context", samplePayload],
    ["Agent handoff", "handoff", samplePayload],
    ["Extract profile", "extract-profile", { ...samplePayload, mode: "extract-profile" }],
    ["Memory enrichment", "extract-profile", { ...samplePayload, mode: "memory-enrichment" }]
  ].map(([title, slug, payload]) => ({
    title: String(title),
    code: apiCreditCommand(String(slug), payload)
  }));
}

function uploadTextCommand(endpoint: string, mode?: string) {
  const params = new URLSearchParams({ endpoint });
  if (mode) params.set("mode", mode);
  return `cat > long-context.txt <<'EOF'
Paste the long conversation or document here.
EOF

curl -X POST "https://contextkit.pro/api/context/upload-text?${params.toString()}" \\
  -H "Content-Type: text/plain" \\
  --data-binary @long-context.txt`;
}

function accountContextCommand(slug: string, payload: string) {
  return apiCreditCommand(slug, JSON.parse(payload));
}

function slugify(value: string) {
  return value.toLowerCase().replaceAll(" ", "-");
}

function InfoCard({ title, body }: { title: string; body: string }) {
  return (
    <div className="ck-surface min-w-0 border-t-2 border-t-mint/40 p-4 sm:p-5">
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-muted-ink">{body}</p>
    </div>
  );
}

function ErrorRow({ code, text }: { code: string; text: string }) {
  return (
    <div className="ck-console grid min-w-0 gap-2 p-4 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] sm:gap-4">
      <p className="font-mono text-sm text-aqua">{code}</p>
      <p className="text-sm leading-6 text-muted-ink">{text}</p>
    </div>
  );
}

function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const chapter = navItems.findIndex(({ href }) => href === `#${id}`) + 1;

  return (
    <section id={id} tabIndex={-1} className="min-w-0 scroll-mt-4">
      <header className="ck-heading-frame grid gap-2 px-4 py-3.5 sm:grid-cols-[5rem_minmax(0,1fr)] sm:items-center sm:px-5">
        <p className="ck-kicker text-aqua">Chapter {String(chapter).padStart(2, "0")}</p>
        <h2 className="text-2xl font-semibold leading-tight tracking-[-0.035em] text-white sm:text-3xl">{title}</h2>
      </header>
      <div className="mt-4 min-w-0 leading-7 text-white/70 [overflow-wrap:anywhere] sm:mt-6">{children}</div>
    </section>
  );
}
