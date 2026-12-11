import { timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AppBindings } from "@/types/bindings";
import { AccountService } from "@/services/account-service";
import { db } from "@/db/client";
import { campaignVisits } from "@/db/schema";
import { entrySchema, slugSchema } from "@/lib/builder-campaign";
import { targetSchema, topicSchema, uuid } from "@/lib/ambassador-policy";
import { isAmbassadorOperator } from "@/lib/ambassador-role";
import * as C from "@/services/builder-campaign";
import * as A from "@/services/ambassador";

export const ambassadorRoutes = new Hono<AppBindings>();
type Ctx = Context<AppBindings>;
export function authorizeWorker(value: string | undefined, secret: string | undefined) {
  if (!secret || secret.length < 32 || !value?.startsWith("Bearer ")) return false;
  const a = Buffer.from(value.slice(7)),
    b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function session(c: Ctx) {
  const s = await new AccountService(c.env ?? {}).getSession(getCookie(c, "ck_session"));
  if (!s?.accountId) throw new HTTPException(401, { message: "Sign in with a dashboard account." });
  return s.accountId;
}
function sameOrigin(c: Ctx) {
  const allowed = new URL(process.env.CONTEXTKIT_BASE_URL || c.req.url).origin;
  if (c.req.header("origin") !== allowed)
    throw new HTTPException(403, { message: "Same-origin action required." });
}
ambassadorRoutes.use("/ambassador/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
ambassadorRoutes.onError((e, c) => {
  if (e instanceof z.ZodError) return c.json({ error: "invalid_input" }, 422);
  if (e instanceof C.CampaignError || e instanceof A.AmbassadorError)
    return c.json({ error: e.message }, e.message === "not_found" ? 404 : 409);
  if (e instanceof HTTPException) return c.json({ error: "request_refused" }, e.status);
  console.error("Ambassador operation failed", { requestId: c.get("requestId") });
  return c.json({ error: "community_service_unavailable" }, 503);
});
ambassadorRoutes.use("/ambassador/admin/*", async (c, next) => {
  if (!isAmbassadorOperator(await session(c)))
    throw new HTTPException(403, { message: "Operator role required." });
  if (c.req.method !== "GET") sameOrigin(c);
  await next();
});
ambassadorRoutes.use("/ambassador/internal/*", async (c, next) => {
  if (!authorizeWorker(c.req.header("authorization"), process.env.AMBASSADOR_WORKER_TOKEN))
    throw new HTTPException(403);
  await next();
});
async function body(c: Ctx) {
  if (!c.req.header("content-type")?.startsWith("application/json")) throw new HTTPException(415);
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400);
  }
}
const hash = z.string().regex(/^(?:[a-f0-9]{64}|absent|unavailable)$/);
const parsers = {
  configure: z
    .object({
      paused: z.boolean().optional(),
      dryRun: z.boolean().optional(),
      permission: z
        .string()
        .regex(/^(?:[A-Za-z0-9][A-Za-z0-9_.:/ -]{3,119})?$/)
        .optional(),
      target: targetSchema.optional(),
      hash: hash.optional()
    })
    .strict(),
  decision: z.object({ id: uuid, action: z.enum(["approve", "release", "reject"]) }).strict(),
  draft: z.object({ target: targetSchema, topic: topicSchema }).strict(),
  showcase: z.object({ id: z.string().regex(/^exp_[a-f0-9]{24}$/) }).strict(),
  slug: z.object({ slug: slugSchema }).strict()
};
ambassadorRoutes.get("/ambassador/admin/status", async (c) => c.json(await A.operatorView()));
ambassadorRoutes.get("/ambassador/admin/insights", async (c) => c.json(await A.insights()));
ambassadorRoutes.get("/ambassador/admin/board/:slug", async (c) => {
  const slug = slugSchema.parse(c.req.param("slug"));
  return c.json({ ...(await C.campaignView(slug)), submissions: await C.reviewEntries(slug) });
});
ambassadorRoutes.post("/ambassador/admin/:action", async (c) => {
  const a = c.req.param("action"),
    v = await body(c);
  if (a === "configure") await A.configure(parsers.configure.parse(v));
  else if (a === "decision") {
    const d = parsers.decision.parse(v);
    await A.decision(d.id, d.action);
  } else if (a === "draft" || a === "assist") {
    const d = parsers.draft.parse(v);
    await (a === "assist" ? A.assistedDraft : A.suggestTopic)(d.topic, d.target);
  } else if (a === "showcase") await A.showcase(parsers.showcase.parse(v).id);
  else if (a === "reconcile") await A.reconcile(uuid.parse(v.id), uuid.parse(v.result));
  else if (a === "create") await C.createCampaign(C.creation.parse(v));
  else if (a === "start") await C.startCampaign(parsers.slug.parse(v).slug);
  else if (a === "confirm") await C.campaignView(parsers.slug.parse(v).slug, true);
  else throw new HTTPException(404);
  return c.json({ ok: true });
});
ambassadorRoutes.post("/ambassador/internal/:action", async (c) => {
  const a = c.req.param("action"),
    v = await body(c);
  switch (a) {
    case "begin":
    case "policy":
      return c.json(await A.checkPolicy(a === "begin"));
    case "claim":
      return c.json(await A.recordClaim(z.enum(["claimed", "pending_claim", "unverified"]).parse(v.status)));
    case "posts":
      return c.json({ posts: await A.knownPosts() });
    case "rules":
      await A.observeRule(targetSchema.parse(v.target), hash.parse(v.hash));
      break;
    case "suggest":
      await A.suggestTopic(
        topicSchema.parse(v.topic),
        targetSchema.parse(v.target),
        uuid.parse(v.post),
        uuid.optional().parse(v.parent),
        true
      );
      break;
    case "take":
      return c.json({ draft: await A.take() });
    case "dispatch":
      return c.json({ allowed: await A.dispatchAllowed(uuid.parse(v.id)) });
    case "delivery":
      await A.delivery(
        uuid.parse(v.id),
        z.enum(["published", "needs_verification", "uncertain", "blocked"]).parse(v.state),
        uuid.optional().parse(v.result)
      );
      break;
    case "failure":
      await A.failure(
        z.enum(["rate_limited", "external_unavailable", "paused"]).parse(v.reason),
        z.number().int().min(1).max(31536000).parse(v.seconds)
      );
      break;
    case "success":
      await A.succeeded();
      break;
    default:
      throw new HTTPException(404);
  }
  return c.json({ ok: true });
});
ambassadorRoutes.get("/ambassador/campaigns", async (c) => c.json({ campaigns: await C.listCampaigns() }));
ambassadorRoutes.get("/ambassador/campaigns/:slug", async (c) => {
  return c.json(C.publicCampaign(await C.campaignView(slugSchema.parse(c.req.param("slug")))));
});
ambassadorRoutes.post("/ambassador/campaigns/:slug/connect", async (c) => {
  sameOrigin(c);
  await C.requestMcpCheck(slugSchema.parse(c.req.param("slug")), await session(c));
  return c.json({ ok: true });
});
ambassadorRoutes.post("/ambassador/campaigns/:slug/entries", async (c) => {
  sameOrigin(c);
  const owner = await session(c);
  await C.submitSkill(slugSchema.parse(c.req.param("slug")), owner, entrySchema.parse(await body(c)));
  return c.json({ ok: true });
});
ambassadorRoutes.post("/ambassador/campaigns/:slug/visit", async (c) => {
  sameOrigin(c);
  const campaign = slugSchema.parse(c.req.param("slug")),
    source = z.enum(["moltbook", "x", "marketplace"]).parse((await body(c)).source);
  await db()
    .insert(campaignVisits)
    .values({ campaign, day: new Date().toISOString().slice(0, 10), source, hits: 1 })
    .onConflictDoUpdate({
      target: [campaignVisits.campaign, campaignVisits.day, campaignVisits.source],
      set: { hits: sql`builder_referrals.hits+1` }
    });
  return c.json({ ok: true });
});
