import { execFile, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";

const run = promisify(execFile);
const baseUrl = "https://contextkit.pro/api/virtuals-acp/worker";
const wallet = value => typeof value === "string" && /^0x(?!0{40}$)[a-f\d]{40}$/i.test(value) ? value.toLowerCase() : null;
const txHash = value => typeof value === "string" && /^0x[a-f\d]{64}$/i.test(value);
const safeErrors = new Set(["NO_SIGNER", "NO_ACTIVE_AGENT", "NOT_AUTHENTICATED", "ACP_CLI_MISSING", "ACP_CLI_FAILED",
  "ACP_BRIDGE_DISABLED_OR_UNAUTHORIZED", "ACP_WRONG_AGENT", "ACP_OFFERINGS_NOT_READY", "ACP_WRITE_UNCERTAIN", "ACP_BRIDGE_FAILED", "ACP_LISTENER_STOPPED",
  "ACP_WORKER_TOKEN_REQUIRED", "ACP_INVALID_JOB", "ACP_USAGE", "ACP_QUOTE_EXISTING_JOB", "ACP_QUOTE_AMBIGUOUS_JOB",
  "ACP_QUOTE_TIMED_OUT", "ACP_QUOTE_NOT_ELIGIBLE"]);
const diagnosticReasons = new Set(["job-ref-invalid", "history-chain-unsupported", "history-entry-shape", "history-envelope-shape",
  "history-ref-mismatch", "history-entry-ref-mismatch", "job-created-duplicate", "job-created-missing", "job-participants-mismatch",
  "requirement-duplicate", "requirement-missing", "requirement-package", "requirement-content", "intent-not-found", "intent-mismatch",
  "intent-not-authorized", "intent-closed", "intent-completed", "escrow-unverified", "job-expired", "job-rejected",
  "history-escrow-disagree", "job-not-open", "intent-not-prepared", "job-budget-not-zero", "quote-window-open",
  "quote-window-closed", "escrow-read-failed"]);

const acpCliEnvKeys = [
  "PATH", "HOME", "ACP_CONFIG_DIR", "LANG", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
  "DBUS_SESSION_BUS_ADDRESS", "TS_KEYRING_BACKEND", "KEYRING_FILE_MASTER_KEY"
];

export function cliEnv(env = process.env) {
  // Keep the existing ACP keystore context, not the bridge token or RPC overrides.
  const selected = Object.fromEntries(acpCliEnvKeys.filter(key => typeof env[key] === "string").map(key => [key, env[key]]));
  return { ...selected, IS_TESTNET: "false", NODE_ENV: "production" };
}

const parse = value => { try { return JSON.parse(value); } catch { return null; } };

async function cli(args) {
  let reply;
  try {
    reply = await run("acp", [...args, "--json"], { env: cliEnv(), timeout: 120_000, maxBuffer: 512 * 1024 });
  } catch (error) {
    if (error.code === "ENOENT") throw Error("ACP_CLI_MISSING");
    const code = parse(error.stdout)?.code;
    if (safeErrors.has(code)) throw Error(code);
    throw Error("ACP_CLI_FAILED");
  }
  const data = parse(reply.stdout);
  if (!data || data.error) throw Error(safeErrors.has(data?.code) ? data.code : "ACP_CLI_FAILED");
  return data;
}

function createBridge() {
  const token = process.env.CONTEXTKIT_ACP_WORKER_TOKEN;
  if (!/^[a-f\d]{64}$/.test(token ?? "")) throw Error("ACP_WORKER_TOKEN_REQUIRED");
  return async (input, operation) => {
    const path = operation === "diagnose" ? "/diagnose" : operation === "quote-base-search" ? "/quote-base-search" : "/advance";
    const response = await fetch(input ? baseUrl + path : baseUrl, {
      method: input ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(90_000),
      headers: { Authorization: "Bearer " + token, ...(input && { "Content-Type": "application/json" }) },
      ...(input && { body: JSON.stringify(input) })
    });
    if (!response.ok) throw Error(response.status === 404 ? "ACP_BRIDGE_DISABLED_OR_UNAUTHORIZED" : "ACP_BRIDGE_FAILED");
    return response.json();
  };
}

export function jobRef(chainId, id) {
  const jobId = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
  return [8453, 4663].includes(chainId) && typeof jobId === "string" && /^[1-9]\d{0,77}$/.test(jobId) &&
    BigInt(jobId) < 2n ** 256n ? { chainId, jobId } : null;
}

export function offeringIssues(expected, actual) {
  if (!Array.isArray(expected) || expected.length !== 5 || !Array.isArray(actual)) return ["registry"];
  const normalized = name => typeof name === "string" ? name.toLowerCase().replace(/[-_]/g, "") : "";
  return expected.flatMap(spec => {
    const matches = actual.filter(offering => normalized(offering?.name) === normalized(spec.name));
    if (matches.length !== 1) return [`${spec.name}: ${matches.length ? "duplicate" : "missing"}`];
    const row = matches[0], issues = [];
    if (row.name !== spec.name) issues.push("name");
    if (!/^fixed$/i.test(row.priceType) || Number(row.priceValue) !== spec.priceMicros / 1_000_000) issues.push("price");
    if (typeof row.description !== "string" || !row.description.includes("https://contextkit.pro/api/virtuals-acp/intents") ||
      /discovery.only|does not (?:take|accept) payment/i.test(row.description)) issues.push("description");
    if (!Number.isInteger(row.slaMinutes) || row.slaMinutes < 5 || row.slaMinutes > 30) issues.push("sla");
    if (row.requiredFunds !== false) issues.push("requiredFunds");
    if (row.subscriptions != null && (!Array.isArray(row.subscriptions) || row.subscriptions.length)) issues.push("subscriptions");
    if (!spec.registry?.requirements || !isDeepStrictEqual(row.requirements, spec.registry.requirements)) issues.push("requirements");
    if (!spec.registry?.deliverable || !isDeepStrictEqual(row.deliverable, spec.registry.deliverable)) issues.push("deliverable");
    return issues.length ? [`${spec.name}: ${issues.join(", ")}`] : [];
  });
}

export const checkOfferings = (expected, actual) => offeringIssues(expected, actual).length === 0;

const refKey = ref => `${ref.chainId}:${ref.jobId}`;

export function listedProviderJobs(jobs, config) {
  return jobs.flatMap(job => {
    if (job?.legacy !== false || wallet(job.providerAddress) !== config.provider ||
      !config.buyers.includes(wallet(job.clientAddress))) return [];
    const ref = jobRef(job.chainId, job.onChainJobId);
    return ref ? [ref] : [];
  });
}

export function selectNextJob(pending, queued, previous) {
  const pick = (refs, after = "") => {
    const keys = [...refs.keys()].sort();
    const key = keys.find(key => key > after) ?? keys[0];
    return key ? { key, ref: refs.get(key) } : null;
  };
  const active = new Map(pending.map(ref => [refKey(ref), ref]));
  const intake = new Map([...queued].filter(([key]) => !active.has(key)));
  const useIntake = intake.size > 0 && (active.size === 0 || previous?.source === "pending");
  const source = useIntake ? "intake" : "pending";
  const chosen = pick(useIntake ? intake : active, previous?.[source]);
  return chosen ? { ...chosen, cursor: { ...previous, source, [source]: chosen.key } } : null;
}

export async function step({ ref, receipts, config, bridge, invoke = cli }) {
  if (!jobRef(ref.chainId, ref.jobId)) throw Error("ACP_INVALID_JOB");
  const flags = ["--job-id", ref.jobId, "--chain-id", String(ref.chainId)];
  const history = await invoke(["job", "history", ...flags]);
  const next = await bridge({ ref, history, ...(receipts && { receipts }) });
  if (next.status !== "quote" && next.status !== "submit") return next.status;
  const agent = await invoke(["agent", "whoami"]);
  if (!wallet(config.provider) || wallet(agent.walletAddress) !== wallet(config.provider)) throw Error("ACP_WRONG_AGENT");
  let args;
  if (next.status === "quote") {
    const currency = ref.chainId === 8453 ? "USDC" : "USDG";
    if (!Number.isSafeInteger(next.priceMicros) || next.priceMicros <= 0 || next.priceMicros > 990_000 || next.currency !== currency ||
      !config.expectedOfferings.some(offering => offering.priceMicros === next.priceMicros)) throw Error("ACP_WRITE_UNCERTAIN");
    const micros = next.priceMicros;
    const amount = Math.floor(micros / 1_000_000) + "." + String(micros % 1_000_000).padStart(6, "0");
    args = ["set-budget", "--amount", amount];
  } else {
    if (typeof next.deliverable !== "string" || next.deliverable.length > 256) throw Error("ACP_WRITE_UNCERTAIN");
    const d = parse(next.deliverable);
    if (d?.type !== "contextkit-acp-result" || !/^aci_[a-f0-9]{48}$/.test(d.intentId) ||
      !config.expectedOfferings.some(offering => offering.operations.includes(d.operation)) ||
      next.deliverable !== JSON.stringify({ type: d.type, intentId: d.intentId, operation: d.operation,
        note: "Use your original private ContextKit result credential after ACP settlement." })) throw Error("ACP_WRITE_UNCERTAIN");
    args = ["submit", "--deliverable", next.deliverable];
  }
  const output = await invoke(["provider", ...args, ...flags]);
  if (output?.success !== true || output.action !== args[0] || jobRef(ref.chainId, output.jobId)?.jobId !== ref.jobId) {
    throw Error("ACP_WRITE_UNCERTAIN");
  }
  return next.status === "quote" ? "quoted" : "submitted";
}

export async function diagnose({ ref, bridge, invoke = cli }) {
  if (!jobRef(ref.chainId, ref.jobId)) throw Error("ACP_INVALID_JOB");
  const history = await invoke(["job", "history", "--job-id", ref.jobId, "--chain-id", String(ref.chainId)]);
  const result = await bridge({ ref, history }, "diagnose");
  if (!diagnosticReasons.has(result?.reason)) throw Error("ACP_BRIDGE_FAILED");
  return result.reason;
}

export async function quoteNextBaseSearch({ after, config, bridge, invoke = cli, now = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), armed = () => {} }) {
  if (!jobRef(8453, after) || config.scope !== "one-live-canary-order" || config.buyers.length !== 1 ||
      config.buyers[0] !== config.buyer || config.pendingJobs.length !== 0) throw Error("ACP_QUOTE_NOT_ELIGIBLE");
  const later = async () => {
    const result = await invoke(["job", "list"]);
    if (!Array.isArray(result.jobs)) throw Error("ACP_CLI_FAILED");
    return listedProviderJobs(result.jobs, config).filter(ref => ref.chainId === 8453 && BigInt(ref.jobId) > BigInt(after));
  };
  if ((await later()).length) throw Error("ACP_QUOTE_EXISTING_JOB");
  const expires = now() + 6 * 60_000;
  armed();
  let selected;
  while (now() < expires) {
    const candidates = await later();
    if (candidates.length > 1 || (selected && candidates.some(ref => ref.jobId !== selected.jobId))) {
      throw Error("ACP_QUOTE_AMBIGUOUS_JOB");
    }
    selected ??= candidates[0];
    if (selected && candidates.length && now() < expires) {
      const flags = ["--job-id", selected.jobId, "--chain-id", "8453"];
      const history = await invoke(["job", "history", ...flags]);
      if (now() >= expires) break;
      const next = await bridge({ ref: selected, history }, "quote-base-search");
      if (next?.status === "quote") {
        if (next.priceMicros !== 50_000 || next.currency !== "USDC") throw Error("ACP_WRITE_UNCERTAIN");
        const output = await invoke(["provider", "set-budget", "--amount", "0.050000", ...flags]);
        if (output?.success !== true || output.action !== "set-budget" || jobRef(8453, output.jobId)?.jobId !== selected.jobId) {
          throw Error("ACP_WRITE_UNCERTAIN");
        }
        return selected.jobId;
      }
      if (!["waiting", "ignored"].includes(next?.status)) throw Error("ACP_QUOTE_NOT_ELIGIBLE");
    }
    await wait(Math.max(0, Math.min(10_000, expires - now())));
  }
  throw Error("ACP_QUOTE_TIMED_OUT");
}

