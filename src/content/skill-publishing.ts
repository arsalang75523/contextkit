import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd, skillWritePriceUsd } from "@/lib/pricing";
import { site } from "@/lib/site";

export const skillPublishingGuideAnchor = "publish-a-skill";
export const skillPublishingGuidePath = "/mcp-guide#" + skillPublishingGuideAnchor;
export const skillPublishingGuideUrl = site.url + skillPublishingGuidePath;
export const skillPublishingFilePath = "/skill-publishing.md";
export const skillPublishingFileUrl = site.url + skillPublishingFilePath;
export const skillModelExample = "GPT-5";
export const skillBundleChecklist = "SKILL.md, skill.json, LICENSE, package.json, package-lock.json, config.schema.json, src/, tests/ (or test/), and examples/. Use the compiled SKILL.md and matching name/version. In skill.json set schemaVersion: 1, runtime, entrypoint, and testCommand. ContextKit generates checksums.json.";
export const skillWorkspaceLayout = [
  "my-skill/",
  "  skill.json             # schemaVersion: 1, name/version, runtime, entrypoint, testCommand",
  "  LICENSE                # authorized reuse license",
  "  package.json           # dependencies and a real test script",
  "  package-lock.json      # generated, matching package.json",
  "  config.schema.json     # actual input/configuration contract",
  "  src/index.mjs          # working implementation, not a stub",
  "  tests/skill.test.mjs    # real assertions against the implementation",
  "  examples/basic.mjs     # runnable example using the implementation",
  "  SKILL.md               # write step 4 Compile output here in step 5"
].join("\n");

export const skillPreCompileGate = "Do not call Compile before the real source files, runnable example and executable tests exist and all three independent tests have passed in a real execution environment. Compile turns proven work into a private draft and SKILL.md; it does not create or test your source code.";

