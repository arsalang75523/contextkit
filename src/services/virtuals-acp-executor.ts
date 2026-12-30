import { z } from "zod";
import { computeConfig } from "@/lib/compute-config";
import { nativePayoutConfig } from "@/lib/native-payout-config";
import { skillBuyPriceUsd } from "@/lib/pricing";
import { declaredSkillModel } from "@/lib/skill-attribution";
import { acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { acpMainnetNetwork, acpWallet } from "@/lib/virtuals-acp-history";
import { ContextService } from "@/services/context-service";
import { ExperienceService, type ExperienceInputContext } from "@/services/experience-service";
import { assertSkillReviewPassed } from "@/services/skill-review-service";
import { AppKV } from "@/storage/app-kv";
import {
  conversationRequestSchema, experienceBuySchema, experienceConsiderSchema, experiencePublishSchema,
  experienceSaveSchema, experienceSearchSchema, skillBundlePushSchema, stagedCompileDraftSchema
} from "@/types/api";
import type { AppBindings } from "@/types/bindings";
import { sanitizeMessages } from "@/utils/sanitize";
import type { AcpMainnetExecution, AcpMainnetSettlement } from "./virtuals-acp-mainnet";

export function acpMainnetExecutor(env: AppBindings["Bindings"]) {
  const experiences = new ExperienceService(env);
  const store = new AppKV(env.CONTEXTKIT_KV);

  function account(input: AcpMainnetExecution): ExperienceInputContext {
    if (!input.owner) throw new Error("acp_account_required");
    return { ownerId: input.owner.id, reviewKeyId: input.owner.keyId, requestId: input.id, skipAutomaticReview: true };
  }

  async function buy(input: AcpMainnetExecution) {
    const owner = account(input);
    const chain = acpMainnetNetwork(input.chainId);
    if (!chain || nativePayoutConfig(chain, env)?.sender !== input.provider) throw new Error("acp_payout_treasury_unavailable");
    const body = experienceBuySchema.parse(input.body);
    const listing = await experiences.preflightBuy(body, owner.ownerId);
    const sellerWallet = await store.get<{ address: string }>(`seller-payout-wallet:${listing.sellerId}`);
    if (acpWallet(sellerWallet?.address) === input.client) throw new Error("self_purchase_forbidden");
    return { ...listing, body, owner };
  }

  async function publish(input: AcpMainnetExecution) {
    const owner = account(input);
    const body = experiencePublishSchema.parse(input.body);
    await experiences.preflightPublishModel(body, owner.ownerId);
    const bundle = await experiences.bundleForReview(body.skillId!, owner.ownerId);
    await assertSkillReviewPassed(env, owner.ownerId, bundle.manifest.digest);
    return { body, owner, digest: bundle.manifest.digest };
  }

  async function preflight(input: AcpMainnetExecution) {
    const spec = acpOperationSpec(input.operation);
    if (!spec || spec.accountRequired !== !!input.owner) throw new Error("invalid_acp_execution");
    if (spec.group === "core" || spec.group === "compile") {
      const config = computeConfig(env);
      if (!config.apiKey || !config.model || !config.skillModel) throw new Error("acp_compute_unavailable");
    }
    switch (input.operation) {
      case "skill-buy":
      case "skill-clone": await buy(input); break;
      case "skill-publish": await publish(input); break;
      case "skill-push": {
        const draft = skillBundlePushSchema.parse({ ...input.body, mode: "skill-validate" });
        await experiences.pushBundle(draft, account(input));
        break;
      }
      case "skill-compile":
        if (!declaredSkillModel(experienceConsiderSchema.parse(input.body))) throw new Error("invalid_acp_compile_model");
        break;
    }
  }

  async function stage(input: AcpMainnetExecution): Promise<{ kind: "prepared" | "result"; data: unknown }> {
    await preflight(input);
    const { body, operation } = input;
    switch (operation) {
      case "skill-search":
      case "skill-inspect": return { kind: "result", data: await experiences.search(
        experienceSearchSchema.parse({ ...body, mode: operation, includePrivate: false, verifiedOnly: true })) };
      case "skill-compile": {
        const request = experienceConsiderSchema.parse({ ...body, autoSave: false });
        const messages = sanitizeMessages(request.messages ?? []);
        const candidate = await experiences.consider(request, { ...account(input), messages });
        if (!candidate.shouldSave || !candidate.experience) throw new Error("acp_compile_not_ready");
        const draft = stagedCompileDraftSchema.parse({
          experience: candidate.experience, llmModel: request.llmModel, creator: request.creator, metadata: request.metadata
        });
        // Re-ground after dropping model-supplied trust fields, before telling the buyer the draft is ready.
        experiences.assertWritableCompile(draft, messages);
        return { kind: "prepared", data: draft };
      }
      case "skill-push":
      case "experience-save": return { kind: "prepared", data: null };
      case "skill-publish": return { kind: "prepared", data: { digest: (await publish(input)).digest } };
      case "skill-buy":
      case "skill-clone": {
        const { skillId, sellerId } = await buy(input);
        return { kind: "prepared", data: { skillId, sellerId } };
      }
      default: {
        const parsed = conversationRequestSchema.parse(body);
        const request = { messages: sanitizeMessages(parsed.messages ?? []), mode: parsed.mode };
        const core = new ContextService({ env, requestId: input.id });
        switch (operation) {
          case "summarize": return { kind: "result", data: await core.summarize(request) };
          case "compress-context": return { kind: "result", data: await core.compress(request) };
          case "handoff": return { kind: "result", data: await core.handoff(request) };
          case "extract-profile": return { kind: "result", data: await core.profile(request) };
          case "memory-enrichment": return { kind: "result", data: await core.memoryEnrichment(request) };
        }
      }
    }
  }

  async function fulfill(input: AcpMainnetExecution, staged: Awaited<ReturnType<typeof stage>>, payment: AcpMainnetSettlement) {
    if (payment.status !== "settled" || payment.chainId !== input.chainId) throw new Error("invalid_acp_settlement");
    if (staged.kind === "result") {
      if (input.owner) throw new Error("invalid_acp_execution");
      return staged.data;
    }
    const owner = account(input);
    switch (input.operation) {
      case "skill-compile": {
        const request = experienceConsiderSchema.parse(input.body);
        const draft = stagedCompileDraftSchema.parse(staged.data);
        return experiences.saveStagedCompile(draft, { ...owner, messages: sanitizeMessages(request.messages ?? []) });
      }
      case "skill-push": return experiences.pushBundle(skillBundlePushSchema.parse({ ...input.body, mode: "skill-push" }), owner);
      case "experience-save": {
        const request = experienceSaveSchema.parse(input.body);
        return experiences.save(request, { ...owner, messages: request.messages && sanitizeMessages(request.messages) });
      }
      case "skill-publish": {
        const ready = await publish(input);
        if (ready.digest !== z.object({ digest: z.string() }).parse(staged.data).digest) throw new Error("acp_publish_changed");
        return experiences.publish(ready.body, owner);
      }
      case "skill-buy":
      case "skill-clone": {
        const ready = await buy(input);
        const preview = z.object({ skillId: z.string(), sellerId: z.string() }).parse(staged.data);
        if (ready.skillId !== preview.skillId || ready.sellerId !== preview.sellerId) throw new Error("acp_listing_changed");
        return experiences.buy(ready.body, owner.ownerId, skillBuyPriceUsd, "account", undefined, undefined, undefined, undefined,
          { proof: payment, provider: input.provider, buyerId: owner.ownerId, listingId: ready.skillId, sellerId: ready.sellerId });
      }
      default: throw new Error("invalid_acp_execution");
    }
  }

  return { preflight, stage, fulfill };
}
