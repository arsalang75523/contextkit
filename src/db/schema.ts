import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const kvStore = pgTable(
  "kv_store",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (table) => ({
    keyPrefixIdx: index("kv_store_key_prefix_idx").on(table.key),
    expiresAtIdx: index("kv_store_expires_at_idx").on(table.expiresAt),
    builderSaleIdx: index("builder_seller_receipts_idx")
      .on(sql`(value->>'sellerId')`)
      .where(sql`key like 'seller-sale:%'`),
    builderCreditIdx: index("builder_billing_events_idx")
      .on(sql`(value->>'requestId')`)
      .where(sql`key like 'credit-event:%'`),
    builderOwnerIdx: index("builder_public_owner_idx")
      .on(sql`(value->>'ownerId')`)
      .where(sql`key like 'experience:%' and value->>'visibility'='public'`)
  })
);

export const competitions = pgTable("builder_competitions", {
  slug: text("slug").primaryKey(),
  title: text("title").notNull(),
  state: text("state").notNull().default("draft"),
  rules: jsonb("rules").notNull(),
  starts: timestamp("starts", { withTimezone: true }),
  ends: timestamp("ends", { withTimezone: true }),
  snapshot: jsonb("snapshot"),
  confirmed: timestamp("confirmed", { withTimezone: true })
});
export const submissions = pgTable(
  "builder_submissions",
  {
    campaign: text("campaign")
      .notNull()
      .references(() => competitions.slug),
    skill: text("skill").notNull(),
    owner: text("owner").notNull(),
    alias: text("alias").notNull(),
    social: text("social").notNull(),
    submitted: timestamp("submitted", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => ({
    pk: primaryKey({ columns: [t.campaign, t.skill] }),
    participant: index("builder_participant_idx").on(t.campaign, t.owner)
  })
);
export const ambassadorControl = pgTable("ambassador_control", {
  id: text("id").primaryKey(),
  data: jsonb("data").notNull()
});
export const ambassadorDrafts = pgTable(
  "ambassador_drafts",
  {
    id: text("id").primaryKey(),
    fingerprint: text("fingerprint").notNull(),
    state: text("state").notNull(),
    content: jsonb("content").notNull(),
    created: timestamp("created", { withTimezone: true }).defaultNow().notNull(),
    dispatched: timestamp("dispatched", { withTimezone: true }),
    result: text("result")
  },
  (t) => ({
    dedup: uniqueIndex("ambassador_draft_unique").on(t.fingerprint),
    queue: index("ambassador_queue").on(t.state, t.created)
  })
);
export const ambassadorEvents = pgTable(
  "ambassador_events",
  {
    id: text("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    kind: text("kind").notNull(),
    detail: text("detail").notNull()
  },
  (t) => ({ recent: index("ambassador_activity").on(t.at) })
);
export const campaignVisits = pgTable(
  "builder_referrals",
  {
    campaign: text("campaign")
      .notNull()
      .references(() => competitions.slug),
    day: text("day").notNull(),
    source: text("source").notNull(),
    hits: integer("hits").notNull().default(0)
  },
  (t) => ({ pk: primaryKey({ columns: [t.campaign, t.day, t.source] }) })
);
