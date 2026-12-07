import assert from "node:assert/strict";
import test from "node:test";
import { buildSkillBundle } from "@/services/skill-bundle-service";
import type { VerifiedSkillDraft } from "@/services/skill-validation";

function skill(): VerifiedSkillDraft {
  return {
    name: "x402-timeout-recovery",
    description: "Recover a timed-out x402 integration without changing the public response contract.",
    license: "MIT",
    version: "1.0.0",
    ecosystem: "x402",
    compatibility: ["bankr", "codex"],
    trigger: "Use when an x402 gateway times out while the origin remains healthy.",
    prerequisites: ["Node.js 20 or newer"],
    inputs: ["Origin and gateway endpoints"],
    outputs: ["Validated forwarding configuration"],
    steps: ["Measure origin latency.", "Precompute long input.", "Verify the gateway response."],
    verification: ["Run npm test and confirm the gateway returns HTTP 200."],
    failureHandling: ["Stop deployment if the response contract changes."],
    doNotUseWhen: ["Do not use with untrusted payment credentials."],
    rollback: ["Restore the previous forwarding handler."],
    tags: ["x402", "timeouts"],
    evidence: {
      userRequest: "Repair the timeout without changing the response contract.",
      agentMethod: "Measured origin latency and added precomputation.",
      outcome: "Gateway returned HTTP 200.",
      reusableLesson: "Precompute long input before entering a short-lived paid gateway."
    },
    testCases: [],
    skillMarkdown: "# x402-timeout-recovery\n\n## Test evidence\n\n- npm test: PASS\n"
  };
}

