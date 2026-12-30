#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077

stop() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
mode=pair
case ${1:-} in
  --recover)
    mode=recover
    shift
    [[ $# -eq 3 ]] || stop "usage: pair --recover RELEASE PROVIDER BUYER"
    ;;
  --replace-buyer)
    mode=replace
    shift
    [[ $# -eq 4 ]] || stop "usage: pair --replace-buyer RELEASE PROVIDER CURRENT_BUYER NEW_BUYER"
    ;;
  *) [[ $# -eq 4 ]] || stop "usage: pair RELEASE PROVIDER BUYER PAIRING_PUBLIC_KEY_BASE64" ;;
esac
release=$1
provider=$(printf '%s' "$2" | tr 'A-F' 'a-f')
buyer=$(printf '%s' "$3" | tr 'A-F' 'a-f')
[[ $release =~ ^[a-f0-9]{40}$ ]] || stop "use a full release commit"
[[ $provider =~ ^0x[a-f0-9]{40}$ && $buyer =~ ^0x[a-f0-9]{40}$ && $provider != "$buyer" ]] ||
  stop "expected different provider and buyer wallets"
[[ $provider != 0x0000000000000000000000000000000000000000 && $buyer != 0x0000000000000000000000000000000000000000 ]] ||
  stop "wallets must be nonzero"
cd "$HOME/contextkit"
exec 9>/run/lock/contextkit-acp-deploy.lock
flock -n 9 || stop "another ACP operation is running"

old=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=contextkit --filter label=com.docker.compose.service=app)
[[ -n $old && $old != *$'\n'* ]] || stop "expected exactly one running ContextKit app"
image=$(docker inspect -f '{{.Config.Image}}' "$old")
[[ $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$release" ]] ||
  stop "the deployed app is not the specified release"
files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$old")
[[ -n $files ]] || stop "cannot locate the running app's Compose configuration"
IFS=, read -ra configs <<< "$files"
dc=(docker compose -p contextkit --project-directory "$PWD")
for file in "${configs[@]}"; do
  [[ $file = /* && -r $file ]] || stop "cannot read the running Compose configuration"
  dc+=(-f "$file")
done
ready() { curl -fsS --retry 12 --retry-all-errors --retry-delay 2 --max-time 5 http://127.0.0.1:3000/api/ready >/dev/null; }
ready || stop "the current app is not ready"

bridge_ready() {
  [[ -n $1 ]] || return 1
  docker exec "$1" node -e '
    (async () => {
      if (process.env.CONTEXTKIT_ACP_REQUIRED !== "false" || process.env.CONTEXTKIT_ACP_MAINNET_ENABLED !== "true") throw Error();
      const res = await fetch("http://127.0.0.1:3000/api/virtuals-acp/worker", {
        headers: { Authorization: "Bearer " + process.env.CONTEXTKIT_ACP_WORKER_TOKEN },
        signal: AbortSignal.timeout(5000), redirect: "error"
      });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (data.scope !== "one-live-canary-order" || data.provider !== process.argv[1] || data.buyer !== process.argv[2] ||
          data.expectedOfferings?.length !== 5 || data.pendingJobs?.length !== 0) throw Error();
    })().catch(() => { console.error("ACP worker bridge not ready"); process.exitCode = 1; });
  ' "$provider" "$2" </dev/null
}

apply_override() {
  local target=$1 current
  current=$("${dc[@]}" ps -q app </dev/null)
  [[ -n $current && $(docker inspect -f '{{.Id}}' "$current") == "$old" ]] || stop "app changed during validation"
  if ! "${next[@]}" up -d --no-deps --no-build --pull never app </dev/null || ! ready ||
     ! bridge_ready "$("${next[@]}" ps -q app </dev/null)" "$target"; then
    if "${dc[@]}" up -d --no-deps --no-build --pull never app </dev/null && ready; then
      stop "canary change failed; restored the previous app configuration"
    fi
    stop "canary change and automatic rollback failed; inspect the running app"
  fi
}

print_pairing_box() {
  [[ -f "$dir/worker.box" && ! -L "$dir/worker.box" && $(wc -c < "$dir/worker.box") -eq 384 ]] ||
    stop "encrypted worker package not found"
  printf 'CANARY_BRIDGE_OK | GLOBAL_ACP_OFF | %s/canary.yml\n' "$dir"
  printf 'ACP_PAIRING_BOX='
  base64 < "$dir/worker.box" | tr -d '\n'
  printf '\n'
}

if [[ $mode == recover ]]; then
  dir=
  for file in "${configs[@]}"; do
    case "$file" in
      "$HOME"/contextkit-acp-pair.??????/canary.yml)
        [[ -z $dir ]] || stop "multiple canary overrides on the running container"
        dir=${file%/canary.yml}
        ;;
    esac
  done
  [[ -n $dir ]] || stop "the running app does not use a pairing configuration"
  bridge_ready "$old" "$buyer" || stop "the existing canary did not pass the read-only check"
  print_pairing_box
  exit 0
fi

if [[ $mode == replace ]]; then
  new=$(printf '%s' "$4" | tr 'A-F' 'a-f')
  [[ $new =~ ^0x[a-f0-9]{40}$ && $new != 0x0000000000000000000000000000000000000000 &&
     $new != "$provider" && $new != "$buyer" ]] || stop "expected a different nonzero buyer wallet"
  bridge_ready "$old" "$buyer" || stop "the existing canary is not idle or has a different buyer"
  dir=$(mktemp -d "$HOME/contextkit-acp-buyer.XXXXXX")
  printf 'services:\n  app:\n    environment:\n      CONTEXTKIT_ACP_MAINNET_BUYER: "%s"\n' "$new" > "$dir/buyer.yml"
  next=("${dc[@]}" -f "$dir/buyer.yml")
  docker inspect -f '{{json .Config.Env}}' "$old" |
    "${next[@]}" run --rm --no-deps --pull never -T --entrypoint node app -e '
      const before = Object.fromEntries(JSON.parse(require("node:fs").readFileSync(0, "utf8"))
        .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
      const env = process.env;
      const allowed = new Set(["HOSTNAME", "TERM", "HOME", "PATH", "CONTEXTKIT_ACP_MAINNET_BUYER"]);
      const changed = [...new Set([...Object.keys(before), ...Object.keys(env)])]
        .filter(key => !allowed.has(key) && (before[key] ?? "") !== (env[key] ?? ""));
      if (changed.length || before.CONTEXTKIT_ACP_MAINNET_BUYER !== process.argv[1] ||
          env.CONTEXTKIT_ACP_MAINNET_BUYER !== process.argv[2] || env.CONTEXTKIT_ACP_REQUIRED !== "false" ||
          env.CONTEXTKIT_ACP_MAINNET_ENABLED !== "true" || env.CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS ||
          !/^[0-9a-f]{64}$/.test(env.CONTEXTKIT_ACP_WORKER_TOKEN ?? "")) {
        console.error("STOP: unexpected buyer or unrelated environment changed", changed.join(", "));
        process.exit(1);
      }
    ' "$buyer" "$new"
  bridge_ready "$old" "$buyer" || stop "the canary changed or received a job during validation"
  apply_override "$new"
  printf 'ACP_BUYER_UPDATED | GLOBAL_ACP_OFF | %s | %s/buyer.yml\n' "$new" "$dir"
  exit 0
fi

[[ $4 =~ ^[a-zA-Z0-9+/]+={0,2}$ && ${#4} -le 800 ]] || stop "invalid pairing public key"
dir=$(mktemp -d "$HOME/contextkit-acp-pair.XXXXXX")
printf '%s' "$4" | base64 -d | openssl pkey -pubin -inform DER -out "$dir/pair.pub" ||
  stop "could not parse the pairing public key"
LC_ALL=C openssl pkey -pubin -in "$dir/pair.pub" -text -noout | grep -Fx 'Public-Key: (3072 bit)' >/dev/null ||
  stop "expected an RSA-3072 pairing key"
token=$(openssl rand -hex 32)
printf '%s' "$token" | openssl pkeyutl -encrypt -pubin -inkey "$dir/pair.pub" \
  -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 -out "$dir/worker.box"

printf 'services:\n  app:\n    environment:\n' > "$dir/canary.yml"
printf '      CONTEXTKIT_ACP_REQUIRED: "false"\n      CONTEXTKIT_ACP_MAINNET_ENABLED: "true"\n' >> "$dir/canary.yml"
printf '      CONTEXTKIT_ACP_MAINNET_PROVIDER: "%s"\n      CONTEXTKIT_ACP_MAINNET_BUYER: "%s"\n' "$provider" "$buyer" >> "$dir/canary.yml"
printf '      CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS: ""\n      CONTEXTKIT_ACP_WORKER_TOKEN: "%s"\n' "$token" >> "$dir/canary.yml"
unset token

next=("${dc[@]}" -f "$dir/canary.yml")
docker inspect -f '{{json .Config.Env}}' "$old" |
  "${next[@]}" run --rm --no-deps --pull never -T --entrypoint node app -e '
    const before = Object.fromEntries(JSON.parse(require("node:fs").readFileSync(0, "utf8"))
      .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
    const env = process.env;
    const permitted = new Set(["HOSTNAME", "TERM", "HOME", "PATH",
      "CONTEXTKIT_ACP_MAINNET_ENABLED", "CONTEXTKIT_ACP_REQUIRED", "CONTEXTKIT_ACP_MAINNET_PROVIDER",
      "CONTEXTKIT_ACP_MAINNET_BUYER", "CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS", "CONTEXTKIT_ACP_WORKER_TOKEN"]);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(env)])]
      .filter(key => !permitted.has(key) && (before[key] ?? "") !== (env[key] ?? ""));
    if (before.CONTEXTKIT_ACP_REQUIRED === "true" || before.CONTEXTKIT_ACP_MAINNET_ENABLED === "true" ||
        changed.length || !env.DATABASE_URL || env.CONTEXTKIT_ACP_REQUIRED !== "false" ||
        env.CONTEXTKIT_ACP_MAINNET_ENABLED !== "true" || env.CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS ||
        env.CONTEXTKIT_ACP_MAINNET_PROVIDER !== process.argv[1] || env.CONTEXTKIT_ACP_MAINNET_BUYER !== process.argv[2] ||
        !/^[0-9a-f]{64}$/.test(env.CONTEXTKIT_ACP_WORKER_TOKEN ?? "")) {
      console.error("STOP: wrong canary settings, already enabled, or unrelated environment changed", changed.join(", "));
      process.exit(1);
    }
  ' "$provider" "$buyer"
apply_override "$buyer"
print_pairing_box
