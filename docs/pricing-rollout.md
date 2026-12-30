# Pricing and settlement rollout

New account-credit operations execute in ContextKit. Stage changes to the application, OpenAPI, discovery and published price table together. Keep external wallet checkout disabled until the two-rail release checklist in [the cutover runbook](virtuals-dual-chain-migration.md) passes. Smoke tests must not spend without approval.

Confirm that failed operations refund exactly once, that a purchase creates one entitlement and one seller obligation, and that library access and future versions do not create a new debit. Preserve the existing PostgreSQL ledger during rollback; do not restore hosted payment callbacks.

## Historical purchase recovery

On long-lived Node servers keep `CONTEXTKIT_SETTLEMENT_WORKER_ENABLED=true` and use a Base RPC that serves filtered `eth_getLogs`. Keep the original public fee router and treasury addresses for old receipt validation; they do not authorize fresh payments.

The worker recovers the exact USDC authorization nonce stored on the receipt, checks the canonical safe block and router-to-treasury transfer, and claims the receipt once. Retries survive restarts; after the automatic retry limit, inspect `GET /api/admin/skills/purchases/<purchaseId>/settlement`.

If an original historical payment can be attributed to that purchase, use `POST /api/admin/skills/purchases/<purchaseId>/settle` with its exact transaction hash and an admin token. Check the original order and debit/refund first. Never match by time or amount alone. An uncertain payment is not a reason to ask the buyer to pay again and this endpoint never sends money.

Seller claims are separate outgoing transfers. See [Seller Claims](seller-claims.md).
