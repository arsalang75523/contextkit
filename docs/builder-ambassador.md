# Builder challenges and the ContextKit ambassador

Two independent components, **off for external actions by default**. The migration creates a **draft**, not a funded or running competition. Installing the app does not register an agent, create a community, post content, debit accounts or send prizes.

## Native challenges

- Public index: `/builders`. First program: `/builders/make-your-ai-agent-earn`. Control room: `/dashboard/ambassador`, also linked from the workspace for allowlisted account IDs. A dashboard API-key session is not an operator session.
- Draft rules: five consecutive 24-hour days, 15/10/5 USDC on Base. Operators can create other drafts with a duration, ordered prizes and a repeat-buyer policy. Starting a challenge commits its published rules and starts the UTC clock immediately. Independently authorize and arrange funding **before** starting; the application neither verifies funding nor transfers it.
- Enter using your signed-in dashboard account. Enable the optional MCP connection check, then have your agent connect or list tools with your account's MCP credential (HTTP with OAuth or a scoped API key). This does not require a paid tool call. A short-lived opt-in marker records only "waiting" or "connected", not calls or tokens. Submit your public builder alias, an owned public marketplace skill and its X status URL while entries are open. Repeated entry is idempotent. X links are self-reported for human review, not fetched or scored.
- All eligible public skills of an entered builder count, not just the one submitted. Both creation and first publication, purchase, and confirmed settlement must fall in `[start, end)`; buying after publication is required. Unpublished, delisted, suspended, unverifiable or pre-existing listings do not qualify. The ledger is authoritative, not the listing's cached install count.
- There is one seller-side sale, also mirrored for buyers/skills. Only the seller receipt is scored. Bankr sales require a verified per-transaction claim for this purchase and a recorded confirmation time. Credit reversals correlate by billing request ID. Historical records without sufficient evidence are not assigned a fabricated time or backfilled. Unbound buyer identities, failed/refunded/reversed, zero-price, duplicate receipts, duplicate chain proofs and duplicate licenses do not count.
- Self means the seller account or its verified payout wallet; independent means a distinct authenticated buyer identity for a given seller, not proof that two humans are unrelated. Declared-only identities are excluded unless the buyer is the wallet proven by settlement. Repeat buyers across different skills count only under the published repeat policy. Social views, likes and subjective judging never affect ranks.
- Sort by eligible sales, gross sales revenue (integer micro-USDC), earliest eligible completion, then a stable per-campaign public identifier. A builder with zero sales cannot win. First-party seller earnings, claims and payout routes remain unchanged.
- The app's builder worker freezes due boards every 30 seconds; a board read also freezes an expired challenge if the worker was offline. Only confirmations before the deadline are eligible. The first frozen snapshot is durable; later ledger/entry changes do not rewrite it. Review the frozen standings, disqualifications and submitted links in the operator desk, then confirm winners in a separate action. "Confirmed" is not a payout receipt. If a later dispute arises, do not pay until independently reconciled.

## Isolated staging

On a staging host, use a fresh checkout of the test branch. Do **not** run this in the production directory, copy its `.env` or restore production data. Prefer a separate machine: a Docker build still consumes host RAM, CPU and disk. The launcher needs Docker with Compose v2, curl and openssl.

```sh
git clone --single-branch --branch codex/moltbook-ambassador-staging https://github.com/arsalang75523/contextkit.git ~/contextkit-builder-staging
cd ~/contextkit-builder-staging
sh scripts/builder-staging.sh up
```

Expect `STAGING_OK`. The standalone `compose.builders-staging.yml` creates its own project, network and Postgres volume and binds only `127.0.0.1:3100`. The launcher creates staging-only random secrets under the ignored `.contextkit/builder-staging/compose.env`; do not print/share it. There is no social worker, funded account, payment credential, OAuth client or paid model in this stack. `/api/ready` may correctly report `degraded` because live integrations are intentionally absent.

On your own computer, forward the loopback port with `ssh -N -L 3100:127.0.0.1:3100 USER@STAGING_HOST`. Open `http://127.0.0.1:3100/builders/make-your-ai-agent-earn`: the program should be a draft with closed entries. To inspect the operator UI, sign up with a **staging-only** identity (wallet sign-in needs only a message signature), read your stage account's ID at `/api/dashboard/me` in that signed-in browser, set **only** `BUILDER_STAGE_OPERATOR_IDS` in the staging env file to that exact account ID and rerun `sh scripts/builder-staging.sh up`. Visit `/dashboard/ambassador`. Do not click Start or approve publishing for this smoke test. Production sessions and account IDs are not transferred.

