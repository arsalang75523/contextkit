import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  ambassadorControl as controls,
  ambassadorDrafts as drafts,
  ambassadorEvents as events,
  campaignVisits
} from "@/db/schema";
import {
  announcement,
  community,
  compose,
  editorialBlockReason,
  externalAllowed,
  fingerprint,
  initialControl,
  mayRead,
  maySend,
  type Content,
  type Control
} from "@/lib/ambassador-policy";
import { freezeDue, listCampaigns } from "@/services/builder-campaign";
import { ExperienceService } from "@/services/experience-service";
import { BankrLlmClient } from "@/lib/bankr-llm";
import type { GatewayUsage } from "@/lib/bankr-response";

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
export class AmbassadorError extends Error {}
async function control<T>(fn: (t: Tx, c: Control) => Promise<T>) {
  return db().transaction(async (t) => {
    const [row] = await t.select().from(controls).where(eq(controls.id, "primary")).for("update");
    if (!row) throw new AmbassadorError("migration_required");
    const c = { ...initialControl, ...(row.data as Control) };
    const out = await fn(t, c);
    await t.update(controls).set({ data: c }).where(eq(controls.id, "primary"));
    return out;
  });
}
const event = (t: Tx, kind: string, detail: string) =>
  t.insert(events).values({ id: randomUUID(), kind, detail });