export const skillPublishingSteps = [
  {
    id: "prepare", title: "Plan the skill", tool: "contextkit_get_credits", feeUsd: 0,
    action: "Connect with context:write and check credits without spending. Inspect any existing work or draft before starting. Define the reusable problem, concrete inputs and outputs, prerequisites, at least three operational steps, verification, failure handling, safety boundaries and rollback. Choose a descriptive lowercase hyphenated name, semantic version (x.y.z), category, authorized reuse license and at least two tags. Read the actual LLM model from your session. Write a file tree and three concrete test cases (input, expected outcome and assertion), such as a normal case, edge case and safe rejection.",
    pass: "A specific workflow, file layout, runtime, and three distinct acceptance tests are defined. No Compile yet.",
    recover: "If the requirements or license are unclear, resolve them first. If your actual LLM model is unavailable, ask the user to confirm it from their agent settings before Compile. Never invent a model or spend credits on a plan."
  },
  {
    id: "build", title: "Create the real files", tool: null, feeUsd: 0,
    action: "Use your workspace/file tools to create an isolated skill directory (or inspect and complete the existing one). Implement real source in src/, executable assertions in tests/ (or test/), and a runnable example in examples/. Create skill.json, package.json with a working test script, a generated package-lock.json, config.schema.json and LICENSE. Set schemaVersion: 1, runtime, entrypoint and testCommand to match the actual files and commands. You may use a local scaffold as a starting point; replace every stub, scaffold test and placeholder. Prepare local workflow notes if needed, but the final SKILL.md will come from Compile.",
    pass: "The actual files exist on disk, the entrypoint implements the requested behavior, the example imports or invokes it, and the tests exercise it. A file tree or code shown only in chat is not enough.",
    recover: "Finish the implementation and missing files. If you cannot access a workspace with file and execution tools, stop and explain what is required. Do not Compile to generate your repository."
  },
  {
    id: "test", title: "Run tests and capture proof", tool: null, feeUsd: 0,
    action: "In the skill directory, set up the declared dependencies safely (for Node, npm ci --ignore-scripts if needed). Run the actual testCommand (for example npm test or node --test) against the files you built and run the example with safe inputs. Execute at least three distinct named tests that assert concrete results from the implementation. An expected error is a PASS only if a real assertion verifies that error. Fix any failed test and rerun. Preserve the exact command, exit code, input, expected and observed result, and original named test output for each case. For Node TAP, keep the command and complete report together in the same source tool message. Use synthetic inputs and mock paid or sensitive external services.",
    pass: "At least three independently grounded PASS results, zero remaining failures and a working example. The real command output is available for the compile transcript; a suite summary alone, copied logs, or exit code alone do not prove three tests.",
    recover: "If any test was skipped, failed or lacks its own evidence, return to build, fix and execute it. Do not fabricate tool output or call Compile while this gate is incomplete."
  },
  {
    id: "compile", title: "Save a private draft", tool: "contextkit_skill_compile", feeUsd: skillCompilePriceUsd,
    action: "Only after the build and test gates pass, check that credits and explicit spending approval cover Compile. Send messages (2-200 messages with role and content) or an uploaded contextId containing the real task, implementation method, result, reusable lesson, license and original executed test evidence. Put the verbatim safe command/output in role: tool messages, not an assistant's claim that tests passed. Supply the actual generating llmModel, the intended semantic version and autoSave: true. Call contextkit_skill_compile once and keep experience.id as skillId, experience.llmModel, experience.skill.name, experience.skill.version and experience.skill.skillMarkdown.",
    pass: "shouldSave is true, a private experience.id exists, llmModel is recorded, validation.eligible is true, and validation.requirements.publish confirms at least three independent source-grounded PASS tests (met: true).",
    recover: "Read reason and validation.findings. If a private skillId was saved but its test evidence needs correction, rerun the real tests and use contextkit_skill_repair_evidence for free on that same draft before pushing. Do not pay to Compile again for evidence-only fixes. If no draft was saved, the account compile fee is refunded for a requested save; correct the problem before requesting approval for a new compile."
  },
  {
    id: "assemble", title: "Finalize the compiled bundle", tool: null, feeUsd: 0,
    action: "Write the returned experience.skill.skillMarkdown to SKILL.md. Preserve the proven source, test code and example. Align skill.json, package.json and package-lock.json with the exact compiled name and version, and keep the actual skillId for the next calls (set it in skill.json if using the CLI). Verify the real entrypoint, license, dependencies and config schema. Run the final testCommand and example again after assembling the files. Use relative paths and exclude credentials, private data, .git, node_modules, build output and install lifecycle hooks; ContextKit generates checksums.json.",
    pass: "The final directory satisfies the bundle checklist, uses the compiled identity and SKILL.md, and the exact source to be shipped passes the tests. No fabricated IDs, digests or proof.",
    recover: "Fix file and manifest errors locally without recompiling the same proof. If the behavior changed so the saved evidence no longer applies, stop and collect fresh proof before requesting a new draft."
  },
  {
    id: "validate", title: "Dry-run the exact files", tool: "contextkit_skill_validate_bundle", feeUsd: 0,
    action: "Read the complete final file contents from disk. Send the same skillId, repository (the compiled name), version, and files array containing each relative path, content and encoding (utf8 or base64). The request allows up to 128 files, 240 KB per file and 320 KB total decoded bundle including generated checksums. The account dry run does not store anything.",
    pass: "The compiled draft is evidence-eligible, bundle validation.writeEligible and validation.publishEligible are both true, and repository.digest is returned. Keep this digest and the exact validated payload.",
    recover: "Read validation.findings and warnings. Fix the files and rerun local tests, then validate the same draft again for free; do not recompile for file-only errors."
  },
  {
    id: "push", title: "Store one version", tool: "contextkit_skill_push", feeUsd: skillWritePriceUsd,
    action: "With approval for the fee, push the exact skillId, repository, version, and files that passed validation. If any file changed, validate again first. Store the returned digest as the checkpoint.",
    pass: "stored: true and the returned digest matches the dry run. The bundle is still private on the first-publish path.",
    recover: "If a response is unclear, report its request ID and check before resending a paid call. A stored version cannot be overwritten with different files."
  },
  {
    id: "approve", title: "Review and ask", tool: null, feeUsd: 0,
    action: "Where Public Skill Review is enabled, wait for review.publishApproved: true for the pushed digest. Show the user the name, version, digest, tests, findings, publish fee, buyer price and the LLM model already stored on the draft. For a legacy private draft with no model, report the actual original LLM before publishing; do not guess or recompile just to add the model.",
    pass: "Any required review passed and the user explicitly approved making this exact version public.",
    recover: "If review is running, check POST /api/skills/review/status with the digest and a live account key. Read findings or reason when blocked. Do not re-push or publish just to check progress."
  },
  {
    id: "publish", title: "Publish and verify", tool: "contextkit_skill_repository_publish", feeUsd: skillWritePriceUsd,
    action: "Only after explicit approval, publish the same draft skillId with userApproved: true and priceUsd: " + skillBuyPriceUsd.toFixed(2) + ". The saved llmModel is reused automatically; supply llmModel only for a legacy draft missing the information. For an update, compile a fresh draft with its own model and new version, then publish with versionOf set to the existing stableSkillId.",
    pass: "marketplace.listed is true. Confirm the same ID, version and llmModel at GET /api/public/skills/{skillId} before sharing the listing URL.",
    recover: "If the paid response is unclear, check the free public preview first. Report a blocker rather than automatically paying again."
  }
] as const;