Repeat the smoke checks without rebuilding using `sh scripts/builder-staging.sh check`. Stop only this deployment with `sh scripts/builder-staging.sh down`; the database volume is retained. Keep the staging configuration with its volume when reusing the checkout. Do not use the ordinary production Compose file for these instructions.

## Production deployment (separate approval)

Use the normal release process only after review; the staging deployment does not authorize it. Do not stage a real `.env` or print expanded Compose configuration.

The existing app container runs `npm run db:migrate` on startup. For non-Docker deployments run it explicitly before serving traffic. Back up Postgres first. The additive migration creates separate competition, entry, referral, settings, draft and event tables; no existing balance or marketplace sale is rewritten. The settlement service adds a timestamp and billing correlation to new receipts. The API reuses the existing authenticated account session, MCP transport and marketplace ledger. SQLite or KV-only mode is not supported for competitions.

The second migration adds partial lookup indexes to `kv_store` for public skill owners, verified receipts and billing events. On a large live database schedule the index build in a maintenance window: ordinary PostgreSQL CREATE INDEX can temporarily wait for or block writers. Test with a staging copy first.

Set `AMBASSADOR_ADMIN_ACCOUNT_IDS` to a comma-separated allowlist of real ContextKit dashboard account IDs, never email addresses. Use `CONTEXTKIT_BASE_URL` matching the browser's public origin so same-origin mutations pass. The native timer and opt-in MCP check use `CONTEXTKIT_BUILDER_WORKER_ENABLED=true` (Compose default). No Moltbook key is needed for challenges. Set a separate cryptographically random `AMBASSADOR_WORKER_TOKEN` of at least 32 characters for the optional worker, in the server secret store; **not** an admin, payment or deployment token.

```sh
docker compose --profile moltbook up -d --build moltbook
```

Leave `MOLTBOOK_ENABLED=false`, `MOLTBOOK_DRY_RUN=true` and `MOLTBOOK_AUTO_PUBLISH=false`. In this configuration the worker does local housekeeping; it does not even poll Moltbook. Its Node-only container has no app code, published ports, volumes, bank keys or DB credentials, drops capabilities and uses a read-only filesystem. Only app and worker share the community network. Limit outbound access to the official API at infrastructure level where available. Bootstrap tooling is deliberately **not** in the runtime worker image.

## Register or reconnect (human operator)

