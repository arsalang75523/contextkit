import { AppKV, AtomicStorageRequired, type LockedKV } from "@/storage/app-kv";
import { hasDatabaseUrl } from "@/db/client";
import { createHash, timingSafeEqual } from "node:crypto";
import { LlmClient } from "@/lib/llm-client";
import { computeConfig } from "@/lib/compute-config";
import { readEnv } from "@/lib/env";
import type { AppBindings } from "@/types/bindings";
import type {
  ConversationMessage,
  ExperienceBuyInput,
  ExperienceConsiderInput,
  ExperiencePublishInput,
  ExperienceSaveInput,
  ExperienceSearchInput,
  SkillAccessInput,
  SkillBundlePushInput,
  SkillEvidenceRepairInput,
  StagedCompileDraft,
  VerifiedSkillInput
} from "@/types/api";
import { createId } from "@/utils/id";
import { estimateTokens } from "@/utils/tokens";
import {
  renderSkillMarkdown,
  validateSkill,
  type PublicSkillEcosystem,
  type SkillTestCase,
  type SkillValidationReport,
  type VerifiedSkillDraft
} from "@/services/skill-validation";
import {
  SkillBundleService,
  SkillBundleValidationError,
  type SkillBundleManifest,
  type SkillBundleValidation
} from "@/services/skill-bundle-service";
import { AccountService } from "@/services/account-service";
import { SellerPayoutService } from "@/services/seller-payout-service";
import { formatPrice, skillBuyPriceUsd, skillSellerShareUsd, skillWritePriceUsd } from "@/lib/pricing";
import {
  newSaleSettlement, PurchaseSettlementPending, saleSettlementKey, sellerEarnings, SkillSaleSettlementService, type SkillSaleRecord
} from "@/services/skill-sale-settlement";
import type { SaleAuthorization } from "@/lib/base-usdc";
import { assertSkillReviewPassed, SkillReviewService } from "@/services/skill-review-service";
import { ApiKeyService } from "@/services/api-key-service";
import { commitNativeCreditPurchase } from "@/services/native-credit-execution";
import { acpPurchasePaymentKey, commitAcpPurchase, confirmedAcpSale, type AcpSalePayment } from "@/services/virtuals-acp-purchase";
import { readNodeTapEvidence, readRepairProof } from "@/services/skill-compile-evidence";
import { skillPublishingProgress } from "@/content/skill-publishing";
import { site } from "@/lib/site";
import { declaredSkillModel, knownSkillCreator, knownSkillModel, type SkillCreator, type SkillModelInput } from "@/lib/skill-attribution";

export type ExperienceRecord = {
  id: string;
  stableSkillId?: string;
  ownerId: string;
  title: string;
  summary: string;
  content: string;
  task?: string;
  outcome?: string;
  lesson?: string;
  constraints: string[];
  decisions: string[];
  tags: string[];
  confidence: number;
  source: string;
  visibility: "private" | "public" | "delisted" | "archived";
  priceUsd: number;
  sales: number;
  earnedUsd: number;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  llmModel?: string;
  creator?: SkillCreator;
  metadata?: Record<string, unknown>;
  kind: "legacy-experience" | "verified-skill";
  skill?: VerifiedSkillDraft;
  validation?: SkillValidationReport;
  evidenceRevision?: number;
  publishSecretHash?: string;
  repository?: {
    name: string;
    version: string;
    digest: string;
    manifest: SkillBundleManifest;
    validation: SkillBundleValidation;
  };
  moderation?: {
    status: "approved" | "suspended";
    reason?: string;
    previousVisibility?: ExperienceRecord["visibility"];
    updatedAt: string;
  };
};

export type ExperienceInputContext = {
  ownerId: string;
  reviewKeyId?: string;
  skipAutomaticReview?: boolean;
  requestId?: string;
  messages?: ConversationMessage[];
  contextMetadata?: Record<string, unknown>;
};

export type SkillReviewRecord = {
  id: string;
  skillId: string;
  reviewerId: string;
  reviewerName: string;
  rating: number;
  title?: string;
  body: string;
  verifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
};

export type MarketplaceSort = "trending" | "latest" | "rating" | "installs";
type PublishedRelease = { listingId: string; version: string; digest: string };
const purchaseLocks = new Map<string, Promise<void>>();

function isPublicMarketplaceSkill(record: ExperienceRecord | null): record is ExperienceRecord & { skill: VerifiedSkillDraft } {
  return record?.visibility === "public" && record.moderation?.status !== "suspended" &&
    Boolean(record.skill && validateSkill(record.skill).eligible);
}

export class ExperienceService {
  private readonly kv: AppKV;

  constructor(private readonly env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  assertWritableCompile(input: StagedCompileDraft, messages: ConversationMessage[]) {
    validateExperienceForSave(input, messages, collectSourceEvidence(messages));
  }

  async save(input: ExperienceSaveInput, context: ExperienceInputContext) {
    return this.savePrivateDraft(input, context);
  }

  async saveStagedCompile(input: StagedCompileDraft, context: ExperienceInputContext & { messages: ConversationMessage[] }) {
    return this.savePrivateDraft(input, context, collectSourceEvidence(context.messages));
  }

  private async savePrivateDraft(input: ExperienceSaveInput | StagedCompileDraft, context: ExperienceInputContext,
    source?: ReturnType<typeof collectSourceEvidence>) {
    const now = new Date().toISOString();
    const { normalized, validation } = validateExperienceForSave(input, context.messages, source);
    const llmModel = declaredSkillModel(input);
    const creator = knownSkillCreator(input.creator);
    const publishToken = context.ownerId === "bankr-hosted" ? createId("pub") : undefined;
    const record: ExperienceRecord = {
      id: createId("exp"),
      ownerId: context.ownerId,
      ...normalized,
      visibility: "private",
      priceUsd: 0,
      sales: 0,
      earnedUsd: 0,
      createdAt: now,
      updatedAt: now,
      kind: normalized.skill ? "verified-skill" : "legacy-experience",
      ...(normalized.skill && llmModel && { llmModel }),
      ...(normalized.skill && creator && { creator }),
      validation,
      publishSecretHash: publishToken ? hashPublishToken(publishToken) : undefined,
      metadata: {
        ...(context.contextMetadata ?? {}),
        ...(input.metadata ?? {}),
        ...(input.experience?.metadata ?? {})
      }
    };

    await this.writeRecord(record);
    return {
      experience: publicExperience(record, { includeContent: true }),
      publishToken,
      metrics: experienceMetrics(input, record)
    };
  }

  async preflightPublishModel(input: ExperiencePublishInput, ownerId: string) {
    const existingId = input.experienceId ?? input.skillId;
    const existing = existingId ? await this.requireOwned(existingId, ownerId, input.publishToken) : null;
    return resolvePublishModel(existing, input);
  }

  async publish(input: ExperiencePublishInput, context: ExperienceInputContext) {
    const now = new Date().toISOString();
    const existingId = input.experienceId ?? input.skillId;
    const existing = existingId ? await this.requireOwned(existingId, context.ownerId, input.publishToken) : null;
    const { llmModel, creator } = resolvePublishModel(existing, input);
    const alreadyReleased = existing ? wasReleased(existing) : false;
    const reviewRequired = readEnv({ env: this.env }).skillReviewRequired;
    if (reviewRequired && hasNewExperienceContent(input)) throw new Error("skill_review_immutable_publish");
    if (alreadyReleased && hasNewExperienceContent(input)) throw new Error("skill_version_immutable");
    const normalized = existing && existingId && !hasNewExperienceContent(input)
      ? experienceFields(existing)
      : normalizeExperience(input, context.messages);
    assertMeaningfulExperience(normalized);
    const skill = normalized.skill ?? existing?.skill;
    if (!skill) throw new Error("skill_required_for_publish");
    const validation = validateSkill(skill);
    if (!validation.eligible) {
      const details = validation.findings.join(" ") || `Skill quality score ${validation.score} is below ${validation.threshold}.`;
      throw new Error(`skill_not_publishable:${details}`);
    }
    if (!existing?.repository?.validation.publishEligible) {
      throw new Error("skill_bundle_required_for_publish");
    }
    if (skill.version !== existing.repository.version || skill.name !== existing.repository.name) {
      throw new Error("skill_version_immutable");
    }
    if (reviewRequired) {
      await assertSkillReviewPassed(this.env, existing.ownerId, existing.repository.digest);
    }
    const beta = await this.sellerBetaStatus(context.ownerId);
    if (beta.enabled && !beta.allowed) throw new Error("seller_beta_access_required");
    if (existing?.visibility === "archived") throw new Error("skill_archived");
    if (existing?.moderation?.status === "suspended") throw new Error("skill_suspended");

    const priorRoot = stableSkillId(existing);
    if (input.versionOf && (alreadyReleased || existing.stableSkillId) && priorRoot !== input.versionOf) {
      throw new Error("skill_lineage_immutable");
    }
    const rootId = input.versionOf ?? priorRoot;
    if (input.versionOf && rootId === existing.id && !alreadyReleased) throw new Error("skill_version_parent_required");
    if (rootId !== existing.id && !existing.stableSkillId) {
      await this.requireOwned(rootId, context.ownerId, input.versionOfPublishToken);
    }
    const fingerprintDigest = existing.repository.digest;
    const fingerprint = skillFingerprint(skill, fingerprintDigest);
    const publicRecords = await this.recordsFromIndex("experience-public:");
    const duplicateRecord = publicRecords.find((record) =>
      record.id !== existing?.id
      && record.repository
      && record.skill
      && skillFingerprint(record.skill, record.repository.digest) === fingerprint
    );
    if (duplicateRecord) throw new Error("skill_duplicate");
    const nameCollision = publicRecords.find((record) =>
      stableSkillId(record) !== rootId
      && record.skill
      && normalizeTag(record.skill.name) === normalizeTag(skill.name)
    );
    if (nameCollision) throw new Error("skill_name_taken");

    const record: ExperienceRecord = {
      ...existing,
      ...normalized,
      stableSkillId: rootId,
      skill,
      kind: "verified-skill",
      validation,
      repository: existing?.repository,
      ownerId: existing?.ownerId ?? context.ownerId,
      visibility: "public",
      priceUsd: input.priceUsd,
      updatedAt: now,
      publishedAt: existing?.publishedAt ?? now,
      llmModel,
      creator,
      metadata: {
        ...(existing?.metadata ?? {}),
        ...(context.contextMetadata ?? {}),
        ...(input.metadata ?? {}),
        ...(input.experience?.metadata ?? {})
      },
      moderation: existing?.moderation ?? {
        status: "approved",
        updatedAt: now
      }
    };

    const releaseKey = publishedReleaseKey(rootId, skill.version);
    const nameKey = skillNameKey(skill.name);
    const fingerprintKey = skillFingerprintKey(fingerprint);
    const quotaKey = dailyPublishKey(context.ownerId);
    const keys = [recordKey(record.id), recordKey(rootId), releaseKey, nameKey, fingerprintKey, quotaKey];
    const persist = async (store: LockedKV) => {
      const current = await store.get<ExperienceRecord>(recordKey(record.id));
      if (!current || current.updatedAt !== existing.updatedAt || current.evidenceRevision !== existing.evidenceRevision || current.repository?.digest !== existing.repository?.digest) {
        throw new Error("skill_review_record_changed");
      }
      if (creator) assertSameSkillCreator(current.creator, creator);
      const currentModel = knownSkillModel(current);
      if (currentModel && currentModel !== llmModel) throw new Error("skill_model_immutable");
      if (rootId !== existing.id) {
        const root = await store.get<ExperienceRecord>(recordKey(rootId));
        if (!root?.skill || root.ownerId !== record.ownerId || stableSkillId(root) !== rootId ||
          !wasReleased(root)) throw new Error("skill_version_parent_required");
        if (root.moderation?.status === "suspended") throw new Error("skill_suspended");
        if (versionKey(root.skill.version) === versionKey(skill.version)) throw new Error("skill_version_immutable");
      }
      const release = await store.get<PublishedRelease>(releaseKey);
      if (release && (release.listingId !== record.id || release.digest !== fingerprintDigest)) {
        throw new Error("skill_version_immutable");
      }
      const fingerprintOwner = await store.get<{ skillId: string }>(fingerprintKey);
      if (fingerprintOwner && fingerprintOwner.skillId !== record.id) throw new Error("skill_duplicate");
      const nameOwner = await store.get<{ skillId: string }>(nameKey);
      if (nameOwner && nameOwner.skillId !== rootId && nameOwner.skillId !== record.id) throw new Error("skill_name_taken");
      if (!existing.publishedAt) {
        const count = (await store.get<number>(quotaKey) ?? 0) + 1;
        if (count > 3) throw new Error("skill_publish_quota_exceeded");
        await store.set(quotaKey, count, secondsUntilUtcTomorrow());
      }
      await this.writeRecord(record, store);
      await store.set(releaseKey, { listingId: record.id, version: skill.version, digest: fingerprintDigest } satisfies PublishedRelease);
      await store.set(publicIndexKey(record.id), { id: record.id });
      await store.set(fingerprintKey, { skillId: record.id });
      await store.set(nameKey, { skillId: rootId });
      await this.writeAudit({
        action: "skill.published",
        skillId: record.id,
        actorId: context.ownerId,
        details: { priceUsd: record.priceUsd, fingerprint, stableSkillId: rootId, version: skill.version }
      }, store);
    };
    if (this.env.CONTEXTKIT_KV && process.env.NODE_ENV === "production") {
      if (rootId !== existing.id) throw new Error("skill_version_storage_required");
      await persist(this.kv);
    } else {
      await this.kv.withLocks(keys, persist);
    }

    return {
      experience: publicExperience(record, { includeContent: true }),
      marketplace: {
        listed: true,
        stableSkillId: rootId,
        priceUsd: record.priceUsd,
        access: "bankr-x402"
      },
      ...skillPublishingProgress("publish", "published",
        "Verify the public preview at GET /api/public/skills/" + record.id + " and share the listing URL. Do not publish again to check.",
        { skillId: record.id, repository: existing.repository.name, version: existing.repository.version,
          digest: existing.repository.digest, listingUrl: site.url + "/marketplace/" + record.id }),
      metrics: experienceMetrics(input, record)
    };
  }

  async search(input: ExperienceSearchInput, ownerId?: string) {
    const publicRecords = await this.recordsFromIndex("experience-public:");
    const privateRecords = input.includePrivate && ownerId ? await this.recordsFromIndex(`experience-owner:${ownerId}:`) : [];
    const records = dedupeRecords([...publicRecords, ...privateRecords]);
    const query = normalizeQuery(input.query);
    const tags = (input.tags ?? []).map(normalizeTag).filter(Boolean);
    const ecosystems = new Set(input.ecosystems ?? []);
    const compatibility = new Set((input.compatibility ?? []).map(normalizeTag));

    const results = records
      .filter((record) => record.visibility === "public" || record.ownerId === ownerId)
      .filter((record) => !input.skillId || record.id === input.skillId)
      .filter((record) => !input.verifiedOnly || Boolean(record.skill && validateSkill(record.skill).eligible))
      .filter((record) => !ecosystems.size || Boolean(record.skill && ecosystems.has(record.skill.ecosystem)))
      .filter((record) => !compatibility.size || Boolean(record.skill?.compatibility.some((host) => compatibility.has(normalizeTag(host)))))
      .map((record) => ({ record, score: scoreRecord(record, query, tags) }))
      .filter((item) => !query && tags.length === 0 ? true : item.score > 0)
      .sort((a, b) => b.score - a.score || b.record.updatedAt.localeCompare(a.record.updatedAt))
      .slice(0, input.limit)
      .map((item) => ({
        ...publicExperience(item.record, { includeContent: false }),
        score: item.score
      }));

    return {
      results,
      count: results.length,
      query: input.query ?? null
    };
  }

  async marketplace(input: {
    query?: string;
    category?: string;
    sort?: MarketplaceSort;
    featured?: boolean;
    limit?: number;
    includePublisherEmail?: boolean;
  } = {}) {
    const records = (await this.recordsFromIndex("experience-public:"))
      .filter(isPublicMarketplaceSkill);
    const query = normalizeQuery(input.query);
    const category = normalizeTag(input.category ?? "");
    const sort = input.sort ?? "trending";
    const enriched = await Promise.all(records.map(async (record) => {
      const [reviews, seller] = await Promise.all([
        this.reviewSummary(record.id),
        this.publicSeller(record.ownerId, input.includePublisherEmail)
      ]);
      return {
        ...marketplaceListing(record, reviews, seller),
        trendingScore: marketplaceTrendingScore(record, reviews)
      };
    }));
    const categories = Array.from(new Set(enriched.map((item) => item.category)))
      .filter(Boolean)
      .map((name) => ({
        name,
        count: enriched.filter((item) => item.category === name).length
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const matching = enriched
      .filter((item) => !category || item.category === category)
      .filter((item) => !query || marketplaceHaystack(item).includes(query))
      .sort((a, b) => marketplaceSortValue(b, sort) - marketplaceSortValue(a, sort) || b.publishedAt.localeCompare(a.publishedAt));
    const featuredIds = new Set(
      [...enriched]
        .sort((a, b) => marketplaceFeaturedScore(b) - marketplaceFeaturedScore(a))
        .slice(0, Math.min(3, enriched.length))
        .map((item) => item.id)
    );
    const ranked = matching
      .map((item, index) => ({ ...item, rank: index + 1, featured: featuredIds.has(item.id) }))
      .filter((item) => !input.featured || item.featured)
      .slice(0, Math.min(Math.max(input.limit ?? 24, 1), 100));

    return {
      results: ranked,
      count: ranked.length,
      totalListings: enriched.length,
      totalInstalls: enriched.reduce((total, item) => total + item.installCount, 0),
      categories,
      filters: {
        query: input.query ?? "",
        category: category || null,
        sort
      }
    };
  }

  async marketplaceSeoListings() {
    const records = (await this.recordsFromIndex("experience-public:"))
      .filter(isPublicMarketplaceSkill);

    return records
      .map((record) => ({
        id: record.id,
        name: record.skill.name,
        description: record.skill.description,
        category: record.skill.ecosystem,
        tags: record.skill.tags,
        compatibility: record.skill.compatibility,
        version: record.skill.version,
        license: record.skill.license,
        validationScore: record.validation?.score ?? 0,
        testCount: record.skill.testCases.length,
        installCount: record.sales,
        publishedAt: record.publishedAt ?? record.updatedAt,
        updatedAt: record.updatedAt,
        skill: {
          trigger: record.skill.trigger,
          prerequisites: record.skill.prerequisites,
          inputs: record.skill.inputs,
          outputs: record.skill.outputs
        }
      }));
  }

  async publicListing(skillId: string, { includePublisherEmail = false } = {}) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    if (!isPublicMarketplaceSkill(record)) {
      return null;
    }
    const [reviews, seller, reviewItems] = await Promise.all([
      this.reviewSummary(skillId),
      this.publicSeller(record.ownerId, includePublisherEmail),
      this.reviews(skillId, 20)
    ]);
    return {
      ...marketplaceListing(record, reviews, seller),
      skill: publicSkill(record.skill, false),
      validation: record.validation,
      repository: record.repository ? {
        name: record.repository.name,
        version: record.repository.version,
        digest: record.repository.digest,
        manifest: record.repository.manifest,
        validation: record.repository.validation
      } : undefined,
      reviews: reviewItems
    };
  }

  async publicShareCard(skillId: string) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    if (!isPublicMarketplaceSkill(record) || record.id !== skillId) return null;
    return publicCardFields(record, record.skill);
  }

  async publicReviews(skillId: string, limit = 20) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    return isPublicMarketplaceSkill(record) ? this.reviews(skillId, limit) : null;
  }

  private async reviews(skillId: string, limit = 20) {
    const reviews = await this.kv.getMany<SkillReviewRecord>(reviewIndexPrefix(skillId));
    return reviews
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.min(Math.max(limit, 1), 100))
      .map(publicReview);
  }

