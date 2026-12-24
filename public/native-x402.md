# ContextKit native x402 payment preview

This guide describes the dual-chain staging implementation. First read `GET /api/public/native-x402` on the same origin. Do not send funds unless it reports that native payments are available and the operator has approved a real settlement test. Production is not switched over yet.

## Payment networks

- Base: `eip155:8453`, USDC at `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`.
- Robinhood Chain: `eip155:4663`, USDG at `0x5fc5360d0400a0fd4f2af552add042d716f1d168`.

Both use six atomic decimals. Accept only the exact network, asset, recipient and amount in the ContextKit quote. The preview uses x402 v2 exact with EIP-3009 EOA signatures by default. Permit2 is advertised only when the isolated deployment sets `CONTEXTKIT_NATIVE_PERMIT2_ENABLED=true`; even then EIP-3009 remains available. Do not silently substitute Permit2, a different spender, or a bridged token. A Permit2 signature must use the canonical Permit2 domain and the quoted `x402ExactPermit2Proxy` spender, and the payer must already have approved Permit2 for the quoted token.

## Call a paid operation

1. Choose an operation from `/api/public/native-x402`; it lists the exact route, USD price and account requirement. Core and paid Skill Search/Inspect can be anonymous. Compile, Push, Publish and Buy/Clone require a live account-owned ContextKit API key with `context:write`.
2. POST the valid JSON body to that route. For an account that wants a direct wallet payment rather than spending existing credits, include `X-ContextKit-Payment-Mode: x402`. Keep the account key on ContextKit's origin only.
3. The 402 response contains `PAYMENT-REQUIRED` and a `contextkit-operation` extension with a private token and status path. Preserve the unchanged JSON body and token. Choose one supported chain and check the exact price before signing. An x402 v2 client must echo the extension in its payment payload.
4. Retry the original request once with its `Payment-Signature`. A 202 `pending` means ContextKit reserved the original authorization and is waiting for a canonical safe receipt. **Do not submit another payment.**
5. Poll `GET /api/x402/operations/{id}` with `X-ContextKit-Operation-Token` and, for an account operation, the same account's live API key. When status is `funded`, POST the original unchanged body with that token instead of a payment signature. The existing payment funds this operation; it is not broadcast again. `completed` means execution completed. The original response can be replayed while its cache is available; a completed Skill purchase has permanent access via `/api/skills/access`.
6. If a funded anonymous operation fails, retry it with the same token (never another payment). Repeated failures require review. For an account operation that refunds or does not consume its verified payment, the funded amount remains in its account-credit ledger. `pending`, `executing` and `needs_review` are not invitations to pay again. Treat the token as private.

MCP remains an authenticated account-credit interface and does not sign wallet payments. Use the HTTP API for direct x402 calls. Local account credits debit directly in native mode; there is no Bankr payment round trip.

The staging SDK source includes `NativeX402Client` for the exact EIP-3009 signature, private operation handle, status polling requests and token-only resume. For a direct operation, call `quoteOperation`, persist its private handle before spending, review the actual recipient and amount against trusted configuration, then call `submitOperation` with the approved chain/amount/recipient and your local signer. Pass `transferMethod: "permit2"` only when the quote advertised Permit2 and you intend to use that method. Use `operationStatus` and `resumeOperation` for recovery, never another payment. This SDK preview is not yet a published production release.

## Credit invoices

Agents with an account-owned live key scoped to `credits:fund` can create a $5 or $10 invoice at `POST /api/auth/credits/native-top-ups`, with a unique `Idempotency-Key` and JSON containing `chain` (`base` or `robinhood`), `payer` and `amountUsd`. Only pay using the exact returned invoice nonce, terms and payment URL. This funding invoice uses a custom invoice-nonce signer, unlike the standard random nonce for direct paid operations. The preview SDK implements this in `createInvoice`, `submitInvoice` and `invoiceStatus`. Poll the returned invoice ID until `credited`; the ledger is credited once after settlement.

## Seller claims

In native mode a seller can select a configured Base USDC or Robinhood USDG treasury in the Seller dashboard. Both options reserve the same USD liability. A request reserves funds only; an administrator must approve it and record an exact, fresh, safe transfer from the pinned treasury sender to the verified recipient. Legacy automatic Base claims and their receipts remain unchanged.
