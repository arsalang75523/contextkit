import { spawn } from "node:child_process";
import { existsSync, linkSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const chain = 4663;
const asset = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const offer = "contextkit_search";
const price = 50_000;
const maxLag = 20 * 60;
const requiredTime = 50 * 60;
const endpoint = "https://contextkit.pro/api";
const rpcEndpoint = "https://rpc.mainnet.chain.robinhood.com";
const archiveRpcEndpoint = "https://robinhood.drpc.org";
const stateMethods = new Set(["eth_call", "eth_getBalance"]);
const archiveRpcMethods = new Set(["eth_chainId", "eth_getBlockByNumber", ...stateMethods]);
const rpcMethods = new Set([...archiveRpcMethods, "eth_getLogs"]);
const transientHttp = new Set([408, 429, 500, 502, 503, 504]);
const retryableRpcCodes = new Set([-32000, -32005]);
const retryDelays = [1000, 2500];
const maxRetryWait = 10_000;
const requestGap = 350;
const cliPath = "/buyer/cli/node_modules/@virtuals-protocol/acp-cli/dist/bin/acp.js";
const base = { chain: 8453, asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", rpc: "https://mainnet.base.org",
  historyRpc: "https://base-rpc.publicnode.com", jobLifetimeSeconds: 1500 };
const baseModes = ["--base-check", "--base-open", "--base-retry-check", "--base-retry-open", "--base-next-check", "--base-next-open"];
const escrow = "0x238e541bfefd82238730d00a2208e5497f1832e0";
const createdTopic = "0xb0f0239bfdd96453e24733e18bfc24b70d8fadf123dd977473518dd577ee79b9";
const cliTimeoutSeconds = 285;
const maxJobLifetimeSeconds = 5400;
const clockMarginSeconds = 120;
const wallet = (value) => typeof value === "string" && /^0x(?!0{40}$)[a-f\d]{40}$/i.test(value) ? value.toLowerCase() : null;
const error = (code) => { throw new Error(code); };
const idValid = (id) => typeof id === "string" && /^[1-9]\d{0,77}$/.test(id) && BigInt(id) < 2n ** 256n;
const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

async function post(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), creditCharge: res.headers.get("x-contextkit-credit-charged") };
}

class PilotRpcError extends Error {
  constructor(read, reason, status, code) {
    super("ACP_PILOT_RPC_FAILED");
    this.reason = reason;
    this.details = ["READ=" + read, "REASON=" + reason, status && "HTTP=" + status,
      code !== undefined && "RPC_CODE=" + code].filter(Boolean).join(" | ");
  }
}

function blockRead(tag) {
  return "eth_getBlockByNumber:" + (tag === "safe" || tag === "latest" ? tag : "number");
}

function retryAfterMs(header, now) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isNaN(ms) ? 0 : Math.max(ms, 0);
}

export function createRobinhoodRpc({ historical = false, baseMainnet = false, baseHistory = false, fetcher = fetch, now = Date.now,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const url = baseHistory ? base.historyRpc : baseMainnet ? base.rpc : historical ? archiveRpcEndpoint : rpcEndpoint;
  const methods = historical || baseMainnet ? archiveRpcMethods : rpcMethods;
  let nextReadAt = 0;
  return async (method, params) => {
    if (!methods.has(method)) error("ACP_PILOT_RPC_METHOD_NOT_ALLOWED");
    const read = (historical ? "archive/" : "") + (method === "eth_getBlockByNumber" ? blockRead(params[0]) : method);
    for (let attempt = 0; ; attempt++) {
      const gap = nextReadAt - now();
      if (gap > 0) await wait(gap);
      nextReadAt = now() + requestGap;
      const response = await fetcher(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }).catch(() => null);
      const status = response?.status;
      const body = status === 200 ? await response.json().catch(() => null) : null;
      if (body?.jsonrpc === "2.0" && body.id === 1 && body.error == null && body.result != null) return body.result;

      const code = Number.isSafeInteger(body?.error?.code) ? body.error.code : undefined;
      const message = body?.error?.message;
      if (code === -32000 && stateMethods.has(method) && typeof message === "string" &&
          /^(?:historical state (?:0x)?[a-f\d]{64} is not available\b|missing trie node\b|required historical state unavailable\b)/i.test(message)) {
        throw new PilotRpcError(read, "historical-state-unavailable", status, code);
      }
      const reason = !response ? "transport" : status !== 200 ? "http" : body?.error != null ? "json-rpc" : "invalid-response";
      const failure = new PilotRpcError(read, reason, status, code);
      const backoff = retryDelays[attempt];
      if (backoff === undefined || (response && !transientHttp.has(status) && !retryableRpcCodes.has(code))) throw failure;
      const waitMs = Math.max(backoff, retryAfterMs(response?.headers.get("retry-after"), now()));
      if (waitMs > maxRetryWait) throw failure;
      nextReadAt = now() + waitMs;
    }
  };
}

