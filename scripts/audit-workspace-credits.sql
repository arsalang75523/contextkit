\set ON_ERROR_STOP on
\if :{?main_owner}
\else
  \echo 'Pass -v main_owner=<main workspace owner ID>.'
  \quit 2
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
WITH main AS (
  SELECT value FROM kv_store
  WHERE key = 'account:' || :'main_owner' AND value->>'id' = :'main_owner'
    AND value->>'identity' IS NULL AND NULLIF(value->>'emailVerifiedAt','') IS NOT NULL
    AND (expires_at IS NULL OR expires_at > now())
), linked AS (
  SELECT g.value->>'id' AS id FROM main m
  JOIN kv_store b ON b.key = 'workspace-google-subject:' || (m.value->>'id')
    AND b.value->'original' = 'true'::jsonb
  JOIN kv_store g ON g.key = 'account:' || (b.value->>'subjectId')
    AND g.value->>'id' = b.value->>'subjectId' AND g.value #>> '{identity,provider}' = 'google'
    AND NULLIF(g.value #>> '{identity,subject}','') IS NOT NULL
    AND g.value->>'id' = 'acct_' || encode(sha256(convert_to('social-v1:google:' || (g.value #>> '{identity,subject}'), 'UTF8')), 'hex')
    AND NULLIF(g.value->>'emailVerifiedAt','') IS NOT NULL AND g.value->>'email' = m.value->>'email'
  JOIN kv_store f ON f.key = 'google-workspace-owner:' || (g.value->>'id') AND f.value = m.value->'id'
  JOIN kv_store i ON i.key = 'account-email:' || (m.value->>'email') AND i.value = m.value->'id'
  WHERE g.value->>'id' <> m.value->>'id' AND NOT EXISTS (
    SELECT 1 FROM unnest(ARRAY[b.expires_at,g.expires_at,f.expires_at,i.expires_at]) expiry WHERE expiry <= now()
  )
), owners(workspace,id) AS (
  VALUES ('Main email', (SELECT value->>'id' FROM main)), ('Original Google', (SELECT id FROM linked))
), ledger AS (
  SELECT o.workspace, o.id,
    CASE WHEN o.id IS NULL THEN NULL WHEN b.key IS NULL THEN 0
         WHEN jsonb_typeof(b.value) = 'number' THEN (b.value #>> '{}')::numeric END AS available,
    CASE WHEN o.id IS NOT NULL THEN coalesce(sum((e.value->>'amountUsd')::numeric) FILTER (WHERE e.value->>'type' = 'grant'), 0) END AS added,
    CASE WHEN o.id IS NOT NULL THEN -coalesce(sum((e.value->>'amountUsd')::numeric) FILTER (WHERE e.value->>'type' = 'debit'), 0) END AS spent,
    CASE WHEN o.id IS NOT NULL THEN coalesce(sum((e.value->>'amountUsd')::numeric) FILTER (WHERE e.value->>'type' = 'refund'), 0) END AS refunded
  FROM owners o LEFT JOIN kv_store b ON b.key = 'credit-balance:' || o.id AND (b.expires_at IS NULL OR b.expires_at > now())
  LEFT JOIN kv_store e ON starts_with(e.key,'credit-event:') AND e.value->>'ownerId' = o.id AND (e.expires_at IS NULL OR e.expires_at > now())
  GROUP BY o.workspace,o.id,b.key,b.value
)
SELECT workspace, available, added, spent, refunded,
       CASE WHEN id IS NULL THEN 'NOT_FOUND_OR_NOT_LINKED'
            WHEN available = added - spent + refunded THEN 'MATCH'
            ELSE 'REVIEW' END AS ledger_check
FROM ledger ORDER BY workspace;
ROLLBACK;