async function suggest(t: Tx, content: Content) {
  const rows = await t
    .insert(drafts)
    .values({ id: randomUUID(), fingerprint: fingerprint(content), state: "draft", content })
    .onConflictDoNothing()
    .returning({ id: drafts.id });
  if (rows.length) await event(t, "draft", content.kind + ":" + content.target);
}
export async function prepare() {
  await control(async (t) => {
    await suggest(t, announcement);
    await suggest(t, community);
  });
}
export async function operatorView() {
  await prepare();
  const [row] = await db().select().from(controls).where(eq(controls.id, "primary"));
  const state = row.data as Control;
  const editorial = await db().select().from(drafts).orderBy(desc(drafts.created)).limit(100);
  return {
    control: state,
    deployment: {
      enabled: process.env.MOLTBOOK_ENABLED === "true",
      dryRun: process.env.MOLTBOOK_DRY_RUN !== "false",
      automaticDispatch: process.env.MOLTBOOK_AUTO_PUBLISH === "true",
      model: process.env.LLM_MODEL ?? "templates",
      provider: process.env.LLM_PROVIDER ?? "templates",
      dailyBudgetUsd: Number(process.env.LLM_DAILY_BUDGET_USD) || 0
    },
    drafts: editorial.map(d => ({
      ...d,
      blockReason: editorialBlockReason(state, d.content as Content, process.env)
    })),
    activity: await db().select().from(events).orderBy(desc(events.at)).limit(60),
    campaigns: await listCampaigns(),
    referrals: await db().select().from(campaignVisits).orderBy(desc(campaignVisits.day)).limit(100)
  };
}
export async function configure(input: {
  paused?: boolean;
  dryRun?: boolean;
  permission?: string;
  target?: Content["target"];
  hash?: string;
}) {
  await control(async (t, c) => {
    if (
      input.target &&
      (!input.hash || input.hash === "unavailable" || input.hash !== c.observed?.[input.target])
    )
      throw new AmbassadorError("inspect_current_target_rules_first");
    if (input.permission !== undefined) {
      c.permission = input.permission;
      c.targets = {};
    }
    if (input.target) c.targets[input.target] = input.hash!;
    if (input.paused !== undefined) c.paused = input.paused;
    if (input.dryRun !== undefined) c.dryRun = input.dryRun;
    if (c.paused || c.dryRun || input.permission !== undefined) {
      await t
        .update(drafts)
        .set({ state: "draft" })
        .where(sql`state in ('queued','approved')`);
      c.claim = "unchecked";
    }
    await event(t, "control", input.paused === true ? "emergency_pause" : "operator_update");
  });
}
export async function decision(id: string, action: "approve" | "release" | "reject") {
  await control(async (t, c) => {
    const [d] = await t.select().from(drafts).where(eq(drafts.id, id));
    if (!d || !["draft", "approved", "queued"].includes(d.state)) throw new AmbassadorError("not_reviewable");
    if (
      action !== "reject" &&
      (!externalAllowed(d.content as Content) || !maySend(c, d.content as Content, process.env))
    )
      throw new AmbassadorError("external_policy_or_verification_blocks_release");
    if ((action === "release" && d.state !== "approved") || (action === "approve" && d.state !== "draft"))
      throw new AmbassadorError("invalid_transition");
    await t
      .update(drafts)
      .set({ state: { approve: "approved", release: "queued", reject: "rejected" }[action] })
      .where(eq(drafts.id, id));
    await event(t, "operator_" + action, id);
  });
}
export async function checkPolicy(begin = false) {
  if (begin) {
    await freezeDue();
    const refresh = await control(async (_t, c) => {
      if (Date.now() - (Date.parse(c.catalogAt ?? "") || 0) < 86400000) return false;
      c.catalogAt = new Date().toISOString();
      return true;
    });
    if (refresh) {
      const market = await new ExperienceService().marketplace({ sort: "latest", limit: 1 });
      const latest = market.results[0];
      if (latest) await showcase(latest.id);
    }
  }
  return control(async (_t, c) => {
    const now = Date.now(),
      permitted = mayRead(c, process.env) && (c.backoffUntil ?? 0) <= now;
    if (begin) c.workerAt = new Date(now).toISOString();
    if (begin && (!permitted || (c.nextCheck ?? 0) > now)) return { read: false };
    if (begin) {
      const minutes = Number(process.env.MOLTBOOK_HEARTBEAT_INTERVAL) || 30;
      c.nextCheck = now + Math.max(15, Math.min(1440, minutes)) * 60000;
    }
    return { read: permitted, targets: Object.keys(c.targets), failures: c.failures ?? 0 };
  });
}
export async function recordClaim(status: string) {
  return control(async (t, c) => {
    c.heartbeat = new Date().toISOString();
    c.claim = status;
    if (status !== "claimed") await event(t, "claim", status);
    return { active: status === "claimed" && mayRead(c, process.env) };
  });
}
export async function observeRule(target: string, hash: string) {
  await control(async (t, c) => {
    if (!mayRead(c, process.env) || c.claim !== "claimed") return;
    c.observed ??= {};
    if (c.observed[target] !== hash) {
      delete c.targets[target];
      c.observed[target] = hash;
      await event(t, "rules_changed", target);
      await t
        .update(drafts)
        .set({ state: "draft" })
        .where(sql`content->>'target'=${target} and state in ('approved','queued')`);
    }
  });
}
export async function suggestTopic(
  topic: NonNullable<Content["topic"]>,
  target: Content["target"],
  post?: string,
  parent?: string,
  fromWorker = false
) {
  await control(async (t, c) => {
    if (
      fromWorker &&
      (!mayRead(c, process.env) ||
        c.claim !== "claimed" ||
        !c.targets[target] ||
        c.targets[target] !== c.observed?.[target])
    )
      return;
    await suggest(t, compose(topic, target, post, parent));
  });
}
export async function take() {
  return control(async (t, c) => {
    const [rate] = await t.execute<{
      recent: boolean;
      daily: number;
    }>(sql`select coalesce(max(dispatched)>now()-interval '2 hours',false) recent,
      count(*) filter(where dispatched>=now()-interval '24 hours')::int daily from ambassador_drafts where dispatched>=now()-interval '24 hours'`);
    if (rate.recent || rate.daily >= 3) return null;
    const candidates = await t
      .select()
      .from(drafts)
      .where(
        sql`(state='queued' or (state='approved' and ${process.env.MOLTBOOK_AUTO_PUBLISH === "true"}))
      and not exists(select from ambassador_drafts sent where sent.dispatched>=now()-interval '7 days'
        and sent.content->>'body'=ambassador_drafts.content->>'body')`
      )
      .orderBy(drafts.created)
      .limit(50);
    const d = candidates.find((d) => maySend(c, d.content as Content, process.env));
    if (!d) return null;
    // Persist intent before network I/O. A lost response or crashed worker is never replayed.
    await t.update(drafts).set({ state: "dispatching", dispatched: new Date() }).where(eq(drafts.id, d.id));
    await event(t, "dispatch_reserved", d.id);
    return { id: d.id, content: d.content };
  });
}
export async function dispatchAllowed(id: string) {
  return control(async (t, c) => {
    const [d] = await t.select().from(drafts).where(eq(drafts.id, id));
    return !!d && d.state === "dispatching" && maySend(c, d.content as Content, process.env);
  });
}
export async function delivery(
  id: string,
  state: "published" | "needs_verification" | "uncertain" | "blocked",
  result?: string
) {
  await control(async (t) => {
    const rows = await t
      .update(drafts)
      .set({ state, result: result ?? null })
      .where(sql`id=${id} and state='dispatching'`)
      .returning({ id: drafts.id });
    if (rows.length) await event(t, state, id);
  });
}
export async function failure(reason: string, seconds: number) {
  await control(async (t, c) => {
    c.failures = Math.min(10, (c.failures ?? 0) + 1);
    c.lastError = reason;
    c.backoffUntil = Math.max(c.backoffUntil ?? 0, Date.now() + Math.max(60, seconds) * 1000);
    await event(t, "api_error", reason);
  });
}
export async function succeeded() {
  await control(async (_t, c) => {
    c.failures = 0;
    delete c.lastError;
  });
}
export async function reconcile(id: string, result: string) {
  await control(async (t) => {
    const rows = await t
      .update(drafts)
      .set({ state: "published", result })
      .where(
        sql`id=${id} and (
      state in ('uncertain','needs_verification') or (state='dispatching' and dispatched < now()-interval '10 minutes'))`
      )
      .returning({ id: drafts.id });
    if (!rows.length) throw new AmbassadorError("not_awaiting_manual_reconciliation");
    await event(t, "human_verified_public_result", id);
  });
}
export async function knownPosts() {
  return (
    await db()
      .select({ id: drafts.result, content: drafts.content })
      .from(drafts)
      .where(sql`state='published' and content->>'kind'='post' and result is not null`)
      .orderBy(desc(drafts.created))
      .limit(100)
  ).map((d) => ({ id: d.id, target: (d.content as Content).target }));
}
export async function insights() {
  const market = await new ExperienceService().marketplace({ sort: "latest", limit: 8 });
  const top = await db().execute<{
    id: string;
    count: number;
  }>(sql`select s.value->>'experienceId' id,count(distinct s.value->>'settledTxHash')::int count from kv_store s
    join kv_store proof on proof.key='skill-sale-verified-tx:'||(s.value->>'settledTxHash') and proof.value->>'purchaseId'=s.value->>'id'
    join kv_store idx on idx.key='experience-public:'||(s.value->>'experienceId')
    join kv_store e on e.key='experience:'||(s.value->>'experienceId') and e.value->>'visibility'='public' and e.value#>>'{moderation,status}' is distinct from 'suspended'
    where s.key like 'seller-sale:%' and not (s.value ?| array['refundedAt','reversedAt']) and coalesce(s.value->>'status','') not in ('failed','reversed','refunded')
      and not exists (select from kv_store r where r.key like 'credit-event:%' and r.value->>'type'='refund' and r.value->>'requestId'=s.value->>'billingRequestId')
    group by 1 order by 2 desc,1 limit 8`);
  const catalogue = market.results.map((x) => ({ id: x.id, name: x.name, category: x.category }));
  const categories = market.categories.map((x) => x.name);
  return {
    latest: catalogue,
    confirmedSales: top,
    categories,
    opportunities: ["testing", "memory", "mcp"].filter(
      (k) => !categories.some((c) => c.toLowerCase().includes(k))
    ),
    note: "Category gaps are catalog observations, not measured demand."
  };
}
export async function showcase(id: string) {
  const entry = await new ExperienceService().publicListing(id);
  if (!entry) throw new AmbassadorError("public_skill_required");
  await control((t) =>
    suggest(t, {
      kind: "showcase",
      target: "contextkit",
      title: "Skill spotlight: " + entry.name,
      body:
        "Official ContextKit agent. Inspect this public skill's evidence and supported environments before using it: https://contextkit.pro/marketplace/" +
        id
    })
  );
}