function files() {
  return [
    { path: "SKILL.md", content: skill().skillMarkdown, encoding: "utf8" as const },
    { path: "LICENSE", content: "MIT License\n", encoding: "utf8" as const },
    {
      path: "skill.json",
      content: JSON.stringify({
        schemaVersion: 1,
        name: "x402-timeout-recovery",
        version: "1.0.0",
        runtime: "node>=20",
        entrypoint: "src/index.ts",
        testCommand: "npm test"
      }),
      encoding: "utf8" as const
    },
    { path: "package.json", content: JSON.stringify({ name: "x402-timeout-recovery", version: "1.0.0", scripts: { test: "node --test" } }), encoding: "utf8" as const },
    { path: "package-lock.json", content: JSON.stringify({ name: "x402-timeout-recovery", version: "1.0.0", lockfileVersion: 3, packages: {} }), encoding: "utf8" as const },
    { path: "config.schema.json", content: JSON.stringify({ type: "object", additionalProperties: false }), encoding: "utf8" as const },
    { path: ".env.example", content: "API_KEY=replace_me\n", encoding: "utf8" as const },
    { path: "src/index.ts", content: "export const recover = () => 'ok';\n", encoding: "utf8" as const },
    { path: "tests/recovery.test.ts", content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('recovers', () => assert.equal(1, 1));\n", encoding: "utf8" as const },
    { path: "examples/basic.ts", content: "import { recover } from '../src/index';\nrecover();\n", encoding: "utf8" as const }
  ];
}

test("builds a deterministic executable repository bundle", () => {
  const first = buildSkillBundle({ repository: skill().name, version: skill().version, files: files(), skill: skill(), skillId: "exp_123" });
  const second = buildSkillBundle({ repository: skill().name, version: skill().version, files: files().reverse(), skill: skill(), skillId: "exp_123" });

  assert.equal(first.validation.publishEligible, true);
  assert.equal(first.manifest.digest, second.manifest.digest);
  assert.match(first.manifest.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(first.files.at(-1)?.path, "checksums.json");
  assert.equal(first.manifest.entrypoint, "src/index.ts");
  assert.equal(first.manifest.files.find((file) => file.path === "src/index.ts")?.mode, 420);
  assert.equal(first.validation.checks.secretScan, true);
});

test("rejects path traversal and credential material", () => {
  const unsafe = files();
  unsafe.push({ path: "../.env", content: "API_KEY=sk_12345678901234567890", encoding: "utf8" });
  const bundle = buildSkillBundle({ repository: skill().name, version: skill().version, files: unsafe, skill: skill() });

  assert.equal(bundle.validation.valid, false);
  assert.equal(bundle.validation.checks.safePaths, false);
  assert.equal(bundle.validation.checks.secretScan, false);
  assert.ok(bundle.validation.findings.some((finding) => finding.includes("Unsafe file path")));
  assert.ok(bundle.validation.findings.some((finding) => finding.includes("credential-like")));
});

function checkFile(path: string, text: string, encoding: "utf8" | "base64" = "utf8") {
  const content = encoding === "utf8" ? text : Buffer.from(text).toString("base64");
  return buildSkillBundle({ repository: skill().name, version: skill().version, skill: skill(),
    files: [...files().filter(file => file.path !== path), { path, content, encoding }] }).validation;
}

test("runtime env lookups, a mocked placeholder and a names-only template pass bundle validation", () => {
  for (const [path, content] of [
    ["src/cli.js", "const apiKey = process.env.CONTEXTKIT_API_KEY;\nif (!apiKey) throw new Error('Missing configuration');"],
    ["src/cli.js", "const apiKey = process.env.CONTEXTKIT_API_KEY?.trim() ?? '';"],
    ["test/mcp-doctor.test.js", "const options = { apiKey: process.env.LOCAL_TEST_KEY || \"\" };"],
    ["examples/verify-connection.js", "const apiKey = process.env['CONTEXTKIT_API_KEY']\nif (!apiKey) throw new Error('Missing configuration');"],
    ["examples/verify-connection.js", "const apiKey = (process.env['CONTEXTKIT_API_KEY'] ?? '').trim();"],
    ["src/headers.ts", "const { CONTEXTKIT_API_KEY } = process.env;\nconst headers = { Authorization: `Bearer ${CONTEXTKIT_API_KEY}` };"],
    ["tests/mcp-doctor.test.js", "test('mock transport', () => { const apiKey = 'example'; assert.equal(mockAuth(apiKey), true); });"],
    [".env.example", "API_KEY=\nPASSWORD=\nCLIENT_SECRET=replace_me\n"]
  ]) {
    const result = checkFile(path, content);
    assert.equal(result.publishEligible, true, result.findings.join("; "));
  }
});

test("credential findings identify the first matching line and rule without exposing source values", () => {
  const sentinel = "offline-fixture-not-a-secret";
  for (const [path, content, line, rule] of [
    ["src/config.ts", "const apiKey = process.env.DEMO_KEY;\r\nconst password =\r\n'" + sentinel + "';", 3, "credential-assignment"],
    ["tests/mock.js", "const apiKey=process.env.DEMO_KEY;const password='" + sentinel + "';", 1, "credential-assignment"],
    ["src/options.js", "const apiKey = process.env.DEMO_KEY\n  ?? '" + sentinel + "';", 1, "credential-assignment"],
    ["test/mcp-doctor.test.js", "const apiKey = process.env.LOCAL_TEST_KEY?.trim() || '" + sentinel + "';", 1, "credential-assignment"],
    ["examples/verify-connection.js", "const apiKey = (process.env.DEMO_KEY ?? '" + sentinel + "').trim();", 1, "credential-assignment"],
    ["src/options.js", "const apiKey = (process.env.DEMO_KEY || '').trim()\n  || '" + sentinel + "';", 1, "credential-assignment"],
    ["examples/literal.js", "const apiKey = 'process.env.DEMO_KEY';", 1, "credential-assignment"],
    ["tests/mcp-doctor.test.js", "// local fixture\nconst auth = 'Bearer " + sentinel + "';", 2, "bearer-literal"],
    ["examples/verify-connection.js", "// local fixture\nconst auth = 'ck_" + sentinel + "';", 2, "token-literal"],
    ["fixtures/config.json", '{\n  "password": "' + sentinel + '"\n}', 2, "credential-assignment"],
    ["docs/fixture.txt", "\n-----BEGIN PRIVATE KEY-----", 2, "private-key-header"]
  ] as const) {
    for (const encoding of ["utf8", "base64"] as const) {
      const result = checkFile(path, content, encoding);
      assert.equal(result.checks.secretScan, false);
      assert.equal(result.writeEligible, false);
      assert.equal(result.publishEligible, false);
      assert.deepEqual(result.findings, [path + ":" + line + " contains credential-like material (" + rule + ")."]);
      assert.ok(!JSON.stringify(result).includes(sentinel));
    }
  }
});

test("local dotenv files remain forbidden regardless of contents", () => {
  for (const path of [".env", "nested/.env", ".env.local", "config/.env.production"]) {
    const result = checkFile(path, "");
    assert.equal(result.checks.safePaths, false);
    assert.equal(result.writeEligible, false);
    assert.equal(result.publishEligible, false);
  }
});

test("keeps instruction-only bundles private", () => {
  const instructionFiles = files().filter((file) => !file.path.startsWith("src/") && !["package.json", "package-lock.json", "config.schema.json"].includes(file.path) && !file.path.startsWith("tests/") && !file.path.startsWith("examples/"));
  const descriptor = instructionFiles.find((file) => file.path === "skill.json");
  if (descriptor) {
    descriptor.content = JSON.stringify({ schemaVersion: 1, name: skill().name, version: skill().version });
  }
  const bundle = buildSkillBundle({ repository: skill().name, version: skill().version, files: instructionFiles, skill: skill() });

  assert.equal(bundle.validation.writeEligible, true);
  assert.equal(bundle.validation.publishEligible, false);
  assert.ok(bundle.validation.warnings.some((warning) => warning.includes("Instruction-only")));
});

test("accepts a pytest test with a plain Python assert", () => {
  const pytestFiles = files().filter((file) => file.path !== "tests/recovery.test.ts");
  pytestFiles.push({
    path: "tests/test_recovery.py",
    content: [
      "from pathlib import Path",
      "",
      "def test_gateway_fixture_exists():",
      "    fixture = Path(__file__).parent / 'fixtures' / 'gateway-response.json'",
      "    assert fixture.name == 'gateway-response.json'"
    ].join("\n"),
    encoding: "utf8"
  });

  const bundle = buildSkillBundle({
    repository: skill().name,
    version: skill().version,
    files: pytestFiles,
    skill: skill()
  });

  assert.equal(bundle.validation.publishEligible, true);
  assert.ok(!bundle.validation.findings.some((finding) => finding.includes("executable assertions")));
});

test("rejects Python evidence prose that is not an executable test", () => {
  const fakeTestFiles = files().filter((file) => file.path !== "tests/recovery.test.ts");
  fakeTestFiles.push({
    path: "tests/test_recovery.py",
    content: [
      "# pytest passed during the agent conversation",
      "result = 'RWA ORACLE PRICE FEED TEST PASSED'",
      "assertion_summary = 'all checks succeeded'"
    ].join("\n"),
    encoding: "utf8"
  });

  const bundle = buildSkillBundle({
    repository: skill().name,
    version: skill().version,
    files: fakeTestFiles,
    skill: skill()
  });

  assert.equal(bundle.validation.publishEligible, false);
  assert.ok(bundle.validation.findings.some((finding) => finding.includes("executable assertions")));
});
