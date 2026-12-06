import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const outer = "req_000000000000000000000001";
const inner = "req_000000000000000000000002";
const unrelated = "req_000000000000000000000003";
function trace(id, rows = "", logs = []) {
  return spawnSync("bash", ["-c", `
    docker() {
      if [[ $2 == logs ]]; then printf '%s\\n' "$LOGS"; return; fi
      if [[ $2 == exec && $4 == postgres ]]; then
        local sql; sql=$(cat)
        [[ $sql == *'BEGIN READ ONLY;'* && $sql == *'COMMIT;'* ]] || return 1
        printf '%s\\n' "$ROWS"; return
      fi
      [[ $2 == exec && $4 == app && $5 == node ]] || return 1
      shift 4; "$@"
    }
    source scripts/trace-compile.sh
  `, "trace-test", id], { cwd: new URL("../", import.meta.url), encoding: "utf8",
    env: { PATH: process.env.PATH, ROWS: rows, LOGS: logs.map(v => JSON.stringify(v)).join("\n") } });
}

test("compile trace joins both IDs and exports only allowlisted failure metadata", () => {
  const rows = `callback|2026-12-06 10:00:00+00|${outer}|${inner}|\ncredit|2026-12-06 10:00:01+00|refund|0.29|502`;
  const result = trace(outer, rows, [
    { requestId: unrelated, status: 500 },
    { requestId: inner, attempt: 1, reason: "primary_model_deadline", elapsedMs: 13003, model: "claude-sonnet-4.6", prompt: "private-fixture" },
    { requestId: inner, attempt: 2, reason: "inference_deadline", elapsedMs: 25001, model: "gemini-3.8-flash" },
    { requestId: inner, status: 502, reason: "truncated_model_output", model: "claude-sonnet-4.6", message: "private-fixture" },
    { requestId: outer, error: "Failed query: private-fixture", reason: "private-fixture", model: "private-fixture" }
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /refund\|0\.29\|502/);
  assert.match(result.stdout, /"reason":"truncated_model_output"/);
  assert.match(result.stdout, /"elapsedMs":13003.*"reason":"primary_model_deadline"/);
  assert.match(result.stdout, /"elapsedMs":25001.*"reason":"inference_deadline"/);
  assert.match(result.stdout, /"reason":"database_error"/);
  assert.doesNotMatch(result.stdout, /private-fixture/);
  assert.ok(!result.stdout.includes(unrelated));
});

test("an uncorrelated request or invalid ID stops a chained deployment", () => {
  assert.equal(trace("not-a-request-id").status, 2);
  const empty = trace(outer);
  assert.equal(empty.status, 3);
  assert.match(empty.stderr, /TRACE_NOT_FOUND/);
});
