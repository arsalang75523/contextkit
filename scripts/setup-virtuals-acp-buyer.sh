#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

usage() {
  echo "Usage: setup-virtuals-acp-buyer.sh AGENT_ID EVM_WALLET [--recover-approved EVM_WALLET_ID PUBLIC_KEY_SHA256]" >&2
  exit 2
}
[[ $# == 2 || $# == 5 ]] || usage
[[ "$1" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ && "$2" =~ ^0x[0-9a-fA-F]{40}$ ]] || usage
if [[ $# == 5 ]]; then
  [[ "$3" == --recover-approved && "$4" =~ ^[a-zA-Z0-9]{10,64}$ && "$5" =~ ^[0-9a-f]{64}$ ]] || usage
fi
test "$(uname -m)" = x86_64 || { echo "STOP: ACP CLI 1.0.40 requires Linux x86_64" >&2; exit 1; }

profile="$HOME/contextkit-acp-buyer-cli"
if [[ $# == 5 && ! -f "$profile/acp/config.json" ]]; then
  echo "STOP: no existing buyer CLI profile to recover" >&2
  exit 1
fi
if [[ ! -e "$profile" && ! -L "$profile" ]]; then
  mkdir -m 700 -- "$profile"
fi
if [[ -L "$profile" || ! -d "$profile" || ! -O "$profile" || "$(stat -c '%a' "$profile")" != 700 ]]; then
  echo "STOP: buyer CLI profile must be an owned 0700 directory" >&2
  exit 1
fi

if [[ ! -f "$profile/cli/node_modules/@virtuals-protocol/acp-cli/dist/bin/acp.js" ]]; then
  df -Pk "$profile" /var/lib/containerd | awk 'NR>1 && $4<2097152 {bad=1} END{if(bad){print "STOP: buyer CLI setup needs 2 GiB free"; exit 1}}'
fi

docker run --rm -i --name contextkit-acp-buyer-cli --hostname contextkit-acp-buyer-cli \
  --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
  --read-only --tmpfs /tmp:rw,nosuid,nodev --workdir /buyer \
  --mount "type=bind,source=$profile,target=/buyer" \
  --env HOME=/buyer --env XDG_CONFIG_HOME=/buyer/.config --env XDG_DATA_HOME=/buyer/.local/share \
  --env ACP_CONFIG_DIR=/buyer/acp --env ACP_SIGNER_BACKEND=software --env TS_KEYRING_BACKEND=file \
  --env IS_TESTNET=false \
  --entrypoint node node:22-bookworm-slim --input-type=module - "$@" <<'NODE'
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

process.umask(0o077);
const [agentId, wallet, mode, approvedWalletId, approvedFingerprint] = process.argv.slice(2);
const recover = mode === "--recover-approved";
const prefix = "/buyer/cli";
const pkg = prefix + "/node_modules/@virtuals-protocol/acp-cli";
const cli = pkg + "/dist/bin/acp.js";
const signer = pkg + "/bin/acp-cli-signer-linux";
const configFile = "/buyer/acp/config.json";
const pendingFile = "/buyer/signer-pending.json";
const stop = (message) => { throw new Error(message); };
const sameWallet = (value) => typeof value === "string" && value.toLowerCase() === wallet.toLowerCase();
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const parseOutput = (result) => {
  try { return JSON.parse(result.stdout); } catch { return null; }
};
const exec = (bin, args, timeout = 25000) => spawnSync(bin, args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout,
});

function cliErrorCode(result, body) {
  if (result.error?.code === "ETIMEDOUT") return "TIMEOUT";
  if (typeof body?.code === "string" && /^[A-Z][A-Z0-9_]{2,40}$/.test(body.code)) return body.code;
  switch (body?.error) {
    case "Signer registration timed out. Please try again.": return "SIGNER_APPROVAL_TIMEOUT";
    case "Signer registration not found. Please try again.": return "SIGNER_REQUEST_NOT_FOUND";
    case "EVM wallet provider not found for this agent.": return "EVM_WALLET_ID_UNAVAILABLE";
  }
  const stderr = result.stderr || "";
  // In CLI 1.0.40, a rejected Commander action can bypass JSON output.
  if (/^(?:CliError|Error \[CliError\]): (?:Not authenticated|Session expired)\.$/m.test(stderr) &&
      /^[ \t]+code: 'NOT_AUTHENTICATED',?$/m.test(stderr)) return "NOT_AUTHENTICATED";
  if (/^Error \[ERR_MODULE_NOT_FOUND\]:/m.test(stderr)) return "ERR_MODULE_NOT_FOUND";
  if (/^SyntaxError: .*does not provide an export named /m.test(stderr)) return "INCOMPATIBLE_DEPENDENCY";
  return body ? "CLI_ERROR" : "NO_JSON_OUTPUT";
}

function acp(args, { allow, timeout } = {}) {
  const result = exec(process.execPath, [cli, ...args, "--json"], timeout);
  const body = parseOutput(result);
  if (result.status !== 0 || !body || body.error) {
    const code = cliErrorCode(result, body);
    if (code === allow) return null;
    stop(args.slice(0, 2).join(" ") + " failed (" + code + ")");
  }
  return body;
}

function showApproval(label, value) {
  const url = new URL(value);
  if (url.origin !== "https://app.virtuals.io" || url.username || url.password ||
      /[\r\n\t]/.test(value)) stop("unexpected Virtuals approval URL");
  console.log(label + "=" + value);
}

function localConfig() {
  const config = existsSync(configFile) ? readJson(configFile) : {};
  if (config.activeWallet && !sameWallet(config.activeWallet)) stop("profile belongs to another agent");
  return config;
}

const localPublicKey = (config) => config.agents?.[config.activeWallet]?.publicKey || "";
const localWalletId = (config) => config.agents?.[config.activeWallet]?.walletId;

function localKeys() {
  const result = exec(signer, ["list"]);
  const keys = parseOutput(result)?.keys;
  if (result.status !== 0 || !Array.isArray(keys)) stop("buyer keyring unavailable");
  return keys;
}

function requireLocalKey(publicKey) {
  if (!localKeys().some((key) => key === publicKey || key?.publicKey === publicKey)) {
    stop("registered buyer key is missing locally");
  }
}

function requireDenyAll(record) {
  const names = String(record.policy).split(",").map((name) => name.trim().toUpperCase().replace(/[\s-]+/g, "_"));
  if (!record.signerId || !Array.isArray(record.policyIds) || record.policyIds.length !== names.length ||
      !names.every((name) => name === "DENY_ALL")) {
    stop("buyer signer does not have the Deny All policy");
  }
}

function recoverApprovedKey(active, policy) {
  const config = localConfig();
  const existingKey = localPublicKey(config);
  const request = existsSync(pendingFile) ? readJson(pendingFile) : null;
  if (request && (request.agentId !== agentId || (existingKey && existingKey !== request.publicKey))) {
    stop("saved signer does not match the buyer");
  }
  const key = existingKey || request?.publicKey;
  if (typeof key !== "string" || !key ||
      createHash("sha256").update(Buffer.from(key, "base64")).digest("hex") !== approvedFingerprint) {
    stop("saved signer does not match the approved dashboard key");
  }
  const evmId = active.walletProviders?.find((provider) => (provider.chainType ?? "EVM") === "EVM")?.metadata?.walletId;
  if ((evmId && evmId !== approvedWalletId) || (localWalletId(config) && localWalletId(config) !== approvedWalletId)) {
    stop("EVM wallet ID does not match the approved dashboard wallet");
  }
  requireLocalKey(key);
  requireDenyAll(policy());
  if (!existingKey || !localWalletId(config)) {
    // Official local-only link for a key already authorized in the dashboard.
    acp(["agent", "link", "--agent-id", agentId, "--wallet", active.walletAddress,
      "--wallet-id", approvedWalletId, "--signer-public-key", key, "--make-active"]);
  }
  const linked = localConfig();
  if (localPublicKey(linked) !== key || localWalletId(linked) !== approvedWalletId) {
    stop("approved signer was not linked locally");
  }
  return key;
}

try {
  if (!existsSync(cli)) {
    if (recover) stop("existing buyer CLI is missing");
    mkdirSync(prefix, { recursive: true });
    console.log("INSTALLING_ACP_CLI | 1.0.40");
    const install = exec("npm", ["--prefix", prefix, "install", "--no-audit", "--no-fund",
      "--omit=dev", "--ignore-scripts", "@virtuals-protocol/acp-cli@1.0.40"], 240000);
    if (install.status !== 0) stop("ACP CLI installation failed");
  }
  if (readJson(pkg + "/package.json").version !== "1.0.40") stop("unexpected ACP CLI version");
  const config = localConfig();
  let configuredKey = localPublicKey(config);
  const selectBuyer = ["agent", "use", "--agent-id", agentId];
  if (!config.ownerWallet || !acp(selectBuyer, { allow: "NOT_AUTHENTICATED" })) {
    if (recover) stop("buyer CLI must already be signed in before recovery");
    const start = acp(["configure", "start"]);
    if (typeof start.requestId !== "string" || !start.requestId) stop("missing login request");
    showApproval("ACP_BUYER_LOGIN_URL", start.url);
    acp(["configure", "complete", "--request-id", start.requestId, "--wait", "--timeout", "265"],
      { timeout: 285000 });
    acp(selectBuyer);
  }
  const active = acp(["agent", "whoami"]);
  if (active.id !== agentId || !sameWallet(active.walletAddress)) stop("buyer identity mismatch");

  const policy = () => acp(["agent", "signer-policy", "--agent-id", agentId]);
  if (recover) configuredKey = recoverApprovedKey(active, policy);
  if (!configuredKey) {
    let request;
    if (existsSync(pendingFile)) {
      request = readJson(pendingFile);
    } else {
      if (policy().signers?.length !== 0 || localKeys().length !== 0) {
        stop("an existing signer needs review; no new key generated");
      }
      request = acp(["agent", "add-signer", "--agent-id", agentId, "--policy", "deny-all", "--no-wait"]);
      writeFileSync(pendingFile, JSON.stringify(request), { flag: "wx", mode: 0o600 });
    }
    if (request.agentId !== agentId || typeof request.publicKey !== "string" || !request.publicKey ||
        typeof request.requestId !== "string" || !request.requestId) stop("invalid pending buyer signer");
    const args = ["agent", "signer-status", "--agent-id", agentId,
      "--request-id", request.requestId, "--public-key", request.publicKey];
    if (acp(args).status === "pending") {
      showApproval("ACP_BUYER_SIGNER_URL", request.signerUrl);
      acp([...args, "--wait", "--timeout", "265"], { timeout: 285000 });
    }
    configuredKey = localPublicKey(localConfig());
    if (configuredKey !== request.publicKey) stop("buyer signer was not persisted");
  }

  requireLocalKey(configuredKey);
  requireDenyAll(policy());
  rmSync(pendingFile, { force: true });
  console.log("ACP_BUYER_SIGNER_READY | DENY_ALL | " + wallet);
} catch (error) {
  console.error("STOP:", error.message);
  process.exitCode = 1;
}
NODE