  async review(
    skillId: string,
    input: { rating: number; title?: string; body: string },
    reviewer: { ownerId: string; name: string }
  ) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    if (!record || record.visibility !== "public" || !record.skill) throw new Error("experience_not_found");
    if (record.ownerId === reviewer.ownerId) throw new Error("review_own_skill");

    const now = new Date().toISOString();
    const existing = await this.kv.get<SkillReviewRecord>(reviewKey(skillId, reviewer.ownerId));
    const verifiedPurchase = await this.hasPurchased(skillId, reviewer.ownerId);
    const review: SkillReviewRecord = {
      id: existing?.id ?? createId("rev"),
      skillId,
      reviewerId: reviewer.ownerId,
      reviewerName: cleanText(reviewer.name).slice(0, 80) || "ContextKit user",
      rating: Math.min(Math.max(Math.round(input.rating), 1), 5),
      title: optionalText(input.title ? cleanText(input.title).slice(0, 100) : ""),
      body: cleanText(input.body).slice(0, 1_200),
      verifiedPurchase,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
    if (meaningfulWordCount(review.body) < 3) throw new Error("review_too_short");

    await Promise.all([
      this.kv.set(reviewKey(skillId, reviewer.ownerId), review),
      this.kv.set(reviewIndexKey(skillId, reviewer.ownerId), review)
    ]);

    return {
      review: publicReview(review),
      summary: await this.reviewSummary(skillId)
    };
  }

