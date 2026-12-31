# ContextKit Virtuals ACP preview

The offline provider preview runs without credentials or network access. The separate Base Sepolia pilot uses the official ACP CLI and can issue only provider quotes and nonsecret submissions. Nothing here is wired to production HTTP, mainnet, token launch, or payout wallets.

| Offering | Operations | ContextKit authorization |
| --- | --- | --- |
| Core | Summarize, compress, handoff, extract profile, enrich memory | No account; private result secret |
| Search | Search, inspect public skills | No account; private result secret |
| Compile | Compile a private draft | Owner's API key |
| Write | Push a bundle, publish with explicit approval | Owner's API key |
| Buy | Buy or clone through the buyer's Library | Owner's API key |

The preview prepares requests out of band on the ContextKit side. The only ACP requirement is a JSON object containing the returned `intentId`. It is an identifier, not an authorization token. The private transcript, bundle, approval, result secret, and API key never appear in the ACP requirement or deliverable. Marketplace execution is bound to the authenticated ContextKit account and original key, and result reads require the same account. Core and Search return a private result secret directly to the original caller; it does not go into the job.

The worker pins the intent to one Base Sepolia job, the expected provider and the buyer from the trusted transport. It quotes from the existing catalog, runs only after matching USDC funding, and releases results only after matching settlement. It takes no instruction from the buyer-controlled job description. Uncertain execution is held for review, not retried. A submission that lost its response can only advance when the transport observes the matching result.

## Run the preview

```sh
npm run acp:preview
```

The repository's checkout integration test also drives the worker through the actual ContextKit services, using mocked inference/ACP and account credits in a disposable database (not on-chain funds):

```sh
: "${SKILL_CHECKOUT_TEST_DATABASE_URL:?Set and export a disposable loopback Postgres URL}"
node --import tsx --test --test-name-pattern="two accounts publish" src/services/experience-service.test.ts
```

## Testnet receipt verification

With the official CLI installed and authorized for an existing testnet job, run `npm run acp:observe -- JOB_ID PROVIDER`. It is read-only and forces Base Sepolia and `IS_TESTNET=true`; history alone does not prove payment.

To corroborate funding, append `OPERATION FUND_TX`. For settlement, additionally append `SUBMIT_TX COMPLETE_TX EXPECTED_RESULT_HASH`. Use the operation and expected deliverable hash from the provider's own prepared request, never from the job description. The verifier pins the Virtuals SDK's Base Sepolia escrow contract and test token, verifies the matching events and token transfers in safe blocks, and blocks Buy settlement when the net payment does not cover the seller share. Hooks, subscriptions, and unsupported transaction batching are not verified.

## Run the Base Sepolia pilot

1. Set `ACP_TESTNET_PROVIDER` to the **testnet provider** address. Use a locally authorized testnet CLI with the intended agent selected. Run `npm run acp:testnet -- check`. `ACP_TESTNET_READ_OK` means the selected wallet matches and the CLI can read v2 jobs; no provider write was attempted.
2. Use a new loopback Postgres database and role with the same name, `contextkit_acp_test_<8-to-24-character-suffix>`. Set and export `ACP_TESTNET_DATABASE_URL`. Apply repository migrations to that database only. Keep the production `DATABASE_URL` unset when running the pilot, then run `npm run acp:testnet -- init`. It refuses an existing ContextKit database with records.
3. Use `npm run acp:testnet -- fixture-account` for disposable buyer and seller API keys. Keep the output local. Use a separate buyer wallet to create jobs; the evaluator must be the buyer. Core and Compile also require an explicitly supplied `ACP_TESTNET_COMPUTE_API_KEY` and may consume inference credits. No production provider key is loaded automatically.
4. Run `npm run acp:testnet -- prepare` with a JSON object on standard input containing `operation`, `body`, `clientWallet`, and (for Marketplace operations) the fixture `apiKey`. Pass only the returned `requirement` into an ACP job. Keep the result secret, API key, and private input out of the job.
5. Run `npm run acp:testnet -- step --apply` for that one known job with `jobId` as a string on standard input. Include the same fixture `apiKey` for account-owned operations. After the buyer's testnet funding, include `fundingTxHash` and wait for the safe block if needed. After submission and buyer approval, additionally provide `submitTxHash` and `completeTxHash`. The CLI does not create or fund buyer jobs or approve escrow.
6. Run `npm run acp:testnet -- result` with `intentId` and the original `resultSecret` (anonymous) or an API key of the same test account (Marketplace). A privately stored result is returned only after verified settlement. If a step reports `review`, inspect the history; do not reset state or repeat an uncertain write.

