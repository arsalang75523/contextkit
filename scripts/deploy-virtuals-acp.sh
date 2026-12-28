#!/usr/bin/env bash
set -Eeuo pipefail

stop() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
release=${1:-}
[[ $release =~ ^[0-9a-f]{40}$ && $# -eq 1 ]] || stop "a full release commit is required"
cd "$HOME/contextkit"
git merge-base --is-ancestor "$release" refs/remotes/origin/codex/virtuals-acp-mainnet ||
  stop "release not found on the ACP branch; fetch it first"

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
printf 'services:\n  app:\n    image: "%s"\n' "$previous" > "$dir/rollback.yml"

docker inspect -f '{{json .Config.Env}}' "$old" |
  "${dc[@]}" -f "$dir/image.yml" run --rm --no-deps --pull never -T --entrypoint node app -e '
    const before = Object.fromEntries(JSON.parse(require("node:fs").readFileSync(0, "utf8"))
      .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
    const skip = new Set(["HOSTNAME", "TERM", "HOME", "PATH", "NODE_VERSION", "YARN_VERSION"]);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(process.env)])]
      .filter(key => !skip.has(key) && (before[key] ?? "") !== (process.env[key] ?? ""));
    if (changed.length || ["CONTEXTKIT_ACP_REQUIRED", "CONTEXTKIT_ACP_MAINNET_ENABLED"].some(key => process.env[key] === "true")) {
      console.error("STOP: configuration changed or ACP enabled", changed.join(", "));
      process.exit(1);
    }
    console.log("ENV_OK | ACP_OFF");
  '

[[ $(docker inspect -f '{{.Id}}' "$("${dc[@]}" ps -q app)") == "$old" ]] || stop "app changed during the build"
if ! "${dc[@]}" -f "$dir/image.yml" up -d --no-deps --no-build --pull never app ||
   ! ready ||
   [[ $(docker inspect -f '{{.Config.Image}}' "$("${dc[@]}" ps -q app)") != "$image" ]]; then
  if "${dc[@]}" -f "$dir/rollback.yml" up -d --no-deps --no-build --pull never app && ready; then
    stop "deploy failed; restored $previous"
  fi
  stop "deploy and automatic rollback failed; inspect $dir/rollback.yml"
fi
printf 'DEPLOY_OK | %s | ACP_OFF | %s/image.yml\n' "${release:0:12}" "$dir"
