#!/bin/sh
# One disposable Compose project. Never inherit the production Compose file or its credentials.
set -eu
cd "$(dirname "$0")/.."
umask 077
action=${1:-check}
case "$action" in up|check|down) ;; *) echo "Usage: sh scripts/builder-staging.sh {up|check|down}" >&2; exit 2;; esac
project=contextkit-builder-staging
state=.contextkit/builder-staging
envfile="$state/compose.env"
base=http://127.0.0.1:3100
die() { printf '%s\n' "$*" >&2; exit 1; }

if [ "$action" = up ]; then
  for f in .env .env.*; do
    [ ! -f "$f" ] || [ "$f" = .env.example ] || die "Use a separate clean checkout, not a checkout containing $f."
  done
fi
# Refuse to direct a staging command at a remote Docker context by accident.
case "${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}" in
  unix://*) ;; *) die "Run on the staging host with a local Unix Docker socket.";;
esac
if [ -n "${DOCKER_CONTEXT:-}" ]; then
  case "$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}')" in
    unix://*) ;; *) die "Remote Docker contexts are not supported.";;
  esac
fi
if docker compose version >/dev/null 2>&1; then
  orchestrate() { docker compose "$@"; }
else
  orchestrate() { docker-compose "$@"; }
fi
unset BUILDER_STAGE_DB_PASSWORD BUILDER_STAGE_WEBHOOK_SECRET BUILDER_STAGE_OPERATOR_IDS
compose() { orchestrate -p "$project" -f compose.builders-staging.yml --env-file "$envfile" "$@"; }
if [ ! -f "$envfile" ]; then
  [ "$action" = up ] || die "No staging configuration. Run 'sh scripts/builder-staging.sh up' first."
  mkdir -p "$state"
  tmp=$(mktemp "$state/.init.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  db_password=$(openssl rand -hex 32)
  signing_secret=$(openssl rand -hex 32)
  printf 'BUILDER_STAGE_DB_PASSWORD=%s\nBUILDER_STAGE_WEBHOOK_SECRET=%s\nBUILDER_STAGE_OPERATOR_IDS=\n' \
    "$db_password" "$signing_secret" > "$tmp"
  # Never rotate an existing database's credentials, even if two operators start at once.
  ln "$tmp" "$envfile" 2>/dev/null || [ -f "$envfile" ] || die "Could not initialize the staging configuration."
fi
case "$action" in
  down) compose down; exit 0;;
  up) compose config --quiet; compose up -d --build app;;
esac

curl -fsS --retry 30 --retry-all-errors --retry-delay 2 --retry-max-time 120 --max-time 5 "$base/api/health" >/dev/null
compose exec -T app node - <<'NODE'
const assert = require("node:assert/strict");
const url = "http://127.0.0.1:3000";
const fetchLocal = path => fetch(url+path, { redirect: "error", signal: AbortSignal.timeout(10000) });
(async () => {
  const e = process.env;
  const db = new URL(e.DATABASE_URL);
  assert.ok(db.hostname === "postgres" && db.pathname === "/contextkit_builder_stage", "wrong database");
  assert.ok(e.MOLTBOOK_ENABLED === "false" && e.MOLTBOOK_DRY_RUN === "true" && e.MOLTBOOK_AUTO_PUBLISH === "false", "external activity not disabled");
  assert.ok(e.CONTEXTKIT_CREDIT_TOPUPS_PAUSED === "true" && e.CONTEXTKIT_AUTO_PAYOUTS_ENABLED === "false" && e.CONTEXTKIT_SETTLEMENT_WORKER_ENABLED === "false", "payments not disabled");
  assert.ok(e.LLM_PROVIDER === "templates" && e.LLM_DAILY_BUDGET_USD === "0", "unexpected model policy");
  assert.ok(!["MOLTBOOK_API_KEY","AMBASSADOR_LLM_KEY","BANKR_LLM_KEY","CONTEXTKIT_BANKR_PAYOUT_API_KEY","CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY","CONTEXTKIT_ADMIN_TOKEN","CONTEXTKIT_INTERNAL_TOKEN","X402_PAY_TO"].some(k=>e[k]), "unexpected live credential");
  const endpoint = "/api/ambassador/campaigns/make-your-ai-agent-earn";
  const response = await fetchLocal(endpoint);
  assert.equal(response.status, 200, "campaign is unavailable");
  const campaign = await response.json();
  assert.ok(campaign.state === "draft" && !campaign.starts && !campaign.ends, "campaign is not an unopened draft");
  assert.ok(campaign.rules.days === 5 && campaign.rules.prizes.join(",") === "15,10,5", "unexpected campaign rules");
  assert.equal((await fetchLocal("/api/ambassador/admin/status")).status, 401, "admin must require a session");
  console.log("STAGING_OK: draft | 5 days | 15/10/5 USDC | entries closed | Moltbook and payments off");
})().catch(e => { console.error("Staging check failed:", e.message); process.exitCode = 1; });
NODE
