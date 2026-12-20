import assert from "node:assert/strict";
import test from "node:test";
import { skillCompilePriceUsd } from "@/lib/pricing";
import {
  skillPreCompileGate, skillPublishingFileUrl, skillPublishingGuide, skillPublishingGuideMarkdown,
  skillPublishingProgress, skillPublishingPrompt, skillPublishingSteps
} from "./skill-publishing";

test("a new public skill must complete all local checkpoints before the first paid call", () => {
  const steps = skillPublishingGuide.steps;
  assert.deepEqual(steps.map(step => step.id), ["prepare", "build", "test", "compile", "assemble", "validate", "push", "approve", "publish"]);
  assert.ok(steps.slice(0, 3).every(step => step.feeUsd === 0));
  assert.equal(steps[3].tool, "contextkit_skill_compile");
  assert.equal(steps[3].feeUsd, skillCompilePriceUsd);
  assert.match(steps[1].pass, /actual files exist on disk/);
  assert.match(steps[2].pass, /three independently grounded PASS/);
  assert.match(steps[2].recover, /Do not fabricate tool output or call Compile/);
  assert.match(steps[3].action, /Only after the build and test gates pass/);
  assert.match(steps[3].recover, /contextkit_skill_repair_evidence for free on that same draft/);
  assert.match(steps[4].action, /Run the final testCommand and example again/);
  assert.match(steps[5].pass, /writeEligible and validation\.publishEligible are both true/);
  assert.match(steps[7].pass, /user explicitly approved/);
});

test("the Markdown file includes the complete guide and ordered pass/failure gates", () => {
  const markdown = skillPublishingGuideMarkdown;
  assert.ok(markdown.includes(skillPreCompileGate));
  for (const section of ["connection", "execution", "order", "publicEligibility", "workspaceLayout", "bundleChecklist", "resume", "billing", "identityAndPrivacy", "approval"] as const) {
    assert.ok(markdown.includes(skillPublishingGuide[section]), `missing guide content: ${section}`);
  }
  let previous = -1;
  skillPublishingSteps.forEach((step, index) => {
    const next = markdown.indexOf(`### ${index + 1}. ${step.title} (`);
    assert.ok(next > previous, `out of order: ${step.id}`);
    assert.ok(markdown.includes(`**Do:** ${step.action}`));
    assert.ok(markdown.includes(`**Continue only when:** ${step.pass}`));
    assert.ok(markdown.includes(`**If blocked:** ${step.recover}`));
    previous = next;
  });
  assert.match(markdown, /Never automatically repeat a paid call/);
  assert.match(markdown, /If the exact bundle was already pushed, resume at review\/approval/);
  assert.match(markdown, /Publish only if the user explicitly approves/);
});

test("the public guide teaches free evidence-only repair and revalidation of the same private draft", () => {
  const repair = skillPublishingGuide.evidenceRepair;
  assert.equal(repair.feeUsd, 0);
  assert.equal(repair.path, "POST /api/skills/repair-evidence");
  assert.equal(repair.tool, "contextkit_skill_repair_evidence");
  assert.match(repair.scope, /Stored or published versions remain immutable/);
  assert.match(repair.input, /zero-based sourceMessageIndex/);
  assert.match(repair.result, /replace local SKILL\.md/i);
  for (const field of ["tool", "path", "scope", "authentication", "input", "proof", "result"] as const) {
    assert.ok(skillPublishingGuideMarkdown.includes(repair[field]), "Missing repair guide content: " + field);
  }
  assert.match(skillPublishingGuide.resume, /free evidence repair workflow/);
});

test("the short copy prompt prefers the free MCP guide with a public Markdown fallback", () => {
  assert.equal(skillPublishingGuide.markdownUrl, skillPublishingFileUrl);
  assert.ok(skillPublishingPrompt.includes(skillPublishingFileUrl));
  assert.match(skillPublishingPrompt, /^Call contextkit_get_agent_instructions and follow skillPublishingGuide step by step/);
  assert.ok(skillPublishingPrompt.includes(`If unavailable, read ${skillPublishingFileUrl}`));
  assert.match(skillPublishingPrompt, /Stop if neither is available/);
  assert.ok(skillPublishingPrompt.length < 300, "the prompt must remain short");
  assert.ok(!skillPublishingPrompt.includes(skillPreCompileGate));
  for (const step of skillPublishingSteps) assert.ok(!skillPublishingPrompt.includes(step.action));
});

test("remote progress uses the same checkpoint numbers as the local guide", () => {
  const checkpoint = { skillId: "exp_fixture", repository: "fixture-skill", version: "1.0.0" };
  for (const [stage, step] of [["assemble", 5], ["validate", 6], ["push", 7], ["approve", 8], ["publish", 9]] as const) {
    const progress = skillPublishingProgress(stage, "ready", "Continue", checkpoint).publishingProgress;
    assert.equal(progress.step, step);
    assert.equal(progress.totalSteps, skillPublishingSteps.length);
    assert.equal(skillPublishingSteps[step - 1].id, stage);
    assert.deepEqual(progress.checkpoint, checkpoint);
  }
});