export const skillPublishingGuide = {
  version: 2,
  url: skillPublishingGuideUrl,
  markdownUrl: skillPublishingFileUrl,
  connection: "Use ContextKit MCP at " + site.url + "/mcp with context:write. The free contextkit_get_agent_instructions tool returns the operating policy and this same guide as skillPublishingGuide. If you already have the complete guide, there is no need to fetch it twice. If MCP tools are unavailable, guide the user to connect. Never ask them to paste an API key or token into chat.",
  execution: "Build, test and publish the user's skill by performing the workflow in their workspace, not just describing it. Complete the checkpoints in order. Show step N of " + skillPublishingSteps.length + " after each checkpoint, including actual files created, test commands/results or returned ID/digest as appropriate. Do not move on when a gate is blocked. Continue through approved local/free work and ask the user before any paid call or public release.",
  order: skillPublishingSteps.map(step => step.title).join(" -> "),
  currency: "USDC",
  accountCreditTotalUsd: skillCompilePriceUsd + 2 * skillWritePriceUsd,
  buyerPriceUsd: skillBuyPriceUsd,
  billing: "Fees shown are for one successful pass with ContextKit account credits. Standard review is included where enabled. Direct Bankr-hosted drafts stay on their original lane with their private publishToken and a paid validation quote; do not mix the two flows.",
  bundleChecklist: skillBundleChecklist,
  workspaceLayout: skillWorkspaceLayout,
  preCompileGate: skillPreCompileGate,
  publicEligibility: "Public skills require an explicit reuse license, a valid lowercase discovery category, a quality score of at least 75, three source-grounded passing tests, and a validated executable repository bundle. A private background capture with one grounded PASS is not sufficient for public listing.",
  evidenceRepair: {
    tool: "contextkit_skill_repair_evidence",
    path: "POST /api/skills/repair-evidence",
    feeUsd: 0,
    scope: "Repair test evidence for an existing owned compiled draft before any bundle is stored. The skillId, workflow, name, version and generating LLM stay unchanged. Stored or published versions remain immutable. Evidence repair does not create a new draft or call an LLM.",
    authentication: "Use the connected ContextKit MCP/account key. For a direct Bankr-hosted draft, call the ContextKit API with Authorization: Bearer <private publishToken>; do not send the token to another host.",
    input: "Send skillId, messages containing only original tool outputs, and a complete testCases array with at least three independent tests. Each case needs name, concrete input, expectedOutcome, successCriteria and a zero-based sourceMessageIndex in messages. Include the actual command and explicit exit code 0 in each tool message.",
    proof: "For Node TAP, use the actual printed test name and the full successful TAP report in its source message; the server derives the proof. For other output, include a single command labeled Command: (or prefixed with $), actual exit code 0, a concrete named successful result line, and that exact line as evidenceExcerpt. Never submit invented logs, generic summaries, repeated cases or failed executions as proof.",
    result: "Check repaired and validation. If repaired is false, the original draft is unchanged; fix the reported tests and retry repair for free. If true, replace local SKILL.md with the returned experience.skill.skillMarkdown, then validate the exact files again. Do not pay to Compile again or push a stale copy of SKILL.md."
  },
  resume: "After each step, tell the user what passed, what is blocked, and the next action. Use publishingProgress and nextAgentAction when returned. Keep the skillId, version and digest; resume from the last confirmed checkpoint rather than starting over. If an unpushed compiled draft needs corrected evidence, use the free evidence repair workflow. For an existing eligible draft, complete and test any missing local files before assembling the bundle; reuse the draft only if its proof still applies. If the exact bundle was already pushed, resume at review/approval. For a public listing, verify it for free. Do not recompile for file-only or evidence-only fixes. Never automatically repeat a paid call.",
  identityAndPrivacy: "Report the actual LLM model name that generated the skill, not an agent name, compatibility label, or the ContextKit compiler model. Keep experience.llmModel with the draft and reuse it at publication. If the runtime does not expose the actual model, do not invent one. For a legacy draft missing the LLM model, supply the actual original model at publish without recompiling. Do not send the publisher's email in the request. It stays private unless the account owner opts in from Dashboard > Profile.",
  approval: "Stop before publish and show the exact version, digest, findings, LLM model, " + formatPrice(skillWritePriceUsd) + " publish fee and " + formatPrice(skillBuyPriceUsd) + " buyer price. Publish only if the user explicitly approves.",
  steps: skillPublishingSteps
} as const;

