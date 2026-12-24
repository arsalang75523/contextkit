# @basedchef/contextkit

TypeScript SDK for ContextKit, a context and skill API for AI agents.

Use it when you are building a TypeScript integration that needs typed calls to ContextKit direct APIs, webhook verification, API-key credits, and optional x402 payment handling.

## What It Does

- Summarize long agent conversations into compact continuation state.
- Compress project context into reusable machine-optimized memory.
- Generate agent-to-agent handoff payloads.
- Extract durable user profile memory.
- Estimate tokens for API-key workflows.
- Verify signed ContextKit webhook deliveries.
- Attach API keys for direct API integrations.
- Use account credits so SDK users can call paid endpoints directly.
- Optionally attach an x402 payment handler when credits are not available.

ContextKit has two usage paths:

- **Native x402 preview:** enabled wallet-only Core/Search routes are identified by the server's public catalog.
- **SDK + API key credits:** direct app integration. The user buys ContextKit credits, then your app calls ContextKit with an API key.

## Install

```bash
npm install @basedchef/contextkit
```

## Quick Check

```bash
node --input-type=module -e 'import { ContextKit } from "@basedchef/contextkit"; console.log(typeof ContextKit)'
```

Expected:

```txt
function
```

## Create A Client

```ts
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});
```

## Native dual-chain x402 staging preview

