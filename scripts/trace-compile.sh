#!/usr/bin/env bash
# Run from the Compose checkout, before replacing the container whose logs we need.
set -euo pipefail
id=${1:-}
if [[ $# -ne 1 || ! $id =~ ^req_[a-f0-9]{24}$ ]]; then
  echo 'Usage: bash scripts/trace-compile.sh req_<24 lowercase hex digits>' >&2
  exit 2
fi

rows=$(docker compose exec -T postgres psql -XqAt -U contextkit -d contextkit -v ON_ERROR_STOP=1 -v rid="$id" <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';
SET LOCAL TIME ZONE 'UTC';
WITH callback AS (
  SELECT value->>'paymentId' AS outer_id, value->>'requestId' AS inner_id, (value->>'receivedAt')::timestamptz AS utc
  FROM kv_store WHERE key = 'payment:' || :'rid' OR (key LIKE 'payment:%' AND value->>'requestId' = :'rid')
), ids(id) AS (
  SELECT :'rid'::text UNION SELECT outer_id FROM callback UNION SELECT inner_id FROM callback
)
SELECT 'callback', utc, CASE WHEN outer_id ~ '^req_[a-f0-9]{24}$' THEN outer_id END,
       CASE WHEN inner_id ~ '^req_[a-f0-9]{24}$' THEN inner_id END, '' FROM callback
UNION ALL
SELECT 'credit', (value->>'createdAt')::timestamptz, value->>'type', (value->>'amountUsd')::numeric::text,
       CASE WHEN value->>'note' LIKE 'Bankr x402 forwarding failed%' THEN 'forward_failed'
            ELSE substring(value->>'note' from '^Bankr x402 returned HTTP ([0-9]{3})[.]$') END
FROM kv_store WHERE key LIKE 'credit-event:%' AND value->>'requestId' IN (SELECT id FROM ids)
  AND value->>'type' IN ('debit', 'refund') ORDER BY 2;
COMMIT;
SQL
)
printf 'request=%s\n%s\n' "$id" "${rows:-NO_LEDGER_OR_CALLBACK_MATCH}"
ids=$(printf '%s\n%s\n' "$id" "$rows" | grep -Eo 'req_[0-9a-f]{24}' | sort -u)
has_rows=no
[[ -z $rows ]] || has_rows=yes

docker compose logs --no-color --no-log-prefix --since 168h app |
  docker compose exec -T app node -e '
const ids = new Set(process.argv[1].split("\n"));
const reasons = new Set(["invalid_gateway_json","missing_model_content","truncated_model_output","invalid_model_json","invalid_output_shape","model_refused","primary_model_deadline","inference_deadline","gateway_error","transport_error"]);
const models = new Set(["claude-sonnet-4.6","gemini-3.8-flash"]);
const input = require("node:readline").createInterface({input: process.stdin});
let matched = false;
input.on("line", line => {
  let e;
  try { e = JSON.parse(line); } catch { return; }
  if (!e || ![e.requestId, e.transportRequestId, e.upstreamRequestId].some(id => ids.has(id))) return;
  const safe = {};
  for (const k of ["requestId","transportRequestId","upstreamRequestId"])
    if (typeof e[k] === "string" && /^req_[a-f0-9]{24}$/.test(e[k])) safe[k] = e[k];
  for (const k of ["attempt","maxTokens","status","upstreamStatus","elapsedMs"])
    if (Number.isSafeInteger(e[k])) safe[k] = e[k];
  if (typeof e.time === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(e.time)) safe.utc = e.time;
  if (models.has(e.model)) safe.model = e.model;
  if (reasons.has(e.reason)) safe.reason = e.reason;
  const gateway = typeof e.error === "string" && /^Bankr LLM Gateway failed with ([1-5]\d\d)$/.exec(e.error);
  if (gateway) safe.upstreamStatus = Number(gateway[1]);
  if (e.error === "fetch failed") safe.reason = "transport_error";
  if (typeof e.error === "string" && /^failed query:/i.test(e.error)) safe.reason = "database_error";
  matched = true;
  console.log(JSON.stringify(safe));
});
input.on("close", () => {
  if (!matched) {
    console.log("NO_MATCHING_LOG");
    if (process.argv[2] === "no") { console.error("TRACE_NOT_FOUND"); process.exitCode = 3; }
  }
});' "$ids" "$has_rows"
