#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077

stop() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
release=${1:-}
mode=off
buyer=
provider=
[[ $release =~ ^[0-9a-f]{40}$ ]] || stop "a full release commit is required"
if [[ $# -eq 4 && $2 == --enable-robinhood-search-pilot ]]; then
  mode=pilot
  buyer=${3,,}
  provider=${4,,}
  zero=0x0000000000000000000000000000000000000000
  [[ $buyer =~ ^0x[a-f0-9]{40}$ && $provider =~ ^0x[a-f0-9]{40}$ &&
    $buyer != "$provider" && $buyer != "$zero" && $provider != "$zero" ]] ||
    stop "expected distinct buyer and provider wallets"
elif [[ $# -ne 1 ]]; then
  stop "usage: deploy RELEASE [--enable-robinhood-search-pilot BUYER PROVIDER]"
fi
cd "$HOME/contextkit"
git merge-base --is-ancestor "$release" refs/remotes/origin/codex/virtuals-acp-mainnet ||
  stop "release not found on the ACP branch; fetch it first"
if [[ $mode == pilot ]]; then
  git cat-file -e "$release:scripts/run-robinhood-search-pilot.mjs" || stop "release does not include the private Search pilot"
fi

exec 9>/run/lock/contextkit-acp-deploy.lock
flock -n 9 || stop "another ACP deploy is running"
docker info >/dev/null
old=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=contextkit --filter label=com.docker.compose.service=app)
[[ -n $old && $old != *$'\n'* ]] || stop "expected exactly one running ContextKit app"
previous=$(docker inspect -f '{{.Config.Image}}' "$old")
files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$old")
[[ -n $files ]] || stop "cannot locate the running app's Compose configuration"
IFS=, read -ra configs <<< "$files"
dc=(docker compose -p contextkit --project-directory "$PWD")
for file in "${configs[@]}"; do
  [[ $file = /* && -r $file ]] || stop "cannot read a running Compose configuration"
  dc+=(-f "$file")
done
ready() { curl -fsS --retry 15 --retry-all-errors --retry-delay 2 --max-time 5 http://127.0.0.1:3000/api/ready >/dev/null; }
ready || stop "the current app is not ready"

canary_ready() {
  [[ -n $1 ]] || return 1
  docker exec "$1" node -e '
    (async () => {
      const [buyer, provider, stage] = process.argv.slice(1);
      const env = process.env;
      const token = env.CONTEXTKIT_ACP_WORKER_TOKEN;
      if (env.CONTEXTKIT_ACP_REQUIRED !== "false" || env.CONTEXTKIT_ACP_MAINNET_ENABLED !== "true" ||
          env.CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS?.trim() || !/^[a-f0-9]{64}$/.test(token ?? "") ||
          (stage === "after" && env.CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED !== "true")) throw Error();
      const res = await fetch("http://127.0.0.1:3000/api/virtuals-acp/worker", {
        headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) throw Error();
      const bridge = await res.json();
      if (bridge.scope !== "one-live-canary-order" || bridge.buyer !== buyer || bridge.provider !== provider ||
          bridge.buyers?.length !== 1 || bridge.buyers[0] !== buyer || bridge.pendingJobs?.length !== 0 ||
          bridge.expectedOfferings?.length !== 5 ||
          !bridge.expectedOfferings.some(row => row.name === "contextkit_search" && row.priceMicros === 50000 &&
            row.operations?.includes("skill-search"))) throw Error();
    })().catch(() => { console.error("ACP canary scope or readiness check failed"); process.exitCode = 1; });
  ' "$buyer" "$provider" "$2" </dev/null
}

if [[ $mode == pilot ]]; then
  canary_ready "$old" before || stop "expected the idle single-buyer canary with global ACP off"
fi

image="contextkit-app:acp-${release:0:12}"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  df -Pk /var/lib/containerd | awk 'NR==2 && $4>=10485760 {ok=1} END {exit !ok}' ||
    stop "less than 10 GiB free for a new build"
  git archive "$release" | docker build --label "org.opencontainers.image.revision=$release" -t "$image" -
fi
[[ $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$release" ]] ||
  stop "local image does not match the pinned release"

dir=$(mktemp -d "$HOME/contextkit-acp.XXXXXX")
printf 'services:\n  app:\n    image: "%s"\n' "$image" > "$dir/image.yml"
if [[ $mode == pilot ]]; then
  printf '    environment:\n      CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED: "true"\n' >> "$dir/image.yml"
fi
printf 'services:\n  app:\n    image: "%s"\n' "$previous" > "$dir/rollback.yml"

docker inspect -f '{{json .Config.Env}}' "$old" |
  "${dc[@]}" -f "$dir/image.yml" run --rm --no-deps --pull never -T --entrypoint node app -e '
    const mode = process.argv[1], env = process.env;
    const pilotFlag = "CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED";
    const before = Object.fromEntries(JSON.parse(require("node:fs").readFileSync(0, "utf8"))
      .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
    const skip = new Set(["HOSTNAME", "TERM", "HOME", "PATH", "NODE_VERSION", "YARN_VERSION"]);
    if (mode === "pilot") skip.add(pilotFlag);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(env)])]
      .filter(key => !skip.has(key) && (before[key] ?? "") !== (env[key] ?? ""));
    const invalidMode = mode === "pilot"
      ? env.CONTEXTKIT_ACP_REQUIRED !== "false" || env.CONTEXTKIT_ACP_MAINNET_ENABLED !== "true" || env[pilotFlag] !== "true"
      : ["CONTEXTKIT_ACP_REQUIRED", "CONTEXTKIT_ACP_MAINNET_ENABLED", pilotFlag].some(key => env[key] === "true");
    if (changed.length || invalidMode) {
      console.error("STOP: unexpected deployment configuration", changed.join(", "));
      process.exit(1);
    }
    console.log(mode === "pilot" ? "ENV_OK | GLOBAL_ACP_OFF" : "ENV_OK | ACP_OFF");
  ' "$mode"

[[ $(docker inspect -f '{{.Id}}' "$("${dc[@]}" ps -q app)") == "$old" ]] || stop "app changed during the build"
if [[ $mode == pilot ]]; then
  canary_ready "$old" before || stop "the canary changed or received a job during the build"
fi

verify_release() {
  local current
  current=$("${dc[@]}" -f "$dir/image.yml" ps -q app) || return 1
  [[ -n $current && $(docker inspect -f '{{.Config.Image}}' "$current") == "$image" ]] || return 1
  if [[ $mode == pilot ]]; then canary_ready "$current" after; fi
}

if ! "${dc[@]}" -f "$dir/image.yml" up -d --no-deps --no-build --pull never app ||
   ! ready || ! verify_release; then
  if "${dc[@]}" -f "$dir/rollback.yml" up -d --no-deps --no-build --pull never app && ready; then
    stop "deploy failed; restored $previous"
  fi
  stop "deploy and automatic rollback failed; inspect $dir/rollback.yml"
fi
if [[ $mode == pilot ]]; then
  printf 'DEPLOY_OK | %s | ROBINHOOD_SEARCH_PILOT_ONLY | GLOBAL_ACP_OFF | %s/image.yml\n' "${release:0:12}" "$dir"
else
  printf 'DEPLOY_OK | %s | ACP_OFF | %s/image.yml\n' "${release:0:12}" "$dir"
fi
