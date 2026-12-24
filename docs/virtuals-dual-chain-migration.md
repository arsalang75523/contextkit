# Virtuals + dual-chain x402 migration

Status: isolated development/staging work. Do not switch production payment routing or enable new top-ups yet. New operations have no access to the previous provider. Historical Base receipts and dispatched payouts remain reconcilable through read-only RPC.

## Target

- Virtuals EconomyOS agent identity and Compute for ContextKit generation; a new token launch on Robinhood Chain is a separate operator decision.
- ContextKit serves x402 v2 directly on Base (`eip155:8453`, Circle USDC, six decimals) and Robinhood Chain (`eip155:4663`, Paxos USDG, six decimals). Existing USD credit balances remain denominated in USD.
- Core and paid Search/Inspect support wallet-only callers. Marketplace writes and purchases require a live account API key; purchase access stays with that account. Sellers choose either supported chain against one shared USD balance.
- Publish equivalent ACP offerings for discovery when the provider's supported serving interface is verified. Do not forward a ContextKit API key or session credential to a facilitator or external agent.
- Leave existing owners, API keys, Skill versions, permanent purchases, account credits, historical receipt identities, and seller obligations unchanged.

## Verified integration boundaries

Virtuals documents [ACP Serve](https://os.virtuals.io/acp/cli/acp-serve/), [Compute](https://os.virtuals.io/agent-identity/compute/overview), and [tokenization](https://os.virtuals.io/agent-identity/token/overview). On 2026-12-23 the public ACP CLI release (1.0.40) did not contain its documented `serve` command. Native ACP Commerce documentation also describes USDC fees, so neither the hosted x402 service nor Robinhood USDG checkout through ACP Serve is established. Do not use invented hosted endpoint URLs.

[Dexter](https://docs.dexter.cash/docs/facilitator-and-chains/) is a candidate facilitator for self-hosted x402. A read-only `/supported` check on 2026-12-24 listed v2 exact on both chains with `assetTransferMethod: "permit2"` for Base USDC and Robinhood USDG. Its [Robinhood announcement](https://dexter.cash/press/dexter-x402-robinhood-chain-monad-world) also describes the USDG signing domain for EIP-3009. The default native integration remains EIP-3009 with 65-byte EOA signatures. Permit2 is a separate opt-in and is never substituted silently. Verify the actual facilitator's accepted transfer method and full amount reaching our recipient in staging before enabling either method; exact network support alone is not proof of settlement compatibility. Do not silently substitute Permit2 or a different asset.

Canonical assets: [Circle on Base](https://developers.circle.com/stablecoins/usdc-contract-addresses) and [Paxos USDG on Robinhood](https://docs.paxos.com/guides/stablecoin/usdg/mainnet). Robinhood network parameters are in the [chain documentation](https://docs.robinhood.com/chain/connecting/).

Read-only RPC checks on both mainnets confirmed the expected chain ID, token name, six-decimal precision, `authorizationState` reads, and availability of the `safe` block tag. Robinhood USDG's on-chain `DOMAIN_SEPARATOR()` matched `Global Dollar`, version `1`, chain 4663 and the canonical token contract. No test transaction was submitted. These checks establish the signing/receipt prerequisites, not a live facilitator settlement.

## Current staging implementation

### Verify the ContextKit domain

The requested Virtuals site verification token is in the Next.js root layout's `verification.other` metadata, alongside the existing Google verification. Deploy that metadata separately if the full payment migration is not ready. The homepage must contain the following element inside its `<head>`; `scripts/check-discovery.mjs` verifies it on a deployed build:

```html
<meta name="virtual-protocol-site-verification" content="1ae2255c70cefe29c488e7902d9953e1" />
```

After the public homepage serves the tag, select META Tag in the Virtuals dashboard and click Verify. DNS TXT is an alternative, not a second requirement. No DNS change or external verification has been performed by this branch.

### Compute

Set `CONTEXTKIT_COMPUTE_PROVIDER=virtuals` and `VIRTUALS_API_KEY` on an isolated app to use `https://compute.virtuals.io/v1`. Configure `VIRTUALS_LLM_MODEL` and `VIRTUALS_SKILL_LLM_MODEL` from the agent's authenticated `/models` listing. The initial model IDs are `openai-gpt-54-mini` and `claude-sonnet-4-6`. Output caps, JSON parsing, timeouts, evidence validation, and compile eligibility remain in place; a missing Virtuals key does not fall back to Bankr. Use a scoped Virtuals key. Alternatively, explicitly set `CONTEXTKIT_COMPUTE_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, `OPENROUTER_LLM_MODEL` and optionally `OPENROUTER_SKILL_LLM_MODEL` to catalog IDs available to that account. The application never sends prompts to a fallback provider.

Before testing live inference, run `docker compose exec -T app node scripts/check-compute.mjs`. This checks the selected provider's model catalog without submitting a prompt or spending ContextKit credit. Site verification does not provision a compute key. Do not put API keys in chat, client builds, git or logs.

### Local account-credit execution

Select `CONTEXTKIT_PAYMENT_PROVIDER=native` only on the isolated app. Existing API keys and MCP use the same USD credit ledger, with no Bankr proxy or on-chain purchase for a credit-funded request. A paid operation records its charge before executing; failed requests and unsuccessful compile-to-draft requests refund the charge exactly once. A successful account purchase commits the debit, permanent entitlement, seller obligation, and purchase index in one PostgreSQL transaction. Free validation, review/evidence repair and purchased-version access remain free. Reuse an `Idempotency-Key` and unchanged request body after an ambiguous response; a reserved or interrupted operation needs reconciliation, not an automatic new charge.

The payment provider defaults to `disabled`. A stale `bankr` value also fails closed. Set `CONTEXTKIT_PAYMENT_PROVIDER=native` after staging validates local ledger execution; selecting Virtuals alone only changes inference. This does not enable the wallet rails or seller payouts.

### Direct per-operation x402

Use the free machine-readable catalog at `GET /api/public/native-x402` and the [payment guide](https://contextkit.pro/native-x402.md). The catalog reports the active provider and whether the native direct payment preview is configured, with the exact service paths, prices, account requirements, chain IDs and assets. It advertises payable URLs only when the isolated preview can quote. The flag `CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED` is off by default. It requires the native payment provider, PostgreSQL, the settlement worker, a strong server-only `CONTEXTKIT_NATIVE_OPERATION_SECRET`, dedicated receivers, a facilitator and a non-production HTTPS origin.

The first request returns a v2 quote and a private, authenticated operation token. A compatible client echoes the `contextkit-operation` extension with its signed payment. The server verifies the proof, reserves its original authorization before the single facilitator attempt, and returns pending status. It never gives the private token or account key to the facilitator. Poll `/api/x402/operations/{id}` with `X-ContextKit-Operation-Token`, then resume the unchanged POST with the token instead of paying again. The worker independently verifies the exact safe receipt. Anonymous callers receive one operation; signed-in callers receive an exactly-once credit grant and consume the same native ledger during execution. Unspent or refunded account funds stay in the account. A completed purchase remains downloadable regardless of result-cache expiry. Do not send a new payment for a pending or ambiguous authorization.

### Optional Permit2 transfer method

`CONTEXTKIT_NATIVE_PERMIT2_ENABLED` defaults to `false`. Leave it unset unless an isolated staging deployment is deliberately testing Permit2. Enabling it does not turn on direct wallet x402, agent top-ups, or native seller payouts, and it does not lift the production-host guard. When the flag is `true` and a native rail can quote, ContextKit advertises both `eip3009` and `permit2` for the same `exact` scheme, chain, asset, recipient and amount. Clients must select one quoted method. A Permit2 payload is rejected while the flag is off.

Permit2 quotes follow the x402 exact EVM spec. The payer signs Permit2 `PermitWitnessTransferFrom` for the canonical Permit2 contract `0x000000000022D473030F116dDEE9F6B43aC78BA3`. The signed `spender` must be the canonical `x402ExactPermit2Proxy` `0x402085c248EeA27D92E8b30b2C58ed07f9E20001`, not the facilitator and not Permit2 itself. ContextKit rejects a mismatched token, amount, witness recipient, chain, deadline, `validAfter`, spender, or 65-byte EOA signature. Invoice payments must use the invoice nonce, encoded as a Permit2 `uint256`. The payer must already have approved Permit2 for the quoted token; missing allowance returns `412` rather than reserving the payment. Sponsored approval extensions are not implemented.

The settlement worker treats a Permit2 payment as confirmed only after a canonical safe receipt shows the Permit2 nonce invalidation and the exact token transfer from the payer to the quoted recipient. EIP-3009 receipt checks are unchanged.

Read-only `eth_getCode` / `eth_call` checks on 2026-12-24 found bytecode at both canonical addresses on Base and Robinhood Chain, and the proxy reported the expected Permit2 address and exact witness type string. Those reads do not prove a live facilitator settlement.

### Native $5 / $10 funding invoices

This branch adds a separately gated authenticated x402 preview. `CONTEXTKIT_NATIVE_TOPUPS_ENABLED` defaults to `false`. It requires PostgreSQL, the settlement worker, an explicitly configured HTTPS facilitator, a non-production HTTPS app origin (the production host is explicitly rejected), dedicated Base/Robinhood receiving addresses, and chain-specific RPCs. The Base receiver must not overlap the existing Bankr or dashboard funding receivers. Do not reuse a personal key on the server.

1. Using an account-owned live API key with `credits:fund`, `POST /api/auth/credits/native-top-ups` with an `Idempotency-Key` and JSON `{ "chain": "robinhood", "payer": "0x...", "amountUsd": 5 }`; use `base` or `10` as needed.
2. POST the returned `paymentUrl` with the same ContextKit API key to obtain the x402 v2 `PAYMENT-REQUIRED` challenge. The `contextkit-invoice` extension contains the invoice-specific `authorizationNonce`. The wallet must sign that exact nonce, the specified EIP-712 chain/token domain, payer, recipient, amount and validity window. The ordinary x402 client that generates a random nonce is not compatible with this invoice extension; the staging SDK now provides `NativeX402Client.submitInvoice` for this custom signature. The signed authorization must expire before the invoice.
3. Send the resulting x402 v2 `Payment-Signature` to `paymentUrl` (ContextKit, not the facilitator). ContextKit verifies the signature and unused nonce before reserving it in PostgreSQL. It submits to the configured facilitator only once. Only the authorization and server-generated payment requirements leave ContextKit; the API key does not.
4. `GET /api/auth/credits/native-top-ups/:id` with your API key. A pending invoice must not be paid again. The settlement worker recovers by the original chain/payer/nonce, checks the canonical safe transaction and exact recipient/asset/amount, then writes the credit grant and transaction claim together. It keeps reconciling already-started invoices when new payments are disabled. An ambiguous receipt remains pending for review rather than granting credit or issuing another payment.

### Seller payouts

Configure a dedicated public treasury sender per network with `CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM` and `CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM`. New claims in native mode require a verified destination and amount. A claim reserves the same USD liability regardless of network. An operator approves an immutable chain/asset/sender/recipient/amount and records the chain checkpoint, then completes the claim only with a fresh canonical safe receipt for that exact transfer. The code does not execute new native treasury transfers automatically. Use a treasury-controlled signer outside the web server; never expose a private key. Existing legacy queues and receipt reconciliation remain available. Historical sales without confirmed settlement are marked for review rather than silently made withdrawable or erased. If rolling back new payment execution, keep `CONTEXTKIT_NATIVE_PAYOUTS_ENABLED=true` while outstanding native obligations remain.

### Virtuals offering mapping (prepared, not registered)

| Offering group | USD per operation | Account | ContextKit paths |
| --- | ---: | --- | --- |
| core | 0.19 | Optional | `/api/x402/summarize`, `compress-context`, `handoff`, `extract-profile`, `memory-enrichment` |
| compile | 0.29 | Required | `/api/skills/compile` |
| write | 0.01 | Required | `/api/skills/push`, `/api/skills/publish` |
| search | 0.05 | Optional | `/api/x402/skills/search`, `/api/x402/skills/inspect` |
| buy | 0.99 | Required | `/api/skills/buy`, `/api/skills/clone` |

The catalog includes compatibility aliases as well. Paid operations that require an account must be invoked on ContextKit with the caller's own API key; do not collect that key in a public ACP job or forward it to a third party. An ACP listing that cannot securely hand off authenticated requests must link to the ContextKit API guide instead of claiming direct purchase support. The catalog is not proof of ACP registration or payment enablement.

## Remaining cutover gates

| Legacy service | USD | Target |
| --- | ---: | --- |
| `contextkit-core` (five modes) | 0.19 | ContextKit x402, Virtuals Compute |
| `contextkit-skill-compile` | 0.29 | ContextKit x402, Virtuals Compute |
| `contextkit-experience-write` | 0.01 | ContextKit x402, local repository service |
| `contextkit-experience-search` | 0.05 | ContextKit x402, local registry |
| `contextkit-experience-buy` | 0.99 | ContextKit x402, permanent entitlement and seller ledger |
| Credit invoices | 5 / 10 | Native dual-chain invoice preview |

1. Deploy and verify the site metadata. Register/select the intended Virtuals agent, provision a Compute API key and verify the actual authenticated model availability and spend policy. Do not switch production inference first.
2. Verify a facilitator's accepted transfer method and exact successful/failed/retried settlement on both networks in a controlled and funded staging environment, including the $0.01 write fee. Keep EIP-3009 as the default path. If Dexter or another facilitator is used, separately enable `CONTEXTKIT_NATIVE_PERMIT2_ENABLED` only on that isolated staging host and verify Permit2 quotes, allowance, nonce binding, settlement and safe receipts for Base USDC and Robinhood USDG. Confirm the full quoted amount reaches the dedicated receiver. The local signatures, simulated RPC/receipt recovery, atomic credit/purchase and shared payout ledger have tests; **no live payment has been made**. The `NativeX402Client` in the SDK source signs EIP-3009 by default and signs Permit2 only when the caller sets `transferMethod: "permit2"` on a quote that advertised it. Validate either path with a real authorized staging wallet before release. A standard x402 client alone may stop at the 202 response.
3. Configure and fund distinct new treasuries on both networks and verify operator-approved receipt recording. Reconcile historical Base sales/claims and cross-rail liabilities before switching payment routing. Dashboard browser top-ups remain on the existing Base path; migrate that client separately.
4. Verify the supported ACP serving/registration interface and publish only real offerings; complete public discovery, SDK/CLI and agent instructions for the native production cutover. Remove the production-host guard only after the two-rail release checklist passes, then explicitly enable the validated native rails. Preserve existing legacy receipts, permanent purchases and pending settlement work, including during rollback.

## Token launch

Register or select the intended Virtuals agent before tokenization. Verify its owner/signer and the current chain list (`acp chain list --json`), agent identity and token status (`acp agent whoami --json`), token name/symbol, the launchpad/quote asset, fees and gas, pre-buy and anti-sniper settings in the official console/CLI. Robinhood mainnet is chain `4663`. Agent tokenization is once per agent on a single chain; do not assume an existing token can be migrated or launch another token by accident. Prepare a quote and review the final chain, wallet, cost and immutable terms with the operator before any mainnet token creation or treasury transfer.
