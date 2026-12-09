# Seller claims on Base

A Bankr Buy settlement is **incoming** revenue. Claim is a separate **outgoing** native USDC transfer, initiated by the seller, to their signature-verified wallet. Once a $0.99 purchase is confirmed in the seller ledger, its $0.80 share is claimable without waiting for another sale. There is no business minimum; USDC amounts must be positive multiples of 0.000001. Automatic mode only makes confirmed Bankr proceeds available, less existing ledger payouts and reservations. Historical counters, pending purchases and promotional account credits cannot fund an automatic claim.

## Enable on a persistent Node host

1. Deploy the application with PostgreSQL. All app replicas must use the same database, feature flag and wallet settings. No migration or Bankr x402 redeploy is needed. A static export or an on-demand serverless process is not a payout worker.
2. Obtain a dedicated, server-only [Bankr Wallet API key](https://docs.bankr.bot/wallet-api/transfer/) for the existing Buy treasury, **0xdace98cd605dd56b2edc66f0f4df3687f64fd824**. Enable Wallet API writes. Apply spending limits and permitted recipients in Bankr where appropriate. Keep USDC and some ETH for Base gas there. Do not export a private key, repurpose the x402 payer key, or change the deposit address.
3. Configure the following in the server secret store or protected Compose environment. Never print the API key. Start with small limits:

   ```dotenv
   CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS=0xdace98cd605dd56b2edc66f0f4df3687f64fd824
   CONTEXTKIT_BANKR_PAYOUT_API_KEY=<server-only-wallet-api-key>
   CONTEXTKIT_AUTO_PAYOUTS_ENABLED=false
   CONTEXTKIT_PAYOUT_MAX_USDC=10
   CONTEXTKIT_PAYOUT_DAILY_USDC=50
   ```

4. Recreate the app container after deploying the new image. Run this read-only check on the server; no key is printed and no transfer is submitted:

   ```bash
   docker compose exec -T app node -e 'fetch("http://127.0.0.1:3000/api/admin/payouts/preflight",{headers:{Authorization:"Bearer "+process.env.CONTEXTKIT_ADMIN_TOKEN}}).then(async r=>console.log(r.status,await r.json()))'
   ```

5. After `ready: true`, set `CONTEXTKIT_AUTO_PAYOUTS_ENABLED=true`, recreate the app, and repeat the check for `enabled: true`. The worker checks [the key's EVM address](https://docs.bankr.bot/wallet-api/wallet-info/), Base chain ID and funding again before each dispatch. This read-only check cannot prove the key has write permission or guarantee the gas fee. There is no fallback wallet. Only newly confirmed automatic claims are dispatched; existing manual requests are **never** swept.

## Operations and reconciliation

The treasury still pays network gas per transfer, even for one micro-USDC. Keep per-seller cooldowns and wallet spending limits in place.

- **Queued:** reserved, no transfer authorized yet. Incorrect wallet credentials or inadequate treasury funds keep the claim queued. The global UTC daily dispatch limit includes uncertain submissions and reverts. Claims over the per-claim cap are rejected at entry; when the daily limit is reached, queued claims wait for the next UTC day.
- **Sending:** a durable one-shot fence commits before the Bankr transfer POST. Do not manually send. If the process crashes here, the claim goes to review after two minutes; the worker never repeats the POST.
- **Confirming:** the worker polls the returned hash, checking a canonical Base block at or below the RPC's `safe` head, the exact USDC amount, treasury sender and verified destination. Only then is it marked paid. A confirmed revert on the Bankr-returned hash releases the reservation. Missing or contradictory proof never releases it.
- **Review:** check Bankr's outgoing transfer history for this claim, not the incoming Buy transaction. If a matching transfer was sent, reconcile its attributed hash via the authenticated `POST /api/admin/payouts/<payoutId>` with `{"action":"mark-paid","txHash":"0x..."}`. This verifies on-chain proof and single use; it does not send money. If the outcome is unknown or there is no attributable hash, keep the claim reserved and investigate with Bankr. Do not send a replacement or reject the reservation on a timeout.
- **Pause:** set `CONTEXTKIT_AUTO_PAYOUTS_ENABLED=false` and recreate **all** app replicas. No new automatic dispatch is started; a request already sent to Bankr cannot be cancelled by flipping the flag. New requests use manual review. Re-enable to resume queued transfers and receipt checks. Legacy Buy receipts without a verified settlement still need the [purchase reconciliation step](pricing-rollout.md).