function cli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args, "--json"], {
      env: { HOME: "/buyer", XDG_CONFIG_HOME: "/buyer/.config", XDG_DATA_HOME: "/buyer/.local/share",
        ACP_CONFIG_DIR: "/buyer/acp", ACP_SIGNER_BACKEND: "software", TS_KEYRING_BACKEND: "file",
        PATH: process.env.PATH, IS_TESTNET: "false" },
      stdio: ["ignore", "pipe", "pipe"], timeout: cliTimeoutSeconds * 1000,
    });
    let stdout = "", stderrTail = "";
    const shown = new Set();
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > 256 * 1024) child.kill();
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderrTail += chunk;
      const lines = stderrTail.split("\n");
      stderrTail = lines.pop().slice(-1400);
      // Keep owner approval visible, without exposing raw wallet or authentication diagnostics.
      for (const line of lines) {
        const match = line.match(/https:\/\/app\.virtuals\.io\/wallet\/approve-transaction\?id=[a-f\d-]+(?=\s|$)/i);
        if (match && !shown.has(match[0])) {
          shown.add(match[0]);
          console.error("ACP_OWNER_APPROVAL_URL=" + match[0]);
        }
      }
    });
    child.once("error", () => reject(Error("ACP_PILOT_CLI_FAILED")));
    child.once("close", (status, signal) => {
      const body = parseJson(stdout);
      if (status !== 0 || !body || body.error) {
        const msg = typeof body?.error === "string" ? body.error : "";
        const detail = signal === "SIGTERM" || /\btimed?\s*out\b/i.test(msg) ? "TIMEOUT" :
          /^Agent auth failed:/i.test(msg) ? "AUTH_FAILED" : /^[A-Z_]{3,40}$/.test(body?.code ?? "") &&
          ["NO_SIGNER", "NO_ACTIVE_AGENT", "NOT_AUTHENTICATED", "APPROVAL_REQUIRED"].includes(body.code) ? body.code : "FAILED";
        reject(Error("ACP_PILOT_CLI_" + detail));
      }
      else resolve(body);
    });
  });
}

const hex = (n) => "0x" + n.toString(16);
const isQuantity = (value) => typeof value === "string" && /^0x[a-f\d]+$/i.test(value);
const topicAddress = (address) => "0x" + address.slice(2).padStart(64, "0");

async function readBlock(rpc, tag) {
  const block = await rpc("eth_getBlockByNumber", [tag, false]);
  if (!isQuantity(block?.number) || !isQuantity(block.timestamp) || typeof block.hash !== "string" ||
      !/^0x[a-f\d]{64}$/i.test(block.hash) ||
      (isQuantity(tag) && BigInt(block.number) !== BigInt(tag))) {
    throw new PilotRpcError(blockRead(tag), "invalid-block");
  }
  return block;
}

async function readAmount(rpc, method, params) {
  const amount = await rpc(method, params);
  if (!isQuantity(amount)) throw new PilotRpcError(method, "invalid-balance");
  return BigInt(amount);
}

