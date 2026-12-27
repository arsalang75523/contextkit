# ContextKit Virtuals ACP preview

This is an offline provider preview, not an ACP deployment. No offering is edited, no signer is installed, and no money is moved. It is deliberately not wired to a production HTTP route or a signing transport.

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

## Go-live gate

1. Obtain authorized ACP testnet access and connect the provider's signing transport to the verified job state. Keep credentials and mainnet operations out of the preview.
2. Establish one billing path: do not combine buyer credit debits with an ACP fee. For Buy, account for net proceeds and the seller obligation before granting a real entitlement. Agree on a deliverable the buyer can verify before approving, without leaking private files.
3. Expose authorized first-party intent creation and result retrieval only after reviewing retention, access controls, and operational reconciliation. Verify all five complete end to end on testnet before opening public order intake or launching the token.

Protocol reference: [Virtuals provider workflow](https://os.virtuals.io/acp/cli/provider-workflow).