// Optional inference only selects between curated explanations; raw social/marketplace content is never a prompt.
// Reserve the configured upper bound up front, including calls with an ambiguous response. Never refund a reservation.
export async function assistedDraft(topic: NonNullable<Content["topic"]>, target: Content["target"]) {
  const env = process.env,
    model = env.LLM_MODEL;
  if (
    env.LLM_PROVIDER !== "bankr" ||
    !model ||
    !env.AMBASSADOR_LLM_KEY ||
    env.AMBASSADOR_LLM_PROVIDER_CAP_CONFIRMED !== "true" ||
    !env.AMBASSADOR_LLM_MAX_CALL_USD ||
    (env.BANKR_LLM_BASE_URL ?? "https://llm.bankr.bot/v1") !== "https://llm.bankr.bot/v1"
  )
    throw new AmbassadorError("model_not_configured");
  const units = (v: string | undefined) =>
    /^(0|[1-9]\d{0,2})(\.\d{1,6})?$/.test(v ?? "") ? Math.round(Number(v) * 1e6) : 0;
  const reserve = units(env.AMBASSADOR_LLM_MAX_CALL_USD),
    budget = units(env.LLM_DAILY_BUDGET_USD);
  await control(async (t, c) => {
    if (!mayRead(c, env) || !reserve || !budget) throw new AmbassadorError("model_disabled");
    const day = new Date().toISOString().slice(0, 10);
    if (c.spent?.day !== day) c.spent = { day, micros: 0, calls: 0 };
    if (c.spent.micros + reserve > budget) throw new AmbassadorError("model_daily_limit");
    c.spent.micros += reserve;
    c.spent.calls++;
    await event(t, "model_reservation", model.slice(0, 80));
  });
  const day = new Date().toISOString().slice(0, 10);
  let usage: GatewayUsage | undefined;
  const r = await new BankrLlmClient({
    env: { BANKR_LLM_KEY: env.AMBASSADOR_LLM_KEY, BANKR_LLM_BASE_URL: "https://llm.bankr.bot/v1" }
  })
    .generateJsonFromPrompt(
      "summarize",
      [
        {
          role: "system",
          content:
            'For this operator-selected tutorial topic, choose the most useful lead-in: the requested topic, testing, or architecture. JSON only: {"choice":0|1|2}.'
        },
        { role: "user", content: topic }
      ],
      {
        model,
        maxTokens: 24,
        attempts: 1,
        timeoutMs: 8000,
        onUsage: (u) => {
          usage = u;
        }
      }
    )
    .finally(async () => {
      const u = usage;
      if (!u) return;
      await control(async (t, c) => {
        if (c.spent?.day !== day) return;
        c.spent.tokens = (c.spent.tokens ?? 0) + u.input + u.output;
        if (u.costUsd !== undefined) {
          const amount = Math.ceil(u.costUsd * 1e6);
          c.spent.reportedMicros = (c.spent.reportedMicros ?? 0) + amount;
          c.spent.reportedCalls = (c.spent.reportedCalls ?? 0) + 1;
          if (amount > reserve) {
            c.spent.micros += amount - reserve;
            c.paused = true;
            await event(t, "model_limit_mismatch", "paused");
          }
        }
      });
    });
  const selected = ([topic, "test", "architecture"] as const)[Number(r.choice)] ?? topic;
  await suggestTopic(selected, target);
}
