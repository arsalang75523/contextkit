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

Account-credit checkout attempts to confirm the transaction from the successful Bankr payment response. For direct Bankr purchases, or if the receipt was not available at response time, reconcile the settled Bankr log via `POST /api/admin/skills/purchases/<purchaseId>/settle` with an admin bearer token and `{"txHash":"0x..."}`. Use the transaction for that exact Bankr log, not another same-price transfer. The app verifies the Base USDC receipt and atomically claims it once. Keep unmatched/failed payments pending for investigation; do not ask the buyer to pay again. Confirmed sales make the `$0.80` seller share available. Historical sales are unchanged.

The independent `$0.49` review is a ContextKit-credit operation. Keep it disabled until the separate worker has been staged per [Public Skill Review](skill-review.md).
