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
const cliPath = "/buyer/cli/node_modules/@virtuals-protocol/acp-cli/dist/bin/acp.js";
const journalPath = "/buyer/robinhood-search-pilot.json";
const archivePath = "/buyer/robinhood-search-pilot.before-retry.json";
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

async function rpc(method, params) {
  const res = await post("https://rpc.mainnet.chain.robinhood.com", { jsonrpc: "2.0", id: 1, method, params });
  if (res.status !== 200 || res.body?.error || res.body?.result == null) error("ACP_PILOT_RPC_FAILED");
  return res.body.result;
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
    child.once("close", (status) => {
      const body = parseJson(stdout);
      if (status !== 0 || !body || body.error) reject(Error("ACP_PILOT_CLI_FAILED"));
      else resolve(body);
    });
  });
}

async function checkSafeBalance(rpc, buyer, now) {
  const [id, safe, latest] = await Promise.all([
    rpc("eth_chainId", []), rpc("eth_getBlockByNumber", ["safe", false]), rpc("eth_getBlockByNumber", ["latest", false]),
  ]);
  if (BigInt(id) !== BigInt(chain) || !safe?.number || !safe.hash || !latest?.number || BigInt(latest.number) < BigInt(safe.number)) {
    error("ACP_PILOT_RPC_FAILED");
  }
  const delay = Number(BigInt(latest.timestamp) - BigInt(safe.timestamp));
  const headAge = now() / 1000 - Number(BigInt(latest.timestamp));
  if (!Number.isSafeInteger(delay) || delay < 0 || delay > maxLag || headAge > 120 || headAge < -30) {
    error("ACP_PILOT_SAFE_HEAD_STALE");
  }
  const [usd, gas, anchor] = await Promise.all([
    rpc("eth_call", [{ to: asset, data: "0x70a08231" + buyer.slice(2).padStart(64, "0") }, safe.number]),
    rpc("eth_getBalance", [buyer, safe.number]), rpc("eth_getBlockByNumber", [safe.number, false]),
  ]);
  if (anchor?.hash !== safe.hash) error("ACP_PILOT_RPC_FAILED");
  if (BigInt(usd) < BigInt(price) || BigInt(gas) <= 0n) error("ACP_PILOT_BALANCE_NOT_SAFE");
  return { safeLagSeconds: delay, safe, latest };
}

const hex = (n) => "0x" + n.toString(16);
const topicAddress = (address) => "0x" + address.slice(2).padStart(64, "0");

async function reconcilePrevious(runtime, buyer, provider, safe, latest) {
  if (runtime.archived()) error("ACP_PILOT_RETRY_ALREADY_USED");
  const previous = runtime.previous();
  const record = previous?.record;
  if (!record || record.phase !== "create-requested" || record.jobId !== undefined ||
      record.chainId !== chain || wallet(record.buyer) !== buyer || wallet(record.provider) !== provider ||
      !/^aci_[a-f\d]{48}$/.test(record.intentId) || !/^[a-f\d]{64}$/.test(record.resultSecret) ||
      !Number.isFinite(previous.modifiedMs) || previous.modifiedMs < 1 || previous.modifiedMs > runtime.now() + 30_000) {
    error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
  }

  const started = Math.ceil(previous.modifiedMs / 1000);
  // The old CLI could compute its expiry at any point before its process timeout.
  const retryAfter = started + cliTimeoutSeconds + maxJobLifetimeSeconds + clockMarginSeconds;
  if (BigInt(safe.timestamp) <= BigInt(retryAfter)) return { retryAfter: new Date(retryAfter * 1000).toISOString() };

  const end = BigInt(latest.number);
  const cutoff = BigInt(started - clockMarginSeconds);
  let low = end > 100_000n ? end - 100_000n : 0n, high = end;
  const blockAt = async (n) => {
    const block = await runtime.rpc("eth_getBlockByNumber", [hex(n), false]);
    if (!block?.number || BigInt(block.number) !== n || !block.hash || !block.timestamp) error("ACP_PILOT_RPC_FAILED");
    return block;
  };
  if (BigInt((await blockAt(low)).timestamp) >= cutoff) error("ACP_PILOT_PREVIOUS_HISTORY_TOO_OLD");
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (BigInt((await blockAt(middle)).timestamp) >= cutoff) high = middle;
    else low = middle;
  }
  for (let first = low; first <= end; first += 1000n) {
    const last = first + 999n < end ? first + 999n : end;
    const logs = await runtime.rpc("eth_getLogs", [{
      address: escrow, fromBlock: hex(first), toBlock: hex(last),
      topics: [createdTopic, null, topicAddress(buyer), topicAddress(provider)],
    }]);
    if (!Array.isArray(logs)) error("ACP_PILOT_RPC_FAILED");
    if (logs.length) error("ACP_PILOT_PREVIOUS_JOB_FOUND");
  }
  if ((await blockAt(end)).hash !== latest.hash ||
      (await blockAt(BigInt(safe.number))).hash !== safe.hash) error("ACP_PILOT_RPC_FAILED");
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
  const { safeLagSeconds, safe, latest } = await checkSafeBalance(runtime.rpc, buyer, runtime.now);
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

if (process.argv[1] === "-" || process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    if (process.env.HOME !== "/buyer" || process.env.ACP_CONFIG_DIR !== "/buyer/acp") error("ACP_PILOT_ISOLATED_PROFILE_REQUIRED");
    const previous = () => {
      const st = lstatSync(journalPath);
      if (!st.isFile() || (st.mode & 0o077) !== 0 || st.size > 8192) error("ACP_PILOT_PREVIOUS_ATTEMPT_UNCERTAIN");
      return { record: JSON.parse(readFileSync(journalPath, "utf8")), modifiedMs: st.mtimeMs };
    };
    const result = await runPilot(process.argv.slice(2), {
      cli, rpc, post, now: Date.now, exists: () => existsSync(journalPath),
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
    else if (result.jobId) console.log("ACP_SEARCH_JOB_OPENED | 4663 | " + result.jobId + " | NOT_FUNDED");
    else console.log("ACP_SEARCH_PREFLIGHT_OK | SAFE_LAG_SECONDS=" + result.safeLagSeconds + " | NO_WRITES");
  } catch (e) {
    console.error("STOP:", /^ACP_PILOT_[A-Z_]+$/.test(e?.message) ? e.message : "ACP_PILOT_FAILED");
    process.exitCode = 1;
  }
}