async function checkSafeBalance({ rpc, archiveRpc, now }, buyer, network = { chain, asset, maxLag }) {
  const id = await rpc("eth_chainId", []);
  if (!isQuantity(id) || BigInt(id) !== BigInt(network.chain)) throw new PilotRpcError("eth_chainId", "wrong-chain");
  const safe = await readBlock(rpc, "safe");
  const latest = await readBlock(rpc, "latest");
  if (BigInt(latest.number) < BigInt(safe.number)) throw new PilotRpcError(blockRead("latest"), "behind-safe");
  const delay = Number(BigInt(latest.timestamp) - BigInt(safe.timestamp));
  const headAge = now() / 1000 - Number(BigInt(latest.timestamp));
  if (!Number.isSafeInteger(delay) || delay < 0 || delay > network.maxLag || headAge > 120 || headAge < -30) {
    error("ACP_PILOT_SAFE_HEAD_STALE");
  }
  const call = { to: network.asset, data: "0x70a08231" + buyer.slice(2).padStart(64, "0") };
  let usd, gas;
  try {
    usd = await readAmount(rpc, "eth_call", [call, safe.number]);
    gas = await readAmount(rpc, "eth_getBalance", [buyer, safe.number]);
  } catch (e) {
    if (!(e instanceof PilotRpcError) || e.reason !== "historical-state-unavailable" || !archiveRpc) throw e;
    const archiveId = await archiveRpc("eth_chainId", []);
    if (!isQuantity(archiveId) || BigInt(archiveId) !== BigInt(network.chain)) {
      throw new PilotRpcError("archive/eth_chainId", "wrong-chain");
    }
    const match = await readBlock(archiveRpc, safe.number);
    if (match.hash !== safe.hash || BigInt(match.timestamp) !== BigInt(safe.timestamp)) {
      throw new PilotRpcError("archive/safe-anchor", "hash-or-time-mismatch");
    }
    const ref = { blockHash: safe.hash, requireCanonical: true };
    const archiveUsd = await readAmount(archiveRpc, "eth_call", [call, ref]);
    if (usd !== undefined && usd !== archiveUsd) throw new PilotRpcError("archive/eth_call", "balance-disagreement");
    usd = archiveUsd;
    gas = await readAmount(archiveRpc, "eth_getBalance", [buyer, ref]);
  }
  const anchor = await readBlock(rpc, safe.number);
  if (anchor.hash !== safe.hash) throw new PilotRpcError("safe-anchor", "hash-changed");
  if (usd < BigInt(price) || gas <= 0n) error("ACP_PILOT_BALANCE_NOT_SAFE");
  return { safeLagSeconds: delay, safe, latest };
}

async function reconcilePrevious(runtime, buyer, provider, safe, latest,
  network = { chain, jobLifetimeSeconds: maxJobLifetimeSeconds }) {
  if (runtime.archived()) error("ACP_PILOT_RETRY_ALREADY_USED");
  const previous = runtime.previous();
  const record = previous?.record;
  if (!record || record.phase !== "create-requested" || record.jobId !== undefined ||
      record.chainId !== network.chain || wallet(record.buyer) !== buyer || wallet(record.provider) !== provider ||
      !/^aci_[a-f\d]{48}$/.test(record.intentId) || !/^[a-f\d]{64}$/.test(record.resultSecret) ||
      !Number.isFinite(previous.modifiedMs) || previous.modifiedMs < 1 || previous.modifiedMs > runtime.now() + 30_000) {
    error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
  }

  const started = Math.ceil(previous.modifiedMs / 1000);
  // The old CLI could compute its expiry at any point before its process timeout.
  const retryAfter = started + cliTimeoutSeconds + network.jobLifetimeSeconds + clockMarginSeconds;
  if (BigInt(safe.timestamp) <= BigInt(retryAfter)) return { retryAfter: new Date(retryAfter * 1000).toISOString() };

  const end = BigInt(latest.number);
  const rpc = runtime.historyRpc ?? runtime.rpc;
  if (runtime.historyRpc && await rpc("eth_chainId", []) !== hex(network.chain)) error("ACP_PILOT_WRONG_HISTORY_CHAIN");
  const cutoff = BigInt(started - clockMarginSeconds);
  let low = end > 100_000n ? end - 100_000n : 0n, high = end;
  const blockAt = (n) => readBlock(rpc, hex(n));
  if (BigInt((await blockAt(low)).timestamp) >= cutoff) error("ACP_PILOT_PREVIOUS_HISTORY_TOO_OLD");
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (BigInt((await blockAt(middle)).timestamp) >= cutoff) high = middle;
    else low = middle;
  }
  for (let first = low; first <= end; first += 1000n) {
    const last = first + 999n < end ? first + 999n : end;
    const logs = await rpc("eth_getLogs", [{
      address: escrow, fromBlock: hex(first), toBlock: hex(last),
      topics: [createdTopic, null, topicAddress(buyer), topicAddress(provider)],
    }]);
    if (!Array.isArray(logs)) throw new PilotRpcError("eth_getLogs", "invalid-logs");
    if (logs.length) error("ACP_PILOT_PREVIOUS_JOB_FOUND");
  }
  if ((await blockAt(end)).hash !== latest.hash) throw new PilotRpcError("latest-anchor", "hash-changed");
  if ((await blockAt(BigInt(safe.number))).hash !== safe.hash) throw new PilotRpcError("safe-anchor", "hash-changed");
  return { previous };
}