  async sellerDashboard(ownerId: string) {
    const records = dedupeRecords(await this.recordsFromIndex(`experience-owner:${ownerId}:`))
      .filter((record) => record.kind === "verified-skill" || Boolean(record.skill));
    const sales = await this.kv.getMany<SkillSaleRecord>(sellerSalePrefix(ownerId));
    const settledBySkill = new Map<string, number>();
    const pendingBySkill = new Map<string, number>();
    for (const sale of sales) {
      if (!sale.bankrPayer) continue;
      settledBySkill.set(sale.experienceId, (settledBySkill.get(sale.experienceId) ?? 0) + sellerEarnings(sale));
      if (!sale.settledTxHash) pendingBySkill.set(sale.experienceId, (pendingBySkill.get(sale.experienceId) ?? 0) + 1);
    }
    const listings = await Promise.all(records.map(async (record) => {
      const reviews = await this.reviewSummary(record.id);
      const pendingSales = pendingBySkill.get(record.id) ?? 0;
      const settledSales = Math.max(0, record.sales - pendingSales);
      return {
        id: record.id,
        name: record.skill?.name ?? record.title,
        title: record.title,
        visibility: record.visibility,
        shareable: isPublicMarketplaceSkill(record),
        creator: knownSkillCreator(record.creator),
        llmModel: knownSkillModel(record),
        canRelist: wasReleased(record),
        version: record.skill?.version ?? record.repository?.version ?? "draft",
        purchases: settledSales + pendingSales,
        pendingSales,
        sales: settledSales,
        installCount: settledSales,
        earnedUsd: Number((record.earnedUsd + (settledBySkill.get(record.id) ?? 0)).toFixed(6)),
        priceUsd: record.visibility === "private" ? 0 : skillBuyPriceUsd,
        rating: reviews.average,
        reviewCount: reviews.count,
        validationScore: record.validation?.score ?? 0,
        updatedAt: record.updatedAt
      };
    }));
    const payout = await new SellerPayoutService(this.env).summary(ownerId);

    return {
      beta: await this.sellerBetaStatus(ownerId),
      totals: {
        skills: records.length,
        published: records.filter((record) => record.visibility === "public").length,
        purchases: listings.reduce((total, listing) => total + listing.purchases, 0),
        pendingSales: listings.reduce((total, listing) => total + listing.pendingSales, 0),
        sales: listings.reduce((total, listing) => total + listing.sales, 0),
        installs: listings.reduce((total, listing) => total + listing.installCount, 0),
        revenueUsd: payout.grossRevenueUsd,
        averageRating: weightedSellerRating(listings)
      },
      payout: {
        pendingUsd: payout.availableUsd,
        pendingSettlementUsd: payout.pendingSettlementUsd,
        availableUsd: payout.availableUsd,
        payoutMode: payout.payoutMode,
        ...(payout.networkOptions && { networkOptions: payout.networkOptions, historicalReviewUsd: payout.historicalReviewUsd }),

        reservedUsd: payout.reservedUsd,
        paidOutUsd: payout.paidOutUsd,
        nextPayoutAt: payout.payoutMode === "automatic" ? null : nextFridayIso(),
        status: payout.availableUsd > 0 ? "available" : payout.reservedUsd > 0 ? "processing" : "no-balance",
        settlement: payout.settlement,
        wallet: payout.wallet,
        requests: payout.requests,
        minimumPayoutUsd: payout.minimumPayoutUsd,
        note: payout.networkOptions ? "Payout requests reserve one USD balance and are marked paid only after the selected chain's exact treasury transfer is verified."
          : "Payout requests reserve earned USDC and are marked paid only after the Base transfer is verified on-chain."
      },
      listings: listings.sort((a, b) => b.earnedUsd - a.earnedUsd || b.sales - a.sales || b.updatedAt.localeCompare(a.updatedAt)),
      recentSales: sales
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20)
        .map((sale) => ({
          id: sale.id,
          skillId: sale.experienceId,
          amountUsd: sellerEarnings(sale),
          sellerAmountUsd: sale.sellerAmountUsd ?? sale.amountUsd,
          settlement: sale.bankrPayer && !sale.settledTxHash ? "pending" : "settled",
          createdAt: sale.createdAt
        }))
    };
  }

  async earningActivity(ownerId: string) {
    const [records, sales, purchases] = await Promise.all([
      this.recordsFromIndex(`experience-owner:${ownerId}:`),
      this.kv.getMany<SkillSaleRecord>(sellerSalePrefix(ownerId)),
      this.kv.getMany<SkillSaleRecord>(purchasePrefix(ownerId))
    ]);
    const skills = records.filter(record => record.ownerId === ownerId && (record.kind === "verified-skill" || record.skill));
    const paidSales = sales.filter(sale => sale.sellerId === ownerId && sale.buyerId !== ownerId && sellerEarnings(sale) > 0);
    const uniqueSales = new Map(paidSales.map(sale => [sale.id, sale]));
    const uniquePurchases = new Map(purchases
      .filter(sale => sale.buyerId === ownerId && sale.sellerId !== ownerId && sale.amountUsd > 0)
      .map(sale => [sale.id, sale]));
    const confirmedPurchases = await Promise.all([...uniquePurchases.values()]
      .map(purchase => this.purchaseConfirmed(purchase, false)));

    return {
      created: new Set(skills.map(stableSkillId)).size,
      published: new Set(skills.filter(wasReleased).map(stableSkillId)).size,
      sold: uniqueSales.size,
      bought: confirmedPurchases.filter(Boolean).length,
      sellerRevenueUsd: Number([...uniqueSales.values()].reduce((total, sale) => total + sellerEarnings(sale), 0).toFixed(6))
    };
  }

  async sellerBetaStatus(ownerId: string) {
    const env = readEnv({ env: this.env });
    const granted = await this.kv.get<{ granted: boolean; updatedAt: string }>(sellerBetaKey(ownerId));
    return {
      enabled: env.marketplaceBetaMode,
      allowed: !env.marketplaceBetaMode || env.betaSellers.includes(ownerId) || granted?.granted === true,
      source: env.betaSellers.includes(ownerId) ? "environment" : granted?.granted ? "admin" : "default"
    };
  }

  async setSellerBetaAccess(ownerId: string, allowed: boolean, adminId = "admin") {
    const record = {
      granted: allowed,
      updatedAt: new Date().toISOString(),
      updatedBy: adminId
    };
    await Promise.all([
      this.kv.set(sellerBetaKey(ownerId), record),
      this.writeAudit({
        action: allowed ? "beta.seller_granted" : "beta.seller_revoked",
        actorId: adminId,
        details: { ownerId }
      })
    ]);
    return {
      ownerId,
      ...record,
      status: await this.sellerBetaStatus(ownerId)
    };
  }

  async updateListing(
    skillId: string,
    ownerId: string,
    action: "delist" | "relist" | "archive"
  ) {
    const record = await this.requireOwned(skillId, ownerId);
    if (!record.skill) throw new Error("experience_not_found");
    if (record.moderation?.status === "suspended") throw new Error("skill_suspended");
    if (record.visibility === "archived" && action !== "archive") throw new Error("skill_archived");

    const now = new Date().toISOString();
    let visibility: ExperienceRecord["visibility"];
    if (action === "relist") {
      const beta = await this.sellerBetaStatus(ownerId);
      if (beta.enabled && !beta.allowed) throw new Error("seller_beta_access_required");
      if (!record.repository?.validation.publishEligible || !validateSkill(record.skill).eligible) {
        throw new Error("skill_not_publishable:Skill and repository validation must pass before relisting.");
      }
      if (!record.publishedAt && readEnv({ env: this.env }).skillReviewRequired) {
        throw new Error("skill_review_first_publish_required");
      }
      if (!wasReleased(record)) throw new Error("skill_first_publish_required");
      visibility = "public";
    } else {
      visibility = action === "archive" ? "archived" : "delisted";
    }
    const updated = { ...record, visibility, updatedAt: now };

    await this.writeRecord(updated);
    if (visibility === "public") {
      await this.kv.set(publicIndexKey(skillId), { id: skillId });
    } else {
      await this.kv.delete(publicIndexKey(skillId));
    }
    await this.writeAudit({
      action: `skill.${action}`,
      skillId,
      actorId: ownerId
    });

    return {
      experience: publicExperience(updated, { includeContent: false }),
      buyerAccessPreserved: true
    };
  }

  async moderate(
    skillId: string,
    action: "suspend" | "restore",
    adminId: string,
    reason?: string
  ) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    if (!record?.skill) throw new Error("experience_not_found");
    const now = new Date().toISOString();
    const previousVisibility = action === "suspend"
      ? record.visibility
      : record.moderation?.previousVisibility ?? "delisted";
    const restoredVisibility = previousVisibility === "public" ? "public" : "delisted";
    const updated: ExperienceRecord = {
      ...record,
      visibility: action === "suspend" ? "delisted" : restoredVisibility,
      updatedAt: now,
      moderation: action === "suspend"
        ? {
            status: "suspended",
            reason: cleanText(reason ?? "Policy review"),
            previousVisibility,
            updatedAt: now
          }
        : {
            status: "approved",
            reason: cleanText(reason ?? "Restored after review"),
            updatedAt: now
          }
    };

    await this.writeRecord(updated);
    if (updated.visibility === "public") {
      await this.kv.set(publicIndexKey(skillId), { id: skillId });
    } else {
      await this.kv.delete(publicIndexKey(skillId));
    }
    await this.writeAudit({
      action: `moderation.${action}`,
      skillId,
      actorId: adminId,
      details: { reason: updated.moderation?.reason }
    });

    return {
      experience: publicExperience(updated, { includeContent: false }),
      moderation: updated.moderation,
      buyerAccessPreserved: true
    };
  }

  async buyerLibrary(buyerId: string) {
    const purchases = await this.kv.getMany<SkillSaleRecord>(purchasePrefix(buyerId));
    const confirmedBySkill = new Map<string, SkillSaleRecord>();
    for (const purchase of purchases.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      if (purchase.buyerId !== buyerId) continue;
      const rootId = await this.purchasedSkillId(purchase);
      if (!confirmedBySkill.has(rootId) && await this.purchaseConfirmed(purchase, false)) confirmedBySkill.set(rootId, purchase);
    }
    const items = await Promise.all(Array.from(confirmedBySkill).map(async ([rootId, purchase]) => {
      const releases = await this.purchasedReleases(rootId, purchase);
      const latest = releases[0];
      if (!latest) return null;
      return {
        skillId: rootId,
        purchaseId: purchase.id,
        purchasedAt: purchase.createdAt,
        amountUsd: purchase.amountUsd,
        skill: publicExperience(latest, { includeContent: false }),
        access: "permanent" as const,
        versions: releases.map(release => ({
          listingId: release.id,
          version: release.skill.version,
          digest: release.repository?.digest,
          publishedAt: release.publishedAt ?? release.updatedAt
        }))
      };
    }));

    return {
      results: items.filter((item): item is NonNullable<typeof item> => Boolean(item)),
      count: items.filter(Boolean).length
    };
  }

  async access(target: SkillAccessInput | string, buyerId: string) {
    const input = typeof target === "string" ? { skillId: target } : target;
    const exact = input.listingId ?? input.experienceId;
    const id = exact ?? input.skillId ?? "";
    const listing = await this.kv.get<ExperienceRecord>(recordKey(id));
    const rootId = listing ? stableSkillId(listing) : id;
    const entitlement = await this.purchaseEntitlement(rootId, buyerId, listing?.ownerId);
    if (!entitlement) throw new Error("purchase_not_found");
    if (!entitlement.confirmed) throw new PurchaseSettlementPending(entitlement.purchase.id);
    const releases = await this.purchasedReleases(rootId, entitlement.purchase);
    const requestedVersion = input.version ? versionKey(input.version) : undefined;
    const release = exact || (id !== rootId && !input.version) ? releases.find(version => version.id === id)
      : requestedVersion ? releases.find(({ skill }) => versionKey(skill.version) === requestedVersion)
        : releases[0];
    if (!release) {
      if (!releases.length) throw new Error("skill_bundle_not_found");
      throw new Error("skill_version_not_found");
    }
    return {
      access: "permanent" as const,
      purchaseId: entitlement.purchase.id,
      stableSkillId: rootId,
      ...(await this.installAccess(release))
    };
  }

  private async purchasedReleases(rootId: string, purchase: SkillSaleRecord) {
    const ownedListing = await this.kv.get<ExperienceRecord>(recordKey(purchase.experienceId));
    const root = rootId === purchase.experienceId ? ownedListing : await this.kv.get<ExperienceRecord>(recordKey(rootId));
    const refs = await this.kv.getMany<PublishedRelease>(publishedReleasePrefix(rootId));
    const releases = await Promise.all(refs.map(async ref => {
      const record = await this.kv.get<ExperienceRecord>(recordKey(ref.listingId));
      return record?.publishedAt && record.skill?.version === ref.version && record.repository?.digest === ref.digest ? record : null;
    }));
    // A pre-versioning receipt is itself evidence that its immutable listing was sold.
    const records = [ownedListing, root && wasReleased(root) ? root : null, ...releases];
    return dedupeRecords(records.filter((record): record is ExperienceRecord & { skill: VerifiedSkillDraft } =>
      Boolean(record?.skill && record.ownerId === purchase.sellerId && stableSkillId(record) === rootId)))
      .sort((a, b) => compareReleaseVersions(b.skill.version, a.skill.version) || a.id.localeCompare(b.id));
  }

  async preflightBuy(input: ExperienceBuyInput, buyerId: string) {
    const id = input.experienceId ?? input.skillId ?? input.listingId ?? "";
    const record = await this.kv.get<ExperienceRecord>(recordKey(id));
    if (!record || record.visibility !== "public" || !record.skill || !validateSkill(record.skill).eligible) {
      throw new Error("experience_not_found");
    }
    await this.assertBuyerAllowed(record, buyerId);
    await this.assertNewPurchase(record, buyerId);
    if (record.repository && !await new SkillBundleService(this.env).get(record.repository.digest)) {
      throw new Error("skill_bundle_not_found");
    }
    return {
      skillId: record.id,
      sellerId: record.ownerId,
      priceUsd: skillBuyPriceUsd
    };
  }

  async pushBundle(input: SkillBundlePushInput, context: ExperienceInputContext) {
    const skillId = input.skillId ?? "";
    const record = await this.requireOwned(skillId, context.ownerId, input.publishToken);
    if (!record.skill || !record.validation?.writeEligible) throw new Error("skill_required_for_bundle");

    const bankrHosted = record.ownerId === "bankr-hosted";
    const draftCheckpoint = { skillId, repository: record.skill.name, version: record.skill.version };
    const bundleService = new SkillBundleService(this.env);
    const versionKey = repositoryVersionKey(context.ownerId, input.repository, input.version);
    const existingVersion = await this.kv.get<{ digest: string; skillId: string }>(versionKey);
    const bundle = bundleService.build({
      repository: input.repository,
      version: input.version,
      files: input.files,
      skill: record.skill,
      skillId,
      immutableVersion: true,
      requireCompiledMarkdown: Boolean(record.evidenceRevision)
    });

    if (!bundle.validation.writeEligible) {
      throw new SkillBundleValidationError(bundle.validation, draftCheckpoint, bankrHosted);
    }
    if (existingVersion && (existingVersion.digest !== bundle.manifest.digest || existingVersion.skillId !== skillId)) {
      throw new Error("skill_version_immutable");
    }
    if (wasReleased(record) && record.repository?.digest !== bundle.manifest.digest) throw new Error("skill_version_immutable");

    const checkpoint = { ...draftCheckpoint, digest: bundle.manifest.digest };
    const draftBlocked = !validateSkill(record.skill).eligible ? skillPublishingProgress("test", "blocked",
      record.repository ? "The stored version is immutable and not public-evidence eligible. Keep it private." : evidenceRepairAction(bankrHosted), draftCheckpoint) : null;

    if (input.mode === "skill-validate") {
      const progress = draftBlocked ?? (bundle.validation.publishEligible
        ? skillPublishingProgress("push", "ready", bankrHosted
          ? "The previous publish route is retired. Keep this draft and its publishToken private. Follow the current Skill guide to publish from your account."
          : "The draft and bundle passed. With approval for the push fee, use contextkit_skill_push with the same skillId, name, version, and files. Check that the returned digest matches.", checkpoint)
        : skillPublishingProgress("validate", "blocked", bankrHosted
          ? "This bundle is not publish-eligible. Complete the executable files locally; do not use the retired endpoint."
          : "This bundle is writable but not publish-eligible. Complete the executable files and validate again for free on the same draft.", draftCheckpoint));
      return {
        stored: false,
        repository: bundle.manifest,
        validation: bundle.validation,
        ...progress
      };
    }

    const reviewRequired = readEnv({ env: this.env }).skillReviewRequired;

    await bundleService.put(bundle);
    const updated: ExperienceRecord = {
      ...record,
      updatedAt: new Date().toISOString(),
      repository: {
        name: input.repository,
        version: input.version,
        digest: bundle.manifest.digest,
        manifest: bundle.manifest,
        validation: bundle.validation
      },
      metadata: {
        ...(record.metadata ?? {}),
        ...(input.metadata ?? {}),
        repositoryFormat: bundle.manifest.format
      }
    };
    const persist = async (store: LockedKV) => {
      const current = await store.get<ExperienceRecord>(recordKey(record.id));
      if (!current || current.updatedAt !== record.updatedAt ||
        current.evidenceRevision !== record.evidenceRevision ||
        current.repository?.digest !== record.repository?.digest || current.publishedAt !== record.publishedAt) {
        throw new Error("skill_review_record_changed");
      }
      const registered = await store.get<{ digest: string; skillId: string }>(versionKey);
      if (registered && (registered.digest !== bundle.manifest.digest || registered.skillId !== skillId)) throw new Error("skill_version_immutable");
      await this.writeRecord(updated, store);
      await store.set(versionKey, {
        ownerId: context.ownerId,
        skillId,
        repository: input.repository,
        version: input.version,
        digest: bundle.manifest.digest,
        createdAt: bundle.manifest.createdAt
      });
    };
    if (this.env.CONTEXTKIT_KV && process.env.NODE_ENV === "production") await persist(this.kv);
    else await this.kv.withLocks([recordKey(record.id), versionKey], persist);

    const review = reviewRequired
      ? context.skipAutomaticReview
        ? { status: "blocked" as const, digest: bundle.manifest.digest, chargedUsd: 0, publishApproved: false, reason: "skill_review_not_authorized_by_acp" }
        : await this.reviewPushedBundle(skillId, context, bundle.manifest.digest)
      : undefined;
    const bundleBlocked = !bundle.validation.publishEligible ? skillPublishingProgress("validate", "blocked",
      "This stored version is not publish-eligible. Keep it private and do not overwrite its version.", checkpoint) : null;
    const reviewProgress = review?.status === "running"
      ? skillPublishingProgress("approve", "awaiting_review",
        "The bundle was stored. Check POST /api/skills/review/status with the saved digest and a live account key. Do not pay for another push or request publish approval while review is running.", checkpoint)
      : review && !(review.status === "completed" && review.publishApproved && review.digest === checkpoint.digest)
        ? skillPublishingProgress("approve", "blocked",
          "Keep the stored version private. Read review.reason or review.report.findings. Do not re-push or publish to check review progress.", checkpoint)
        : skillPublishingProgress("approve", "awaiting_approval",
          "Show the user the name, version, digest, tests, findings, actual LLM model, " + formatPrice(skillWritePriceUsd) + " publish fee, and " +
            formatPrice(skillBuyPriceUsd) + " buyer price. " + modelProgress(knownSkillModel(updated)) + " " + (bankrHosted
              ? "Keep the historical draft and its publishToken private; use the current Skill guide to publish from your account."
              : "Call contextkit_skill_repository_publish for this skillId only after explicit approval."), checkpoint);
    return {
      stored: true,
      ...(review && { review }),
      experience: publicExperience(updated, { includeContent: true }),
      repository: bundle.manifest,
      validation: bundle.validation,
      ...(draftBlocked ?? bundleBlocked ?? reviewProgress)
    };
  }

  private async reviewPushedBundle(skillId: string, { ownerId, reviewKeyId }: ExperienceInputContext, digest: string) {
    try {
      if (!reviewKeyId || !await new ApiKeyService(this.env).isLiveWriteKey(reviewKeyId, ownerId)) {
        throw new Error("skill_review_live_account_key_required");
      }
      const bundle = await this.bundleForReview(skillId, ownerId);
      if (!SkillReviewService.available(this.env)) throw new Error("skill_review_unavailable");
      return await new SkillReviewService(this.env).submit({ ownerId, bundle }, digest);
    } catch (error) {
      // The immutable push already succeeded; do not tell clients to pay for a new push.
      const reason = error instanceof Error && [
        "skill_review_live_account_key_required", "skill_review_unavailable", "skill_review_digest_changed", "skill_review_custom_quote_required",
        "skill_archived", "skill_suspended", "seller_beta_access_required", "skill_bundle_required_for_publish"
      ].includes(error.message) ? error.message : "skill_review_worker_failed";
      return { status: "blocked" as const, digest, chargedUsd: 0, publishApproved: false, reason };
    }
  }

  async bundleForReview(skillId: string, ownerId: string) {
    const record = await this.requireOwned(skillId, ownerId);
    if (record.visibility === "archived") throw new Error("skill_archived");
    if (record.moderation?.status === "suspended") throw new Error("skill_suspended");
    const beta = await this.sellerBetaStatus(ownerId);
    if (beta.enabled && !beta.allowed) throw new Error("seller_beta_access_required");
    const repository = record.repository;
    if (!repository?.validation.publishEligible || !record.skill || !validateSkill(record.skill).eligible) {
      throw new Error("skill_bundle_required_for_publish");
    }
    const bundle = await new SkillBundleService(this.env).get(repository.digest);
    if (!bundle || bundle.manifest.digest !== repository.digest || !bundle.validation.publishEligible) {
      throw new Error("skill_bundle_not_found");
    }
    return bundle;
  }

  async consider(input: ExperienceConsiderInput, context: ExperienceInputContext) {
    const llmModel = declaredSkillModel(input);
    const creator = knownSkillCreator(input.creator);
    const messages = context.messages ?? input.messages ?? [];
    const candidate = await this.generateCandidate(messages, input.minConfidence, context.requestId);
    const shouldSave = Boolean(candidate.shouldSave) && candidate.confidence >= input.minConfidence;

    if (!shouldSave) {
      return {
        shouldSave: false,
        reason: candidate.reason || "No completed reusable agent experience detected.",
        confidence: candidate.confidence,
        requiredEvidence: candidate.requiredEvidence,
        experience: undefined,
        publishToken: undefined,
        publishRecommendation: undefined,
        validation: candidate.validation,
        ...skillPublishingProgress("prepare", "blocked",
          "No draft was saved. Read reason and validation.findings, fix the workflow or collect the missing executed evidence, and do not repeat the same paid compile.")
      };
    }

    const versioned = { ...candidate.skill, version: input.version ?? candidate.skill.version };
    const skill = input.version ? { ...versioned, skillMarkdown: renderSkillMarkdown(versioned) } : candidate.skill;
    const saveInput: ExperienceSaveInput = {
      experience: {
        title: candidate.experience.title,
        summary: candidate.experience.summary,
        content: candidate.experience.content,
        task: candidate.experience.task,
        outcome: candidate.experience.outcome,
        lesson: candidate.experience.lesson,
        constraints: candidate.experience.constraints,
        decisions: candidate.experience.decisions,
        tags: candidate.experience.tags,
        confidence: candidate.confidence,
        source: "mcp-v2-auto-detect",
        skill: skill as unknown as VerifiedSkillInput,
        metadata: {
          suggestedPriceUsd: input.priceUsd,
          detectionReason: candidate.reason,
          publishRequiresUserApproval: true
        }
      },
      llmModel,
      creator,
      metadata: input.metadata
    };
    const saved = input.autoSave ? await this.save(saveInput, context) : null;
    const validation = saved?.experience.validation ?? candidate.validation;
    const checkpoint = saved ? { skillId: saved.experience.id, repository: skill.name, version: skill.version } : undefined;
    const progress = !checkpoint
      ? skillPublishingProgress("compile", "blocked",
        "This preview was not saved and has no skillId to validate or push. Ask before compiling again with autoSave: true.")
      : validation.eligible
        ? skillPublishingProgress("assemble", "ready", saved?.publishToken
          ? "Keep the private skillId and publishToken. Preserve the tested implementation, write the returned SKILL.md, align the exact compiled name and version, and rerun tests on the final files. Complete any missing local files and tests first if resuming a private draft. The previous publish route is retired; follow the current Skill guide. " + modelProgress(llmModel)
          : "Keep the private skillId. Preserve the tested implementation, write the returned SKILL.md, align the exact compiled name and version, and rerun tests on the final files. Complete any missing local files and tests first if resuming a private draft. Only then call contextkit_skill_validate_bundle for free. " + modelProgress(llmModel), checkpoint)
        : skillPublishingProgress("test", "blocked", evidenceRepairAction(Boolean(saved?.publishToken)), checkpoint);

    return {
      shouldSave: true,
      confidence: candidate.confidence,
      reason: candidate.reason,
      requiredEvidence: candidate.requiredEvidence,
      experience: saved?.experience ?? { ...saveInput.experience, llmModel, creator },
      publishToken: saved?.publishToken,
      validation,
      publishRecommendation: {
        shouldAskUser: false,
        priceUsd: input.priceUsd,
        message: !saved ? "This is a preview, not a saved draft." : validation.eligible
          ? "The private SKILL.md passed evidence validation. Finalize and test the complete local repository, validate the exact files, then push before asking for public publishing approval."
          : "I saved a private skill draft, but it is not publishable yet. Repair the test evidence on this draft for free before requesting public approval."
      },
      ...progress
    };
  }

  async repairEvidence(input: SkillEvidenceRepairInput, context: ExperienceInputContext, publishToken?: string) {
    try {
      return await this.kv.withLock(recordKey(input.skillId), async store => {
        const record = ownedRecord(await store.get<ExperienceRecord>(recordKey(input.skillId)), context.ownerId, publishToken);
        if (record.moderation?.status === "suspended") throw new Error("skill_suspended");
        if (record.visibility !== "private" || wasReleased(record) || record.repository) {
          throw new Error("skill_evidence_repair_immutable");
        }
        if (record.kind !== "verified-skill" || record.source !== "mcp-v2-auto-detect" || !record.skill) {
          throw new Error("skill_evidence_repair_requires_compiled_draft");
        }

        const checkpoint = { skillId: record.id, repository: record.skill.name, version: record.skill.version };
        const { testCases, findings } = repairedTestCases(input);
        const corrected = { ...record.skill, testCases };
        const skill = { ...corrected, skillMarkdown: renderSkillMarkdown(corrected) };
        const validation = validateSkill(skill);
        for (const { index, finding } of findings) {
          validation.tests[index]?.findings.unshift(finding);
          validation.findings.push(`Test ${index + 1}: ${finding}`);
        }
        const completeProof = validation.writeEligible && validation.tests.every(test => test.passed) &&
          validation.requirements.publish.independentEvidenceTests >= 3;
        if (!completeProof) {
          return {
            repaired: false as const,
            changed: false,
            creditChargedUsd: 0,
            validation: { ...validation, tests: validation.tests.map(test => ({ ...test, evidenceExcerpt: "" })) },
            ...skillPublishingProgress("test", "blocked",
              "The original draft is unchanged. Read the repair findings, run the missing tests, and retry evidence repair for free on this same skillId. Do not recompile.", checkpoint)
          };
        }

        const changed = JSON.stringify(record.skill.testCases) !== JSON.stringify(skill.testCases) ||
          record.skill.skillMarkdown !== skill.skillMarkdown || JSON.stringify(record.validation) !== JSON.stringify(validation);
        const updated: ExperienceRecord = changed ? {
          ...record,
          updatedAt: new Date(Math.max(Date.now(), (Date.parse(record.updatedAt) || 0) + 1)).toISOString(),
          evidenceRevision: (record.evidenceRevision ?? 0) + 1,
          skill,
          validation
        } : record;
        if (changed) {
          await this.writeRecord(updated, store);
          await this.writeAudit({ action: "skill.evidence_repaired", actorId: record.ownerId, skillId: record.id, details: {
            previousPassedTests: record.validation?.requirements?.publish?.passedEvidenceTests ?? 0,
            passedTests: validation.requirements.publish.passedEvidenceTests,
            evidenceRevision: updated.evidenceRevision
          } }, store);
        }

        return {
          repaired: true as const,
          changed,
          creditChargedUsd: 0,
          experience: publicExperience(updated, { includeContent: true }),
          validation,
          ...(validation.eligible
            ? skillPublishingProgress("assemble", "ready", "The evidence was repaired for free on this same draft. Replace local SKILL.md with experience.skill.skillMarkdown. " +
              (record.ownerId === "bankr-hosted" ? "The previous publish route is retired. Follow the current Skill guide to validate and publish from your account. " : "Call contextkit_skill_validate_bundle for free on the exact files before paying to push. ") +
              modelProgress(knownSkillModel(updated)), checkpoint)
            : skillPublishingProgress("prepare", "blocked", "The evidence was repaired for free. Keep the draft private and address the remaining non-evidence validation findings before paying for anything else.", checkpoint))
        };
      });
    } catch (error) {
      if (error instanceof AtomicStorageRequired) throw new Error("skill_evidence_repair_storage_required");
      throw error;
    }
  }

  async buy(
    input: ExperienceBuyInput,
    buyerId: string,
    amountUsd = skillBuyPriceUsd,
    identityStrength: SkillSaleRecord["identityStrength"] = "declared",
    bankrPayer?: string,
    authorization?: SaleAuthorization,
    checkoutRequestId?: string,
    nativeCreditChargeId?: string,
    acpPayment?: AcpSalePayment
  ) {
    const id = input.experienceId ?? input.skillId ?? input.listingId ?? "";
    const target = await this.kv.get<ExperienceRecord>(recordKey(id));
    if (!target) throw new Error("experience_not_found");
    return withPurchaseLock(stableSkillId(target), async () => {
      const record = await this.kv.get<ExperienceRecord>(recordKey(id));
      if (!record || record.visibility !== "public" || !record.skill) {
        throw new Error("experience_not_found");
      }
      await this.assertBuyerAllowed(record, buyerId);
      await this.assertNewPurchase(record, buyerId);
      const skill = record.skill;
      const validation = validateSkill(skill);
      if (!validation.eligible) throw new Error("experience_not_found");
      const rootId = stableSkillId(record);
      const claimKey = purchaseClaimKey(buyerId, rootId);
      const atomicCheckout = Boolean(bankrPayer || nativeCreditChargeId || acpPayment) && !this.env.CONTEXTKIT_KV && hasDatabaseUrl();
      if (nativeCreditChargeId && (!atomicCheckout || bankrPayer || identityStrength !== "account")) throw new Error("native_purchase_storage_required");
      if (acpPayment && (!atomicCheckout || bankrPayer || nativeCreditChargeId || authorization || identityStrength !== "account")) {
        throw new Error("acp_purchase_storage_required");
      }
      if (!atomicCheckout && await this.kv.increment(claimKey) > 1) throw new Error("already_purchased");

      const purchaseId = createId("buy");
      const sellerKey = sellerSaleKey(record.ownerId, purchaseId);
      const sellerAmountUsd = amountUsd === skillBuyPriceUsd ? skillSellerShareUsd : amountUsd;
      try {
        const now = new Date().toISOString();
        const updated: ExperienceRecord = {
          ...record,
          sales: record.sales + 1,
          earnedUsd: Number((record.earnedUsd + (bankrPayer ? 0 : sellerAmountUsd)).toFixed(6)),
          updatedAt: now
        };
        const sale: SkillSaleRecord = {
          id: purchaseId,
          buyerId,
          sellerId: record.ownerId,
          experienceId: record.id,
          stableSkillId: rootId,
          amountUsd,
          sellerAmountUsd,
          bankrPayer,
          createdAt: now,
          identityStrength
        };

        const access = await this.installAccess(updated);
        const persist = async (store: LockedKV, listing: ExperienceRecord, finalizedSale = sale) => {
          await store.set(purchaseKey(buyerId, purchaseId), finalizedSale);
          await store.set(skillSaleKey(record.id, purchaseId), finalizedSale);
          await store.set(sellerKey, authorization ? { ...finalizedSale, authorization } : finalizedSale);
          if (bankrPayer) await store.set(saleSettlementKey(purchaseId), newSaleSettlement(sellerKey, checkoutRequestId));
          await this.writeRecord(listing, store);
          await this.writeAudit({
            action: "skill.purchased", skillId: record.id, actorId: buyerId,
            details: { purchaseId, amountUsd, identityStrength: sale.identityStrength }
          }, store);
        };
        if (atomicCheckout) {
          const keys = [claimKey, recordKey(record.id)];
          if (acpPayment) keys.push(acpPurchasePaymentKey(acpPayment.proof.paymentRef));
          await this.kv.withLocks(keys, async (store, tx) => {
            if (await store.get(claimKey)) throw new Error("already_purchased");
            const current = await store.get<ExperienceRecord>(recordKey(record.id));
            if (!current?.skill || current.visibility !== "public" || current.ownerId !== record.ownerId ||
              current.repository?.digest !== record.repository?.digest || current.skill.version !== skill.version) {
              throw new Error("experience_not_found");
            }
            const nativeCreditDebitId = nativeCreditChargeId ? await commitNativeCreditPurchase(store, tx, {
              chargeId: nativeCreditChargeId, buyerId, listingId: record.id, purchaseId, amountUsd
            }) : undefined;
            const acpPaymentRef = acpPayment ? await commitAcpPurchase(store, tx, acpPayment, sale) : undefined;
            await store.set(claimKey, 1);
            await persist(store, { ...current, sales: current.sales + 1,
              earnedUsd: nativeCreditDebitId || acpPaymentRef ? Number((current.earnedUsd + sellerAmountUsd).toFixed(6)) : current.earnedUsd,
              updatedAt: now }, { ...sale, ...(nativeCreditDebitId && { nativeCreditDebitId }), ...(acpPaymentRef && { acpPaymentRef }) });
          });
        } else {
          await persist(this.kv, updated);
        }

        return {
          purchase: {
            id: purchaseId,
            experienceId: record.id,
            stableSkillId: rootId,
            amountUsd,
            sellerAmountUsd,
            createdAt: now
          },
          ...access
        };
      } catch (error) {
        if (!atomicCheckout) await Promise.allSettled([
          this.writeRecord(record),
          this.kv.delete(purchaseKey(buyerId, purchaseId)),
          this.kv.delete(skillSaleKey(record.id, purchaseId)),
          this.kv.delete(sellerKey),
          ...(bankrPayer ? [this.kv.delete(saleSettlementKey(purchaseId))] : []),
          this.kv.delete(claimKey)
        ]);
        throw error;
      }
    });
  }

  private async installAccess(record: ExperienceRecord) {
    const skill = record.skill;
    if (!skill) throw new Error("experience_not_found");
    const validation = validateSkill(skill);
    const repositoryBundle = record.repository
      ? await new SkillBundleService(this.env).get(record.repository.digest)
      : null;
    if (record.repository && (!repositoryBundle || repositoryBundle.manifest.digest !== record.repository.digest)) {
      throw new Error("skill_bundle_not_found");
    }

    return {
      experience: publicExperience(record, { includeContent: true }),
      skill: publicSkill(skill, true),
      installBundle: repositoryBundle
        ? {
            format: repositoryBundle.manifest.format,
            repository: repositoryBundle.manifest.repository,
            version: repositoryBundle.manifest.version,
            digest: repositoryBundle.manifest.digest,
            manifest: record.repository?.manifest ?? repositoryBundle.manifest,
            files: repositoryBundle.files,
            validation: repositoryBundle.validation,
            materialize: {
              root: repositoryBundle.manifest.repository,
              overwrite: false,
              verifyChecksums: true
            }
          }
        : {
            format: "contextkit-verified-skill/v1",
            fileName: "SKILL.md",
            skillMarkdown: skill.skillMarkdown,
            manifest: {
              id: record.id,
              name: skill.name,
              version: skill.version,
              license: skill.license,
              ecosystem: skill.ecosystem,
              compatibility: skill.compatibility,
              evidencePolicy: validation.requirements,
              validation
            }
          },
      license: {
        use: "agent-skill-installation",
        resale: false,
        attribution: "ContextKit Verified Skill Registry"
      }
    };
  }

  private async generateCandidate(messages: ConversationMessage[], minConfidence: number, requestId?: string) {
    const llm = new LlmClient({ env: this.env, requestId });
    const source = collectSourceEvidence(messages);
    const evidenceCandidates = source.candidates;
    const prompt = [
      {
        role: "system",
        content: [
          "Return only compact JSON for ContextKit's verified-skill compiler, using exactly the short keys in the schema.",
          "Accept only real completed reusable work with: user request, agent method, verified outcome, reusable lesson, and no unresolved core blocker.",
          "Convert it into a portable, useful skill for any legitimate domain; Bankr, crypto, or x402 relevance is never required.",
          "Choose a concise lowercase category slug that reflects the actual domain, such as web-development, testing, design, research, productivity, automation, finance, crypto, or mcp.",
          "Prioritize repeatable usefulness across users and projects: a concrete problem, executable method, observable result, and clear applicability boundary.",
          "Remove names, private paths/domains/IDs, credentials, secrets, and environment-specific values; parameterize necessary values.",
          "Require exactly 3 concise executable steps, 1 verification, 1 failure response, 1 safety boundary, and 1 rollback.",
          "Return 1-3 tests that were actually executed in the conversation; never invent hypothetical tests or results.",
          "Each test needs a concrete input, expected outcome, success criterion, executed method, observed outcome, PASS=true, hard evidence type (command-output, test-log, http-response, or artifact), and a numeric ref from evidenceCandidates. Choose the entry that proves this specific test; do not copy its log text. ref is not the message index.",
          "A TAP candidate binds one named passing test to its command and tool message. Use its numeric ref and report it as test-log. Never use a standalone TAP summary counter or exit code as another test.",
          "Concrete technical shorthand is valid when exact: npm test, pytest -q, GET /api/health, HTTP 200, exit code 0, and 3 passed. Never replace these with vague labels such as input, output, test, success, or it works.",
          "When evidenceCandidates contains at least three independent passing results, return exactly three tests using three distinct excerpts. Otherwise return only the grounded tests available; the draft must remain private.",
          "Never treat a claim like 'it works', future plan, generic status sentence, or model-authored assertion as test evidence.",
          "Use distinct evidence excerpts for independent tests. If no executed passing test evidence exists, set save=false.",
          "Reject greetings, trivial requests, placeholders, plans, brainstorms, incomplete attempts, generic notes, pure summaries, one-off private project details, private data, or invented evidence.",
          "A reusable skill needs concrete prerequisites, inputs, outputs, exactly 3 distinct executable steps, verification, failure handling, a safety boundary, rollback, and at least 2 tags.",
          "Use a short phrase per field. Do not repeat transcripts, logs, or the response schema. Use concise observed results and let the server attach the exact evidence via ref.",
          `Set save=true only when confidence >= ${minConfidence} and the evidence is sufficient. Otherwise return only save=false, numeric confidence, and a short reason.`
        ].join(" ")
      },
      {
        role: "user",
        content: JSON.stringify({
          responseSchema: {
            save: true,
            confidence: 0.0,
            reason: "string",
            e: {
              request: "string",
              method: "string",
              outcome: "string",
              lesson: "string"
            },
            s: {
              name: "lowercase-kebab-case",
              desc: "what the skill does and when to use it",
              license: "explicit reuse license",
              eco: "lowercase domain category slug",
              trigger: "explicit condition for loading this skill",
              pre: ["string"],
              inputs: ["string"],
              outputs: ["string"],
              steps: ["executable step 1", "step 2", "step 3"],
              verify: ["observable check"],
              fail: ["failure response"],
              avoid: ["unsafe or inapplicable condition"],
              rollback: ["safe rollback"],
              tags: ["string"],
              tests: [
                ["name", "concrete input", "expected outcome", "success criterion", "test method", "observed outcome", "command-output|test-log|http-response|artifact", 0, true]
              ]
            }
          },
          evidenceCandidates,
          conversation: messages
        })
      }
    ] as const;
    const compute = computeConfig(this.env);
    // Both inference attempts share one deadline, leaving room for storage and the hosted x402 response.
    const output = await llm.generateJsonFromPrompt("skill-compile", prompt, {
      model: compute.skillModel,
      fallbackModel: compute.model,
      maxTokens: evidenceCandidates.length ? 2_048 : 1_200,
      maxTokensAfterTruncation: evidenceCandidates.length ? 3_072 : 1_200,
      attempts: 2,
      timeoutMs: 25_000,
      firstAttemptTimeoutMs: 13_000,
      accept: value => typeof (value.shouldSave ?? value.save) === "boolean" &&
        typeof value.confidence === "number" && value.confidence >= 0 && value.confidence <= 1
    });

    return normalizeCandidate(output, source);
  }

  private async recordsFromIndex(prefix: string) {
    const index = await this.kv.getMany<{ id: string }>(prefix);
    const records = await Promise.all(index.map((item) => this.kv.get<ExperienceRecord>(recordKey(item.id))));
    return records.filter((record): record is ExperienceRecord => Boolean(record));
  }

  private async reviewSummary(skillId: string) {
    const reviews = await this.kv.getMany<SkillReviewRecord>(reviewIndexPrefix(skillId));
    const count = reviews.length;
    const average = count
      ? Number((reviews.reduce((total, review) => total + review.rating, 0) / count).toFixed(1))
      : 0;
    return {
      average,
      count,
      verifiedCount: reviews.filter((review) => review.verifiedPurchase).length
    };
  }

  private async publicSeller(ownerId: string, includePublisherEmail = false): Promise<MarketplaceSeller> {
    if (ownerId.startsWith("acct_")) {
      const account = await new AccountService(this.env).get(ownerId);
      if (account) {
        const loginEmail = account.email?.toLowerCase();
        const hidesLoginEmail = (value?: string) => Boolean(loginEmail && value?.toLowerCase().includes(loginEmail));
        const name = hidesLoginEmail(account.name) ? "ContextKit creator" : account.name;
        return {
          id: account.id,
          name,
          company: hidesLoginEmail(account.company) ? undefined : account.company,
          handle: sellerHandle(name, account.id),
          ...(includePublisherEmail && account.showMarketplaceEmail && { publicEmail: account.email })
        };
      }
    }
    return {
      id: ownerId,
      name: ownerId === "bankr-hosted" ? "Bankr-hosted creator" : "ContextKit creator",
      handle: sellerHandle(ownerId === "bankr-hosted" ? "bankr creator" : "contextkit creator", ownerId)
    };
  }

  private async hasPurchased(skillId: string, buyerId: string) {
    const record = await this.kv.get<ExperienceRecord>(recordKey(skillId));
    return Boolean(record && (await this.purchaseEntitlement(stableSkillId(record), buyerId, record.ownerId))?.confirmed);
  }

  private async purchasedSkillId(purchase: SkillSaleRecord) {
    if (purchase.stableSkillId) return purchase.stableSkillId;
    const listing = await this.kv.get<ExperienceRecord>(recordKey(purchase.experienceId));
    return listing?.ownerId === purchase.sellerId ? stableSkillId(listing) : purchase.experienceId;
  }

  private async purchaseEntitlement(rootId: string, buyerId: string, sellerId?: string) {
    const purchases = await this.kv.getMany<SkillSaleRecord>(purchasePrefix(buyerId));
    let pending: SkillSaleRecord | undefined;
    for (const purchase of purchases) {
      if (purchase.buyerId !== buyerId || (sellerId && purchase.sellerId !== sellerId) ||
        await this.purchasedSkillId(purchase) !== rootId) continue;
      if (await this.purchaseConfirmed(purchase, false)) return { purchase, confirmed: true } as const;
      pending ??= purchase;
    }
    return pending ? { purchase: pending, confirmed: await this.purchaseConfirmed(pending) } : undefined;
  }

  private async assertNewPurchase(record: ExperienceRecord, buyerId: string) {
    const entitlement = await this.purchaseEntitlement(stableSkillId(record), buyerId, record.ownerId);
    if (!entitlement) return;
    if (entitlement.confirmed) throw new Error("already_purchased");
    throw new PurchaseSettlementPending(entitlement.purchase.id);
  }

  private async purchaseConfirmed(purchase: SkillSaleRecord, recover = true) {
    if (purchase.acpPaymentRef) return confirmedAcpSale(this.kv, purchase);
    if (!purchase.bankrPayer) return true;
    const sale = await this.kv.get<SkillSaleRecord>(sellerSaleKey(purchase.sellerId, purchase.id));
    if (sale?.settledTxHash) return true;
    return recover && !!sale && new SkillSaleSettlementService(this.env).retryPending(purchase.id);
  }

  private async assertBuyerAllowed(record: ExperienceRecord, buyerId: string) {
    if (record.ownerId === buyerId) throw new Error("self_purchase_forbidden");
    const sellerWallet = await this.kv.get<{ address?: string }>(`seller-payout-wallet:${record.ownerId}`);
    if (sellerWallet?.address && buyerId === `wallet:${sellerWallet.address.toLowerCase()}`) {
      throw new Error("self_purchase_forbidden");
    }
  }

  private async requireOwned(id: string, ownerId: string, publishToken?: string) {
    return ownedRecord(await this.kv.get<ExperienceRecord>(recordKey(id)), ownerId, publishToken);
  }

  private async writeRecord(record: ExperienceRecord, store: LockedKV = this.kv) {
    await Promise.all([
      store.set(recordKey(record.id), record),
      store.set(ownerIndexKey(record.ownerId, record.id), { id: record.id })
    ]);
  }

  private async writeAudit(input: {
    action: string;
    actorId: string;
    skillId?: string;
    details?: Record<string, unknown>;
  }, store: LockedKV = this.kv) {
    const id = createId("aud");
    await store.set(`marketplace-audit:${new Date().toISOString()}:${id}`, {
      id,
      ...input,
      createdAt: new Date().toISOString()
    });
  }
}

