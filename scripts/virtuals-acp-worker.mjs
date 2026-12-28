import { execFile, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const baseUrl = "https://contextkit.pro/api/virtuals-acp/worker";
const wallet = value => typeof value === "string" && /^0x(?!0{40}$)[a-f\d]{40}$/i.test(value) ? value.toLowerCase() : null;
const txHash = value => typeof value === "string" && /^0x[a-f\d]{64}$/i.test(value);
const safeErrors = new Set(["NO_SIGNER", "NO_ACTIVE_AGENT", "NOT_AUTHENTICATED", "ACP_CLI_MISSING", "ACP_CLI_FAILED",
  "ACP_BRIDGE_DISABLED_OR_UNAUTHORIZED", "ACP_WRONG_AGENT", "ACP_OFFERINGS_NOT_READY", "ACP_WRITE_UNCERTAIN", "ACP_BRIDGE_FAILED", "ACP_LISTENER_STOPPED",
  "ACP_WORKER_TOKEN_REQUIRED", "ACP_INVALID_JOB", "ACP_USAGE"]);

function cliEnv() {
  const { PATH, HOME, ACP_CONFIG_DIR, LANG, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
  return { PATH, HOME, ACP_CONFIG_DIR, LANG, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS, IS_TESTNET: "false", NODE_ENV: "production" };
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
  return async (input) => {
    const response = await fetch(input ? baseUrl + "/advance" : baseUrl, {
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

export function checkOfferings(expected, actual) {
  if (!Array.isArray(expected) || expected.length !== 5 || !Array.isArray(actual)) return false;
  const normalized = name => typeof name === "string" ? name.toLowerCase().replace(/[-_]/g, "") : "";
  return expected.every(spec => {
    const matches = actual.filter(offering => normalized(offering.name) === normalized(spec.name));
    const row = matches[0], price = Number(row?.priceValue);
    return matches.length === 1 && row && /^(?:fixed)$/i.test(row.priceType) && Number.isFinite(price) &&
      price === spec.priceMicros / 1_000_000 && typeof row.description === "string" &&
      !/discovery.only|does not (?:take|accept) payment/i.test(row.description);
  });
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

async function watch(config, bridge, activeJobs) {
  const queue = new Map();
  const add = (chain, id) => {
    const ref = jobRef(chain, id);
    if (ref && queue.size < 16) queue.set(`${chain}:${ref.jobId}`, ref);
  };
  for (const job of activeJobs) {
    if (wallet(job.clientAddress) === config.buyer && wallet(job.providerAddress) === config.provider) add(job.chainId, job.onChainJobId);
  }
  const listener = spawn("acp", ["events", "listen", "--json"], { env: cliEnv(), stdio: ["ignore", "pipe", "ignore"] });
  const lines = createInterface({ input: listener.stdout });
  lines.on("line", line => {
    const event = parse(line);
    if (event?.legacy === false && Array.isArray(event.roles) && event.roles.includes("provider") &&
      (wallet(event.entry?.event?.client) === config.buyer || wallet(event.entry?.from) === config.buyer)) {
      add(event.chainId, event.jobId);
    }
  });
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const pending = (await bridge()).pending;
      const next = pending ? [`${pending.chainId}:${pending.jobId}`, pending] : queue.entries().next().value;
      if (!next) return;
      const [key, ref] = next;
      const result = await step({ config, ref, bridge });
      if (["quoted", "submitted", "completed", "review"].includes(result)) console.log(`ACP ${key} ${result}`);
      queue.delete(key);
      if (!pending && result === "waiting") queue.set(key, ref);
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

async function main(args) {
  const [mode = "check", flag, chain, id, ...hashes] = args;
  if (mode === "check" ? args.length > 1 : flag !== "--apply" || !["watch", "step"].includes(mode) ||
    (mode === "watch" && args.length !== 2)) throw Error("ACP_USAGE");
  const selected = mode === "step" ? jobRef(Number(chain), id) : null;
  if (mode === "step" && (!selected || ![0, 1, 3].includes(hashes.length) || !hashes.every(txHash))) throw Error("ACP_INVALID_JOB");
  const agent = await cli(["agent", "whoami"]);
  if (!wallet(agent.walletAddress)) throw Error("ACP_WRONG_AGENT");
  const jobs = await cli(["job", "list"]);
  if (!Array.isArray(jobs.jobs)) throw Error("ACP_CLI_FAILED");
  const bridge = createBridge();
  const config = await bridge();
  if (config.provider !== wallet(agent.walletAddress) || !wallet(config.buyer) || config.buyer === config.provider ||
    config.scope !== "one-live-canary-order") throw Error("ACP_WRONG_AGENT");
  if (!checkOfferings(config.expectedOfferings, await cli(["offering", "list"]))) throw Error("ACP_OFFERINGS_NOT_READY");
  if (mode === "check") console.log("ACP_MAINNET_CHECK_OK | BASE_USDC + ROBINHOOD_USDG | NO_WRITES");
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