export async function runPilot(args, runtime) {
  const [mode, agent, buyerRaw, sellerRaw] = args;
  const buyer = wallet(buyerRaw), provider = wallet(sellerRaw);
  const restrictedRetry = mode === "--retry-virtuals-only", retryCheck = mode === "--retry-check";
  if (args.length !== 4 || !["--check", "--open", "--retry-check", "--retry-virtuals-only"].includes(mode) ||
      !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(agent) || !buyer || !provider || buyer === provider) {
    error("ACP_PILOT_USAGE");
  }
  if (mode === "--open" && (runtime.exists() || runtime.archived())) error("ACP_PILOT_ALREADY_ATTEMPTED");
  const active = await runtime.cli(["agent", "whoami"]);
  if (active.id !== agent || wallet(active.walletAddress) !== buyer) error("ACP_PILOT_WRONG_BUYER");
  const policy = await runtime.cli(["agent", "signer-policy", "--agent-id", agent]);
  const names = String(policy.policy).split(",").map((s) => s.trim().toUpperCase().replace(/[\s-]+/g, "_"));
  const permitted = restrictedRetry ? ["ACP_ONLY", "VIRTUALS_ONLY"] : ["DENY_ALL"];
  if (!policy.signerId || !Array.isArray(policy.policyIds) || policy.policyIds.length !== names.length ||
      !names.every((s) => permitted.includes(s))) {
    error(restrictedRetry ? "ACP_PILOT_VIRTUALS_ONLY_REQUIRED" : "ACP_PILOT_DENY_ALL_REQUIRED");
  }
  const { safeLagSeconds, safe, latest } = await checkSafeBalance(runtime, buyer);
  const quote = await runtime.post(endpoint + "/x402/skills/search", {}, { "X-ContextKit-Payment-Mode": "acp" });
  const q = quote.body?.acp;
  if (quote.status !== 402 || quote.creditCharge !== "0" || q?.offering !== offer || q?.priceMicros !== price ||
      wallet(q?.provider) !== provider || !q.rails?.some((r) => r.chainId === chain && r.asset === "USDG") ||
      q.requirement || q.resultSecret) error("ACP_PILOT_QUOTE_MISMATCH");
  if (mode === "--check") return { safeLagSeconds };
  const recovery = restrictedRetry || retryCheck ? await reconcilePrevious(runtime, buyer, provider, safe, latest) : null;
  if (recovery?.retryAfter) {
    if (retryCheck) return { retryAfter: recovery.retryAfter };
    error("ACP_PILOT_PREVIOUS_WINDOW_OPEN");
  }
  if (retryCheck) return { retryReady: true, safeLagSeconds };

  const prepared = await runtime.post(endpoint + "/virtuals-acp/intents", {
    chainId: chain, clientWallet: buyer, operation: "skill-search", funding: "virtuals-wallet",
    pilot: "robinhood-search-safe", body: { query: "MCP" },
  });
  const p = prepared.body, timing = p?.pilotTiming, intentId = p?.requirement?.intentId;
  const lifetime = Math.floor((Date.parse(timing?.jobExpiresBy) - runtime.now()) / 1000);
  const expiredIn = lifetime - 30;
  const acceptRemaining = Date.parse(p?.acceptUntil) - runtime.now();
  if (prepared.status !== 201 || p?.funding !== "virtuals-wallet" || p.chainId !== chain || p.asset !== "USDG" ||
      p.priceMicros !== price || p.offering !== offer || wallet(p.provider) !== provider ||
      !/^aci_[a-f\d]{48}$/.test(intentId) || !/^[a-f\d]{64}$/.test(p.resultSecret) ||
      timing?.mode !== "robinhood-search-safe" || timing.minimumRemainingSeconds !== requiredTime ||
      !Number.isSafeInteger(expiredIn) || lifetime > maxJobLifetimeSeconds + 30 || expiredIn < requiredTime + safeLagSeconds + 300 ||
      !Number.isFinite(acceptRemaining) || acceptRemaining < (safeLagSeconds + 300) * 1000) error("ACP_PILOT_INTENT_MISMATCH");

  const state = { chainId: chain, buyer, provider, intentId, resultSecret: p.resultSecret, phase: "create-requested" };
  // Persist before calling the wallet; an uncertain exit cannot silently create a second job.
  if (restrictedRetry) runtime.archive(recovery.previous);
  runtime.save(state, !restrictedRetry);
  const job = await runtime.cli(["client", "create-custom-job", "--provider", provider,
    "--chain-id", String(chain), "--evaluator", buyer, "--description", offer, "--expired-in", String(expiredIn)]);
  if (!job.success || job.protocol !== "v2" || job.action !== "create-job" || !idValid(job.jobId) ||
      wallet(job.provider) !== provider || wallet(job.evaluator) !== buyer || job.hookAddress !== "N/A") {
    error("ACP_PILOT_JOB_UNCERTAIN");
  }
  runtime.save({ ...state, jobId: job.jobId, phase: "requirement-requested" }, false);
  const sent = await runtime.cli(["message", "send", "--job-id", job.jobId, "--chain-id", String(chain),
    "--content-type", "requirement", "--content", JSON.stringify({ intentId })]);
  if (sent.success !== true || sent.action !== "send-message" || sent.jobId !== job.jobId) error("ACP_PILOT_REQUIREMENT_UNCERTAIN");
  runtime.save({ ...state, jobId: job.jobId, phase: "opened" }, false);
  return { jobId: job.jobId, safeLagSeconds };
}