function ownedRecord(record: ExperienceRecord | null, ownerId: string, publishToken?: string) {
  if (!record) throw new Error("experience_not_found");
  if (record.ownerId !== ownerId) throw new Error("experience_forbidden");
  if (ownerId === "bankr-hosted" && (!publishToken || !record.publishSecretHash || !publishTokenMatches(publishToken, record.publishSecretHash))) {
    throw new Error("experience_forbidden");
  }
  return record;
}

function evidenceRepairAction(bankrHosted: boolean) {
  const repair = bankrHosted
    ? "Use the free POST /api/skills/repair-evidence with the private publishToken as a Bearer credential."
    : "Use the free contextkit_skill_repair_evidence tool with the same skillId.";
  return "Keep the saved draft private. Review validation.findings, execute the missing tests, and submit the complete corrected proof. " + repair +
    " Do not pay to push or publish an ineligible draft, and do not recompile just to repair test evidence.";
}

function repairedTestCases(input: SkillEvidenceRepairInput) {
  const seenCases = new Set<string>();
  const seenResults = new Set<string>();
  const findings: Array<{ index: number; finding: string }> = [];
  const safeText = (value: string) => redactSensitive(cleanText(value));
  const testCases = input.testCases.map((test, index): SkillTestCase => {
    const name = safeText(test.name);
    const source = input.messages[test.sourceMessageIndex];
    const result = source?.role === "tool" ? readRepairProof(redactSensitive(source.content), {
      name, evidenceType: test.evidenceType, evidenceExcerpt: test.evidenceExcerpt === undefined ? undefined : redactSensitive(test.evidenceExcerpt).trim()
    }) : { finding: "Select the zero-based index of the actual source tool message." };
    let proof = "proof" in result ? result.proof : undefined;
    let finding = "finding" in result ? result.finding : undefined;
    if (proof) {
      if (seenCases.has(proof.caseKey) || seenResults.has(proof.resultKey)) {
        finding = "A repeated execution or copied result cannot count as another independent test.";
        proof = undefined;
      } else {
        seenCases.add(proof.caseKey);
        seenResults.add(proof.resultKey);
      }
    }
    if (finding) findings.push({ index, finding });
    return {
      name: proof?.name ?? name,
      input: safeText(test.input),
      expectedOutcome: safeText(test.expectedOutcome),
      successCriteria: cleanList(test.successCriteria.map(safeText)).slice(0, 10),
      testMethod: proof?.testMethod ?? "",
      observedOutcome: proof?.observedOutcome ?? "",
      evidenceType: proof?.evidenceType ?? "assertion",
      evidenceExcerpt: proof?.evidenceExcerpt ?? "",
      passed: Boolean(proof),
      evidenceVerified: Boolean(proof),
      sourceMessageIndex: proof ? test.sourceMessageIndex : undefined
    };
  });
  return { testCases, findings };
}