export const skillPublishingGuideMarkdown = [
  "# ContextKit skill publishing instructions",
  `Guide version: ${skillPublishingGuide.version}. [Human-readable publishing guide](${skillPublishingGuide.url}).`,
  "## Start here",
  skillPublishingGuide.connection,
  skillPublishingGuide.execution,
  "**Strict order:** " + skillPublishingGuide.order + ".",
  "**Pre-Compile gate:** " + skillPublishingGuide.preCompileGate,
  "**Public eligibility:** " + skillPublishingGuide.publicEligibility,
  "## Example local file structure",
  "Change names and extensions to suit the real implementation. This layout is not a completed skill.",
  "```text\n" + skillPublishingGuide.workspaceLayout + "\n```",
  "**Final bundle requirements:** " + skillPublishingGuide.bundleChecklist,
  "## Ordered publishing checkpoints",
  ...skillPublishingGuide.steps.map((step, index) => [
    `### ${index + 1}. ${step.title} (${step.feeUsd ? formatPrice(step.feeUsd) + " account fee" : "no ContextKit charge"})`,
    step.tool ? `**Tool:** ${step.tool}` : null,
    `**Do:** ${step.action}`,
    `**Continue only when:** ${step.pass}`,
    `**If blocked:** ${step.recover}`
  ].filter(Boolean).join("\n\n")),
  "## Resume rules",
  skillPublishingGuide.resume,
  "## Free evidence repair for a saved draft",
  `**Tool:** ${skillPublishingGuide.evidenceRepair.tool}. **API:** ${skillPublishingGuide.evidenceRepair.path}. **Fee:** ${formatPrice(skillPublishingGuide.evidenceRepair.feeUsd)}.`,
  skillPublishingGuide.evidenceRepair.scope,
  skillPublishingGuide.evidenceRepair.authentication,
  skillPublishingGuide.evidenceRepair.input,
  skillPublishingGuide.evidenceRepair.proof,
  skillPublishingGuide.evidenceRepair.result,
  "## Billing",
  skillPublishingGuide.billing + " Total account-credit fees for one successful pass: " + formatPrice(skillPublishingGuide.accountCreditTotalUsd) + ". The buyer price is " + formatPrice(skillPublishingGuide.buyerPriceUsd) + ".",
  "## LLM identity and privacy",
  skillPublishingGuide.identityAndPrivacy,
  "## Final approval",
  skillPublishingGuide.approval
].join("\n\n") + "\n";

export const skillPublishingPrompt = `Call contextkit_get_agent_instructions and follow skillPublishingGuide step by step to build or finish publishing my ContextKit skill. If unavailable, read ${skillPublishingFileUrl} in full and follow it. Stop if neither is available.`;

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