This operator-driven pilot uses disposable credits and records, and is not a production paid service. The real ACP testnet requires separate login and signer approval. No production registration, migration, or deployment is part of this procedure.

## Mainnet checks (read-only)

Run `npm run acp:mainnet:check` for Base (USDC) and Robinhood Chain (USDG), or append `-- base` or `-- robinhood` for one network. No account or keys are needed. The check reads each chain ID, ACP contract payment token, token decimals, and fee settings at a safe block. It lists the five expected offerings from the ContextKit catalog; it does not verify the agent's registry entries, signer, or live order intake. This does not replace the ContextKit credit top-up or seller payout flow.

For an existing job, `npm run acp:mainnet:check -- NETWORK receipt JOB_ID OPERATION CLIENT PROVIDER FUND_TX` verifies exact funding in the canonical token. Append `SUBMIT_TX COMPLETE_TX EXPECTED_RESULT_HASH` to also verify delivery and release to the provider. Use the provider's own bound intent to identify the operation, participants and expected hash. Do not use a buyer-controlled description or paste a private key, capability, payload, or skill bundle. These checks support fixed-price, buyer-evaluated jobs without hooks or batched job actions only.

The reference includes the chain, escrow contract, and job ID. Use it for deduplication in a future settlement ledger, never as an access credential. This command neither starts work nor changes credit balances or skill ownership. Funding alone must not grant a paid skill; Buy must verify the net transfer can cover the seller share.

For a funded order that was rejected or expired, `npm run acp:mainnet:check -- NETWORK refund JOB_ID OPERATION CLIENT PROVIDER FUND_TX REFUND_TX` checks the funding and later refund receipts. Only `returned` confirms the full canonical USDC or USDG transfer from escrow back to the original buyer for the same order. A deadline, terminal status or refund event alone is not proof. This command never submits a refund, releases a credit hold, or changes a balance.

