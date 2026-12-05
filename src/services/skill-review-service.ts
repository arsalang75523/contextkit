import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { log } from "@/lib/logger";
import { skillReviewPriceUsd } from "@/lib/pricing";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import { createId } from "@/utils/id";
import { mutatePostgresCredits } from "@/services/credit-service";
import type { StoredSkillBundle } from "@/services/skill-bundle-service";

export const skillReviewPolicy = "skill-public-review-v1";
export { skillReviewPriceUsd };
export const skillReviewBudgetMicros = 250_000;
const leaseMs = 60_000;
const requestTimeoutMs = 20_000;
const route = "/skills/review";
const quoteIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

const quoteSchema = z.object({
  quoteId: quoteIdSchema,
  digest: digestSchema,
  policy: z.literal(skillReviewPolicy),
  estimatedCostMicros: z.number().int().nonnegative().safe()
});

const workerReportSchema = z.object({
  digest: digestSchema,
  policy: z.literal(skillReviewPolicy),
  requestId: z.string(),
  costMicros: z.number().int().nonnegative().max(skillReviewBudgetMicros),
  modelApproved: z.boolean(),
  testsPassed: z.boolean(),
  testsRun: z.number().int().min(0).max(10_000),
  findings: z.array(z.string().trim().min(1).max(500)).max(12)
});

export type SkillReviewReport = z.infer<typeof workerReportSchema>;
type ReviewTarget = { ownerId: string; bundle: StoredSkillBundle; apiKeyId?: string };
type Reservation = { id: string; ownerId: string; apiKeyId?: string; amountUsd: number; expiresAt: number };
type ReviewState =
  | { status: "empty" }
  | { status: "running"; reservation: Reservation }
  | { status: "failed"; id: string }
  | { status: "completed"; report: SkillReviewReport };

export type SkillReviewLedger = {
  get(key: string): Promise<ReviewState>;
  reserve(key: string, reservation: Reservation): Promise<{ started: boolean; state: ReviewState }>;
  finish(key: string, id: string, report?: SkillReviewReport): Promise<ReviewState>;
};

class PostgresSkillReviewLedger implements SkillReviewLedger {
  async get(key: string): Promise<ReviewState> {
    const state = await new AppKV().get<ReviewState>(key);
    if (state?.status === "running" && state.reservation.expiresAt <= Date.now()) {
      return this.finish(key, state.reservation.id);
    }
    return state ?? { status: "empty" };
  }

  async reserve(key: string, reservation: Reservation) {
    return db().transaction(async (tx) => {
      await tx.insert(kvStore).values({ key, value: { status: "empty" } }).onConflictDoNothing();
      const state = await lockReview(tx, key);
      if (state.status === "running" || state.status === "completed") return { started: false, state };
      await mutatePostgresCredits(tx, {
        ownerId: reservation.ownerId,
        apiKeyId: reservation.apiKeyId,
        amountUsd: -reservation.amountUsd,
        requestId: reservation.id,
        route,
        type: "debit"
      });
      const next = { status: "running", reservation } as const;
      await tx.update(kvStore).set({ value: next, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return { started: true, state: next };
    });
  }

  async finish(key: string, id: string, report?: SkillReviewReport) {
    return db().transaction(async (tx) => {
      const state = await lockReview(tx, key);
      if (state.status !== "running" || state.reservation.id !== id) return state;
      const { reservation } = state;
      const accepted = report && reservation.expiresAt > Date.now();
      if (!accepted) {
        await mutatePostgresCredits(tx, {
          ownerId: reservation.ownerId,
          apiKeyId: reservation.apiKeyId,
          amountUsd: reservation.amountUsd,
          requestId: id,
          route,
          type: "refund",
          note: "The public Skill reviewer did not return a valid report within budget and time."
        });
      }
      const next: ReviewState = accepted ? { status: "completed", report } : { status: "failed", id };
      await tx.update(kvStore).set({ value: next, updatedAt: new Date() }).where(eq(kvStore.key, key));
      return next;
    });
  }
}

type ReviewTransaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

async function lockReview(tx: ReviewTransaction, key: string): Promise<ReviewState> {
  const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, key)).for("update");
  return (row?.value as ReviewState | undefined) ?? { status: "empty" };
}

export function skillReviewKey(ownerId: string, digest: string) {
  return `skill-review:${skillReviewPolicy}:${createHash("sha256").update(ownerId).digest("hex")}:${digest}`;
}

export function skillReviewPassed(report: SkillReviewReport) {
  return report.modelApproved && report.testsPassed && report.testsRun > 0;
}

export async function assertSkillReviewPassed(env: AppBindings["Bindings"], ownerId: string, digest: string) {
  if (!readEnv({ env }).skillReviewRequired) return;
  const state = await new AppKV(env.CONTEXTKIT_KV).get<ReviewState>(skillReviewKey(ownerId, digest));
  if (state?.status !== "completed" || state.report.digest !== digest || state.report.policy !== skillReviewPolicy
    || !skillReviewPassed(state.report)) {
    throw new Error("skill_review_required");
  }
}

