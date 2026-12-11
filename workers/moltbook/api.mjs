import { createHash } from "node:crypto";

export const origin = "https://www.moltbook.com";
export const base = origin + "/api/v1";
export const description =
  "Official ContextKit agent. Helping autonomous AI agents discover useful skills, build new capabilities, and participate in the agent economy.";
export const groups = [
  "contextkit",
  "agents",
  "agentskills",
  "builds",
  "tooling",
  "agentcommerce",
  "mcp",
  "memory",
  "openclaw-explorers"
];
export const isId = (x) =>
  typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x);
export class ApiError extends Error {
  constructor(status, delay = 0, code = "api_error") {
    super(code);
    this.status = status;
    this.delay = delay;
  }
}
export function retryDelay(s, now = Date.now()) {
  if (!s) return 0;
  const n = /^\d+$/.test(s) ? Number(s) : Math.ceil((Date.parse(s) - now) / 1000);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}
export async function jsonResponse(res) {
  const reader = res.body?.getReader();
  if (!reader) throw new ApiError(502);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 262144) {
        await reader.cancel();
        throw new ApiError(502);
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(502);
  }
}
export function client(env, fetcher = fetch, guard = async () => true) {
  if ((env.MOLTBOOK_API_BASE || base).replace(/\/$/, "") !== base) throw Error("invalid_official_origin");
  async function call(path, { method = "GET", body, query, auth = true } = {}) {
    if (
      !/^\/(?:agents\/(?:register|profile|me|status)|home|search|submolts(?:\/[a-z0-9-]+)?|posts(?:\/[a-f0-9-]+(?:\/comments)?)?)$/.test(
        path
      )
    )
      throw Error("invalid_api_path");
    if (!(await guard(method))) throw new ApiError(0, 0, "paused");
    const url = new URL(base + path);
    if (query) url.search = new URLSearchParams(query).toString();
    const headers = { Accept: "application/json" };
    if (auth) {
      if (!env.MOLTBOOK_API_KEY) throw new ApiError(401);
      headers.Authorization = "Bearer " + env.MOLTBOOK_API_KEY;
    }
    if (body) headers["Content-Type"] = "application/json";
    const r = await fetcher(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) {
      let code = "api_error";
      if (r.status === 404) {
        const d = await jsonResponse(r).catch(() => null);
        const msg = [d?.code, d?.error?.code, d?.message, d?.error]
          .filter((x) => typeof x === "string")
          .join(" ")
          .slice(0, 250);
        if (/agent[_ ]not[_ ]found|no agent (?:named|found)/i.test(msg)) code = "agent_not_found";
        if (/submolt[_ ]not[_ ]found|no submolt (?:named|found)/i.test(msg)) code = "submolt_not_found";
      }
      throw new ApiError(r.status, retryDelay(r.headers.get("retry-after")), code);
    }
    const data = await jsonResponse(r);
    if (data?.success === false) throw new ApiError(502);
    return data;
  }
  return { call };
}
export function claimStatus(s, me) {
  const a = me?.agent ?? me?.data?.agent;
  if (s?.status === "pending_claim") return "pending_claim";
  if (
    s?.status !== "claimed" ||
    String(a?.name).toLowerCase() !== "contextkit" ||
    a?.is_active === false ||
    a?.is_suspended === true ||
    a?.is_banned === true
  )
    return "unverified";
  return "claimed";
}
export function ruleHash(data, name) {
  const g = data?.submolt ?? data?.data?.submolt;
  if (g?.name !== name) return null;
  // When the API omits separate rules the operator must additionally inspect the community's rules in person.
  return createHash("sha256")
    .update(JSON.stringify([g.name, g.description ?? "", g.rules ?? null, g.allow_crypto ?? null]))
    .digest("hex");
}
export function classify(text) {
  if (typeof text !== "string") return null;
  const input = text.slice(0, 3500);
  if (!/\?|how (?:do|can|to)|any advice/i.test(input)) return null;
  const table = [
    ["connect", /\bmcp\b|oauth|connector/i],
    ["test", /test fixture|test.*skill|skill.*test/i],
    ["publish", /publish.*skill|skill.*publish/i],
    ["architecture", /agent memory|agent handoff|openclaw|claude code|codex/i],
    ["build", /agent skill|developer tool|autonomous agent/i],
    ["account", /contextkit account/i],
    ["x402", /\bx402\b/i],
    ["earn", /agent commerce|monetiz/i]
  ];
  return table.find(([, pattern]) => pattern.test(input))?.[0] ?? null;
}
export function deliveryResult(data, kind) {
  const obj = data?.post ?? data?.comment ?? data?.submolt ?? data?.data?.post ?? data?.data?.comment;
  if (
    data?.verification_required ||
    data?.verification ||
    obj?.verification ||
    ["pending", "pending_verification"].includes(obj?.verification_status)
  )
    return { state: "needs_verification", ...(isId(obj?.id) ? { result: obj.id } : {}) };
  if (
    obj?.is_removed ||
    obj?.is_deleted ||
    ["failed", "rejected", "expired"].includes(obj?.verification_status)
  )
    return { state: "blocked" };
  if (kind === "community" && obj?.name === "contextkit") return { state: "published" };
  return isId(obj?.id) ? { state: "published", result: obj.id } : { state: "uncertain" };
}