References: [Virtuals v2 SDK](https://github.com/Virtual-Protocol/acp-node-v2), [ACP provider workflow](https://os.virtuals.io/acp/cli/provider-workflow), [Robinhood Chain token contracts](https://docs.robinhood.com/chain/contracts/).

## Mainnet order pilot and API cutover

With flags unset, existing API billing stays unchanged. Enable `CONTEXTKIT_ACP_MAINNET_ENABLED=true` only with PostgreSQL, the existing bot's wallet in `CONTEXTKIT_ACP_MAINNET_PROVIDER`, a separate authorized buyer wallet in `CONTEXTKIT_ACP_MAINNET_BUYER`, and a dedicated random 32-byte hex `CONTEXTKIT_ACP_WORKER_TOKEN`. Store the worker token only in server and worker secrets, never in ACP messages. The default is one buyer with one active job. Optionally set `CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS` to a comma-separated list of up to seven other authorized buyer wallets. The worker rotates through all pending jobs; the server allows at most one active order per wallet and per ContextKit account. Do not roll back to the original canary app with cohort orders still pending. Buy requires the provider wallet to match the configured seller payout treasury for the selected chain.

From the checkout on the server, run the read-only rollout report with `docker exec -i contextkit-app-1 node --input-type=module - < scripts/check-virtuals-acp-rollout.mjs`. It reports the current app, worker bridge, buyer scope, pending count, and whether each Buy/Clone treasury matches the provider. It never prints the worker credential or makes a write. A temporary treasury switch can leave native checkout unaffected while blocking ACP Buy and Clone with `acp_payout_treasury_unavailable` before creating an intent. A verified bridge does not prove the Virtuals registry, signer, listener, or a completed settlement.

Run `npm run acp:mainnet:offerings` to print the exact dashboard settings: `contextkit_core`, `contextkit_search`, `contextkit_compile`, `contextkit_write`, and `contextkit_buy`. Update the existing listings rather than creating duplicates. Use fixed pricing, no extra required funds, no subscriptions, and the printed requirements and deliverable schemas. Visibility is separate; listings can remain hidden during the canary. No command in this step edits the registry.

On the authorized runtime for the existing seller, run `npm run acp:mainnet:worker -- check`. It checks the selected wallet, ACP CLI access, and exact five registry entries without submitting anything. A missing signer, unavailable bridge, or mismatched registry entry is not readiness; this check also does not prove the signer's write policy or a completed settlement. Start `npm run acp:mainnet:worker -- watch --apply` only after scoped seller authorization and approval to accept real orders. Do not turn on global `CONTEXTKIT_ACP_REQUIRED` for an allowlisted cohort.

If a known job was `ignored` or `waiting`, run `npm run acp:mainnet:worker -- diagnose CHAIN_ID JOB_ID` with the same authorized seller and an updated app/worker. It reads history, the saved intent, and safe escrow state through the existing worker-token boundary, then prints one reason code. It does not reserve the job, quote, submit, fund, or print the intent body or credentials. `quote-window-open` only describes the observed timing and state; it does not replace live acceptance checks. Diagnose an expired attempt before retrying it, and never pay a job that has not been quoted and independently verified.

Both entry points use the same private intent. From Virtuals, first POST `{chainId, clientWallet, operation, body}` to `/api/virtuals-acp/intents`; open the job with only the returned `requirement` and the returned offering name. From an existing paid ContextKit API route, opt in with `X-ContextKit-Payment-Mode: acp`, plus `X-ContextKit-ACP-Chain-Id` and `X-ContextKit-ACP-Client-Wallet`. The HTTP 402 response contains the same intent, not a charge. Send the messages directly for context-based operations instead of a context upload ID. The caller funds and approves the ACP job through its own authorized wallet. The API does not sign or charge on the caller's behalf. Use buyer evaluation, no hooks or subscription, and an expiry within 30 minutes. Send the private result credential in the Authorization header to `POST /api/virtuals-acp/results` with the intent ID.

Verify live settlement for all five offerings before changing production checkout. The ACP-only flag stops NEW credit and x402 orders; existing idempotent credit receipts, valid x402 resume tokens, balances, and Library entitlements are preserved. The pilot's buyer restriction still applies while this flag is set, so do not flip it for the public deployment during canary testing. Playground and other free previews are not paid orders. ACP does not run a second separately billed Skill Review.

For a previously opened, unfunded Base Search that expired, the isolated buyer runner supports `--base-next-check BUYER_AGENT_ID BUYER_WALLET PROVIDER_WALLET PREVIOUS_JOB_ID` under Deny All. It confirms the saved job identity, zero budget, no hook, and expiration on the safe Base chain. Only when it reports `ACP_PILOT_RETRY_READY` may the wallet owner temporarily enable Virtuals Only for that buyer's EVM signer and run `--base-next-open` with the same arguments. This preserves the previous journal and opens one new unfunded job. Restore Deny All immediately after the command returns, including on failure. This mode does not retry uncertain creations or handle jobs that already received a quote.

To avoid losing the quote window, the operator can arm the current seller with `npm run acp:mainnet:worker -- quote-next-base --apply PREVIOUS_JOB_ID` before opening the new Base job. Wait for `ACP_QUOTE_ARMED` before creating it. The command polls for up to six minutes, pins a single new job for the sole canary buyer, and attempts only a `0.05 USDC` Search quote if at least five minutes remain on the on-chain job. It stops on ambiguous or already-present candidates and never funds, submits, or settles a job. Verify the resulting quote on-chain before any separate buyer payment.

### Private Robinhood Search pilot

The Virtuals CLI derives an offering job's expiry from the listing SLA. A 10-minute expiry is too short when the Robinhood safe head is more than 10 minutes behind. Do not change the listing or settle against the latest head. Instead, use one no-hook custom job with a bounded expiry and the same authenticated buyer requirement and canonical escrow checks as the ordinary pilot.

After deploying, the operator must explicitly enable `CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED=true` with one allowlisted buyer, no additional buyers, and `CONTEXTKIT_ACP_REQUIRED=false`. It only permits `pilot: "robinhood-search-safe"` on the direct intent endpoint for `skill-search`, chain 4663, and 0.05 USDG. Ordinary intents keep their 15-minute acceptance and 30-minute expiry limits. This pilot accepts an intent for up to 45 minutes and only quotes a safe job with at least 50 minutes remaining and an expiry no later than 90 minutes after intent preparation.

On an already paired idle canary, `deploy-virtuals-acp.sh RELEASE --enable-robinhood-search-pilot BUYER PROVIDER` performs the app-only upgrade and sets that single flag. It preserves the running Compose files, wallet scope, and worker token, and checks the bridge again after upgrade. Use a pinned commit from the ACP branch and retain the printed overlay path. The regular deploy mode still requires ACP to be off.

From the repository on the host with the **already configured and funded** buyer profile, run this read-only preflight. Use the buyer agent ID and the two verified, distinct wallets in the placeholders:

```sh
docker run --rm -i --pull never --name contextkit-acp-buyer-cli --hostname contextkit-acp-buyer-cli \
  --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
  --read-only --tmpfs /tmp:rw,nosuid,nodev --workdir /buyer \
  --mount "type=bind,source=$HOME/contextkit-acp-buyer-cli,target=/buyer" \
  --env HOME=/buyer --env ACP_CONFIG_DIR=/buyer/acp --entrypoint node node:22-bookworm-slim \
  --input-type=module - --check "$BUYER_AGENT_ID" "$BUYER_WALLET" "$PROVIDER_WALLET" \
  < scripts/run-robinhood-search-pilot.mjs
```

`--check` verifies Deny All, safe USDG and ETH, at most 20 minutes of safe-head lag, and the regular Search quote; it does not prepare an intent or prove the private flag is enabled. Only after the owner accepts the longer expiry and potential gas cost, use `--open` instead of `--check`. It prepares one intent, creates one job with owner approval, and sends only the intent ID as the buyer's requirement. It never funds, completes, or changes a wallet policy. The journal is private in the buyer profile; do not share it or retry an uncertain creation.

For an unfunded attempt stopped at `create-requested` without a job ID, use `--retry-check` while the buyer remains on Deny All. It waits for the old maximum expiry to pass on the safe head and checks the canonical creation logs for the same wallets; an existing job stops recovery. Only after `ACP_PILOT_RETRY_READY` may the owner temporarily set the **buyer EVM signer** to Virtuals Only and explicitly run `--retry-virtuals-only`. That mode rechecks the chain, preserves the original journal, and opens at most one unfunded retry. Virtuals Only is not an amount cap. Restore Deny All after the command returns, including on failure. Never apply No Policy or change the seller or Solana wallet for this retry.

The pilot spaces out read-only calls to the public Robinhood RPC and briefly retries transient failures. If it still prints `ACP_PILOT_RPC_FAILED`, the `READ` and status fields identify the failed check without exposing request or response payloads. Keep Deny All and do not retry the order when the chain check fails.

If the official RPC no longer has the safe block's historical state, the pilot reads ETH and USDG from the dRPC archive only after verifying chain 4663 and the exact safe hash against the official RPC. Both reads use that canonical hash, never `latest`. The official RPC is still required for the safe head, the final anchor check, and the prior job log scan.

Process only the resulting job ID with the seller worker's `step --apply` on 4663. Before any buyer funding, verify the safe quote is exactly 0.05 of canonical Robinhood USDG and there is still time for safe funding and submission. The longer expiry can keep funds in escrow longer, so do not fund a stalled job. If the worker's bounded log search cannot find a receipt, give `step` the verified funding hash, then all three funding, submission, and completion hashes for finalization. Explicit hashes only locate receipts; they do not bypass the safe-block and escrow checks.

## Credit-funded ACP rehearsal

The direct `virtuals-wallet` route never debits ContextKit credit. The distinct `contextkit-credit` route is not live: if explicitly selected, it returns `acp_credit_funding_unavailable` rather than falling back to another payment rail. On legacy API routes using the ACP cutover, select it with `X-ContextKit-Payment-Mode: acp-credit`.

`npm run acp:credit:test` with `ACP_CREDIT_FIXTURE_DATABASE_URL` runs an accounting rehearsal only, in a disposable loopback database named `contextkit_acp_test_<8-to-24-character-suffix>` with the matching role and password. It holds spendable credit, records a single debit after simulated confirmed delivery, releases unsent or fully returned holds, and leaves uncertain payments reserved. It verifies order ID, chain, sender, recipient and amount. It has no production route, transactions or signer.

Real delegated funding needs separate authorization under the [ACP Developer Agreement](https://app.virtuals.io/acp_developer_agreement.pdf#page=2), a dedicated ContextKit buyer wallet separate from the provider, scoped spending controls and real funding/return reconciliation. Do not report related-wallet settlement as independent new customer revenue.

## Go-live gate

1. Obtain authorized ACP testnet access and run all five offerings end to end through the pilot. Keep credentials and mainnet operations out of the preview.
2. Establish one billing path: do not combine buyer credit debits with an ACP fee. For Buy, account for net proceeds and the seller obligation before granting a real entitlement. Agree on a deliverable the buyer can verify before approving, without leaking private files.
3. Expose authorized first-party intent creation and result retrieval only after reviewing retention, access controls, and operational reconciliation. Verify all five complete end to end on testnet before opening public order intake or launching the token.

Protocol reference: [Virtuals provider workflow](https://os.virtuals.io/acp/cli/provider-workflow).
