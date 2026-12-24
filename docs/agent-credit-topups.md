# Agent credit top-ups

Native funding is an opt-in staging preview. A live account-owned key with `credits:fund` creates a free $5 or $10 invoice at `POST /api/auth/credits/native-top-ups`, selecting Base USDC or Robinhood USDG. Reuse the idempotency key when retrying invoice creation.

Read the invoice-specific x402 quote before signing. The wallet, chain, asset, amount, receiver and nonce must match. Send the proof once to ContextKit's invoice-specific payment URL. Keep ContextKit credentials between the agent and ContextKit. Do not log signatures or invoice tokens.

Poll the authenticated invoice status. Pending means do not pay again. Only an exact canonical safe receipt grants credits, at most once. MCP, API and the dashboard share the same ledger. See the [native x402 agent contract](../public/native-x402.md) and [cutover runbook](virtuals-dual-chain-migration.md).

The historical POST route now returns 410. The authenticated historical GET route still reports status; unused historical invoices expire and already pending Base payments can reconcile. No provider keys or payment commands are needed for historical recovery.