function validateExperienceForSave(input: ExperienceSaveInput | StagedCompileDraft,
  messages?: ConversationMessage[], source?: ReturnType<typeof collectSourceEvidence>) {
  const normalized = normalizeExperience(input, messages, source);
  assertMeaningfulExperience(normalized);
  const validation = normalized.skill ? validateSkill(normalized.skill) : undefined;
  if (normalized.skill && !validation?.writeEligible) {
    const details = validation?.findings.join(" ") || "Skill draft has no source-grounded passing test evidence.";
    throw new Error(`skill_not_writeable:${details}`);
  }
  return { normalized, validation };
}

function normalizeExperience(input: ExperienceSaveInput | ExperiencePublishInput | StagedCompileDraft, messages?: ConversationMessage[],
  source?: ReturnType<typeof collectSourceEvidence>) {
  const experience = input.experience ?? {};
  const messageContent = messages?.map((message) => `${message.role}: ${message.content}`).join("\n\n");
  const content = redactSensitive(cleanText(experience.content ?? input.content ?? experience.lesson ?? experience.outcome ?? experience.task ?? messageContent ?? experience.summary ?? experience.skill?.description ?? experience.skill?.skillMarkdown ?? ""));
  const title = redactSensitive(cleanText(experience.title ?? input.title ?? titleFromContent(content)));
  const summary = redactSensitive(cleanText(experience.summary ?? summarizeContent(content)));
  const skill = experience.skill ? normalizeSkill(experience.skill, {
    userRequest: optionalText(experience.task ?? "") ?? title,
    agentMethod: content,
    outcome: optionalText(experience.outcome ?? "") ?? summary,
    reusableLesson: optionalText(experience.lesson ?? "") ?? summary
  }, source) : undefined;

  return {
    title,
    summary,
    content,
    task: optionalText(redactSensitive(experience.task ?? "")),
    outcome: optionalText(redactSensitive(experience.outcome ?? "")),
    lesson: optionalText(redactSensitive(experience.lesson ?? "")),
    constraints: cleanList(experience.constraints?.map(redactSensitive)),
    decisions: cleanList(experience.decisions?.map(redactSensitive)),
    tags: cleanTags(experience.tags ?? input.tags),
    confidence: typeof experience.confidence === "number" ? Number(experience.confidence.toFixed(2)) : 0.72,
    source: cleanText(experience.source ?? "mcp-v2"),
    skill
  };
}

