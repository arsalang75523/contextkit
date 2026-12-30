# Seller claims

A seller claim is an outgoing transfer, distinct from the initial marketplace purchase. A confirmed $0.99 sale contributes $0.80 to seller earnings. Unconfirmed sales do not fund new native claims. Account credit balances are not seller earnings.

## Native manual claims

Use PostgreSQL. Native payouts are separately opt-in with `CONTEXTKIT_NATIVE_PAYOUTS_ENABLED`. Configure public treasury addresses and the matching chain RPCs for Base USDC and/or Robinhood USDG. Use the admin preflight to check configured networks, not to assert treasury funding. Do not store wallet signing keys in the app.

The seller signs a wallet ownership challenge, then confirms the chosen network, recipient, amount and claim ID. The ledger reserves the amount across both chains. The operator approves the claim and records the starting block. Only then should an authorized operator make the exact transfer once from the configured treasury. Record the attributed hash using the admin `mark-paid` action. ContextKit checks the pinned asset, sender, recipient, exact amount and canonical safe receipt before marking paid. The app never broadcasts a payout.

## Existing reservations

- **Queued and never dispatched:** remains reserved until an operator verifies it was never sent and rejects the old claim. The worker does not resume dispatch.
- **Sending or review:** an uncertain submission stays reserved. Do not send a replacement or reject it based on a timeout.
- **Confirming:** the worker checks the existing Base receipt against the original treasury and recipient. It releases the reservation only for a verified revert of the originally attributed hash. Use `POST /api/admin/payouts/<payoutId>` with `{"action":"mark-paid","txHash":"0x..."}` for an attributed successful transfer that needs reconciliation.

Keep the original records and [historical purchase reconciliation](pricing-rollout.md) available.
