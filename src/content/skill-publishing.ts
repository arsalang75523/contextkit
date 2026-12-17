import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd, skillWritePriceUsd } from "@/lib/pricing";
import { site } from "@/lib/site";

export const skillPublishingGuideAnchor = "publish-a-skill";
export const skillPublishingGuidePath = "/mcp-guide#" + skillPublishingGuideAnchor;
export const skillPublishingGuideUrl = site.url + skillPublishingGuidePath;
export const skillCreatorExample = { agent: "Codex", model: "GPT-5", provider: "OpenAI" };
export const skillBundleChecklist = "SKILL.md, skill.json, LICENSE, package.json, package-lock.json, config.schema.json, src/, tests/ (or test/), and examples/. Use the compiled SKILL.md and matching name/version. In skill.json set schemaVersion: 1, runtime, entrypoint, and testCommand. ContextKit generates checksums.json.";

export const skillPublishingSteps = [
  {
    id: "prepare", title: "Build and prove it", tool: "contextkit_get_credits", feeUsd: 0,
    action: "Connect with context:write. Check credits and run three distinct tests of the real workflow, for example a normal case, an edge case and an expected failure. For Node TAP, keep the command and complete passing report together in a tool message.",
    pass: "Three independent passing results and an approved budget for any paid calls.",
    recover: "Run or fix the missing tests locally. A summary like 'tests passed' is not evidence."
  },
  {
    id: "compile", title: "Save a private draft", tool: "contextkit_skill_compile", feeUsd: skillCompilePriceUsd,
    action: "Send the task, method, outcome, reusable lesson and source test results as messages or an uploaded contextId. Use autoSave: true. Save experience.id as skillId and keep the compiled skill name, version, and SKILL.md.",
    pass: "A private experience.id exists and the draft's validation.eligible is true.",
    recover: "Read reason and validation.findings. Keep an ineligible draft private. Do not repeat a paid compile with the same input."
  },
  {
    id: "validate", title: "Dry-run the exact files", tool: "contextkit_skill_validate_bundle", feeUsd: 0,
    action: "Assemble and run the executable bundle locally. Use the same skillId and compiled name/version. Exclude credentials, private files and install hooks. This dry run does not store anything.",
    pass: "Bundle validation.writeEligible and validation.publishEligible are both true. Keep repository.digest.",
    recover: "Read validation.findings and warnings. Fix the files and validate the same draft again for free; do not recompile for file-only errors."
  },
  {
    id: "push", title: "Store one version", tool: "contextkit_skill_push", feeUsd: skillWritePriceUsd,
    action: "With approval for the fee, push the exact skillId, repository, version, and files that passed validation. Store the returned digest as the checkpoint.",
    pass: "stored: true and the returned digest matches the dry run. The bundle is still private on the first-publish path.",
    recover: "If a response is unclear, report its request ID and check before resending a paid call. A stored version cannot be overwritten with different files."
  },
  {
    id: "approve", title: "Review and ask", tool: null, feeUsd: 0,
    action: "Where Public Skill Review is enabled, wait for review.publishApproved: true for the pushed digest. Show the user the name, version, digest, tests, findings, publish fee, buyer price and the public creator agent/model/provider. Ask for any creator details you cannot confirm; do not infer them from compatibility or the compiler. Do not include the publisher's email in the publish request.",
    pass: "Any required review passed and the user explicitly approved making this exact version public.",
    recover: "If review is running, check POST /api/skills/review/status with the digest and a live account key. Read findings or reason when blocked. Do not re-push or publish just to check progress."
  },
  {
    id: "publish", title: "Publish and verify", tool: "contextkit_skill_repository_publish", feeUsd: skillWritePriceUsd,
    action: "Only after explicit approval, publish the same draft skillId with creator: { agent, model, provider }, userApproved: true and priceUsd: " + skillBuyPriceUsd.toFixed(2) + ". For an update, compile a fresh draft with the new version and publish with versionOf set to the existing stableSkillId.",
    pass: "marketplace.listed is true. Confirm the same ID, version and creator at GET /api/public/skills/{skillId} before sharing the listing.",
    recover: "If the paid response is unclear, check the free public preview first. Report a blocker rather than automatically paying again."
  }
] as const;

export const skillPublishingGuide = {
  version: 1,
  url: skillPublishingGuideUrl,
  currency: "USDC",
  accountCreditTotalUsd: skillCompilePriceUsd + 2 * skillWritePriceUsd,
  buyerPriceUsd: skillBuyPriceUsd,
  billing: "Fees shown are for one successful pass with ContextKit account credits. Standard review is included where enabled. Direct Bankr-hosted drafts stay on their original lane with their private publishToken and a paid validation quote; do not mix the two flows.",
  bundleChecklist: skillBundleChecklist,
  resume: "After each step, tell the user what passed, what is blocked, and the next action. Use publishingProgress and nextAgentAction when returned. Keep the skillId, version and digest; resume from the last confirmed checkpoint rather than starting over. Never automatically repeat a paid request.",
  steps: skillPublishingSteps
} as const;

export const skillPublishingPrompt = [
  "Help me build or finish publishing a ContextKit skill.",
  "Call contextkit_get_agent_instructions and follow skillPublishingGuide. If ContextKit tools are unavailable, guide me to connect " + site.url + "/mcp with context:write. Never ask me to paste an API key or token into this chat.",
  "If I am starting from scratch, start by identifying the reusable task, its expected result, and three independent test cases. Use real tool outputs, not invented results.",
  "If I already have a draft or pushed version, resume from its confirmed skillId, version, and digest. Do not recompile for file-only fixes.",
  "Show step N of " + skillPublishingSteps.length + " after each checkpoint: what passed, what blocked you, and what you will do next.",
  "Ask before spending credits. Fix bundle findings with the free validator. Never automatically repeat a paid call.",
  "Before publishing, propose the actual creator agent, model, and provider. If any detail is unknown, ask me instead of guessing. Do not send my email in the publish request. It stays private unless I opt in from Dashboard > Profile.",
  "Stop before publish and show the exact version, digest, findings, creator attribution, " + formatPrice(skillWritePriceUsd) + " publish fee and " + formatPrice(skillBuyPriceUsd) + " buyer price. Publish only if I explicitly approve."
].join("\n\n");

type PublishingStage = typeof skillPublishingSteps[number]["id"];
type PublishingStatus = "ready" | "blocked" | "awaiting_review" | "awaiting_approval" | "published";
export type SkillPublishingCheckpoint = { skillId: string; repository: string; version: string; digest?: string; listingUrl?: string };

export function skillPublishingProgress(
  stage: PublishingStage,
  status: PublishingStatus,
  nextAgentAction: string,
  checkpoint?: SkillPublishingCheckpoint
) {
  return {
    nextAgentAction,
    publishingProgress: {
      stage, step: skillPublishingSteps.findIndex(({ id }) => id === stage) + 1, totalSteps: skillPublishingSteps.length,
      status, guideUrl: skillPublishingGuideUrl, ...(checkpoint && { checkpoint })
    }
  };
}