function normalizeCandidate(output: Record<string, unknown>, source: ReturnType<typeof collectSourceEvidence>) {
  const evidence = objectValue(output.requiredEvidence ?? output.e);
  const experience = objectValue(output.experience);
  const rawSkill = objectValue(output.skill ?? output.s);
  const requiredEvidence = {
    userRequest: redactSensitive(cleanText(String(evidence.userRequest ?? evidence.request ?? ""))),
    agentMethod: redactSensitive(cleanText(String(evidence.agentMethod ?? evidence.method ?? ""))),
    outcome: redactSensitive(cleanText(String(evidence.outcome ?? ""))),
    reusableLesson: redactSensitive(cleanText(String(evidence.reusableLesson ?? evidence.lesson ?? "")))
  };
  const skill = normalizeSkill(rawSkill, requiredEvidence, source);
  const content = redactSensitive(cleanText(String(experience.content ?? requiredEvidence.agentMethod)));
  const lesson = redactSensitive(cleanText(String(experience.lesson ?? requiredEvidence.reusableLesson)));
  const outcome = redactSensitive(cleanText(String(experience.outcome ?? requiredEvidence.outcome)));
  const task = redactSensitive(cleanText(String(experience.task ?? requiredEvidence.userRequest)));
  const validation = validateSkill(skill);
  const candidate = {
    shouldSave: Boolean(output.shouldSave ?? output.save),
    confidence: clampConfidence(output.confidence),
    reason: redactSensitive(cleanText(String(output.reason ?? ""))),
    requiredEvidence,
    experience: {
      title: redactSensitive(cleanText(String(experience.title ?? skill.name ?? titleFromContent(content || lesson)))),
      summary: redactSensitive(cleanText(String(experience.summary ?? skill.description ?? summarizeContent(content || lesson)))),
      content,
      task,
      outcome,
      lesson,
      constraints: cleanList(arrayOfStrings(experience.constraints).map(redactSensitive)),
      decisions: cleanList(arrayOfStrings(experience.decisions).map(redactSensitive)),
      tags: cleanTags(arrayOfStrings(experience.tags).length ? arrayOfStrings(experience.tags) : skill.tags)
    },
    skill,
    validation
  };

  const hasEvidence = Boolean(
    requiredEvidence.userRequest &&
    requiredEvidence.agentMethod &&
    requiredEvidence.outcome &&
    requiredEvidence.reusableLesson
  );
  const hasExperience = Boolean(candidate.experience.content || candidate.experience.lesson || candidate.experience.outcome);
  return {
    ...candidate,
    shouldSave: candidate.shouldSave && hasEvidence && hasExperience && Boolean(skill.name && skill.steps.length) && validation.writeEligible
  };
}

