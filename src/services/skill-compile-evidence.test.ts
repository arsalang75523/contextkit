import assert from "node:assert/strict";
import test from "node:test";
import { readRepairProof } from "./skill-compile-evidence";

const command = "python -m pytest -v tests/export_test.py";
const namedResult = "tests/export_test.py::test_row_parity   PASSED [100%]";
const selection = { name: "test_row_parity", evidenceExcerpt: namedResult };
const log = (result = namedResult, exit = "0") => [
  "Command: " + command, "Process exited with code " + exit, result, "1 passed in 0.10s"
].join("\n");

test("generic tool proof preserves a verbatim named successful result and stable case keys", () => {
  const first = readRepairProof(log(), selection);
  assert.ok("proof" in first);
  assert.equal(first.proof.evidenceExcerpt, command + " | " + namedResult);
  assert.equal(first.proof.testMethod, "Run " + command);
  const laterLine = namedResult.replace("100%", "50%");
  const later = readRepairProof(log(laterLine), { ...selection, evidenceExcerpt: laterLine });
  assert.ok("proof" in later);
  assert.equal(later.proof.caseKey, first.proof.caseKey);
  assert.equal(later.proof.resultKey, first.proof.resultKey);
});

test("generic tool proof rejects missing or unsuccessful execution, summaries and unrelated results", () => {
  for (const input of [
    log().replace("Process exited with code 0\n", ""),
    log().replace("Command: " + command + "\n", ""),
    log("tests/export_test.py::test_row_parity FAILED [100%]", "1"),
    log() + "\n=== 1 passed, 1 failed in 0.10s ===",
    log() + "\nERROR: test runner crashed",
    log() + "\nnot ok 2 - unrelated test"
  ]) assert.ok("finding" in readRepairProof(input, selection));
  for (const result of [
    "All tests passed in 0.10s",
    "1 passed in 0.10s",
    "test_row_parity not verified",
    "test_row_parity did not pass",
    "test_row_parity should pass",
    "test_row_parity HTTP/1.1 500 OK"
  ]) assert.ok("finding" in readRepairProof(log(result), { ...selection, evidenceExcerpt: result }), result);
  assert.ok("finding" in readRepairProof(log(), { ...selection, evidenceExcerpt: "PASS: extra fabricated text" }));
  assert.ok("finding" in readRepairProof(log(), { ...selection, name: "another_test" }));
});

test("a positive test assertion about an expected HTTP error remains valid", () => {
  const line = "PASS: rejected_empty_token returned HTTP 401";
  const transcript = ["Command: node tests/auth.js", "Exit code: 0", line].join("\n");
  const result = readRepairProof(transcript, { name: "rejected_empty_token", evidenceExcerpt: line });
  assert.ok("proof" in result);
  assert.equal(result.proof.evidenceExcerpt, "node tests/auth.js | " + line);
});
