import assert from "node:assert/strict";
import test from "node:test";
import { skillCompilePriceUsd } from "@/lib/pricing";
import {
  skillPreCompileGate, skillPublishingGuide, skillPublishingProgress, skillPublishingPrompt, skillPublishingSteps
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
  assert.match(steps[4].action, /Run the final testCommand and example again/);
  assert.match(steps[5].pass, /writeEligible and validation\.publishEligible are both true/);
  assert.match(steps[7].pass, /user explicitly approved/);
});

test("the copy prompt includes the complete guide and ordered pass/failure gates", () => {
  assert.ok(skillPublishingPrompt.includes(skillPreCompileGate));
  assert.ok(skillPublishingPrompt.includes(skillPublishingGuide.workspaceLayout));
  assert.ok(skillPublishingPrompt.includes(skillPublishingGuide.bundleChecklist));
  let previous = -1;
  skillPublishingSteps.forEach((step, index) => {
    const next = skillPublishingPrompt.indexOf(`${index + 1}. ${step.title} (`);
    assert.ok(next > previous, `out of order: ${step.id}`);
    assert.ok(skillPublishingPrompt.includes(`Do: ${step.action}`));
    assert.ok(skillPublishingPrompt.includes(`Continue only when: ${step.pass}`));
    assert.ok(skillPublishingPrompt.includes(`If blocked: ${step.recover}`));
    previous = next;
  });
  assert.match(skillPublishingPrompt, /Never automatically repeat a paid call/);
  assert.match(skillPublishingPrompt, /If the exact bundle was already pushed, resume at review\/approval/);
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