export class SkillReviewService {
  private readonly config: ReturnType<typeof readEnv>;

  constructor(
    private readonly env: AppBindings["Bindings"] = {},
    private readonly fetcher: typeof fetch = fetch,
    private readonly ledger: SkillReviewLedger = new PostgresSkillReviewLedger()
  ) {
    this.config = readEnv({ env });
  }

  static available(env: AppBindings["Bindings"]) {
    const config = readEnv({ env });
    return config.skillReviewRequired && !env.CONTEXTKIT_KV && hasDatabaseUrl()
      && Boolean(config.skillReviewWorkerUrl && config.skillReviewWorkerToken.length >= 32);
  }

  async status(target: ReviewTarget) {
    return this.statusByDigest(target.ownerId, target.bundle.manifest.digest);
  }

  async statusByDigest(ownerId: string, digest: string) {
    return view(digest, await this.ledger.get(skillReviewKey(ownerId, digest)));
  }

  async quote(target: ReviewTarget) {
    const status = await this.status(target);
    if (status.status === "completed" || status.status === "running") return status;
    const quoted = await this.requestQuote(target.bundle);
    return quoted.estimatedCostMicros > skillReviewBudgetMicros
      ? { ...status, status: "custom_quote_required" as const, priceUsd: null }
      : { ...status, status: "quoted" as const, priceUsd: skillReviewPriceUsd };
  }

  async submit(target: ReviewTarget, expectedDigest: string, maxPriceUsd: number) {
    const { bundle, ownerId, apiKeyId } = target;
    const digest = bundle.manifest.digest;
    if (expectedDigest !== digest) throw new Error("skill_review_digest_changed");
    const key = skillReviewKey(ownerId, digest);
    const current = await this.ledger.get(key);
    if (current.status === "completed" || current.status === "running") return view(digest, current);
    if (maxPriceUsd < skillReviewPriceUsd) throw new Error("skill_review_price_not_accepted");

    const quote = await this.requestQuote(bundle);
    if (quote.estimatedCostMicros > skillReviewBudgetMicros) throw new Error("skill_review_custom_quote_required");
    const reservation: Reservation = {
      id: createId("rev"), expiresAt: Date.now() + leaseMs, ownerId, apiKeyId, amountUsd: skillReviewPriceUsd
    };
    const claim = await this.ledger.reserve(key, reservation);
    if (!claim.started) return view(digest, claim.state);

    let report: SkillReviewReport;
    try {
      report = workerReportSchema.parse(await this.callWorker({
        action: "run", digest, policy: skillReviewPolicy, requestId: reservation.id, quoteId: quote.quoteId,
        maxCostMicros: skillReviewBudgetMicros, bundle
      }));
      if (report.digest !== digest || report.requestId !== reservation.id) throw new Error("worker_report_mismatch");
    } catch {
      await this.ledger.finish(key, reservation.id);
      log("warn", "Skill review did not return a valid report", { reviewId: reservation.id });
      throw new Error("skill_review_worker_failed");
    }
    const finished = await this.ledger.finish(key, reservation.id, report);
    if (finished.status === "failed") throw new Error("skill_review_worker_failed");
    const status = view(digest, finished);
    return finished.status === "completed" && finished.report.requestId === reservation.id
      ? { ...status, chargedUsd: skillReviewPriceUsd }
      : status;
  }

  private async requestQuote(bundle: StoredSkillBundle) {
    try {
      const quote = quoteSchema.parse(await this.callWorker({
        action: "quote", digest: bundle.manifest.digest, policy: skillReviewPolicy,
        manifest: bundle.manifest, maxCostMicros: skillReviewBudgetMicros
      }));
      if (quote.digest !== bundle.manifest.digest) throw new Error("worker_quote_mismatch");
      return quote;
    } catch {
      throw new Error("skill_review_worker_failed");
    }
  }

  private async callWorker(input: unknown) {
    const url = new URL(this.config.skillReviewWorkerUrl);
    if (url.protocol !== "https:" || url.username || url.password || this.config.skillReviewWorkerToken.length < 32) {
      throw new Error("skill_review_worker_not_configured");
    }
    const response = await this.fetcher(url, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${this.config.skillReviewWorkerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(requestTimeoutMs)
    });
    if (!response.ok || !response.body) throw new Error("worker_unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let output = "";
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return JSON.parse(output + decoder.decode()) as unknown;
        total += value.byteLength;
        if (total > 16_384) throw new Error("worker_reply_too_large");
        output += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}

function view(digest: string, state: ReviewState) {
  const base = { digest, policy: skillReviewPolicy, chargedUsd: 0 };
  switch (state.status) {
    case "completed": return { ...base, status: state.status, publishApproved: skillReviewPassed(state.report), report: state.report };
    case "running": return { ...base, status: state.status, reviewId: state.reservation.id };
    case "failed": return { ...base, status: state.status, reviewId: state.id };
    case "empty": return { ...base, status: "not_reviewed" as const };
  }
}
