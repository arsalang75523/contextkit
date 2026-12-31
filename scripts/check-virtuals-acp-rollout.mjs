import { pathToFileURL } from "node:url";

const origin = "http://127.0.0.1:3000";
const names = ["contextkit_buy", "contextkit_compile", "contextkit_core", "contextkit_search", "contextkit_write"];
const wallet = value => /^0x(?!0{40}$)[a-f0-9]{40}$/.test(value ?? "") ? value : null;
const address = value => wallet(value?.trim().toLowerCase());

async function readJson(fetcher, path, headers) {
  try {
    const response = await fetcher(origin + path, { headers, signal: AbortSignal.timeout(5_000), redirect: "error" });
    if (response.ok) return { status: response.status, data: await response.json() };
    return { status: response.status };
  } catch { return { status: null }; }
}

export async function acpRolloutReport(env, fetcher = fetch) {
  const token = env.CONTEXTKIT_ACP_WORKER_TOKEN;
  const provider = address(env.CONTEXTKIT_ACP_MAINNET_PROVIDER);
  const globalRequired = env.CONTEXTKIT_ACP_REQUIRED === "true";
  const mainnetEnabled = env.CONTEXTKIT_ACP_MAINNET_ENABLED === "true";
  const safeToken = /^[a-f0-9]{64}$/.test(token ?? "");
  const [ready, bridge] = await Promise.all([
    readJson(fetcher, "/api/ready"),
    mainnetEnabled && safeToken ? readJson(fetcher, "/api/virtuals-acp/worker", { Authorization: "Bearer " + token }) : null
  ]);
  const attached = bridge?.data;
  const catalog = Array.isArray(attached?.expectedOfferings)
    ? attached.expectedOfferings.map(item => item?.name).sort() : [];
  const buyers = attached?.buyers;
  const pending = attached?.pendingJobs;
  const validBridge = !!provider && provider === attached?.provider &&
    Array.isArray(buyers) && buyers.length >= 1 && buyers.length <= 8 &&
    new Set(buyers).size === buyers.length && buyers.every(value => wallet(value) && value !== provider) &&
    buyers[0] === attached.buyer && Array.isArray(pending) &&
    pending.length <= buyers.length && pending.every(ref => [8453, 4663].includes(ref?.chainId) && /^[1-9][0-9]*$/.test(ref?.jobId ?? "")) &&
    (attached.scope === (buyers.length === 1 ? "one-live-canary-order" : "bounded-buyer-cohort"));
  const buy = key => {
    const sender = address(env[key]);
    if (!provider || !sender) return "wallet-not-configured";
    return provider === sender ? "treasury-matches-provider" : "treasury-mismatch";
  };
  return {
    readOnly: true,
    appReady: ready.data?.status === "ready",
    routing: { mainnetEnabled, globalRequired, privateRobinhoodSearchPilot: !globalRequired && env.CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED === "true" },
    bridge: {
      status: !mainnetEnabled ? "disabled" : !safeToken ? "token-not-configured" : validBridge ? "verified" : "unavailable",
      scope: validBridge ? attached.scope : null,
      buyerCount: validBridge ? buyers.length : null,
      pendingCount: validBridge ? pending.length : null,
      catalogMatches: validBridge && JSON.stringify(catalog) === JSON.stringify(names)
    },
    buyCloneTreasury: {
      base: buy("CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM"),
      robinhood: buy("CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM")
    },
    creditFundedAcp: "not-enabled",
    sellerClaims: env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED === "true" ? "manual" : "disabled",
    liveSignerAndSettlementVerified: false
  };
}

if (process.argv[1] === "-" || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  console.log(JSON.stringify(await acpRolloutReport(process.env), null, 2));
}
