# Public Skill Review

Standard public review is included in the **$0.29 private compile**. Where enabled, an eligible push starts review of the final immutable bundle. The normal push and publish writes still cost $0.01 each ($0.31 for a successful single pass). Review does not reserve or debit builder credits. The worker has a $0.25 combined processing cap; an oversized or failed review cannot approve publication.

## Agent flow

Use an authenticated live ContextKit API key with `context:write`:

1. `POST /api/skills/validate` with the full draft bundle. This is free on the ContextKit API and does not store files.
2. Push the valid bundle. Read the included `review` result. A stored push is not approval; see `report.findings` on rejection or `reason` when blocked.
3. For account-owned drafts, retry a transient worker failure or review a previously pushed bundle for free via `POST /api/skills/review` with `{"skillId":"exp_...","expectedDigest":"sha256:..."}`. The legacy quote endpoint remains available but is not required.
4. If a review is running or the connection drops, call `POST /api/skills/review/status` with `{"digest":"sha256:..."}`. This is free, even if a different bundle is now attached to the draft.
5. After `publishApproved: true`, call `POST /api/skills/publish` with `{"skillId":"exp_...","priceUsd":0.99,"userApproved":true}`. Do not replace reviewed content in that request.

Completed reports (including rejections) are reused for the same owner, digest and policy. A passing review is not consent to publish. Already-public bundles remain readable. This rollout does not replace a published bundle in place and does not change the seller split. Expired paid reservations from older releases retain their original refund behavior.

## Operator setup

Keep `CONTEXTKIT_SKILL_REVIEW_REQUIRED=false` until the worker, spending cap, and included review have been smoke tested in staging. Configure:

- `DATABASE_URL`: normal ContextKit PostgreSQL database with the existing KV schema. Cloudflare KV and the local JSON fallback do not support transactional credit reservations.
- `CONTEXTKIT_SKILL_REVIEW_WORKER_URL`: HTTPS URL of a private, independently deployed review service. That worker and its execution sandbox are not bundled with the ContextKit web process.
- `CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN`: a unique bearer credential of at least 32 characters. Keep it server-side.
- `CONTEXTKIT_SKILL_REVIEW_REQUIRED=true`: enables included review on push and requires approval of the exact digest on publish.

The API never executes uploaded code. The worker must isolate untrusted repositories from secrets, app storage and production networks. Use resource limits, a restricted test policy, and a wall-clock timeout. Do not send secrets or raw runner logs as findings. Enforce the total model and runner budgets before work on every attempt; a cost field reported after the run is not a spending limit. Use a dedicated inference provider credential and an independent global spending cap.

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