const abiWord = (value) => BigInt(value).toString(16).padStart(64, "0");

async function verifyExpiredBaseJob(runtime, buyer, provider, safe, previousId) {
  if (!runtime.exists() || runtime.archived()) error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
  const previous = runtime.previous(), record = previous?.record;
  if (!record || record.phase !== "opened" || record.chainId !== base.chain || record.jobId !== previousId ||
      wallet(record.buyer) !== buyer || wallet(record.provider) !== provider ||
      !/^aci_[a-f\d]{48}$/.test(record.intentId) || !/^[a-f\d]{64}$/.test(record.resultSecret)) {
    error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
  }
  const result = await runtime.rpc("eth_call", [{ to: escrow, data: "0xbf22c457" + abiWord(previousId) }, safe.number]);
  // Canonical getJob tuple for this exact Search description and a zero hook.
  const description = Buffer.from(offer, "utf8");
  if (typeof result !== "string" || !/^0x[a-f\d]{704}$/i.test(result)) error("ACP_PILOT_PREVIOUS_JOB_UNVERIFIED");
  const w = result.toLowerCase().slice(2).match(/.{64}/g);
  if (w[0] !== abiWord(32) || w[1] !== topicAddress(buyer).slice(2) || w[2] !== abiWord(0) ||
      w[3] !== topicAddress(provider).slice(2) || w[5] !== topicAddress(buyer).slice(2) ||
      w[6] !== abiWord(0) || w[7] !== abiWord(0) || w[8] !== abiWord(256) ||
      w[9] !== abiWord(description.length) || w[10] !== description.toString("hex").padEnd(64, "0")) {
    error("ACP_PILOT_PREVIOUS_JOB_UNVERIFIED");
  }
  const expires = BigInt("0x" + w[4]);
  if (expires <= 0n || expires >= 2n ** 48n) error("ACP_PILOT_PREVIOUS_JOB_UNVERIFIED");
  if (expires > BigInt(safe.timestamp)) return { retryAfter: new Date(Number(expires) * 1000).toISOString() };
  if ((await readBlock(runtime.rpc, safe.number)).hash !== safe.hash) throw new PilotRpcError("safe-anchor", "hash-changed");
  return { previous };
}