function normalizeSkill(input: unknown, evidence: VerifiedSkillDraft["evidence"], source?: ReturnType<typeof collectSourceEvidence>): VerifiedSkillDraft {
  const value = objectValue(input);
  const testEvidence = (ref: unknown, verified: unknown, messageIndex: unknown) => {
    const literal = typeof ref === "string" ? redactSensitive(cleanText(ref)).slice(0, 1_200) : "";
    if (!source) return { evidenceExcerpt: literal, evidenceVerified: Boolean(verified), sourceMessageIndex: numberValue(messageIndex) };

    const normalized = normalizeComparable(literal);
    const candidate = typeof ref === "number" && Number.isSafeInteger(ref) && ref >= 0
      ? source.candidates[ref]
      : normalized ? source.candidates.find((entry) => normalizeComparable(entry.excerpt) === normalized) : undefined;
    const sourceIndex = candidate?.sourceMessageIndex ?? (normalized.length >= 4
      ? source.legacyMessages.findIndex((message) => message?.includes(normalized))
      : -1);
    return {
      evidenceExcerpt: candidate?.excerpt ?? literal,
      evidenceVerified: sourceIndex >= 0,
      sourceMessageIndex: sourceIndex >= 0 ? sourceIndex : undefined,
      ...candidate?.execution
    };
  };
  const rawEcosystem = normalizeTag(String(value.ecosystem ?? value.eco ?? "general"));
  const ecosystem = (rawEcosystem || "general") as PublicSkillEcosystem;
  const name = normalizeTag(String(value.name ?? "reusable-agent-workflow")) || "reusable-agent-workflow";
  const description = redactSensitive(cleanText(String(value.description ?? value.desc ?? "Reusable agent workflow compiled from a completed and verified task outcome.")));
  const license = redactSensitive(cleanText(String(value.license ?? "ContextKit Marketplace License; non-resale installation use.")));
  const rawTests = Array.isArray(value.testCases) ? value.testCases : Array.isArray(value.tests) ? value.tests : [];
  const testCases = rawTests.length
    ? rawTests.map((item) => {
      if (Array.isArray(item)) {
        return {
          name: redactSensitive(cleanText(String(item[0] ?? "scenario"))).slice(0, 120),
          input: redactSensitive(cleanText(String(item[1] ?? ""))).slice(0, 1_200),
          expectedOutcome: redactSensitive(cleanText(String(item[2] ?? ""))).slice(0, 1_200),
          successCriteria: cleanList([redactSensitive(String(item[3] ?? ""))]),
          testMethod: redactSensitive(cleanText(String(item[4] ?? ""))).slice(0, 1_200),
          observedOutcome: redactSensitive(cleanText(String(item[5] ?? ""))).slice(0, 1_200),
          evidenceType: normalizeEvidenceType(item[6]),
          passed: booleanValue(item[8]),
          ...testEvidence(item[7], item[9], item[10])
        };
      }
      const test = objectValue(item);
      const successCriteria = test.successCriteria ?? test.criteria ?? test.success ?? test.acceptanceCriteria;
      return {
        name: redactSensitive(cleanText(String(test.name ?? test.title ?? "scenario"))).slice(0, 120),
        input: redactSensitive(cleanText(String(test.input ?? test.testInput ?? test.fixture ?? test.target ?? ""))).slice(0, 1_200),
        expectedOutcome: redactSensitive(cleanText(String(test.expectedOutcome ?? test.expected ?? test.expectedResult ?? ""))).slice(0, 1_200),
        successCriteria: cleanList(
          (Array.isArray(successCriteria) ? arrayOfStrings(successCriteria) : [String(successCriteria ?? "")]).map(redactSensitive)
        ).slice(0, 10),
        testMethod: redactSensitive(cleanText(String(test.testMethod ?? test.method ?? test.command ?? test.executed ?? ""))).slice(0, 1_200),
        observedOutcome: redactSensitive(cleanText(String(test.observedOutcome ?? test.observed ?? test.actualOutcome ?? test.result ?? ""))).slice(0, 1_200),
        evidenceType: normalizeEvidenceType(test.evidenceType ?? test.type),
        passed: booleanValue(test.passed ?? test.pass ?? test.status),
        ...testEvidence(test.evidenceRef ?? test.evidenceExcerpt ?? test.evidence ?? test.excerpt ?? test.outputExcerpt,
          test.evidenceVerified, test.sourceMessageIndex)
      };
    }).slice(0, 12)
    : [];
  const draft = {
    name,
    description,
    license,
    version: /^\d+\.\d+\.\d+$/.test(String(value.version ?? "")) ? String(value.version) : "1.0.0",
    ecosystem,
    compatibility: cleanTags(arrayOfStrings(value.compatibility)).length
      ? cleanTags(arrayOfStrings(value.compatibility))
      : ["claude-code", "codex", "openclaw", "cursor"],
    trigger: redactSensitive(cleanText(String(value.trigger ?? description))),
    prerequisites: cleanList(arrayOfStrings(value.prerequisites ?? value.pre).map(redactSensitive)),
    inputs: cleanList(arrayOfStrings(value.inputs).map(redactSensitive)),
    outputs: cleanList(arrayOfStrings(value.outputs).map(redactSensitive)),
    steps: cleanList(arrayOfStrings(value.steps).map(redactSensitive)).slice(0, 30),
    verification: cleanList(arrayOfStrings(value.verification ?? value.verify).map(redactSensitive)),
    failureHandling: cleanList(arrayOfStrings(value.failureHandling ?? value.fail).map(redactSensitive)),
    doNotUseWhen: cleanList(arrayOfStrings(value.doNotUseWhen ?? value.avoid).map(redactSensitive)),
    rollback: cleanList(arrayOfStrings(value.rollback).map(redactSensitive)),
    tags: cleanTags(arrayOfStrings(value.tags)),
    testCases,
    evidence: {
      userRequest: redactSensitive(cleanText(evidence.userRequest)),
      agentMethod: redactSensitive(cleanText(evidence.agentMethod)),
      outcome: redactSensitive(cleanText(evidence.outcome)),
      reusableLesson: redactSensitive(cleanText(evidence.reusableLesson))
    }
  };

  return { ...draft, skillMarkdown: renderSkillMarkdown(draft) };
}

function collectSourceEvidence(messages: ConversationMessage[]) {
  const candidates: Array<{
    sourceMessageIndex: number;
    excerpt: string;
    execution?: Pick<SkillTestCase, "name" | "testMethod" | "observedOutcome" | "evidenceType">;
  }> = [];
  const seen = new Set<string>();
  const observedResult = /(?:\b(?:pass(?:ed)?|fail(?:ed)?|success(?:ful(?:ly)?)?|completed?|returned?|responded?|status|exit code|created?|generated?|matched?|verified?|built|compiled|deployed|unchanged)\b|http\s*\/?\d*(?:\.\d+)?\s*[1-5]\d\d|^[1-5]\d\d$|^[✓✔])/i;
  const speculative = /\b(?:should|would|will|expected to|planned to|not yet|pending)\b/i;

  const legacyMessages = messages.map((message, sourceMessageIndex) => {
    const content = redactSensitive(String(message.content ?? ""));
    const tap = readNodeTapEvidence(content);
    if (tap !== undefined) {
      if (message.role === "tool") {
        for (const { excerpt, ...execution } of tap) {
          add({ sourceMessageIndex, excerpt, execution: { ...execution, evidenceType: "test-log" } });
        }
      }
      return undefined;
    }

    const segments = content
      .split(/\r?\n/)
      .flatMap((line) => line.split(/(?<=[.!?])\s+/))
      .map((line) => cleanText(line))
      .filter((line) => line.length >= 4 && line.length <= 360);

    for (const excerpt of segments) {
      if (observedResult.test(excerpt) && !speculative.test(excerpt)) add({ sourceMessageIndex, excerpt });
    }
    return normalizeComparable(content);
  });

  return { candidates: candidates.slice(-24).map((candidate, ref) => ({ ref, ...candidate })), legacyMessages };

  function add(candidate: typeof candidates[number]) {
    const key = normalizeComparable(candidate.excerpt);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(candidate);
  }
}

function assertMeaningfulExperience(record: Pick<ExperienceRecord, "content" | "lesson" | "summary" | "task" | "outcome" | "constraints" | "decisions" | "tags" | "skill">) {
  const hasContent = Boolean(
    record.content.trim() ||
    record.lesson?.trim() ||
    record.summary.trim() ||
    record.task?.trim() ||
    record.outcome?.trim() ||
    record.constraints.length ||
    record.decisions.length ||
    record.tags.length
  );
  if (!hasContent) throw new Error("experience_content_required");
  if (record.skill) return;

  const legacyFields = [record.task ?? "", record.outcome ?? "", record.lesson ?? ""];
  const reusableLegacyRecord = meaningfulWordCount(record.content) >= 20 &&
    legacyFields.every((value) => meaningfulWordCount(value) >= 5) &&
    record.tags.length >= 2 &&
    !/\b(?:lorem ipsum|todo|tbd|placeholder|dummy content|random text|asdfg+|qwerty+)\b/i.test(
      [record.content, ...legacyFields].join(" ")
    );
  if (!reusableLegacyRecord) {
    throw new Error("experience_not_reusable");
  }
}

function experienceFields(record: ExperienceRecord) {
  return {
    title: record.title,
    summary: record.summary,
    content: record.content,
    task: record.task,
    outcome: record.outcome,
    lesson: record.lesson,
    constraints: record.constraints,
    decisions: record.decisions,
    tags: record.tags,
    confidence: record.confidence,
    source: record.source,
    skill: record.skill
  };
}

function hasNewExperienceContent(input: ExperiencePublishInput) {
  return Boolean(input.experience || input.messages?.length || input.contextId || input.title || input.content);
}

function publicExperience(record: ExperienceRecord, options: { includeContent: boolean }) {
  return {
    id: record.id,
    stableSkillId: record.skill ? stableSkillId(record) : undefined,
    title: record.title,
    summary: record.summary,
    content: options.includeContent ? record.content : undefined,
    task: options.includeContent ? record.task : undefined,
    outcome: options.includeContent ? record.outcome : undefined,
    lesson: options.includeContent ? record.lesson : undefined,
    constraints: options.includeContent ? record.constraints : undefined,
    decisions: options.includeContent ? record.decisions : undefined,
    tags: record.tags,
    confidence: record.confidence,
    source: record.source,
    visibility: record.visibility,
    priceUsd: record.visibility === "private" ? 0 : skillBuyPriceUsd,
    sales: record.sales,
    earnedUsd: record.earnedUsd,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
    llmModel: knownSkillModel(record),
    creator: knownSkillCreator(record.creator),
    kind: record.kind ?? (record.skill ? "verified-skill" : "legacy-experience"),
    skill: record.skill ? publicSkill(record.skill, options.includeContent) : undefined,
    validation: record.validation,
    evidenceRevision: record.evidenceRevision,
    repository: record.repository ? {
      name: record.repository.name,
      version: record.repository.version,
      digest: record.repository.digest,
      manifest: record.repository.manifest,
      validation: record.repository.validation
    } : undefined
  };
}

function hashPublishToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function publishTokenMatches(token: string, expectedHash: string) {
  const actual = Buffer.from(hashPublishToken(token), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function publicSkill(skill: VerifiedSkillDraft, includeMarkdown: boolean) {
  const testCases = Array.isArray(skill.testCases) ? skill.testCases : [];
  return {
    name: skill.name,
    description: skill.description,
    license: skill.license,
    version: skill.version,
    ecosystem: skill.ecosystem,
    compatibility: skill.compatibility,
    trigger: skill.trigger,
    prerequisites: skill.prerequisites,
    inputs: skill.inputs,
    outputs: skill.outputs,
    steps: includeMarkdown ? skill.steps : undefined,
    verification: includeMarkdown ? skill.verification : undefined,
    failureHandling: includeMarkdown ? skill.failureHandling : undefined,
    doNotUseWhen: includeMarkdown ? skill.doNotUseWhen : undefined,
    rollback: includeMarkdown ? skill.rollback : undefined,
    tags: skill.tags,
    testCount: testCases.length,
    tests: includeMarkdown ? testCases.map((test) => ({
      name: test.name,
      passed: test.passed && test.evidenceVerified,
      testMethod: test.testMethod,
      observedOutcome: test.observedOutcome,
      evidenceType: test.evidenceType,
      evidenceExcerpt: test.evidenceExcerpt,
      sourceMessageIndex: test.sourceMessageIndex
    })) : undefined,
    skillMarkdown: includeMarkdown ? skill.skillMarkdown : undefined
  };
}

function experienceMetrics(input: unknown, record: ExperienceRecord) {
  return {
    inputTokens: estimateTokens(JSON.stringify(input)),
    experienceTokens: estimateTokens(record.content),
    recordTokens: estimateTokens(JSON.stringify(publicExperience(record, { includeContent: true })))
  };
}

function scoreRecord(record: ExperienceRecord, query: string, tags: string[]) {
  let score = 0;
  const haystack = [
    record.id,
    record.title,
    record.summary,
    record.content,
    record.task,
    record.outcome,
    record.lesson,
    ...record.constraints,
    ...record.decisions,
    ...record.tags,
    record.skill?.name ?? "",
    record.skill?.description ?? "",
    record.skill?.ecosystem ?? "",
    ...(record.skill?.compatibility ?? []),
    ...(record.skill?.steps ?? [])
  ].join(" ").toLowerCase();

  if (query) {
    const terms = query.split(/\s+/).filter(Boolean);
    score += terms.filter((term) => haystack.includes(term)).length;
    if (haystack.includes(query)) score += 3;
  }

  for (const tag of tags) {
    if (record.tags.includes(tag)) score += 4;
  }

  if (record.visibility === "public") score += 1;
  score += Math.min(record.sales, 10) / 10;
  return Number(score.toFixed(2));
}

function publicCardFields(record: ExperienceRecord, skill: VerifiedSkillDraft) {
  return {
    name: skill.name, description: skill.description, category: skill.ecosystem, version: skill.version,
    priceUsd: skillBuyPriceUsd, validationScore: record.validation?.score ?? 0, testCount: skill.testCases.length
  };
}

type MarketplaceSeller = { id: string; name: string; company?: string; handle: string; publicEmail?: string };

function assertSameSkillCreator(recorded: unknown, proposed: SkillCreator) {
  const creator = knownSkillCreator(recorded);
  if (creator && (creator.agent !== proposed.agent || creator.model !== proposed.model || creator.provider !== proposed.provider)) {
    throw new Error("skill_creator_immutable");
  }
}

function resolvePublishModel(record: SkillModelInput | null, input: SkillModelInput) {
  const savedModel = knownSkillModel(record);
  const suppliedModel = declaredSkillModel(input);
  const savedCreator = knownSkillCreator(record?.creator);
  const suppliedCreator = knownSkillCreator(input.creator);
  if (suppliedCreator) assertSameSkillCreator(savedCreator, suppliedCreator);
  if (savedModel && suppliedModel && savedModel !== suppliedModel) throw new Error("skill_model_immutable");
  const llmModel = savedModel ?? suppliedModel;
  if (!llmModel) throw new Error("skill_model_required");
  return { llmModel, creator: savedCreator ?? suppliedCreator };
}

function modelProgress(llmModel?: string) {
  return llmModel ? "The original LLM model is saved on the draft and reused automatically at publish." : "No LLM model was reported for this private draft. Supply the actual original model as llmModel before publishing; no recompile is needed.";
}

function marketplaceListing(
  record: ExperienceRecord,
  reviews: { average: number; count: number; verifiedCount: number },
  seller: MarketplaceSeller
) {
  const skill = record.skill;
  if (!skill) throw new Error("marketplace_skill_required");
  return {
    id: record.id,
    stableSkillId: stableSkillId(record),
    ...publicCardFields(record, skill),
    title: record.title,
    summary: record.summary,
    tags: skill.tags,
    compatibility: skill.compatibility,
    llmModel: knownSkillModel(record),
    creator: knownSkillCreator(record.creator),
    license: skill.license,
    installCount: record.sales,
    sales: record.sales,
    earnedUsd: record.earnedUsd,
    rating: reviews.average,
    reviewCount: reviews.count,
    verifiedReviewCount: reviews.verifiedCount,
    repositoryFiles: record.repository?.manifest.files.length ?? 0,
    repositoryDigest: record.repository?.digest,
    publishedAt: record.publishedAt ?? record.updatedAt,
    updatedAt: record.updatedAt,
    seller
  };
}

function marketplaceTrendingScore(
  record: ExperienceRecord,
  reviews: { average: number; count: number }
) {
  const publishedAt = new Date(record.publishedAt ?? record.updatedAt).getTime();
  const ageDays = Number.isFinite(publishedAt) ? Math.max((Date.now() - publishedAt) / 86_400_000, 0) : 365;
  const freshness = Math.max(30 - ageDays, 0) / 3;
  return Number((
    record.sales * 4 +
    reviews.average * 2 +
    Math.min(reviews.count, 20) +
    (record.validation?.score ?? 0) / 10 +
    freshness
  ).toFixed(2));
}

function marketplaceFeaturedScore(item: ReturnType<typeof marketplaceListing> & { trendingScore: number }) {
  return item.trendingScore + item.validationScore / 4 + item.repositoryFiles / 5;
}

function marketplaceSortValue(
  item: ReturnType<typeof marketplaceListing> & { trendingScore: number },
  sort: MarketplaceSort
) {
  if (sort === "latest") return new Date(item.publishedAt).getTime();
  if (sort === "rating") return item.rating * 100 + item.reviewCount;
  if (sort === "installs") return item.installCount;
  return item.trendingScore;
}

function marketplaceHaystack(item: ReturnType<typeof marketplaceListing>) {
  return [
    item.name,
    item.title,
    item.description,
    item.summary,
    item.category,
    item.seller.name,
    item.seller.company ?? "",
    item.llmModel ?? "",
    ...(item.creator ? [item.creator.agent, item.creator.model, item.creator.provider] : []),
    ...item.tags,
    ...item.compatibility
  ].join(" ").toLowerCase();
}

function publicReview(review: SkillReviewRecord) {
  return {
    id: review.id,
    skillId: review.skillId,
    reviewerName: review.reviewerName,
    rating: review.rating,
    title: review.title,
    body: review.body,
    verifiedPurchase: review.verifiedPurchase,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt
  };
}

function sellerHandle(name: string, id: string) {
  const slug = normalizeTag(name).slice(0, 32) || "creator";
  return `${slug}-${id.slice(-6).toLowerCase()}`;
}

function weightedSellerRating(listings: Array<{ rating: number; reviewCount: number }>) {
  const reviewCount = listings.reduce((total, listing) => total + listing.reviewCount, 0);
  if (!reviewCount) return 0;
  return Number((
    listings.reduce((total, listing) => total + listing.rating * listing.reviewCount, 0) / reviewCount
  ).toFixed(1));
}

function nextFridayIso() {
  const next = new Date();
  next.setUTCHours(17, 0, 0, 0);
  const daysUntilFriday = (5 - next.getUTCDay() + 7) % 7;
  next.setUTCDate(next.getUTCDate() + daysUntilFriday);
  if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString();
}

function dedupeRecords<T extends ExperienceRecord>(records: T[]) {
  const seen = new Map<string, T>();
  for (const record of records) seen.set(record.id, record);
  return Array.from(seen.values());
}

function recordKey(id: string) {
  return `experience:${id}`;
}

function stableSkillId(record: ExperienceRecord) {
  return record.stableSkillId ?? record.id;
}

function wasReleased(record: ExperienceRecord) {
  return Boolean(record.publishedAt || record.visibility === "public" || record.sales > 0);
}

function versionKey(version: string) {
  return version.split(".").map(part => part.replace(/^0+(?=\d)/, "")).join(".");
}

function compareReleaseVersions(a: string, b: string) {
  const left = versionKey(a).split("."), right = versionKey(b).split(".");
  for (let i = 0; i < 3; i++) {
    const x = left[i] ?? "0", y = right[i] ?? "0";
    if (x !== y) return x.length - y.length || x.localeCompare(y);
  }
  return 0;
}

function publishedReleasePrefix(skillId: string) {
  return `skill-release:${skillId}:`;
}

function publishedReleaseKey(skillId: string, version: string) {
  return publishedReleasePrefix(skillId) + versionKey(version);
}

function ownerIndexKey(ownerId: string, id: string) {
  return `experience-owner:${ownerId}:${id}`;
}

function publicIndexKey(id: string) {
  return `experience-public:${id}`;
}

function sellerBetaKey(ownerId: string) {
  return `seller-beta-access:${ownerId}`;
}

function skillFingerprint(skill: VerifiedSkillDraft, repositoryDigest: string) {
  return createHash("sha256")
    .update(JSON.stringify({
      name: normalizeTag(skill.name),
      description: cleanText(skill.description).toLowerCase(),
      steps: skill.steps.map((step) => cleanText(step).toLowerCase()),
      repositoryDigest
    }))
    .digest("hex");
}

function skillFingerprintKey(fingerprint: string) {
  return `skill-fingerprint:${fingerprint}`;
}

function skillNameKey(name: string) {
  return `skill-name:${normalizeTag(name)}`;
}

function dailyPublishKey(ownerId: string) {
  return `skill-publish-daily:${new Date().toISOString().slice(0, 10)}:${ownerId}`;
}

function secondsUntilUtcTomorrow() {
  const tomorrow = new Date();
  tomorrow.setUTCHours(24, 0, 0, 0);
  return Math.max(Math.ceil((tomorrow.getTime() - Date.now()) / 1000), 60);
}

function purchaseKey(buyerId: string, purchaseId: string) {
  return `${purchasePrefix(buyerId)}${purchaseId}`;
}

function purchasePrefix(buyerId: string) {
  return `experience-purchase:${buyerId}:`;
}

function purchaseClaimKey(buyerId: string, skillId: string) {
  return `experience-purchase-claim:${buyerId}:${skillId}`;
}

async function withPurchaseLock<T>(skillId: string, operation: () => Promise<T>) {
  const previous = purchaseLocks.get(skillId) ?? Promise.resolve();
  let release = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  purchaseLocks.set(skillId, tail);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (purchaseLocks.get(skillId) === tail) purchaseLocks.delete(skillId);
  }
}

function skillSaleKey(skillId: string, purchaseId: string) {
  return `experience-sale:${skillId}:${purchaseId}`;
}

function sellerSaleKey(sellerId: string, purchaseId: string) {
  return `${sellerSalePrefix(sellerId)}${purchaseId}`;
}

function sellerSalePrefix(sellerId: string) {
  return `seller-sale:${sellerId}:`;
}

function reviewKey(skillId: string, reviewerId: string) {
  return `skill-review:${skillId}:${reviewerId}`;
}

function reviewIndexKey(skillId: string, reviewerId: string) {
  return `${reviewIndexPrefix(skillId)}${reviewerId}`;
}

function reviewIndexPrefix(skillId: string) {
  return `skill-review-index:${skillId}:`;
}

function repositoryVersionKey(ownerId: string, repository: string, version: string) {
  return `skill-repository:${ownerId}:${repository}:${version}`;
}

function cleanText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function meaningfulWordCount(value: string) {
  return value.trim().split(/\s+/).filter((word) => /[a-z0-9]/i.test(word)).length;
}

function optionalText(value?: string) {
  const cleaned = value ? cleanText(value) : "";
  return cleaned || undefined;
}

function cleanList(values?: string[]) {
  return Array.from(new Set((values ?? []).map(cleanText).filter(Boolean))).slice(0, 20);
}

function cleanTags(values?: string[]) {
  return Array.from(new Set((values ?? []).map(normalizeTag).filter(Boolean))).slice(0, 16);
}

function normalizeTag(value: string) {
  return cleanText(value).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

function normalizeQuery(value?: string) {
  return cleanText(value ?? "").toLowerCase();
}

function titleFromContent(content: string) {
  const firstLine = content.split(/[.\n]/)[0] ?? content;
  return cleanText(firstLine).split(/\s+/).slice(0, 12).join(" ") || "Untitled agent experience";
}

function summarizeContent(content: string) {
  const words = cleanText(content).split(/\s+/).slice(0, 36).join(" ");
  return words;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function arrayOfStrings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => cleanText(String(item))).filter(Boolean);
}

function clampConfidence(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, Number(number.toFixed(2))));
}

function normalizeEvidenceType(value: unknown): SkillTestCase["evidenceType"] {
  const normalized = cleanText(String(value ?? "assertion")).toLowerCase();
  if (["command-output", "test-log", "http-response", "artifact", "assertion"].includes(normalized)) {
    return normalized as SkillTestCase["evidenceType"];
  }
  return "assertion";
}

function booleanValue(value: unknown) {
  return value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "pass";
}

function numberValue(value: unknown) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : undefined;
}

function normalizeComparable(value: string) {
  return cleanText(value).toLowerCase();
}

function redactSensitive(value: string) {
  return value
    .replace(/\b(?:sk|bk|ck|re)_[A-Za-z0-9_-]{12,}\b/g, "[redacted-secret]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi, "Bearer [redacted-secret]")
    .replace(/\b(?:password|token|secret|api[_-]?key|private[_-]?key|otp|code)\s*[:=]\s*['\"]?[^,'\"\s}]{4,}/gi, "$1=[redacted-secret]")
    .replace(/\b\d{6}\b/g, "[redacted-code]");
}