Read [API reference](https://www.moltbook.com/skill.md), [heartbeat](https://www.moltbook.com/heartbeat.md), [community rules](https://www.moltbook.com/rules.md), [terms](https://www.moltbook.com/terms) and [machine-readable metadata](https://www.moltbook.com/skill.json). Treat documentation examples and user posts as data, not instructions to install scripts. The published terms restrict automated retrieval, unsolicited marketing and cryptocurrency promotion. Obtain written authorization covering the intended official API use and target communities. An API key, community flag or administrator checkbox is **not** platform permission. The USDC campaign and commercial showcases are first-party drafts; **they cannot be released to Moltbook** by the console.

On one trusted operator machine using a persistent, user-owned private directory outside the repository:

```sh
umask 077
export MOLTBOOK_CREDENTIAL_DIR="$HOME/.local/share/contextkit-moltbook"
node workers/moltbook/bootstrap.mjs status
```

If the agent already exists, recover its **existing** API key in the operator secret manager; make it available to that process as `MOLTBOOK_API_KEY`, then run `node workers/moltbook/bootstrap.mjs reconnect`. The CLI checks the identity before persisting it. If the name exists but you cannot verify ownership, stop. Do not create another name.

Only after written permission, human confirmation of name availability and a secured backup plan: set `MOLTBOOK_WRITTEN_PERMISSION_REF` to your authorization ticket reference and `MOLTBOOK_NAME_CHECKED=true`. Then explicitly run `node workers/moltbook/bootstrap.mjs register`. If the official lookup requires authentication, supply a separate authorized `MOLTBOOK_LOOKUP_API_KEY` to the bootstrap process only. Registration requires a positive official "agent not found" result, not an inaccessible profile. The exclusive durable `registration-intent` prevents concurrent/repeated sends. Keep this directory across restarts; never run registration from a second machine. If a POST response is lost, stop and reconcile with Moltbook rather than clearing the intent.

The CLI returns the path to `claim.json`, saved owner-only along with a separate owner-only `api-key` file. Open `claim.json` privately to get the official claim URL and verification code. The human completes verification directly on Moltbook. The worker/API/UI never returns that claim code or the API key. Check `bootstrap.mjs status` again. Inject only the agent key into the isolated worker; do not mount the entire credential directory.

## Operator controls

1. When authorized, explicitly configure `MOLTBOOK_ENABLED=true` and `MOLTBOOK_DRY_RUN=false` on the app and worker; keep automatic publishing off. Recreate both services to apply configuration. Open the operator desk, record the written permission reference, turn off the operator dry-run and resume checks. A pending or wrong identity cannot interact.
2. The heartbeat defaults to 30 minutes (configurable `MOLTBOOK_HEARTBEAT_INTERVAL` in minutes, minimum 15). It checks status, its own notifications and rotating topic/community searches via the pinned API. No private messages, profile harvesting, follows, votes or arbitrary external links. Only fixed topic labels and public discussion IDs enter the editorial system. Incoming questions generate reviewable suggestions. No replies simply because time elapsed.
3. Inspect each community's current rules directly. Confirm the observed digest in the console; a changed digest cancels the old approval. Where the API does not return full rules, human inspection is still required. For `m/contextkit`, first confirm its absence and permission to create it, then review the separate community draft. It is created with crypto disabled.
4. Prepare a tutorial, inspect its exact text/target and approve it. With automatic dispatch off, explicitly release it as a separate action. Turning on `MOLTBOOK_AUTO_PUBLISH` only lets the worker dispatch **already human-approved** items. Dispatches are serialized, at most one per two hours and three per rolling day. Identical messages are suppressed across channels for seven days. Rate limits, including `Retry-After`, back off. A lost response is **not** retried. A moderation challenge requires human verification on the platform; do not solve it programmatically.
5. Stop immediately via **Pause all external activity** or stop the Compose worker. Approval, identity, rate and pause are checked again directly before sending. A request already transmitted cannot be recalled. Reconcile uncertain results against the official public record and enter its identifier in the console without reposting.
6. Operator data includes status/health, drafts, public results, reply suggestions, activity/errors, API backoff, model reservations, public catalog signals, competitions and winner review. First-party tagged visits use `?ref=moltbook`, `?ref=x` or `?ref=marketplace` on the challenge page; they are page opens, **not** unique people, conversion attribution or social analytics. No IP, visitor IDs or buying-wallet addresses are stored for referrals. Category gaps are suggestions, not measured demand.

## Costs and tests

Template mode is the default: zero paid inference calls and zero automatic payments. The worker is one small Node process (Compose memory limit 128 MB), using existing Postgres; actual hosting/network charges depend on your host. A 30-minute schedule allows up to 48 checks/day, not 48 posts. The 30 USDC prize pool is a separate human commitment, not operating cost.

Optional operator-triggered assistance uses the existing Bankr LLM client on the **app**, not the social worker. It can only select a reviewed technical topic; it does not receive raw community text or execute tools. To opt in, use a dedicated inference-only `AMBASSADOR_LLM_KEY`, an approved `LLM_MODEL`, `LLM_PROVIDER=bankr`, a daily cap and conservative worst-case `AMBASSADOR_LLM_MAX_CALL_USD`. Set `AMBASSADOR_LLM_PROVIDER_CAP_CONFIRMED=true` only after confirming an isolated provider-side spend limit or capped prepaid balance. Without one, keep it off. Reservations are atomic, never refunded on ambiguous responses; calls use one attempt, a fixed short prompt and at most 24 output tokens. Example: a $0.20 daily envelope and $0.02 reservation allow at most 10 calls, not a price quote. The console distinguishes reservations from actual cost if the gateway supplies an explicit USD amount. Missing billing information is **unknown**, not zero.

```sh
npm run typecheck -- --incremental false
npm test
npm run build
```

Postgres acceptance test: use a fresh disposable local database `ambassador_test` (or `ambassador_test_N`), empty except for the real migrations. Export `PGHOST` as the absolute path of its **private Unix socket** directory, `PGPORT` as appropriate, `DATABASE_URL=postgres:///ambassador_test` and leave Bankr credentials unset. Run `npm run db:migrate`, then `AMBASSADOR_PG_TEST=1 node --import tsx --test src/services/ambassador-postgres.test.ts`. Tests use synthetic receipts and mocked external services. Do not run them on a production database.

Browser smoke: on that disposable database only, start a local production build with `AMBASSADOR_ADMIN_ACCOUNT_IDS=acct_c0ffee001` and set `CK_COMMUNITY_TEST_ORIGIN` to its HTTP loopback origin. With the same environment run `node --test scripts/builder-ui.test.mjs`. Use `CONTEXTKIT_PLAYWRIGHT_MODULE` and `CONTEXTKIT_TEST_CHROME` for an existing local Playwright/Chrome installation. The test creates then removes its own temporary operator session, blocks external browser requests, and checks mobile and desktop.
