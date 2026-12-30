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

## Platform Readiness and $KIT

[$KIT has launched on Base](https://contextkit.pro/kit). The closed-beta readiness gates track platform maturity independently of the token launch. Marketplace settlement and seller payouts still use USDC on Base; stake capacity, curation/reputation, and fee-discount concepts remain locked.

Operational probes:

```bash
curl -fsS https://contextkit.pro/api/health
curl -fsS https://contextkit.pro/api/ready
curl -fsS https://contextkit.pro/api/public/launch-readiness
```

- `GET /api/health` is a dependency-independent liveness probe. It does not query storage and bypasses normal request-budget and concurrency accounting.
- `GET /api/ready` checks persistent storage, compute configuration and account credit execution. It returns `200` for `ready` or `degraded`, and `503` only when storage is unavailable.
- `GET /api/public/launch-readiness` reports closed-beta usage, validation, buyer-retention, and paid-payout gates with `tokenLaunch: "launched"`.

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
- To ship an update, compile a new private draft with the new `version`, then validate, push and publish it with `versionOf` set to the original `stableSkillId` and `skillId` set to the new draft ID. Only the publisher can link it. An existing listing and its bundle are never reassigned or overwritten.
- An existing purchase still awaiting Base settlement returns `409 purchase_settlement_pending` and its `purchaseId` from `POST /api/skills/access`. Retry access, not Buy or Clone. A truly missing purchase returns `404`.

For settlement support, use the admin-authenticated `GET /api/admin/skills/purchases/{purchaseId}/settlement` for the status, last reason and next retry. `POST /api/admin/skills/purchases/{purchaseId}/reconcile` with `{}` rechecks that receipt immediately if no worker holds its lease. It only verifies an existing Base transaction and does not debit or pay again. An observed checkout stays on a slower retry schedule after its first twelve attempts. If the callback was recorded but the checkout response was not observed, use `{"confirmOriginalDebit":true}` only after auditing the original charge; the server also checks that the signed request still has exactly one matching, unrefunded debit. If neither a usable receipt hint nor a signed authorization exists, do not infer a match from price or time. The existing `/settle` admin path accepts a manually verified exact transaction hash.

Set `CONTEXTKIT_SETTLEMENT_RPC_FALLBACK_URL` to another trusted Base RPC if receipt indexing or log queries on the primary are unreliable. Settlement uses it for reads only.

Seller payout flow:

1. Create a ten-minute wallet challenge with `POST /api/dashboard/payout/wallet/challenge`.
2. Sign the returned message and verify it with `POST /api/dashboard/payout/wallet/verify`. The message does not authorize a transaction; ContextKit never receives a private key.
3. Confirm any positive amount of available USDC (up to six decimal places) in the dashboard, within the per-claim cap if enabled. There is no business minimum. The same-origin claim request includes the amount, verified `expectedDestination`, and a stable UUID `claimId`.
4. Sellers can request a manual payout on a configured chain. The operator records the exact confirmed transfer; ambiguous submissions stay reserved for reconciliation.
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

The CLI rejects symlinks, path traversal, local secrets, and accidental overwrite. Clone verifies the immutable repository digest, every file checksum, and normalized `0644/0755` mode before materialization. CLI calls use account credits; public documentation lists the same authenticated HTTP routes.

Skill discovery categories are open-ended lowercase slugs such as `web-development`, `testing`, `research`, `design`, `productivity`, `automation`, `mcp`, `finance`, or `crypto`. Crypto relevance is optional; evidence-backed usefulness, portability, reproducibility, and safety determine eligibility.

## Why It Exists

Long-running agents drift when context gets too large, too expensive, or too loosely summarized. ContextKit gives agents a paid context-compression layer that can be called from a terminal, another agent, a backend service, or a TypeScript app.

Use ContextKit when you need:

- agent continuation memory,
- compact project state,
- agent-to-agent handoffs,
- durable profile extraction,
- memory enrichment,
- API-key credits for app integrations,
- first-party x402 payment for enabled wallet-only calls,
- signed webhook delivery for downstream automation.
- immutable skill repository push, discovery, paid clone, and creator earnings.

## Usage Paths

- **API key and credits:** Call ContextKit directly with an account-owned API key. Paid requests reserve existing credits locally; failures and eligible unsaved compiles are refunded. Marketplace writes and purchases require an account.
- **MCP:** Connect to `https://contextkit.pro/mcp` with OAuth or a dashboard API key scoped to `context:write`. Paid tools use the same account credit balance.
- **Wallet-only x402:** The [native rail catalog](https://contextkit.pro/api/public/native-x402) advertises enabled routes only. Core and Search can be wallet-only when configured. Wallet-only x402 and self-service funding are separate staging previews.
- **TypeScript SDK:** See [SDK usage](packages/sdk/README.md) for typed requests.

## Paid Endpoints

Use the [pricing table](https://contextkit.pro/pricing) and [OpenAPI document](https://contextkit.pro/openapi.json) for rates and request formats. Dry-run validation and access to purchased versions do not consume credits. For retries, reuse the same `Idempotency-Key` with the same request body.

For self-hosting, see [compute configuration and payment cutover](docs/virtuals-dual-chain-migration.md). No former gateway is contacted for new requests.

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

Copy the returned `contextId`, then call the authenticated ContextKit endpoint:

Use the route and body shown in the [API reference](https://contextkit.pro/api-reference).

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

Then fetch through the ContextKit API:

Use the route and body shown in the [API reference](https://contextkit.pro/api-reference).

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
Existing account keys, MCP authentication, balances and saved records remain supported.

MCP is stateless and rate-limited. It does not expose API-key management, webhook writes, admin actions, payment-wallet controls, internal forwarding, or any server secret. Never place `CONTEXTKIT_ADMIN_TOKEN`, provider credentials, or a dashboard password in an MCP configuration.

## API Key Credits

Credits let SDK and backend users call paid direct endpoints using the account's existing ledger.

Check credits:

```bash
curl https://contextkit.pro/api/auth/credits \
  -H "Authorization: Bearer <CONTEXTKIT_API_KEY>"
```

Self-serve crypto top-up:

1. Open `/dashboard/credits`.
2. Connect an injected wallet such as Coinbase Wallet, MetaMask, or Rabby.
3. Choose Robinhood USDG or Base USDC, then choose a credit amount and sign a message authorizing the paying wallet for this invoice. This message does not transfer funds. New invoices default to Robinhood Chain; Base remains selectable. Already-created invoices without a stored chain stay on Base.
4. Approve the exact token transfer on the selected chain from that wallet. ContextKit verifies the confirmed receipt and grants credits once.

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
account credits and exercises direct credit execution. A wallet signature is not needed. Never paste real keys into shared logs.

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
- compute provider API keys,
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

The API key has no credits. Top up credits from the Credits page before retrying.

`401 Unauthorized`

The API key is missing, invalid, revoked, or does not have the required scope.

`Long API call fails but playground works`

Upload long content first with `/api/context/upload-text` or `/api/context/upload`, then call the ContextKit API with the returned `contextId`.

`Credit top-up payment_not_verified`

Make sure the transaction is on Base, uses the official Base USDC contract, sends at least the invoice amount, and sends to the wallet shown in the dashboard invoice.

## License

MIT
