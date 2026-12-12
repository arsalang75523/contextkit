# Pricing cutover

The app and the hosted Bankr handler versions must agree. Changing only a service price in the Bankr dashboard is not a supported cutover.

1. In staging, configure `CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS` from the Buy service's **Pay to** field and `CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS` from its unsigned Base x402 challenge. These are different addresses. Point the app at PostgreSQL and a working Base RPC. Checkout fails closed without this configuration in production.
2. Deploy ContextKit first. Old Core, Search, Compile and Buy callbacks cannot charge through the new app. Plan a short maintenance window. Deploy the changed services by name on the same Bankr account:

   ```bash
   bankr x402 deploy contextkit-core
   bankr x402 deploy contextkit-skill-compile
   bankr x402 deploy contextkit-experience-write
   bankr x402 deploy contextkit-experience-search
   bankr x402 deploy contextkit-experience-buy
   ```

3. Check unsigned HTTP 402 requirements before payment: Base `eip155:8453`, native USDC, exact amounts `190000`, `290000`, `10000`, `50000`, `990000`. Confirm that a compile request on the old Write route is rejected rather than processed at the cheaper price.
4. With permission to spend, run one staged purchase. Match the Bankr settled request to the `ContextKit purchase buy_...` marker in its handler logs. Check the real receipt matches the configured fee router, verified payer and treasury transfer before opening production Buy.

For account-credit purchases, the signed delegation binds the order to the payer's EIP-3009 authorization nonce and a Base block checkpoint before Bankr receives the payment. Only these public identifiers are retained, never the payment signature. The API returns `purchase.settlement` (`pending` or `settled`). A missing response header or a temporarily unavailable receipt does not re-charge the buyer. ContextKit can find the exact USDC AuthorizationUsed event and verifies the transaction, router, amounts, recipient and canonical block before claiming it once in PostgreSQL.

On long-lived Node servers set `CONTEXTKIT_SETTLEMENT_WORKER_ENABLED=true` (the Compose default unless overridden). No Bankr redeploy or database migration is required. Jobs survive restarts, back off between checks and stop after 12 attempts for operator review. On hosts without a persistent process, a buyer access check can also retry a due purchase. Use a Base RPC supporting filtered `eth_getLogs` via `CREDIT_BASE_RPC_URL`.

The callback saves the authorization, but only a successful Bankr response arms automatic recovery. If that response was lost, check both the purchase log and the original debit/refund before any manual reconciliation.

**Existing orders and direct Bankr checkouts:** Find the exact `ContextKit purchase buy_...` marker in the hosted Buy request log, with settled status. Reconcile *that request's* Base transaction via `POST /api/admin/skills/purchases/<purchaseId>/settle` with an admin bearer token and `{"txHash":"0x..."}`. Do not substitute a similar transfer based on time or amount. A 200 confirms the seller ledger only; this endpoint never sends funds or charges the buyer. Keep unmatched/failed payments pending; do not silently grant, refund, or ask the buyer to pay again.

**Seller claims:** A confirmed $0.99 Buy contributes $0.80 to seller earnings, not API credits. The seller can claim that $0.80 without waiting for another sale. Manual approval is the default. Operators can enable [automatic seller claims](seller-claims.md) from the pinned Bankr Buy treasury on Base. This is separate from verifying an incoming purchase or charging the buyer.

Standard public review is included in compile and starts on eligible push. Keep it disabled until the separate worker and operator spending cap have been staged per [Public Skill Review](skill-review.md).