The native client in this source branch is separate from the existing `ContextKit` client and its legacy payment handler. It requires an isolated HTTPS ContextKit origin. It is not a production service or a published replacement for the existing SDK yet. The existing account-credit client also reuses its generated idempotency key for automatic retries and refuses to pass a native quote to a legacy payment handler. See [the native protocol guide](https://contextkit.pro/native-x402.md) once deployed.

With a local EVM signer (for example a viem account), request a quote, securely persist its private handle, approve the exact price, network and trusted treasury recipient, and then submit once:

```ts
import { NativeX402Client } from "@basedchef/contextkit";

const native = new NativeX402Client({ baseUrl: stagingOrigin });
const handle = await native.quoteOperation("/api/x402/skills/search", { query: "MCP" });
// Store the private handle before payment; it contains the original request and resume token.
// Use the treasury address verified by the operator, not an arbitrary address received in a quote.
await native.submitOperation(handle, { chain: "robinhood", amountUsd: 0.05, recipient: approvedTreasury }, signer);
```

If the response is lost or pending, do not request a new quote or sign another payment. Call `native.operationStatus(handle)` about every 30 seconds. When it reports `funded`, call `native.resumeOperation(handle)`. This sends the same body and private token without a payment signature. Check HTTP 202/409 before interpreting the response as a completed result. Wallet-only Core and paid Search/Inspect are supported; use a live account API key on `NativeX402Client` for Marketplace compile, push, publish or buy.

For a funding invoice, use an account-owned live key with `credits:fund`. Creating the invoice is free; the SDK signs the specific original invoice nonce instead of a random nonce:

```ts
const funding = new NativeX402Client({ baseUrl: stagingOrigin, apiKey: accountKey });
const invoice = await funding.createInvoice({ chain: "base", payer: signer.address, amountUsd: 5, idempotencyKey });
// Store the invoice handle before submitting, and approve only the actual trusted treasury.
await funding.submitInvoice(invoice, { chain: "base", amountUsd: 5, recipient: approvedTreasury }, signer);
const status = await funding.invoiceStatus(invoice.invoice.id);
```

Poll until `credited`; a pending or ambiguous response is not a reason to send new funds. Reuse the original idempotency key if invoice creation is interrupted. Neither SDK method passes the ContextKit API key to the signer or facilitator. Keep private operation tokens and account keys out of logs.

## Publish a skill

Follow the [publishing checklist](https://contextkit.pro/mcp-guide#publish-a-skill). For a public skill, create the real source/test/example files first and run three independent tests; include their actual passing output in `messages` before requesting paid Compile. Report the actual LLM model name that generated the skill, not a guess. Finalize and test the bundle with the returned SKILL.md before validation and push. Publish only with the user's explicit approval. The saved `llmModel` is reused automatically.

```ts
const draft = await client.compileSkill({ messages, autoSave: true,
  llmModel: "GPT-5"
});
// After validation, push and explicit user approval:
await client.publishSkillVersion({ skillId: "exp_REPLACE_ME" });
```

If a private compiled draft needs corrected test evidence, call `client.repairSkillEvidence({ skillId, messages, testCases })` before pushing. Submit the complete set of at least three real named passing tests and their original tool outputs as described in the [evidence repair instructions](https://contextkit.pro/skill-publishing.md#free-evidence-repair-for-a-saved-draft). This is a free request with no x402 fallback or model call. Use the returned `experience.skill.skillMarkdown` and validate the bundle again.

## Summarize

```bash
cat > summarize.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.summarize({
  mode: "compact",
  messages: [
    {
      role: "user",
      content: "We are launching a night-bus pilot. Preserve current goal, blockers, constraints, and next actions for the next AI agent."
    }
  ]
});

console.log(JSON.stringify(result, null, 2));
EOF

node summarize.mjs
```

Available summarize modes:

- `micro`: highest compression for agent memory.
- `compact`: default AI-to-AI transfer format.
- `extended`: human-readable continuation summary.
- `debug`: full diagnostic shape for development.

## Compress Context

```bash
cat > compress.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.compressContext({
  messages: [
    {
      role: "user",
      content: "Project Atlas is a transit analytics platform. Stack is Next.js, Postgres, Redis. Current issues are slow reports and missing operator onboarding. Deadline is beta in six weeks."
    }
  ]
});

console.log(JSON.stringify(result, null, 2));
EOF

node compress.mjs
```

## Handoff

```bash
cat > handoff.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.handoff({
  messages: [
    {
      role: "user",
      content: "Create a project handoff for a successor agent. Preserve goals, completed work, blockers, decisions, constraints, and next actions."
    }
  ]
});

console.log(JSON.stringify(result, null, 2));
EOF

node handoff.mjs
```

## Extract Profile

```bash
cat > profile.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.extractProfile({
  messages: [
    {
      role: "user",
      content: "I prefer short technical updates, direct debugging help, clear risks, and command-by-command deployment instructions."
    }
  ]
});

console.log(JSON.stringify(result, null, 2));
EOF

node profile.mjs
```

## Memory Enrichment

`memoryEnrichment` is a direct API-key endpoint for evolving long-term memory. It is useful when your app already manages user accounts and wants durable memory.

```bash
cat > memory.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.memoryEnrichment({
  messages: [
    {
      role: "user",
      content: "I used to prefer long weekly reports, but now I want short risk-focused updates with clear next actions."
    }
  ]
});

console.log(JSON.stringify(result, null, 2));
EOF

node memory.mjs
```

## Token Estimate

```bash
cat > estimate.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.estimateTokens({
  modelFamily: "openai",
  input: [
    {
      role: "user",
      content: "We need to preserve only goals, blockers, constraints, and next steps."
    }
  ],
  compressed: "Preserve goals, blockers, constraints, next steps."
});

console.log(JSON.stringify(result, null, 2));
EOF

node estimate.mjs
```

## Optional x402 Fallback

If an API key has no credits, ContextKit direct paid routes return HTTP 402. Advanced apps can provide an x402 payment handler.

```ts
const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro",
  x402: async (challenge, request) => {
    return wallet.pay(challenge, request);
  }
});
```

Most SDK integrations should instead top up credits from the dashboard.

## Webhook Verification

```ts
import { verifyContextKitWebhook } from "@basedchef/contextkit";

const valid = await verifyContextKitWebhook({
  payload: rawBody,
  signature: request.headers.get("ContextKit-Signature")!,
  secret: process.env.CONTEXTKIT_WEBHOOK_SECRET!
});
```

## API Key Credits

Paid direct endpoints use the API key owner's ContextKit credit balance first. If credits are available, no wallet payment is needed per request.

```ts
const credits = await client.credits();
console.log(credits.balanceUsd);
```

Equivalent terminal test:

```bash
cat > credits.mjs <<'EOF'
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});

const result = await client.credits();
console.log(JSON.stringify(result, null, 2));
EOF

node credits.mjs
```

If the balance is too low, direct paid routes return a normal HTTP 402 x402 challenge.

## Buy Credits

Users can top up credits from the ContextKit dashboard:

1. Sign in to the dashboard.
2. Open `/dashboard/credits`.
3. Create a USDC invoice.
4. Send the exact USDC amount on Base to the shown wallet.
5. Paste the transaction hash.
6. ContextKit verifies the transaction and credits the account automatically.

The backend verifies:

- the transaction exists on Base,
- the transaction succeeded,
- the Base USDC contract emitted a `Transfer`,
- the recipient is the ContextKit wallet,
- the amount is at least the invoice amount,
- the tx hash was not already used.

## Troubleshooting

`ContextKit API request failed with 402`

Your API key has insufficient credits. Top up credits in `/dashboard/credits` or provide an x402 payment handler.

`ContextKit API request failed with 401`

The API key is invalid, revoked, or missing required scopes.

## License

MIT
