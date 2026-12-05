import test from "node:test";
import assert from "node:assert/strict";
import { ContextService } from "./context-service";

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
        BANKR_LLM_KEY: "bk_test_server_only",
        BANKR_LLM_BASE_URL: "https://llm.test/v1"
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
    env: { BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1" }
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
    env: { BANKR_LLM_KEY: "fixture", BANKR_LLM_BASE_URL: "https://llm.test/v1" }
  });
  const result = await service.summarize({
    mode: "micro",
    messages: [{ role: "user", content: "Is the budget under $500? Could we launch on Monday" }]
  });
  assert.equal(result.mode, "micro");
  assert.match(result.micro, /goal:Plan (?:the )?product launch/i);
  assert.doesNotMatch(result.micro, /Monday|\$500/);
});
