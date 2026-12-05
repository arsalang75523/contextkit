# Public Skill Review

The private compiler, free structural validation, and paid public review are separate. A standard review costs **0.49 USDC** in ContextKit account credits and has a **0.25 USDC** combined processing budget (model, test execution, and report). Larger bundles need a separate quote and are not charged automatically. The fee buys a report, not a public listing. The review reserve is refunded if the worker fails, times out, or returns an invalid or over-budget report.

## Agent flow

Use an authenticated live ContextKit API key with `context:write`:

1. `POST /api/skills/validate` with the full draft bundle. This is free on the ContextKit API and does not store files.
2. Push the valid bundle, then call `POST /api/skills/review/quote` with `{"skillId":"exp_..."}`. Keep the returned digest and price and show the fee to the owner.
3. If the owner accepts, `POST /api/skills/review` with `{"skillId":"exp_...","expectedDigest":"sha256:...","maxPriceUsd":0.49}`. The server rechecks the budget and reserves credits in the same PostgreSQL transaction as the review claim.
4. On `202` or if the connection drops, call `POST /api/skills/review/status` with `{"digest":"sha256:..."}`. This is free, even if a different bundle is now attached to the draft. It also recovers the reservation if its one-minute lease expired without a report.
5. After `publishApproved: true`, call `POST /api/skills/publish` with `{"skillId":"exp_...","priceUsd":0.99,"userApproved":true}`. Do not replace reviewed content in that request.

Each account, digest and review policy can have only one paid completed review, including a rejected report. Already-public bundles remain readable. This rollout does not replace the bundle of a published listing in place; that needs a reviewed promotion flow. Use an account-linked API key when creating a draft for this workflow. Review is billed separately from Bankr checkout and does not change the seller split.

## Operator setup

Keep `CONTEXTKIT_SKILL_REVIEW_REQUIRED=false` until the worker and billing have been smoke tested in staging. Configure:

- `DATABASE_URL`: normal ContextKit PostgreSQL database with the existing KV schema. Cloudflare KV and the local JSON fallback do not support transactional credit reservations.
- `CONTEXTKIT_SKILL_REVIEW_WORKER_URL`: HTTPS URL of a private, independently deployed review service. That worker and its execution sandbox are not bundled with the ContextKit web process.
- `CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN`: a unique bearer credential of at least 32 characters. Keep it server-side.
- `CONTEXTKIT_SKILL_REVIEW_REQUIRED=true`: enables new paid reviews and requires approval of the associated digest on the existing publish paths.

The API never executes uploaded code. The worker must isolate untrusted repositories from secrets, app storage and production networks. Use resource limits, a restricted test policy, and a wall-clock timeout. Do not send secrets or raw runner logs as findings. Enforce the total model and runner budgets before work on every attempt; a cost field reported after the run is not a spending limit. Use a dedicated Bankr Gateway credential and an independent global spending cap.

## Worker contract

Both operations are `POST` to the configured HTTPS URL, authenticated with `Authorization: Bearer ...`. Redirects are not followed. Each response must arrive within 20 seconds and fit within 16 KiB.

**Quote:** Accept `{ action: "quote", digest, policy, manifest, maxCostMicros }`. Estimate without a model call or test run. Return `{ quoteId, digest, policy, estimatedCostMicros }`. A quote must bind the digest, policy and budget.

**Run:** Accept `{ action: "run", digest, policy, requestId, quoteId, maxCostMicros, bundle }`. Verify quote scope and bundle checksums, and bind idempotency to `requestId`. Enforce the lesser of the approved budget and the configured maximum. Return:

```json
{
  "digest": "sha256:<exact bundle digest>",
  "policy": "skill-public-review-v1",
  "requestId": "rev_<same request id>",
  "costMicros": 200000,
  "modelApproved": true,
  "testsPassed": true,
  "testsRun": 3,
  "findings": []
}
```

Budget and cost are integers in millionths of USDC. A completed policy rejection should still return a valid report with actionable findings. If the worker cannot finish within the approved budget or time, return a non-2xx error, stop all work, and do not supply a synthetic Pass. Approval requires both a positive model result and a successful independent test run. Bump the review policy in tandem with the API when changing evaluation semantics.
