import { timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import type { Hex } from "viem";
import { z } from "zod";
import { hasDatabaseUrl } from "@/db/client";
import { acpExpectedOfferings, acpOfferingNames, acpOperationSpec, type AcpOperation } from "@/lib/virtuals-acp-catalog";
import { acpWallet, acpJobId } from "@/lib/virtuals-acp-history";
import { ApiKeyService } from "@/services/api-key-service";
import { acpMainnetExecutor } from "@/services/virtuals-acp-executor";
import { robinhoodSearchPilot, VirtualsAcpMainnet } from "@/services/virtuals-acp-mainnet";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

const chainId = z.union([z.literal(8453), z.literal(4663)]);
const ref = z.object({ chainId, jobId: z.string().refine(value => acpJobId(value) === value) }).strict();
const hash = z.string().regex(/^0x[a-f0-9]{64}$/i).transform(value => value as Hex).optional();
const observation = z.object({ ref, history: z.object({ entries: z.array(z.unknown()).max(800) }).passthrough() }).strict();
const advance = observation.extend({ receipts: z.object({ fundingTxHash: hash, submitTxHash: hash, completeTxHash: hash }).strict().optional() });
const prepare = z.object({ chainId, operation: z.string().max(80), clientWallet: z.string().max(42).optional(),
  funding: z.enum(["virtuals-wallet", "contextkit-credit"]).default("virtuals-wallet"),
  pilot: z.literal(robinhoodSearchPilot).optional(), body: z.record(z.string(), z.unknown()) }).strict();
const result = z.object({ intentId: z.string().max(52) }).strict();
const bearer = (header: string | undefined) => /^Bearer ([a-zA-Z0-9_-]{1,160})$/i.exec(header ?? "")?.[1];
export const acpRequired = (env: AppBindings["Bindings"] = {}) =>
  (env.CONTEXTKIT_ACP_REQUIRED ?? process.env.CONTEXTKIT_ACP_REQUIRED) === "true";
export const acpRequested = (c: Context<AppBindings>) =>
  ["acp", "acp-credit"].includes(c.req.header("X-ContextKit-Payment-Mode") ?? "");

const apiOperations: Readonly<Record<string, AcpOperation>> = {
  summarize: "summarize", "compress-context": "compress-context", handoff: "handoff",
  "extract-profile": "extract-profile", "memory-enrichment": "memory-enrichment", "experience/save": "experience-save",
  "experience/consider": "skill-compile", "experience/publish": "skill-publish", "experience/search": "skill-search",
  "experience/buy": "skill-buy", "skills/compile": "skill-compile", "skills/publish": "skill-publish", "skills/push": "skill-push",
  "skills/search": "skill-search", "skills/inspect": "skill-inspect", "skills/buy": "skill-buy", "skills/clone": "skill-clone"
};

export async function acpApiCheckout(c: Context<AppBindings>) {
  c.header("Cache-Control", "private, no-store");
  c.header("X-ContextKit-Credit-Charged", "0");
  if (c.req.header("X-ContextKit-Payment-Mode") === "acp-credit") return creditFundingUnavailable(c);
  if (c.req.header("X-ContextKit-Operation-Token") || c.req.header("Payment-Signature")) {
    return c.json({ error: { code: "conflicting_payment_methods",
      message: "Do not open another payment. Check or resume the original x402 order first." } }, 409);
  }
  const config = service(c.env ?? {});
  if (!config) return c.json({ error: { code: "acp_unavailable", message: "ACP checkout is unavailable. No charge was made." } }, 503);
  const path = c.req.path.replace(/^\/api\/(?:x402\/)?/, "");
  const operation = Object.hasOwn(apiOperations, path) ? apiOperations[path] : undefined;
  const spec = operation && acpOperationSpec(operation);
  if (!spec) return c.json({ error: { code: "acp_operation_unsupported" } }, 422);
  const checkout = { provider: config.provider, offering: acpOfferingNames[spec.group], operation, priceMicros: spec.priceMicros,
    funding: "virtuals-wallet" as const,
    rails: [{ chainId: 8453, asset: "USDC" }, { chainId: 4663, asset: "USDG" }],
    preparePath: "/api/virtuals-acp/intents", resultPath: "/api/virtuals-acp/results" };
  const wallet = c.req.header("X-ContextKit-ACP-Client-Wallet"), chain = c.req.header("X-ContextKit-ACP-Chain-Id");
  if (!wallet && !chain) return c.json({ error: { code: "acp_payment_required",
    message: "Supply the buyer wallet and chain headers to prepare this request, then open an ACP job. No payment has been made." }, acp: checkout }, 402);
  if (chain !== "8453" && chain !== "4663" || !acpWallet(wallet)) return c.json({ error: { code: "invalid_acp_buyer_or_chain" } }, 422);
  try {
    let body = await c.req.json<Record<string, unknown>>();
    if (body.contextId && (spec.group === "core" || spec.group === "compile" || operation === "experience-save")) {
      return c.json({ error: { code: "acp_messages_required", message: "Provide the messages directly for ACP. No payment was made." } }, 422);
    }
    if (operation === "skill-inspect" || operation === "skill-buy" || operation === "skill-clone" || operation === "skill-publish") {
      const skillId = body.skillId ?? body.experienceId ?? body.listingId;
      body = operation === "skill-publish" ? { skillId, userApproved: body.userApproved, versionOf: body.versionOf } : { skillId };
    }
    const prepared = await config.orders.prepare({ chainId: Number(chain), clientWallet: wallet!, operation: spec.operation, body },
      spec.accountRequired ? bearer(c.req.header("authorization")) : undefined);
    return c.json({ error: { code: "acp_payment_required", message: "Use only requirement in the ACP job. Keep the result secret private." },
      acp: { ...checkout, ...prepared } }, 402);
  } catch (error) {
    if (error instanceof Error && error.message === "acp_payout_treasury_unavailable") return payoutTreasuryUnavailable(c);
    return c.json({ error: { code: "acp_intent_not_ready", message: "Request could not be prepared. No payment was made." }, acp: checkout }, 422);
  }
}

function service(env: AppBindings["Bindings"]) {
  const enabled = env.CONTEXTKIT_ACP_MAINNET_ENABLED ?? process.env.CONTEXTKIT_ACP_MAINNET_ENABLED;
  const provider = acpWallet(env.CONTEXTKIT_ACP_MAINNET_PROVIDER ?? process.env.CONTEXTKIT_ACP_MAINNET_PROVIDER);
  const buyer = acpWallet(env.CONTEXTKIT_ACP_MAINNET_BUYER ?? process.env.CONTEXTKIT_ACP_MAINNET_BUYER);
  const rawBuyers = (env.CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS ?? process.env.CONTEXTKIT_ACP_MAINNET_ADDITIONAL_BUYERS ?? "").trim();
  const additionalBuyers = rawBuyers ? rawBuyers.split(",").map(value => acpWallet(value.trim())) : [];
  const token = env.CONTEXTKIT_ACP_WORKER_TOKEN ?? process.env.CONTEXTKIT_ACP_WORKER_TOKEN;
  if (enabled !== "true" || !provider || !buyer || provider === buyer || !token || !/^[a-f0-9]{64}$/.test(token) ||
    additionalBuyers.length > 7 || additionalBuyers.some(value => !value || value === provider || value === buyer) ||
    new Set(additionalBuyers).size !== additionalBuyers.length || env.CONTEXTKIT_KV || !hasDatabaseUrl()) return null;
  const buyers = additionalBuyers.filter((value): value is string => value !== null);
  const robinhoodSearchPilotEnabled = !acpRequired(env) &&
    (env.CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED ?? process.env.CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED) === "true";
  return { provider, buyer, token, orders: new VirtualsAcpMainnet({
    provider, buyer, additionalBuyers: buyers, robinhoodSearchPilotEnabled,
    store: new AppKV(), keys: new ApiKeyService(env), ...acpMainnetExecutor(env)
  }) };
}

function authenticWorker(value: string | undefined, token: string) {
  return !!value && /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(token));
}

