import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { competitions, submissions, kvStore } from "@/db/schema";
import {
  entrySchema,
  leaderboard,
  rulesSchema,
  slugSchema,
  within,
  type Entry,
  type Sale
} from "@/lib/builder-campaign";
import { z } from "zod";

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Campaign = typeof competitions.$inferSelect;
export class CampaignError extends Error {}
export const creation = z
  .object({ slug: slugSchema, title: z.string().trim().min(3).max(100), rules: rulesSchema })
  .strict();
export async function createCampaign(input: z.infer<typeof creation>) {
  const rows = await db()
    .insert(competitions)
    .values(creation.parse(input))
    .onConflictDoNothing()
    .returning({ slug: competitions.slug });
  if (!rows.length) throw new CampaignError("slug_in_use");
}
async function locked(t: Tx, slug: string) {
  const [c] = await t.select().from(competitions).where(eq(competitions.slug, slug)).for("update");
  if (!c) throw new CampaignError("not_found");
  return c;
}
export async function startCampaign(slug: string) {
  return db().transaction(async (t) => {
    const c = await locked(t, slug);
    if (c.state !== "draft") throw new CampaignError("not_a_draft");
    const r = rulesSchema.parse(c.rules);
    await t
      .update(competitions)
      .set({ state: "open", starts: sql`now()`, ends: sql`now()+${r.days}*interval '24 hours'` })
      .where(eq(competitions.slug, slug));
  });
}
export async function requestMcpCheck(slug: string, owner: string) {
  const [c] = await db().select().from(competitions).where(eq(competitions.slug, slug));
  if (c?.state !== "open" || !c.ends || +c.ends <= Date.now()) throw new CampaignError("entries_closed");
  const key = "builder-mcp-optin:" + owner;
  await db()
    .insert(kvStore)
    .values({
      key,
      value: { status: "waiting" },
      expiresAt: new Date(Math.min(+c.ends, Date.now() + 86400000))
    })
    .onConflictDoUpdate({
      target: kvStore.key,
      set: { value: { status: "waiting" }, expiresAt: new Date(Math.min(+c.ends, Date.now() + 86400000)) },
      setWhere: sql`${kvStore.expiresAt}<=now()`
    });
}
export async function submitSkill(slug: string, owner: string, input: z.infer<typeof entrySchema>) {
  const { alias, marketplace, share } = entrySchema.parse(input),
    id = marketplace.split("/").pop()!;
  return db().transaction(async (t) => {
    const c = await locked(t, slug);
    const now = Date.now();
    if (c.state !== "open" || !c.starts || !c.ends || now < c.starts.getTime() || now >= c.ends.getTime())
      throw new CampaignError("entries_closed");
    const [proof] = await t
      .select({ key: kvStore.key })
      .from(kvStore)
      .where(sql`key=${"builder-mcp-optin:" + owner} and expires_at>now() and value->>'status'='connected'`);
    if (!proof) throw new CampaignError("enable_mcp_check_then_connect_your_agent");
    const [e] = await t.execute<{
      created: string;
      published: string;
    }>(sql`select value->>'createdAt' created,value->>'publishedAt' published from kv_store
      where key=${"experience:" + id} and value->>'ownerId'=${owner} and value->>'visibility'='public' and value->>'kind'='verified-skill'
      and value#>>'{validation,eligible}'='true' and value#>>'{repository,validation,publishEligible}'='true'
      and value#>>'{moderation,status}' is distinct from 'suspended' and exists(select from kv_store where key=${"experience-public:" + id})`);
    if (!e || ![e.created, e.published].every((d) => within(d, +c.starts!, Math.min(+c.ends!, now + 1))))
      throw new CampaignError("eligible_owned_public_skill_required");
    const [existing] = await t
      .select()
      .from(submissions)
      .where(and(eq(submissions.campaign, slug), eq(submissions.owner, owner)))
      .limit(1);
    if (existing && existing.alias !== alias) throw new CampaignError("use_your_existing_public_alias");
    await t
      .insert(submissions)
      .values({ campaign: slug, owner, alias, social: share, skill: id })
      .onConflictDoNothing();
  });
}
async function score(t: Tx, c: Campaign) {
  const enrolled = await t
    .selectDistinct({ owner: submissions.owner, alias: submissions.alias })
    .from(submissions)
    .where(eq(submissions.campaign, c.slug));
  const entries =
    await t.execute<Entry>(sql`select u.owner,u.alias,k.value->>'id' skill,k.value#>>'{skill,name}' name,k.value->>'createdAt' created,
    k.value->>'publishedAt' published, (k.value->>'visibility'='public' and k.value#>>'{moderation,status}' is distinct from 'suspended'
      and k.value->>'ownerId'=u.owner and idx.key is not null) public,w.value->>'address' wallet
    from (select distinct owner,alias from builder_submissions where campaign=${c.slug}) u
    join kv_store k on k.key like 'experience:%' and k.key='experience:'||(k.value->>'id') and k.value->>'visibility'='public'
      and k.value->>'ownerId'=u.owner and k.value->>'kind'='verified-skill'
      and k.value#>>'{validation,eligible}'='true' and k.value#>>'{repository,validation,publishEligible}'='true'
    join kv_store idx on idx.key='experience-public:'||(k.value->>'id') and idx.value->>'id'=k.value->>'id'
    left join kv_store w on w.key='seller-payout-wallet:'||u.owner`);
  // Only canonical seller receipts, joined to a verified chain claim or a recorded debit.
  // Buyer mirrors, charge requests, listing counters and unverified declarations are not proof.
  const sales = entries.length
    ? await t.execute<Sale>(sql`select s.value->>'id' id,u.owner seller,s.value->>'experienceId' skill,s.value->>'buyerId' buyer,
    case when lower(s.value->>'buyerId')='wallet:'||lower(s.value->>'bankrPayer') and claim.value->>'purchaseId'=s.value->>'id'
      then 'wallet' else s.value->>'identityStrength' end strength,s.value->>'amountUsd' usd,s.value->>'createdAt' bought,
    case when s.value->>'bankrPayer' is not null then s.value->>'settledAt' else s.value->>'createdAt' end completed,
    coalesce(s.value->>'settledTxHash',s.value->>'billingRequestId') proof,
    case when s.value->>'bankrPayer' is not null then claim.value->>'purchaseId'=s.value->>'id'
      else exists(select from kv_store d where d.key like 'credit-event:%' and d.value->>'type'='debit'
        and d.value->>'requestId'=s.value->>'billingRequestId' and d.value->>'ownerId'=s.value->>'buyerId'
        and d.value->>'amountUsd'='-'||(s.value->>'amountUsd')) end verified,
    (coalesce(s.value->>'status','') in ('failed','reversed','refunded','pending') or s.value ?| array['refundedAt','reversedAt']
      or exists(select from kv_store r where r.key like 'credit-event:%' and r.value->>'type'='refund'
        and r.value->>'requestId'=s.value->>'billingRequestId')) voided
    from (select distinct owner from builder_submissions where campaign=${c.slug}) u
    join kv_store s on s.key like 'seller-sale:%' and s.key='seller-sale:'||u.owner||':'||(s.value->>'id')
      and s.value->>'sellerId'=u.owner
    left join kv_store claim on claim.key='skill-sale-verified-tx:'||(s.value->>'settledTxHash')`)
    : [];
  return leaderboard(
    c.slug,
    rulesSchema.parse(c.rules),
    c.starts?.getTime() ?? 0,
    c.ends?.getTime() ?? 0,
    entries,
    sales,
    enrolled
  );
}
export async function campaignView(slug: string, confirm = false) {
  return db().transaction(
    async (t) => {
      const c = await locked(t, slug);
      if (confirm && (c.state !== "review" || !c.snapshot))
        throw new CampaignError("review_closed_leaderboard_first");
      let snapshot = c.snapshot as Awaited<ReturnType<typeof score>> | null;
      if (!snapshot) {
        snapshot = await score(t, c);
        if (c.state === "open" && c.ends && +c.ends <= Date.now()) {
          c.state = "review";
          await t.update(competitions).set({ state: c.state, snapshot }).where(eq(competitions.slug, slug));
        }
      }
      if (confirm) {
        if (c.state !== "review") throw new CampaignError("review_closed_leaderboard_first");
        c.state = "confirmed";
        c.confirmed = new Date();
        await t
          .update(competitions)
          .set({ state: c.state, confirmed: c.confirmed })
          .where(eq(competitions.slug, slug));
      }
      return {
        slug: c.slug,
        title: c.title,
        state: c.state,
        rules: rulesSchema.parse(c.rules),
        starts: c.starts?.toISOString() ?? null,
        ends: c.ends?.toISOString() ?? null,
        board: snapshot.board,
        audit: snapshot.audit
      };
    },
    { isolationLevel: "read committed" }
  );
}
export const listCampaigns = () =>
  db()
    .select({
      slug: competitions.slug,
      title: competitions.title,
      state: competitions.state,
      ends: competitions.ends
    })
    .from(competitions)
    .orderBy(asc(competitions.slug));
export const reviewEntries = (slug: string) =>
  db()
    .select({ alias: submissions.alias, skill: submissions.skill, share: submissions.social })
    .from(submissions)
    .where(eq(submissions.campaign, slug))
    .orderBy(asc(submissions.submitted));
export function publicCampaign(v: Awaited<ReturnType<typeof campaignView>>) {
  return {
    slug: v.slug,
    title: v.title,
    state: v.state,
    rules: v.rules,
    starts: v.starts,
    ends: v.ends,
    board: v.board
  };
}
export async function freezeDue() {
  const due = await db()
    .select({ slug: competitions.slug })
    .from(competitions)
    .where(and(eq(competitions.state, "open"), sql`ends<=now()`))
    .limit(10);
  for (const c of due) await campaignView(c.slug);
}