export async function runBasePilot(args, runtime) {
  const [mode, agent, buyerRaw, sellerRaw, previousId] = args;
  const buyer = wallet(buyerRaw), provider = wallet(sellerRaw);
  const retryCheck = mode === "--base-retry-check", retryOpen = mode === "--base-retry-open";
  const nextCheck = mode === "--base-next-check", nextOpen = mode === "--base-next-open";
  const next = nextCheck || nextOpen, afterCheck = nextCheck || retryCheck, afterOpen = nextOpen || retryOpen;
  if ((next ? args.length !== 5 || !idValid(previousId) : args.length !== 4) || !baseModes.includes(mode) ||
      !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(agent) || !buyer || !provider || buyer === provider) {
    error("ACP_PILOT_USAGE");
  }
  if (!afterCheck && !afterOpen && runtime.exists()) error("ACP_PILOT_ALREADY_ATTEMPTED");
  const active = await runtime.cli(["agent", "whoami"]);
  if (active.id !== agent || wallet(active.walletAddress) !== buyer) error("ACP_PILOT_WRONG_BUYER");
  const policy = await runtime.cli(["agent", "signer-policy", "--agent-id", agent]);
  const policyName = String(policy.policy).trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!policy.signerId || !Array.isArray(policy.policyIds) || policy.policyIds.length !== 1 ||
      !(afterOpen ? ["ACP_ONLY", "VIRTUALS_ONLY"].includes(policyName) : policyName === "DENY_ALL")) {
    error(afterOpen ? "ACP_PILOT_VIRTUALS_ONLY_REQUIRED" : "ACP_PILOT_DENY_ALL_REQUIRED");
  }
  const { safeLagSeconds, safe, latest } = await checkSafeBalance(runtime, buyer, { ...base, maxLag: 120 });
  const quote = await runtime.post(endpoint + "/x402/skills/search", {}, { "X-ContextKit-Payment-Mode": "acp" });
  const q = quote.body?.acp;
  if (quote.status !== 402 || quote.creditCharge !== "0" || q?.offering !== offer || q?.operation !== "skill-search" ||
      q?.funding !== "virtuals-wallet" || q?.priceMicros !== price || wallet(q?.provider) !== provider ||
      !q.rails?.some((r) => r.chainId === base.chain && r.asset === "USDC") || q.requirement || q.resultSecret) {
    error("ACP_PILOT_QUOTE_MISMATCH");
  }
  if (mode === "--base-check") return { safeLagSeconds };
  const recovery = next ? await verifyExpiredBaseJob(runtime, buyer, provider, safe, previousId) :
    afterCheck || afterOpen ? await reconcilePrevious(runtime, buyer, provider, safe, latest, base) : null;
  if (recovery?.retryAfter) {
    if (afterCheck) return { retryAfter: recovery.retryAfter };
    error("ACP_PILOT_PREVIOUS_WINDOW_OPEN");
  }
  if (afterCheck) return { retryReady: true, safeLagSeconds };

  // Reserve the attempt before contacting checkout; never replay an uncertain create.
  const state = { chainId: base.chain, buyer, provider, phase: "prepare-requested" };
  if (afterOpen) runtime.archive(recovery.previous);
  runtime.save(state, !afterOpen);
  const prepared = await runtime.post(endpoint + "/virtuals-acp/intents", {
    chainId: base.chain, clientWallet: buyer, operation: "skill-search", funding: "virtuals-wallet", body: { query: "MCP" },
  });
  const p = prepared.body, intentId = p?.requirement?.intentId;
  if (prepared.status !== 201 || p?.funding !== "virtuals-wallet" || p.chainId !== base.chain || p.asset !== "USDC" ||
      p.priceMicros !== price || p.offering !== offer || wallet(p.provider) !== provider || p.pilotTiming ||
      !/^aci_[a-f\d]{48}$/.test(intentId) || !/^[a-f\d]{64}$/.test(p.resultSecret) ||
      !(Date.parse(p.acceptUntil) - runtime.now() >= 600_000)) error("ACP_PILOT_INTENT_MISMATCH");
  const pending = { ...state, intentId, resultSecret: p.resultSecret, phase: "create-requested" };
  runtime.save(pending, false);
  const job = await runtime.cli(["client", "create-custom-job", "--provider", provider, "--chain-id", String(base.chain),
    "--evaluator", buyer, "--description", offer, "--expired-in", String(base.jobLifetimeSeconds)]);
  if (job.success !== true || job.protocol !== "v2" || job.action !== "create-job" || !idValid(job.jobId) || job.jobId === previousId ||
      wallet(job.provider) !== provider || wallet(job.evaluator) !== buyer || job.hookAddress !== "N/A") error("ACP_PILOT_JOB_UNCERTAIN");
  runtime.save({ ...pending, jobId: job.jobId, phase: "requirement-requested" }, false);
  const sent = await runtime.cli(["message", "send", "--job-id", job.jobId, "--chain-id", String(base.chain),
    "--content-type", "requirement", "--content", JSON.stringify({ intentId })]);
  if (sent.success !== true || sent.action !== "send-message" || sent.jobId !== job.jobId) error("ACP_PILOT_REQUIREMENT_UNCERTAIN");
  runtime.save({ ...pending, jobId: job.jobId, phase: "opened" }, false);
  return { jobId: job.jobId, safeLagSeconds };
}