async function watch(config, bridge, activeJobs) {
  const queue = new Map();
  const add = (chain, id) => {
    const ref = jobRef(chain, id);
    if (ref && queue.size < 32) queue.set(refKey(ref), ref);
  };
  for (const ref of listedProviderJobs(activeJobs, config)) add(ref.chainId, ref.jobId);
  const listener = spawn("acp", ["events", "listen", "--json"], { env: cliEnv(), stdio: ["ignore", "pipe", "ignore"] });
  const lines = createInterface({ input: listener.stdout });
  lines.on("line", line => {
    const event = parse(line);
    if (event?.legacy === false && Array.isArray(event.roles) && event.roles.includes("provider") &&
      (config.buyers.includes(wallet(event.entry?.event?.client)) || config.buyers.includes(wallet(event.entry?.from)))) {
      add(event.chainId, event.jobId);
    }
  });
  let busy = false;
  let cursor;
  let lastRefresh = Date.now();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (Date.now() - lastRefresh > 120_000) {
        const jobs = await cli(["job", "list"]);
        if (!Array.isArray(jobs.jobs)) throw Error("ACP_CLI_FAILED");
        for (const ref of listedProviderJobs(jobs.jobs, config)) add(ref.chainId, ref.jobId);
        lastRefresh = Date.now();
      }
      const live = workerConfig(await bridge(), config.provider);
      if (live.scope !== config.scope || !isDeepStrictEqual(live.buyers, config.buyers)) throw Error("ACP_WRONG_AGENT");
      const next = selectNextJob(live.pendingJobs, queue, cursor);
      if (!next) return;
      const { key, ref } = next;
      cursor = next.cursor;
      const result = await step({ config, ref, bridge });
      if (["quoted", "submitted", "completed", "review"].includes(result)) console.log(`ACP ${key} ${result}`);
      queue.delete(key);
      if (cursor.source === "intake" && result === "waiting") queue.set(key, ref);
    } catch (error) {
      console.error(safeErrors.has(error.message) ? error.message : "ACP_BRIDGE_FAILED");
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 15_000);
  try {
    console.log("ACP_MAINNET_LISTENER_STARTED");
    void tick();
    await new Promise((resolve, reject) => {
      listener.on("error", reject);
      listener.on("exit", () => reject(Error("ACP_LISTENER_STOPPED")));
      for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { resolve(); listener.kill(); });
    });
  } finally {
    clearInterval(timer);
    lines.close();
  }
}

