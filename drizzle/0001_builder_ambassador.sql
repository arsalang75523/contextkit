CREATE TABLE "ambassador_control" (
	"id" text PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ambassador_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"state" text NOT NULL,
	"content" jsonb NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched" timestamp with time zone,
	"result" text
);
--> statement-breakpoint
CREATE TABLE "ambassador_events" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "builder_referrals" (
	"campaign" text NOT NULL,
	"day" text NOT NULL,
	"source" text NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "builder_referrals_campaign_day_source_pk" PRIMARY KEY("campaign","day","source")
);
--> statement-breakpoint
CREATE TABLE "builder_competitions" (
	"slug" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"rules" jsonb NOT NULL,
	"starts" timestamp with time zone,
	"ends" timestamp with time zone,
	"snapshot" jsonb,
	"confirmed" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "builder_submissions" (
	"campaign" text NOT NULL,
	"skill" text NOT NULL,
	"owner" text NOT NULL,
	"alias" text NOT NULL,
	"social" text NOT NULL,
	"submitted" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "builder_submissions_campaign_skill_pk" PRIMARY KEY("campaign","skill")
);
--> statement-breakpoint
ALTER TABLE "builder_referrals" ADD CONSTRAINT "builder_referrals_campaign_builder_competitions_slug_fk" FOREIGN KEY ("campaign") REFERENCES "public"."builder_competitions"("slug") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "builder_submissions" ADD CONSTRAINT "builder_submissions_campaign_builder_competitions_slug_fk" FOREIGN KEY ("campaign") REFERENCES "public"."builder_competitions"("slug") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ambassador_draft_unique" ON "ambassador_drafts" USING btree ("fingerprint");--> statement-breakpoint
CREATE INDEX "ambassador_queue" ON "ambassador_drafts" USING btree ("state","created");--> statement-breakpoint
CREATE INDEX "ambassador_activity" ON "ambassador_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "builder_participant_idx" ON "builder_submissions" USING btree ("campaign","owner");
--> statement-breakpoint
INSERT INTO builder_competitions(slug,title,rules) VALUES
  ('make-your-ai-agent-earn','Make Your AI Agent Earn','{"days":5,"prizes":[15,10,5],"countRepeats":false}');
--> statement-breakpoint
INSERT INTO ambassador_control(id,data) VALUES ('primary','{"paused":true,"dryRun":true,"targets":{}}');