if (process.argv[1] === "-" || process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    if (process.env.HOME !== "/buyer" || process.env.ACP_CONFIG_DIR !== "/buyer/acp") error("ACP_PILOT_ISOLATED_PROFILE_REQUIRED");
    const args = process.argv.slice(2);
    const baseMainnet = baseModes.includes(args[0]);
    const journalStem = baseMainnet ? "/buyer/base-search-pilot" : "/buyer/robinhood-search-pilot";
    const journalPath = journalStem + ".json";
    const nextId = ["--base-next-check", "--base-next-open"].includes(args[0]) && idValid(args[4]) ? args[4] : null;
    const archivePath = journalStem + (nextId ? ".after-" + nextId : ".before-retry") + ".json";
    const previous = () => {
      const st = lstatSync(journalPath);
      if (!st.isFile() || (st.mode & 0o077) !== 0 || st.size > 8192) error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
      return { record: JSON.parse(readFileSync(journalPath, "utf8")), modifiedMs: st.mtimeMs };
    };
    const result = await (baseMainnet ? runBasePilot : runPilot)(args, {
      cli, rpc: createRobinhoodRpc({ baseMainnet }),
      archiveRpc: baseMainnet ? undefined : createRobinhoodRpc({ historical: true }),
      historyRpc: baseMainnet ? createRobinhoodRpc({ baseHistory: true }) : undefined,
      post, now: Date.now, exists: () => existsSync(journalPath),
      previous, archived: () => existsSync(archivePath),
      archive: (saved) => {
        const current = previous();
        if (current.modifiedMs !== saved.modifiedMs || JSON.stringify(current.record) !== JSON.stringify(saved.record)) {
          error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
        }
        linkSync(journalPath, archivePath);
      },
      save: (state, first) => {
        const output = first ? journalPath : journalPath + ".next";
        writeFileSync(output, JSON.stringify(state), { flag: "wx", mode: 0o600 });
        if (!first) renameSync(output, journalPath);
      },
    });
    if (result.retryAfter) console.log("ACP_PILOT_WAIT_SAFE | AFTER=" + result.retryAfter + " | KEEP_DENY_ALL");
    else if (result.retryReady) console.log("ACP_PILOT_RETRY_READY | DENY_ALL | NO_WRITES");
    else if (result.jobId) console.log("ACP_SEARCH_JOB_OPENED | " + (baseMainnet ? base.chain : chain) + " | " + result.jobId + " | NOT_FUNDED");
    else console.log("ACP_SEARCH_PREFLIGHT_OK | SAFE_LAG_SECONDS=" + result.safeLagSeconds + " | NO_WRITES");
  } catch (e) {
    const code = /^ACP_PILOT_[A-Z_]+$/.test(e?.message) ? e.message : "ACP_PILOT_FAILED";
    console.error("STOP:", code + (e instanceof PilotRpcError ? " | " + e.details : ""));
    process.exitCode = 1;
  }
}