export function workerConfig(config, provider) {
  const { buyer, buyers, scope } = config;
  const pendingJobs = config.pendingJobs;
  if (config.provider !== provider || !Array.isArray(buyers) || buyers.length < 1 || buyers.length > 8 ||
    buyers[0] !== buyer || buyers.some(value => !wallet(value) || wallet(value) !== value || value === provider) ||
    new Set(buyers).size !== buyers.length || scope !== (buyers.length === 1 ? "one-live-canary-order" : "bounded-buyer-cohort") ||
    !Array.isArray(pendingJobs) || pendingJobs.length > 8 ||
    pendingJobs.some(ref => !ref || typeof ref.jobId !== "string" || !jobRef(ref.chainId, ref.jobId))) throw Error("ACP_WRONG_AGENT");
  return config;
}

async function main(args) {
  if (args[0] === "diagnose") {
    const selected = args.length === 3 && jobRef(Number(args[1]), args[2]);
    if (!selected) throw Error("ACP_INVALID_JOB");
    const agent = await cli(["agent", "whoami"]);
    if (!wallet(agent.walletAddress)) throw Error("ACP_WRONG_AGENT");
    const bridge = createBridge();
    workerConfig(await bridge(), wallet(agent.walletAddress));
    console.log("ACP_DIAGNOSE | " + selected.chainId + ":" + selected.jobId + " | " + await diagnose({ ref: selected, bridge }));
    return;
  }
  const [mode = "check", flag, chain, id, ...hashes] = args;
  if (mode === "check" ? args.length > 1 : flag !== "--apply" || !["watch", "step", "quote-next-base"].includes(mode) ||
    (mode === "watch" && args.length !== 2) || (mode === "quote-next-base" && (args.length !== 3 || !jobRef(8453, chain)))) {
    throw Error("ACP_USAGE");
  }
  const selected = mode === "step" ? jobRef(Number(chain), id) : null;
  if (mode === "step" && (!selected || ![0, 1, 3].includes(hashes.length) || !hashes.every(txHash))) throw Error("ACP_INVALID_JOB");
  const agent = await cli(["agent", "whoami"]);
  if (!wallet(agent.walletAddress)) throw Error("ACP_WRONG_AGENT");
  const jobs = await cli(["job", "list"]);
  if (!Array.isArray(jobs.jobs)) throw Error("ACP_CLI_FAILED");
  const bridge = createBridge();
  const config = workerConfig(await bridge(), wallet(agent.walletAddress));
  const issues = offeringIssues(config.expectedOfferings, await cli(["offering", "list"]));
  if (issues.length) {
    for (const issue of issues) console.error(issue);
    throw Error("ACP_OFFERINGS_NOT_READY");
  }
  if (mode === "check") console.log("ACP_MAINNET_CHECK_OK | BASE_USDC + ROBINHOOD_USDG | NO_WRITES");
  if (mode === "quote-next-base") {
    const jobId = await quoteNextBaseSearch({ after: chain, config, bridge,
      armed: () => console.log("ACP_QUOTE_ARMED | BASE | AFTER=" + chain + " | MAX=360s | QUOTE_ONLY") });
    console.log("ACP_SEARCH_QUOTED | 8453 | " + jobId + " | 0.05 USDC | NO_FUNDING");
  }
  if (mode === "watch") await watch(config, bridge, jobs.jobs);
  if (selected) {
    const [fundingTxHash, submitTxHash, completeTxHash] = hashes;
    console.log(await step({ config, ref: selected, bridge, receipts: { fundingTxHash, submitTxHash, completeTxHash } }));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await main(process.argv.slice(2)).catch(error => {
    console.error(safeErrors.has(error.message) ? error.message : "ACP_BRIDGE_FAILED");
    process.exitCode = 1;
  });
}