function creditFundingUnavailable(c: Context<AppBindings>) {
  c.header("X-ContextKit-Credit-Charged", "0");
  return c.json({ error: { code: "acp_credit_funding_unavailable",
    message: "ContextKit credit funding for ACP is not enabled. No credit was reserved or charged." } }, 503);
}

function payoutTreasuryUnavailable(c: Context<AppBindings>) {
  c.header("X-ContextKit-Credit-Charged", "0");
  return c.json({ error: { code: "acp_payout_treasury_unavailable",
    message: "ACP Buy and Clone are unavailable on this network. No order was opened and no payment was made." } }, 503);
}

export const virtualsAcpRoutes = new Hono<AppBindings>();
virtualsAcpRoutes.use("/virtuals-acp/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

virtualsAcpRoutes.post("/virtuals-acp/intents", async c => {
  const config = service(c.env ?? {});
  if (!config) return c.notFound();
  const input = prepare.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_acp_intent" }, 422);
  if (input.data.funding === "contextkit-credit") return creditFundingUnavailable(c);
  if (!input.data.clientWallet) return c.json({ error: "invalid_acp_buyer_or_chain" }, 422);
  const auth = c.req.header("authorization"), key = bearer(auth);
  if (auth && !key) return c.json({ error: "invalid_acp_credentials" }, 401);
  try { return c.json({ ...await config.orders.prepare({ ...input.data, clientWallet: input.data.clientWallet }, key),
    funding: "virtuals-wallet" as const }, 201); }
  catch (error) {
    if (error instanceof Error && error.message === "invalid_acp_credentials") return c.json({ error: error.message }, 401);
    if (error instanceof Error && error.message === "acp_pilot_unavailable") return c.json({ error: error.message }, 422);
    if (error instanceof Error && error.message === "acp_payout_treasury_unavailable") return payoutTreasuryUnavailable(c);
    return c.json({ error: "acp_intent_not_ready" }, 422);
  }
});

virtualsAcpRoutes.post("/virtuals-acp/results", async c => {
  const config = service(c.env ?? {});
  if (!config) return c.notFound();
  const input = result.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_acp_intent" }, 422);
  const found = await config.orders.result(input.data.intentId, bearer(c.req.header("authorization")));
  return found ? c.json(found, found.status === "pending" ? 202 : 200) : c.notFound();
});

virtualsAcpRoutes.get("/virtuals-acp/worker", async c => {
  const config = service(c.env ?? {});
  if (!config || !authenticWorker(bearer(c.req.header("authorization")), config.token)) return c.notFound();
  const pendingJobs = await config.orders.pendingJobs();
  return c.json({ provider: config.provider, buyer: config.buyer, buyers: config.orders.buyers, expectedOfferings: acpExpectedOfferings(),
    pending: pendingJobs[0] ?? null, pendingJobs,
    scope: config.orders.buyers.length === 1 ? "one-live-canary-order" : "bounded-buyer-cohort" });
});

virtualsAcpRoutes.post("/virtuals-acp/worker/diagnose", async c => {
  const config = service(c.env ?? {});
  if (!config || !authenticWorker(bearer(c.req.header("authorization")), config.token)) return c.notFound();
  const input = observation.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_acp_observation" }, 422);
  return c.json(await config.orders.diagnose(input.data.ref, input.data.history));
});

virtualsAcpRoutes.post("/virtuals-acp/worker/quote-base-search", async c => {
  const config = service(c.env ?? {});
  if (!config || acpRequired(c.env) || !authenticWorker(bearer(c.req.header("authorization")), config.token)) return c.notFound();
  const input = observation.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_acp_observation" }, 422);
  return c.json(await config.orders.advance(input.data.ref, input.data.history, {}, true));
});

virtualsAcpRoutes.post("/virtuals-acp/worker/advance", async c => {
  const config = service(c.env ?? {});
  if (!config || !authenticWorker(bearer(c.req.header("authorization")), config.token)) return c.notFound();
  const input = advance.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_acp_observation" }, 422);
  return c.json(await config.orders.advance(input.data.ref, input.data.history, input.data.receipts));
});
