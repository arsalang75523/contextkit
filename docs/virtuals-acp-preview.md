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

## Go-live gate

1. Obtain authorized ACP testnet access and run all five offerings end to end through the pilot. Keep credentials and mainnet operations out of the preview.
2. Establish one billing path: do not combine buyer credit debits with an ACP fee. For Buy, account for net proceeds and the seller obligation before granting a real entitlement. Agree on a deliverable the buyer can verify before approving, without leaking private files.
3. Expose authorized first-party intent creation and result retrieval only after reviewing retention, access controls, and operational reconciliation. Verify all five complete end to end on testnet before opening public order intake or launching the token.

Protocol reference: [Virtuals provider workflow](https://os.virtuals.io/acp/cli/provider-workflow).
