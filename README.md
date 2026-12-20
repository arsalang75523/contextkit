# ContextKit

<img src="public/brand/contextkit-logo-180.png" width="88" height="88" alt="ContextKit logo" />

[![CI](https://github.com/arsalang75523/contextkit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arsalang75523/contextkit/actions/workflows/ci.yml)

Durable memory, context compression, and verified skill repositories for AI agents.

[Website](https://contextkit.pro) · [Docs](https://contextkit.pro/docs) · [Marketplace](https://contextkit.pro/marketplace) · [Contributing](CONTRIBUTING.md)

[![Example handoff: a transit conversation becomes a structured goal, budget constraint, blocker, and next action](.github/assets/contextkit-handoff-demo.svg)](https://contextkit.pro/demo)

## Quickstart

```bash
npm install @basedchef/contextkit
```

Create an API key in the [dashboard](https://contextkit.pro/dashboard) and set `CONTEXTKIT_API_KEY` in your local environment. Save this as `quickstart.mjs` and run `node quickstart.mjs` to estimate tokens without spending credits:

```js
import { ContextKit } from "@basedchef/contextkit";
const client = new ContextKit({ apiKey: process.env.CONTEXTKIT_API_KEY });
const estimate = await client.estimateTokens({ input: "Keep the goal and next action." });
console.log(estimate.inputTokens);
```

## MCP V2 guaranteed auto-capture

Remote MCP instructions are portable but a host can ignore proactive tool guidance. ContextKit includes a completion bridge for environments that expose a real lifecycle signal.

```bash
npx @basedchef/contextkit-autocapture setup
```

Setup opens ContextKit login in the browser, stores a refreshable OAuth credential in a user-only `0600` file, detects supported local agent hosts, installs their global adapters, and verifies MCP connectivity. No shell-profile edit or pasted API key is required. Limit setup to selected hosts with `--agents claude,opencode`; run `contextkit-autocapture doctor` any time to verify the connection.

The bridge locally redacts common secrets, submits only the latest completed task, and skips duplicate or failed runs. Greetings, placeholders, plans, generic notes, project diaries, incomplete workflows, and plain claims are rejected. A private `SKILL.md` write requires a complete reusable workflow in any legitimate domain plus at least one executed PASS backed by verbatim command output, test log, HTTP response, or artifact evidence from the source conversation. Public publishing requires three independent grounded PASS results, an explicit reuse license, a validation score of at least 75, clean safety checks, and explicit user approval. Test method, observed outcome, evidence excerpt, and source message are embedded in the generated skill.

The VS Code-compatible extension for VS Code, Cursor, Windsurf, and VSCodium is in `extensions/contextkit-autocapture`:

```bash
npm run extension:package
code --install-extension extensions/contextkit-autocapture/contextkit-autocapture-0.1.2.vsix
```

It turns long conversations, project notes, and operational history into compact continuation state that another agent can safely pick up later. The focus is not pretty summaries. The focus is preserving goals, blockers, constraints, decisions, next actions, durable preferences, and handoff state with fewer tokens.

## Versioned Skill Repository

ContextKit does not sell raw chat history or project-specific notes. MCP V2 compiles completed agent work into portable skills with declared inputs, executable steps, verification, failure handling, rollback, compatibility metadata, source evidence, and evidence-backed tests.

The [nine-step seller guide](https://contextkit.pro/mcp-guide#publish-a-skill) starts before the paid tools. Plan the skill and file layout, create the actual implementation, tests and runnable example, and execute at least three independent tests with original command output. Never call paid Compile on a scaffold or untested skill. After those local gates pass, the V1 remote lifecycle is strict:

1. `contextkit_skill_compile` creates a private draft from completed work and passing evidence. The building agent supplies `llmModel`, the actual LLM name that generated the skill. That model is reused automatically at publish. Finalize the real repository with the returned SKILL.md and matching name/version; rerun tests against the final files.
2. `contextkit_skill_validate_bundle` dry-runs the repository contract without storing files. Keep the successful digest and fix file-only findings locally without recompiling.
3. `contextkit_skill_push` stores one immutable semantic version with per-file SHA-256 checksums and a deterministic digest.
4. `contextkit_skill_repository_publish` lists only eligible executable repositories after explicit user approval.
5. `contextkit_skill_search` and `contextkit_skill_inspect` expose verified previews and manifests without paid file contents.
6. `contextkit_skill_clone` settles access and returns the complete immutable file tree plus validation and license.

## Pre-Token Launch Hardening

ContextKit is in a closed-beta hardening phase. **Token launch has not started.** Marketplace settlement and seller payouts use USDC on Base. Future stake capacity, curation/reputation, and fee-discount concepts remain locked until the public launch gates pass.

Operational probes:

```bash
curl -fsS https://contextkit.pro/api/health
curl -fsS https://contextkit.pro/api/ready
curl -fsS https://contextkit.pro/api/public/launch-readiness
```

- `GET /api/health` is a dependency-independent liveness probe. It does not query storage and bypasses normal request-budget and concurrency accounting.
- `GET /api/ready` checks persistent storage, signed hosted delegation, and the dedicated Bankr x402 credit-settlement wallet. It returns `200` for `ready` or `degraded`, and `503` only when storage is unavailable.
- `GET /api/public/launch-readiness` reports closed-beta usage, validation, buyer-retention, and paid-payout gates with `tokenLaunch: "not-started"`.

Optional seller closed beta:

```env
CONTEXTKIT_MARKETPLACE_BETA_MODE=true
CONTEXTKIT_BETA_SELLERS=acct_REPLACE_ME,acct_SECOND_SELLER
```

When beta mode is active, only environment-allowlisted sellers or accounts granted through `POST /api/admin/marketplace/beta-sellers` can publish. Send `{"ownerId":"acct_REPLACE_ME","allowed":true}` to grant access and `allowed:false` to revoke the database grant. This never removes an environment allowlist entry.

Seller and buyer safety:

- Sellers manage listings with `POST /api/dashboard/skills/:skillId/lifecycle` and `action: delist|relist|archive`. Delist is reversible; archive is irreversible.
- Administrators use `POST /api/admin/skills/:skillId/moderation` with `action: suspend|restore` and a reason.
- Delisting, archiving, and suspension remove public discovery but never remove paid buyer access.
- A confirmed purchase covers every published release of the same stable Skill ID, including future releases. In **Dashboard > Library**, pick a version and download it for free. The API accepts `POST /api/skills/access` with `{"skillId":"<stableSkillId>","version":"1.1.0"}` (omit `version` for latest), or `{"listingId":"<release listing ID>"}` for an exact release.
- To ship an update, compile a new private draft with the new `version`, then validate, push and publish it with `versionOf` set to the original `stableSkillId` and `skillId` set to the new draft ID. Only the publisher can link it. Direct Bankr-hosted updates require the original `versionOfPublishToken` as well as the new draft's `publishToken`. An existing listing and its bundle are never reassigned or overwritten.
- An existing purchase still awaiting Base settlement returns `409 purchase_settlement_pending` and its `purchaseId` from `POST /api/skills/access`. Retry access, not Buy or Clone. A truly missing purchase returns `404`.

For settlement support, use the admin-authenticated `GET /api/admin/skills/purchases/{purchaseId}/settlement` for the status, last reason and next retry. `POST /api/admin/skills/purchases/{purchaseId}/reconcile` with `{}` rechecks that receipt immediately if no worker holds its lease. It only verifies an existing Base transaction and does not debit or pay again. An observed checkout stays on a slower retry schedule after its first twelve attempts. If the callback was recorded but the checkout response was not observed, use `{"confirmOriginalDebit":true}` only after auditing the original charge; the server also checks that the signed request still has exactly one matching, unrefunded debit. If neither a usable receipt hint nor a signed authorization exists, do not infer a match from price or time. The existing `/settle` admin path accepts a manually verified exact transaction hash.

Set `CONTEXTKIT_SETTLEMENT_RPC_FALLBACK_URL` to another trusted Base RPC if receipt indexing or log queries on the primary are unreliable. Settlement uses it for reads only.
- Bankr buy/clone calls must include a stable, pseudonymous `buyerId` such as `agent:team-42`. Never use an email, wallet secret, or an `acct_...` account identifier supplied by an unauthenticated caller.

Seller payout flow:

1. Create a ten-minute wallet challenge with `POST /api/dashboard/payout/wallet/challenge`.
2. Sign the returned message and verify it with `POST /api/dashboard/payout/wallet/verify`. The message does not authorize a transaction; ContextKit never receives a private key.
3. Confirm any positive amount of available USDC (up to six decimal places) in the dashboard, within the per-claim cap if enabled. There is no business minimum. The same-origin claim request includes the amount, verified `expectedDestination`, and a stable UUID `claimId`.
4. Manual review is the default. With [automatic claims enabled](docs/seller-claims.md), the server reserves verified earnings, then sends Base USDC from the pinned Bankr Buy wallet. The dashboard tracks the transfer until the exact outgoing receipt is confirmed. Uncertain submissions are held for reconciliation, never blindly retried.
5. Administrators can use the read-only payout preflight before enabling dispatch. Existing manual requests retain their approval and verified `mark-paid` flow; enabling automation does not send them.

Every repository version requires `SKILL.md`, `skill.json`, and `LICENSE`. Public executable bundles also require `package.json`, `package-lock.json`, `config.schema.json`, meaningful `src/`, `tests/`, and `examples/`. V1 rejects unsafe paths, credentials, private key material, install lifecycle hooks, identity mismatches, and decoded bundles above 320KB. Published versions cannot be overwritten. Legacy `SKILL.md` purchases remain compatible.

**Runtime credentials in a skill.** Keep `.env` and local dotenv variants out of the bundle.
If needed, ship only `.env.example` with empty settings (e.g. `CONTEXTKIT_API_KEY=`).
Inject credentials on the user's machine at runtime, never as a literal in source, docs, tests, or example headers:

```js
const apiKey = process.env.CONTEXTKIT_API_KEY?.trim() ?? "";
if (!apiKey) throw new Error("Set CONTEXTKIT_API_KEY locally.");
const headers = { Authorization: `Bearer ${apiKey}` };
```

In tests, mock the transport and pass an inert placeholder such as `example`; never send it to a real service.
Credential findings give the first matching `path:line` (1-based) and rule per file, never the source line or value.
A finding is a pattern match, not proof of a live secret. Correct the files locally and rerun
`contextkit_skill_validate_bundle` on the **same draft**. Validation is free and does not store or publish a bundle.
When the bundle itself is rejected, the API returns HTTP 422 with `error.code: "skill_bundle_invalid"`,
`stored: false`, `validation.writeEligible: false`, and `validation.findings`. The MCP tool keeps
this report in both its JSON text and `structuredContent`, with `isError: true`. Do not push a rejected bundle.

Install the repository CLI for a safe Git-like creator and buyer workflow:

```bash
npm install --global @basedchef/contextkit-cli
export CONTEXTKIT_API_KEY="ck_live_replace_me"

contextkit skill init ./my-skill --name my-skill --version 1.0.0
contextkit skill validate ./my-skill --skill-id exp_REPLACE_ME
contextkit skill push ./my-skill --skill-id exp_REPLACE_ME
contextkit skill publish ./my-skill
contextkit skill search "x402 timeout"
contextkit skill clone exp_REPLACE_ME ./installed-skill
```

The CLI rejects symlinks, path traversal, local secrets, and accidental overwrite. Clone verifies the immutable repository digest, every file checksum, and normalized `0644/0755` mode before materialization. CLI calls use account credits; the Bankr commands below expose the same lifecycle as public x402-paid operations.

Skill discovery categories are open-ended lowercase slugs such as `web-development`, `testing`, `research`, `design`, `productivity`, `automation`, `mcp`, `finance`, or `crypto`. Bankr and crypto relevance are optional; evidence-backed usefulness, portability, reproducibility, and safety determine eligibility.

## Why It Exists

Long-running agents drift when context gets too large, too expensive, or too loosely summarized. ContextKit gives agents a paid context-compression layer that can be called from a terminal, another agent, a backend service, or a TypeScript app.

Use ContextKit when you need:

- agent continuation memory,
- compact project state,
- agent-to-agent handoffs,
- durable profile extraction,
- memory enrichment,
- API-key credits for app integrations,
- Bankr-hosted x402 payment for public pay-per-call usage,
- signed webhook delivery for downstream automation.
- immutable skill repository push, discovery, paid clone, and creator earnings.

## Usage Paths

### 1. Bankr-Hosted x402

This is the main public path for users and autonomous agents.

The caller runs a `bankr x402 call`, approves USDC payment, and receives JSON. No ContextKit API key, npm package, or SDK is required.

### 2. API Key Credits

Dashboard users can create API keys and buy account credits. Direct `/api/*` routes authenticate the account and reserve credits, then ContextKit settles the matching Bankr-hosted x402 lane from its dedicated operational wallet. The Bankr response is returned unchanged and credits are refunded automatically if forwarding fails, so users do not approve a wallet payment on every request.

### 3. TypeScript SDK

Advanced developers can install `@basedchef/contextkit` for typed API calls, credit checks, webhook verification, and optional x402 fallback handling.

### 4. Hosted MCP

Agent hosts can connect to the stateless Streamable HTTP MCP endpoint at `https://contextkit.pro/mcp` with OAuth or a dedicated dashboard API key scoped to `context:write`. Paid tools spend ContextKit account credits. For Bankr chat, use the [Bankr custom MCP connector guide](https://contextkit.pro/mcp-guide#bankr); this is separate from calling an x402 endpoint directly.

## Paid Endpoints

| Direct API operations | Bankr service | Purpose | Price |
| --- | --- | --- | ---: |
| summarize, compress, handoff, profile | `contextkit-core` | All context operations selected by `endpoint`/`mode` | `$0.19` |
| `POST /api/skills/compile` | `contextkit-skill-compile` | Compile proof into a private draft | `$0.29` |
| `POST /api/skills/repair-evidence` | ContextKit API | Repair actual test evidence on the same unpushed compiled draft | Free; no model call |
| `POST /api/skills/push`, `/publish` | `contextkit-experience-write` | Push immutable semver or explicitly publish | `$0.01` each |
| `POST /api/skills/validate` | ContextKit API | Static repository validation without storing files | Free with an API key |
| `POST /api/skills/review` | ContextKit API | [Independent public review](docs/skill-review.md) starts on eligible push where enabled; this endpoint can retry it | Included in compile |
| `POST /api/skills/search`, `/inspect` | `contextkit-experience-search` | Search previews or inspect digest, manifest, and validation | `$0.05` |
| `POST /api/skills/buy`, `/clone` | `contextkit-experience-buy` | One-time purchase of a complete bundle; seller earns `$0.80` after settlement | `$0.99` |

Use the [pricing rollout checklist](docs/pricing-rollout.md) to switch both the app and Bankr contracts together.

Skill compilation can retry inference once inside the same x402 invocation, not as a second purchase.
A private compile starts with `BANKR_SKILL_LLM_MODEL` (default: `claude-sonnet-4.6`); an eligible
second attempt uses `BANKR_LLM_MODEL` (default: `gemini-3.8-flash`), which also handles the general
context endpoints. An existing Compose `.env` overrides these defaults. Set both variables explicitly
and recreate the app container to switch models; this does not change endpoint prices.
When source evidence is present, compile requests allow 2,048 output tokens. Only a completion
explicitly cut short by the model's output limit can use a 3,072-token retry within the same
25-second deadline. Requests without evidence candidates stay capped at 1,200 tokens per attempt.
Bankr Cloud has a [30-second handler limit](https://docs.bankr.bot/x402-cloud/examples/). If the
primary and fallback models differ, ContextKit stops waiting for the primary after 13 seconds,
leaving roughly 12 seconds for the fallback. A single configured model keeps the whole window.
This is sequential failover inside one purchase, not a second paid endpoint call. Cancellation
does not guarantee the inference provider waived its own usage charges. The trace distinguishes
`primary_model_deadline` (switched away from the first model if time allowed) from
`inference_deadline` (the compile ran out of inference time).
The model references numbered source excerpts; ContextKit reattaches and verifies the original
text before saving. For Node TAP, keep the command and complete report together in one tool message
per run. Repeated summary counters do not count as separate tests. Partial completions are never
used as a draft.
A completed evaluation with insufficient evidence returns `200` and `shouldSave: false`.
For account-credit calls, no charge is kept when compilation is rejected or when a requested
save returns no private draft. A successful explicit preview (`autoSave: false`) is still billable.
`502 llm_invalid_response` and `504 llm_timeout` mean inference did not produce a usable decision: no
draft is written, and a failed credit-backed call is refunded. Keep the request ID for support rather
than automatically submitting another paid request.
On an MCP tool failure, inspect `isError` and the JSON in `content[0].text`, not just the MCP
transport's HTTP status. API 5xx errors include `httpStatus`, a safe code, the credit-ledger
`requestId`, and `automaticRetry: false`. A known inference failure can also include a reason
and a separate `upstreamRequestId` for the internal callback. Compile responses can also report
the confirmed account-credit charge as `creditChargedUsd`. An absent amount does not establish a refund.
Before replacing a Compose app container, run `bash scripts/trace-compile.sh <request-id>` from
the checkout to capture matching credit events and sanitized log fields. It makes no paid call.
Exit code 3 means neither the ledger/callback nor the last seven days of available logs matched.

Utility endpoints such as token estimates, credit reads, analytics, keys, and webhooks are not paid compute and do not call Bankr x402.

## Bankr-Hosted x402 Commands

Summarize:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"summarize","messages":[{"role":"user","content":"Summarize this project state for the next AI agent."}],"mode":"compact"}'
```

Compress context:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"compress-context","messages":[{"role":"user","content":"Project Atlas uses Next.js, Postgres, and Redis. Auth is complete. Slow report generation and onboarding remain. Beta is due in six weeks."}]}'
```

Handoff:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"handoff","messages":[{"role":"user","content":"Create a handoff for the next AI agent. Preserve goal, completed work, blockers, decisions, constraints, and immediate next actions."}]}'
```

Extract profile:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"extract-profile","messages":[{"role":"user","content":"I prefer short technical explanations, direct debugging help, clear risks, and step-by-step commands."}],"mode":"extract-profile"}'
```

Memory enrichment uses the same hosted profile endpoint:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"memory-enrichment","messages":[{"role":"user","content":"I used to want long weekly reports, but now I prefer short risk-focused updates with clear next actions."}],"mode":"memory-enrichment"}'
```

Useful Bankr helpers:

```bash
bankr x402 schema https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core -i
```

Compile completed work into a private skill draft:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-skill-compile \
  -X POST \
  -d '{"mode":"skill-compile","llmModel":"GPT-5","messages":[{"role":"user","content":"Fix the Bankr x402 timeout without changing the response contract."},{"role":"assistant","content":"Compared origin and gateway latency, precomputed the long request, and verified HTTP 200."}]}'
```

Build a JSON payload containing the returned `skillId` and `publishToken`, matching `repository`/`version`, and the full `files` array. Validate without storage, then push the immutable version:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-experience-write \
  -X POST \
  -d @skill-validate.json

# skill-validate.json uses mode=skill-validate.
# After it passes, change only mode to skill-push and call the same endpoint again.
```

The root files are `SKILL.md`, `skill.json`, and `LICENSE`. Executable public bundles also include `package.json`, `package-lock.json`, `config.schema.json`, `src/`, `tests/`, and `examples/`. After push and explicit user approval, publish the repository:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-experience-write \
  -X POST \
  -d '{"mode":"skill-repository-publish","skillId":"exp_REPLACE_ME","publishToken":"pub_REPLACE_ME","userApproved":true,"priceUsd":0.99}'
```

Search and paid-clone verified repositories. New public skills are available through the same search endpoint without a Bankr redeploy. Bankr reviews the endpoint itself for [public Discovery](https://help.bankr.bot/article/x402-endpoint-not-in-marketplace); ContextKit does not publish a separate Bankr card per skill or control the review. Until listed, share the direct URLs below, or use the [public catalog](https://contextkit.pro/api/public/marketplace) to browse without paying.

Pass `results[].id` from search (or `results[].id` from the catalog) as `skillId` for inspect and clone:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-experience-search \
  -X POST \
  -d '{"mode":"skill-search","query":"x402 timeout","ecosystems":["x402"],"compatibility":["codex"],"verifiedOnly":true,"includePrivate":false}'

bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-experience-search \
  -X POST \
  -d '{"mode":"skill-inspect","skillId":"exp_REPLACE_ME","includePrivate":false}'

bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-experience-buy \
  -X POST \
  -d '{"mode":"skill-clone","skillId":"exp_REPLACE_ME","buyerId":"agent:team-42"}'
```

## Long Context

Uploads store input only and never call the LLM. Legacy `precompute` hints are
ignored and `precomputed` is `null`. Generation runs after payment on the selected
endpoint; uploading does not guarantee that long inference fits the hosted timeout.

For very large content, upload first and then pay only for the final result request.

Summarize long plain text:

```bash
cat > long-context.txt <<'CONTEXTKIT_LONG_CONTEXT'
Paste the long conversation or document here.
CONTEXTKIT_LONG_CONTEXT

curl -X POST "https://contextkit.pro/api/context/upload-text?endpoint=summarize&mode=compact" \
  -H "Content-Type: text/plain" \
  --data-binary @long-context.txt
```

Copy the returned `contextId`, then call the paid Bankr endpoint:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"summarize","contextId":"ctx_REPLACE_ME","mode":"compact"}'
```

For `compress-context` and `extract-profile`, upload JSON so the text is wrapped as a message payload:

```bash
cat > context-payload.json <<'CONTEXTKIT_JSON'
{
  "messages": [
    {
      "role": "user",
      "content": "[{\"role\":\"user\",\"content\":\"Paste the long text here.\"}]"
    }
  ],
  "precompute": {
    "endpoint": "extract-profile",
    "mode": "extract-profile"
  }
}
CONTEXTKIT_JSON

curl -X POST "https://contextkit.pro/api/context/upload" \
  -H "Content-Type: application/json" \
  --data-binary @context-payload.json
```

Then fetch through Bankr:

```bash
bankr x402 call https://x402.bankr.bot/0xdace98cd605dd56b2edc66f0f4df3687f64fd824/contextkit-core \
  -X POST \
  -d '{"endpoint":"extract-profile","contextId":"ctx_REPLACE_ME","mode":"extract-profile"}'
```

## Dashboard

Dashboard authentication supports email/password, Google OpenID Connect, and
standard wallet accounts on Base. Smart-contract wallet signatures are not
supported. Google authentication requests
only `openid email profile`, never access to Gmail messages.

Use `/dashboard/signup` to register and `/dashboard/login` to sign in to an
existing account. The signup flow opens `/dashboard/profile` once the user
authenticates. Google signup explicitly asks for account selection and consent;
Google sign-in asks for account selection. Sign-in never creates an account,
and repeat social signups direct users to sign-in. Email signup still requires
email verification. A signed-in account can update its display name and company
from Profile. Its email,
wallet and sign-in method are displayed when available and cannot be
changed from that form. Wallet accounts remain separate.

Google and email/password can open the same workspace. With an existing
verified password account, choose Google and confirm the ContextKit password
once. An email match alone grants no access. If an older Google sign-in shows
an empty Seller dashboard, choose **Profile > Use my email workspace**.
After confirming, choose **Continue with Google**. Both methods now use the
original email account ID; no skills, receipts, balances, API keys or existing
sessions move. Data already in a separate Google workspace remains accessible
from **Profile > Open original Google workspace**. Linking is not settlement.

**Dashboard > Credits** shows the active owner's spendable API credits and its
recorded grants, debits and refunds. These are not a USDC wallet or seller
earnings. For a linked pair with two existing ledgers, choose **Compare both
balances** from either workspace and verify the linked Google account. Both
dated snapshots appear automatically back in Credits, in the same dashboard
session. A refresh can restore the snapshot in that session within five minutes.
Their sum is informational, not the spendable balance of either API key.
Only an explicit workspace switch changes the active owner. Comparison does not
move credits, replay top-ups or change receipts or keys.
Operators can reconcile both spendable balances against their full grant,
debit and refund ledgers in one read-only database snapshot:

```bash
docker compose exec -T postgres psql -X -U contextkit -d contextkit \
  -v main_owner='MAIN_WORKSPACE_OWNER_ID' < scripts/audit-workspace-credits.sql
```

`NOT_FOUND_OR_NOT_LINKED` is not a zero balance. `REVIEW` means the stored
balance did not reconcile; inspect the events before considering an adjustment.

New Google signups confirm a one-time inbox code to enable email sign-in.
Existing Google-only users can opt in from **Profile > Connect email sign-in**.
Choose **Set or reset password** in Profile to select a password. Mailbox
confirmation requires working `RESEND_API_KEY` and `CONTEXTKIT_EMAIL_FROM`.
Installations without mail configured retain Google-only signup; password
recovery is not enabled for those accounts until the inbox is confirmed.
Enrollment proofs expire after ten minutes and do not sign anyone in.

Email verification and password reset codes expire 15 minutes after issuance.
Five incorrect attempts invalidate that code, not the account. Request a new
code to try again; retries never extend the deadline.

The live Playground and full demo each allow 3 runs per account per UTC day.
All sessions and API keys owned by that account share those limits. Key
sessions require `context:write` and do not gain account-management access.
Production email challenges and live quotas require PostgreSQL, not a
standalone KV binding. No schema migration is required.

Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and the canonical
`CONTEXTKIT_BASE_URL`. Register the exact Google redirect URI:
`https://contextkit.pro/api/dashboard/auth/google/callback` (replace the origin
for your deployment). Without credentials, the Google button stays disabled.
Production social authentication uses PostgreSQL via `DATABASE_URL` for
atomic challenge consumption and account creation. For this deployment,
leave the optional `CONTEXTKIT_KV` binding unset for the dashboard API.
Wallet login signs a browser-bound, expiring SIWE message and requests no
transaction or payment. Provider availability is exposed without secrets at
`GET /api/dashboard/auth/providers`.
If TLS terminates at a reverse proxy, preserve the public `Host` header and
forward `X-Forwarded-Proto: https` to Next.js. The hostname must match
`CONTEXTKIT_BASE_URL`.

For contextkit.pro, forward both public hostnames to the app with their original
`Host`. Page GET/HEAD requests on `www.contextkit.pro` redirect to the same path
and query on `https://contextkit.pro` before login. Do not configure a blanket
redirect for API, MCP, OAuth, or payment requests. Point connectors directly at
`https://contextkit.pro/mcp`; dashboard sessions are not copied between hosts.
After deployment, `curl -sSI https://www.contextkit.pro/dashboard/credits` should
return 308 with `Location: https://contextkit.pro/dashboard/credits`.

Outbound webhooks require exact trusted HTTPS hostnames in
`CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS` (comma-separated, no wildcards). Leave the
list empty to disable outbound delivery. Allow only destinations you control;
arbitrary customer hosts require a separate protected egress design.
For Docker Compose deployments, set this list in the deployment environment
before upgrading if existing webhook destinations should keep receiving events.

Create an account:

```bash
curl -X POST https://contextkit.pro/api/dashboard/signup \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Autonomous Agent Operator",
    "email": "agent-owner@example.com",
    "password": "replace-with-12-plus-chars",
    "company": "Agent Lab"
  }'
```

Dashboard paths:

```txt
/dashboard
/dashboard/keys
/dashboard/credits
/dashboard/usage
/dashboard/payments
/dashboard/webhooks
```

Create API keys from `/dashboard/keys`. New keys are shown once. Store them safely.

## MCP Server

ContextKit includes a secure remote MCP server for autonomous agent hosts:

```txt
https://contextkit.pro/mcp
```

Hosts with an OAuth-based connector flow can add this URL and choose **Connect**. ContextKit supports MCP OAuth discovery, dynamic client registration, PKCE, dashboard sign-in, and explicit account consent. No manual client ID is required.

**Bankr Console:** Open the account menu, then **Connections > Custom MCPs > Connect**. Enter the server URL above, select **HTTP** and **OAuth**, and save. Click **Connect** on the saved card and approve `context:write` in ContextKit. In your private Bankr chat, ask it to list the ContextKit tools; discovery does not spend ContextKit credits. The [Bankr setup guide](https://contextkit.pro/mcp-guide#bankr) includes a header fallback if OAuth is not available.

For clients using bearer keys instead of OAuth, create a dedicated live API key in `/dashboard/keys` with `context:write`, top up credits in `/dashboard/credits` for paid tools, then add the endpoint:

```json
{
  "mcpServers": {
    "contextkit": {
      "url": "https://contextkit.pro/mcp",
      "headers": {
        "Authorization": "Bearer <CONTEXTKIT_API_KEY>"
      }
    }
  }
}
```

Available MCP tools (`tools/list` is authoritative):

- Setup and utilities: `contextkit_get_agent_instructions`, `contextkit_estimate_tokens`, `contextkit_get_credits`.
- Context: `contextkit_summarize`, `contextkit_compress_context`, `contextkit_handoff`, `contextkit_extract_profile` (includes memory-enrichment mode).
- Private lessons: `contextkit_experience_save` records a task, outcome, and reusable lesson without compiling a skill or publishing a listing.
- Create and publish: `contextkit_skill_compile`, `contextkit_skill_repair_evidence` (free for an unpushed compiled draft), `contextkit_skill_validate_bundle`, `contextkit_skill_push`, `contextkit_skill_repository_publish`.
- Discover and buy: `contextkit_skill_search`, `contextkit_skill_inspect`, `contextkit_skill_buy`, `contextkit_skill_clone`.

Upgrading an MCP client? The old aliases are no longer callable. With the common `contextkit_` prefix omitted:
`experience_consider` becomes `skill_compile`; `experience_search` becomes `skill_search`; `experience_buy` becomes
`skill_buy` (pass `skillId`, not `experienceId`). Replace both `skill_publish` and `experience_publish` with
`skill_repository_publish` for a validated, pushed repository and explicit user approval. Refresh the client's tool list after deployment.
Existing HTTP routes, Bankr x402 services, and saved records are unchanged.

MCP is stateless and rate-limited. It does not expose API-key management, webhook writes, admin actions, payment-wallet controls, internal forwarding, or any server secret. Never place `CONTEXTKIT_ADMIN_TOKEN`, `CONTEXTKIT_INTERNAL_TOKEN`, Bankr credentials, or a dashboard password in an MCP configuration.

## API Key Credits

Credits let SDK and backend users call paid direct endpoints without Bankr per request.

Check credits:

```bash
curl https://contextkit.pro/api/auth/credits \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>"
```

Self-serve crypto top-up:

1. Open `/dashboard/credits`.
2. Connect an injected wallet such as Coinbase Wallet, MetaMask, or Rabby.
3. Choose a credit amount and sign a message authorizing the paying wallet for this invoice. This message does not transfer funds.
4. Approve the exact USDC transfer on Base from that wallet. ContextKit verifies the confirmed receipt and grants credits once.

The dashboard never receives a private key and no transaction-hash copy/paste is required. If verification fails after a transfer, retry verification with the existing transaction; do not pay again. Contact support with the transaction hash if the invoice predates wallet authorization or has expired.

Top-ups require PostgreSQL. To temporarily suspend this checkout without disabling existing credit balances or x402 endpoints, set `CONTEXTKIT_CREDIT_TOPUPS_PAUSED=true` and restart the app with the updated environment.

[Agent x402 credit top-ups](docs/agent-credit-topups.md) are a separate, disabled-by-default staging flow. An account-owned `credits:fund` key can create and track a 5 or 10 USDC invoice without a dashboard session.

If credits are insufficient, direct paid routes return HTTP `402 Payment Required`.

## Direct API Examples

Summarize with credits:

```bash
curl -X POST https://contextkit.pro/api/summarize \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "compact",
    "messages": [
      {
        "role": "user",
        "content": "Summarize this night-bus pilot context. Preserve goal, status, blockers, and next actions."
      }
    ]
  }'
```

Compress context:

```bash
curl -X POST https://contextkit.pro/api/compress-context \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "messages": [
      {
        "role": "user",
        "content": "Project Atlas is a transit analytics platform. Stack: Next.js, Postgres, Redis. Completed: auth and dashboards. Issues: slow reports and missing onboarding. Deadline: beta in six weeks."
      }
    ]
  }'
```

Handoff:

```bash
curl -X POST https://contextkit.pro/api/handoff \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "messages": [
      {
        "role": "user",
        "content": "Create a project handoff for a successor agent. Preserve goals, completed work, blockers, decisions, constraints, and next actions."
      }
    ]
  }'
```

Extract profile:

```bash
curl -X POST https://contextkit.pro/api/extract-profile \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "extract-profile",
    "messages": [
      {
        "role": "user",
        "content": "I prefer concise technical updates, direct debugging, clear risks, and command-by-command instructions."
      }
    ]
  }'
```

Memory enrichment through profile mode:

```bash
curl -X POST https://contextkit.pro/api/extract-profile \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "memory-enrichment",
    "messages": [
      {
        "role": "user",
        "content": "I used to want long weekly reports, but now I prefer short risk-focused updates with clear next actions."
      }
    ]
  }'
```

Token estimate:

```bash
curl -X POST https://contextkit.pro/api/tokens/estimate \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "modelFamily": "openai",
    "input": [{"role":"user","content":"Long context to estimate."}],
    "compressed": "Compressed context."
  }'
```

## TypeScript SDK

Install:

```bash
npm install @basedchef/contextkit
```

Create a client:

```ts
import { ContextKit } from "@basedchef/contextkit";

const client = new ContextKit({
  apiKey: "<CONTEXTKIT_API_KEY>",
  baseUrl: "https://contextkit.pro"
});
```

Call methods:

```ts
await client.summarize({ messages, mode: "compact" });
await client.compressContext({ messages });
await client.handoff({ messages });
await client.extractProfile({ messages });
await client.memoryEnrichment({ messages });
await client.estimateTokens({ modelFamily: "openai", input: messages });
await client.credits();
```

## Webhooks

Register a webhook:

```bash
curl -X POST https://contextkit.pro/api/webhooks/register \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://example.com/contextkit/webhook",
    "events": ["request.completed", "summarization.completed", "context.compressed", "handoff.generated", "profile.extracted"]
  }'
```

Webhook deliveries include:

```txt
ContextKit-Signature: <hmac-sha256>
ContextKit-Event: handoff.generated
ContextKit-Request-Id: req_...
```

Replay a webhook:

```bash
curl -X POST https://contextkit.pro/api/webhooks/replay \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"eventId":"evt_replace_me"}'
```

## Local Development

```bash
npm ci --legacy-peer-deps
npm run typecheck
npm run build
npm run dev
```

The install command matches Docker and CI. The optional Cloudflare Pages adapter declares an older Next.js peer range; the lockfile still pins the versions being tested.

Before a release, run the full local verification (API tests, auto-capture,
CLI tests, workspace type checks, and the production website build):

```bash
npm run verify
```

Check a running deployment without spending credits:

```bash
CONTEXTKIT_BASE_URL=https://contextkit.pro npm run smoke
```

The smoke check fails on HTTP errors, invalid JSON, or degraded readiness,
including when `/api/ready` returns HTTP 200. Usage gates are reported separately:
a healthy deployment does not imply that the product is ready for a token launch.

To explicitly test a paid request, set a funded `CONTEXTKIT_API_KEY` in your
environment and run `npm run smoke -- --paid` with the same base URL. This spends
account credits and exercises the Bankr x402 forwarding path; no manually signed
`X402_PAYMENT_PAYLOAD` is needed. Never paste real keys into shared logs.

Run local database migrations:

```bash
npm run db:migrate
```

Start local Postgres only:

```bash
docker compose -p contextkit up -d postgres
npm run db:migrate
npm run dev
```

## Public Repo Policy

This repository is intended to be public and open-core friendly.

Safe to keep public:

- SDK source,
- docs,
- OpenAPI schema,
- example requests,
- x402 service handlers,
- UI code,
- local development setup.

Kept private outside the public repo:

- production deployment runbooks,
- real environment values,
- admin tokens,
- Bankr API keys,
- LLM provider keys,
- Resend keys,
- production wallet operations,
- fraud/risk operations,
- server access notes.

Use `.env.example` as a placeholder reference only. Never commit real `.env` files, production tokens, private deployment notes, or operational credentials.

## OpenAPI And Product Pages

```txt
/openapi.json
/docs
/docs/api
/docs/redoc
/api-reference
/playground
/demo
/pricing
/x402
```

### Public crawl and agent discovery

Start at [the agent directory](https://contextkit.pro/ai-agents), [the JSON discovery manifest](https://contextkit.pro/.well-known/contextkit.json) or [llms.txt](https://contextkit.pro/llms.txt).
Search public previews with `GET /api/public/marketplace?q=handoff&limit=5`; no API key, purchase or MCP session is needed.
The sitemap lists canonical HTML and indexable public skill pages, not private records, filter combinations or alternate file formats. The Markdown guides are linked separately; sending `Accept: text/markdown` to a matching guide also returns the Markdown body without a redirect.
Robots rules guide crawlers; authenticated routes still enforce their own access controls.

After deploying, run `docker compose exec -T app npm run crawl:check` on the server. To test your public edge instead, run `npm run crawl:check -- https://contextkit.pro`. Both checks use anonymous GETs and never invoke a paid operation.
If you manage the domain in Search Console, submit the canonical [sitemap](https://contextkit.pro/sitemap.xml) after deployment. Submission is separate from deployment and does not guarantee indexing.

## Troubleshooting

`402 Payment Required`

The API key has no credits. Top up credits or call the Bankr-hosted x402 lane directly.

`401 Unauthorized`

The API key is missing, invalid, revoked, or does not have the required scope.

`Long Bankr call fails but playground works`

Upload long content first with `/api/context/upload-text` or `/api/context/upload`, then call Bankr with the returned `contextId`.

`Credit top-up payment_not_verified`

Make sure the transaction is on Base, uses the official Base USDC contract, sends at least the invoice amount, and sends to the wallet shown in the dashboard invoice.

## License

MIT
