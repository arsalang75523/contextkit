import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { estimateTokens } from "@/utils/tokens";
import { ContextService } from "./context-service";

const shortShuttleContext = [
  "We are getting Campus Shuttle ready to launch on Monday. The north route is finalized and the south route map is complete.",
  "The dispatcher approved the Saturday schedule, but the vendor has not delivered the charger certification needed for the south depot.",
  "We agreed not to add a new stop until both depots can report charger uptime. Operations will confirm the driver schedules before posting the timetable.",
  "The transit team is ready to update the map when the certification arrives. Keep the evening departures unchanged for the first week so passengers can compare the service against last month's schedule.",
  "Post updates in the depot bulletin and keep the existing passenger notices. Keep the published Monday pickup times as planned."
].join(" ");

const shuttleState = {
  goal: "Launch the Campus Shuttle on Monday with stable service at both depots",
  status: "The north and south routes are mapped, and the dispatcher approved the Saturday schedule",
  blockers: ["The south depot is still waiting for the vendor to certify its chargers"],
  decisions: ["Do not add stops before both depots report charger uptime"],
  nextSteps: ["Confirm driver schedules before posting the timetable", "Review the vendor certification before updating the route map"]
};

function mockSummary(t: TestContext, output: Record<string, unknown>) {
  return t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] }));
}

function summarizeCompact(content: string) {
  return new ContextService({ requestId: "req_compact_test", env: { VIRTUALS_API_KEY: "fixture" } })
    .summarize({ mode: "compact", messages: [{ role: "user", content }] });
}

test("compact keeps a complete next step when serialized state uses the 134-token input's text budget", async (t) => {
  const model = mockSummary(t, { compact: "", state: shuttleState });
  const result = await summarizeCompact(shortShuttleContext);

  assert.equal(result.mode, "compact");
  assert.equal(result.metrics.inputTokens, 134);
  assert.equal(result.state.goal, shuttleState.goal);
  assert.ok(result.state.next.includes(shuttleState.nextSteps[0]));
  assert.equal(result.compact, "Confirm driver schedules before posting the timetable.");
  assert.equal(result.metrics.outputTokens, estimateTokens(result.compact));
  assert.equal(result.metrics.totalOutputTokens, result.metrics.stateTokens + result.metrics.outputTokens);
  assert.equal(model.mock.callCount(), 1);
});

test("compact preserves the complete goal when it is the only usable fact", async (t) => {
  const goal = "Send the weekly operations report to both depot supervisors before Friday noon";
  const model = mockSummary(t, { compact: "Unknown.", state: { goal } });
  const result = await summarizeCompact(goal);

  assert.equal(result.mode, "compact");
  assert.equal(result.state.goal, goal);
  assert.equal(result.compact, `${goal}.`);
  assert.ok(result.metrics.outputTokens > 8, "A soft budget must not cut a complete thought.");
  assert.equal(model.mock.callCount(), 1);
});

test("compact still compresses a long input without repeating the canonical goal", async (t) => {
  const model = mockSummary(t, { compact: shuttleState.goal, state: shuttleState });
  const result = await summarizeCompact(Array.from({ length: 13 }, () => shortShuttleContext).join(" "));

  assert.equal(result.mode, "compact");
  assert.ok(result.metrics.inputTokens >= 1_600);
  assert.ok(result.compact);
  assert.ok(result.compact.startsWith("Status: "));
  assert.ok(!result.compact.includes(shuttleState.goal));
  assert.ok(result.metrics.totalOutputTokens < Math.floor(result.metrics.inputTokens * 0.4));
  assert.equal(model.mock.callCount(), 1);
});

test("micro accepts an LLM-generated action-led goal for a short task", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({
      choices: [{
        message: {
          content: JSON.stringify({
            micro: "Deployment validation completed.",
            state: {
              goal: "Validate the new ContextKit deployment",
              status: "Production build passed and all four Bankr endpoints are active",
              blockers: [],
              decisions: [],
              priorities: [],
              nextSteps: []
            }
          })
        }
      }]
    });
  };

  try {
    const service = new ContextService({
      requestId: "req_micro_smoke",
      env: {
        VIRTUALS_API_KEY: "bk_test_server_only"
      }
    });
    const result = await service.summarize({
      mode: "micro",
      messages: [{
        role: "user",
        content: "The goal is to validate the new ContextKit deployment. All four Bankr endpoints are active and the production build passed."
      }]
    });

    assert.equal(result.mode, "micro");
    assert.match(result.micro, /goal:Validate (?:the )?new ContextKit deployment/i);
    assert.equal(calls, 1, "A valid LLM goal must not trigger repair calls.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("micro retains a single short user's explicit schedule and budget when model state is sparse", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{
      message: {
        content: JSON.stringify({
          micro: "",
          state: { goal: "Successfully launch the new project on the planned date without exceeding the allocated budget" }
        })
      }
    }]
  }));
  const service = new ContextService({
    requestId: "req_micro_short_budget",
    env: { VIRTUALS_API_KEY: "fixture" }
  });
  const result = await service.summarize({
    mode: "micro",
    messages: [{ role: "user", content: "The launch is Monday. Keep the budget under $500." }]
  });

  assert.equal(result.mode, "micro");
  assert.match(result.micro, /state:[^;]*Monday/i);
  assert.match(result.micro, /dep:[^;]*under \$500/i);
  assert.match(result.micro, /next:next action not stated\/second next action not stated/i);
  assert.doesNotMatch(result.micro, /goal:goal not stated/);
  assert.equal(fetcher.mock.callCount(), 1, "Explicit source facts must not cost another model call.");
});

test("micro does not turn a question about a date or an amount into a fact", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: '{"state":{"goal":"Plan the product launch"}}' } }]
  }));
  const service = new ContextService({
    requestId: "req_micro_source_questions",
    env: { VIRTUALS_API_KEY: "fixture" }
  });
  const result = await service.summarize({
    mode: "micro",
    messages: [{ role: "user", content: "Is the budget under $500? Could we launch on Monday" }]
  });
  assert.equal(result.mode, "micro");
  assert.match(result.micro, /goal:Plan (?:the )?product launch/i);
  assert.doesNotMatch(result.micro, /Monday|\$500/);
});
