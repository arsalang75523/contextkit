#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077

stop() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
wallet=$(printf '%s' "${1:-}" | tr 'A-F' 'a-f')
mode=${2:-check}
claims=${3:-keep-claims}
[[ $# -le 3 && $wallet =~ ^0x[a-f0-9]{40}$ && $wallet != 0x0000000000000000000000000000000000000000 &&
  ( $mode == check || $mode == apply ) && ( $claims == keep-claims || $claims == manual-claims ) ]] ||
  stop "usage: switch-settlement-wallet WALLET [check|apply] [keep-claims|manual-claims]"

cd "$HOME/contextkit"
exec 9>/run/lock/contextkit-acp-deploy.lock
flock -n 9 || stop "another ContextKit deployment is running"
running() {
  docker ps -q --no-trunc --filter label=com.docker.compose.project=contextkit \
    --filter "label=com.docker.compose.service=$1"
}
old=$(running app)
pg=$(running postgres)
[[ -n $old && $old != *$'\n'* && -n $pg && $pg != *$'\n'* ]] ||
  stop "expected exactly one app and one postgres container"
image=$(docker inspect -f '{{.Config.Image}}' "$old")
image_id=$(docker inspect -f '{{.Image}}' "$old")
[[ $(docker image inspect -f '{{.Id}}' "$image") == "$image_id" ]] || stop "running image tag has moved"
files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$old")
[[ -n $files ]] || stop "running Compose configuration not found"
IFS=, read -ra configs <<< "$files"
dc=(docker compose -p contextkit --project-directory "$PWD")
for file in "${configs[@]}"; do
  [[ $file = /* && -r $file ]] || stop "a running Compose configuration is unreadable"
  dc+=(-f "$file")
done

ready() { curl -fsS --retry 12 --retry-all-errors --retry-delay 2 --max-time 5 http://127.0.0.1:3000/api/ready >/dev/null; }
ready || stop "current app is not ready"
assert_no_conflicting_claims() {
  local blocked
  blocked=$(docker exec -i "$pg" psql -X -qAt -U contextkit -d contextkit \
    -v ON_ERROR_STOP=1 -v "new_wallet=$wallet" <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT count(*)
FROM kv_store
WHERE key LIKE 'seller-payout-admin:%'
  AND (expires_at IS NULL OR expires_at > now())
  AND value->>'status' IN ('requested', 'approved')
  AND value->'nativeSettlement' IS NOT NULL
  AND lower(coalesce(value#>>'{nativeSettlement,sender}', '')) <> :'new_wallet';
COMMIT;
SQL
  ) || stop "could not check existing claim reservations"
  [[ $blocked == 0 ]] || stop "an open native claim is pinned to another treasury"
}
assert_no_conflicting_claims

dir=$(mktemp -d "$HOME/contextkit-wallet.XXXXXX")
overlay="$dir/wallet.yml"
keys=(X402_PAY_TO CREDIT_ROBINHOOD_PAY_TO CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM)
{
  printf 'services:\n  app:\n    environment:\n'
  for key in "${keys[@]}"; do printf '      %s: "%s"\n' "$key" "$wallet"; done
  if [[ $claims == manual-claims ]]; then
    printf '      CONTEXTKIT_NATIVE_PAYOUTS_ENABLED: "true"\n'
  fi
} > "$overlay"

verify_env() {
  local phase=$1
  shift
  docker inspect -f '{{json .Config.Env}}' "$old" |
    "$@" run --rm --no-deps --pull never -T --entrypoint node app -e '
      function stop(message) { console.error("STOP: " + message); process.exit(1); }
      const [phase, target, claims, ...walletKeys] = process.argv.slice(1);
      const flag = "CONTEXTKIT_NATIVE_PAYOUTS_ENABLED";
      let current;
      try {
        current = Object.fromEntries(JSON.parse(require("node:fs").readFileSync(0, "utf8"))
          .map(x => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]));
      } catch { stop("could not compare the running configuration"); }
      if (current.CONTEXTKIT_PAYMENT_PROVIDER !== "native") stop("expected native production checkout");
      if (current.CONTEXTKIT_ACP_REQUIRED === "true") stop("global ACP routing is on");
      if (current.CONTEXTKIT_CREDIT_TOPUPS_PAUSED === "true") stop("credit top-ups are paused");
      if ((current.CONTEXTKIT_NATIVE_TOPUPS_ENABLED === "true" || current.CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED === "true") &&
          current.CONTEXTKIT_NATIVE_BASE_RECEIVER?.trim().toLowerCase() === target) stop("new wallet collides with a separate x402 receiver");
      if (current[flag] === "true" && walletKeys.slice(2).some(k => current[k]?.trim().toLowerCase() !== target)) {
        stop("pause new claims before replacing the treasury");
      }
      const expected = { ...current };
      if (phase === "candidate") {
        for (const k of walletKeys) expected[k] = target;
        if (claims === "manual-claims") expected[flag] = "true";
      }
      const skip = new Set(["HOSTNAME", "TERM", "HOME", "PATH", "NODE_VERSION", "YARN_VERSION"]);
      const differences = [...new Set([...Object.keys(expected), ...Object.keys(process.env)])]
        .filter(k => !skip.has(k) && (expected[k] ?? "") !== (process.env[k] ?? ""));
      if (differences.length) stop("unexpected environment changes: " + differences.join(", "));
      console.log("ENV_OK | " + phase + " | CLAIMS_ENABLED=" + (expected[flag] === "true"));
    ' "$phase" "$wallet" "$claims" "${keys[@]}"
}
verify_env rollback "${dc[@]}"
verify_env candidate "${dc[@]}" -f "$overlay"
if [[ $mode == check ]]; then
  printf 'WALLET_CHECK_OK | %s | %s | not applied\n' "$wallet" "$claims"
  exit 0
fi

assert_no_conflicting_claims
[[ $(running app) == "$old" ]] || stop "app changed during preflight"
verify_live() {
  local app
  app=$(running app)
  [[ -n $app && $app != *$'\n'* && $(docker inspect -f '{{.Image}}' "$app") == "$image_id" ]] || return 1
  docker exec "$app" node -e '
    const [target, claims, ...keys] = process.argv.slice(1), env = process.env;
    if (keys.some(k => env[k] !== target) ||
        (claims === "manual-claims" && env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED !== "true") ||
        env.CONTEXTKIT_ACP_REQUIRED === "true") process.exit(1);
    console.log("CLAIMS_ENABLED=" + (env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED === "true"));
  ' "$wallet" "$claims" "${keys[@]}"
}

if ! "${dc[@]}" -f "$overlay" up -d --no-deps --no-build --pull never app ||
   ! ready || ! verify_live; then
  if "${dc[@]}" up -d --no-deps --no-build --pull never app && ready; then
    stop "wallet switch failed; restored previous Compose configuration"
  fi
  stop "wallet switch and automatic rollback failed; inspect the app before accepting new deposits"
fi
printf 'WALLET_SWITCH_OK | %s | %s\n' "$wallet" "$overlay"
