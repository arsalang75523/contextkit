const tapMarker = /^(?:TAP version\b|(?:not )?ok\s+\d+\s+-\s|#\s*(?:tests|pass|fail)\s+\d+\s*$)/i;
const tapHeader = /^TAP version 1[34]$/;
const testCommand = /^(?:(?:node(?:\.exe)?|(?:npx\s+)?tsx)\s+(?:--\S+\s+)*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w.-]+)*)(?:\s|$)/;
const exitStatus = /^(?:(?:process|command) exited with code|exit code)\b/i;
const passingExit = /^(?:(?:process|command) exited with code|exit code)\s*[:=]?\s*0[.]?$/i;
const successfulResult = /(?:\b(?:pass(?:ed)?|ok|verified|matched|succeeded|successful(?:ly)?)\b|\bHTTP\s*\/?\d*(?:\.\d+)?\s+2\d\d\b|^[\u2713\u2714])/i;
const speculativeResult = /\b(?:should|would|will|expected to|planned to|not yet|pending)\b/i;
const unsuccessfulResult = /\b(?:not\s+(?:ok|pass(?:ed)?|verified|matched|successful)|did not pass|skipped|skipping|xfail(?:ed)?|xpass(?:ed)?)\b/i;
const genericResult = /^(?:[-=]+\s*|#\s*)?(?:(?:all\s+)?(?:\d+\s+)?tests?\s+(?:passed|failed|succeeded)|(?:pass(?:ed)?|fail(?:ed)?|success(?:ful)?|ok)(?:\s+\(.*\))?|(?:test\s+suites?|tests?|suites?|pass|fail|cancelled|skipped|todo|duration(?:_ms)?)\s*[:=]?\s*\d+(?:\.\d+)?(?:\s+.*)?|\d+\s+(?:tests?\s+)?(?:passed|passing|failed|skipped|errors?|warnings?)(?:\s*(?:,|in|\()\s*.*)?)[=.! ]*$/i;
const suiteSummary = /^(?:[-=#]+\s*)?(?:all\s+)?(?:\d+\s+)?tests?\s+(?:passed|failed|succeeded)(?:\s|[:.,=!-]|$)|^(?:[-=#]+\s*)?\d+\s+(?:tests?\s+)?(?:passed|passing|failed|skipped|errors?|warnings?)\b/i;
const failedRun = /^(?:not ok\b|Bail out!|FAIL(?:ED)?(?:\s|:|$)|ERROR:)|(?:\s|^)FAILED(?:\s+\[|\s*$)/m;
const failedSummary = /\b(?:[1-9]\d*\s+(?:failed|errors?)|(?:fail|failed|errors?)\s*[:=]?\s*[1-9]\d*)\b/i;

export function readNodeTapEvidence(content: string) {
  const lines = content.split(/\r?\n/).map((line) => line.trimEnd());
  if (!lines.some((line) => tapMarker.test(line.trimStart()))) return undefined;

  // An incomplete TAP transcript must not fall back to loose snippets like "# pass 1".
  const header = lines.findIndex((line) => tapHeader.test(line));
  if (header < 0 || lines.slice(header + 1).some((line) => tapHeader.test(line))) return [];
  const commands = new Set(lines.slice(0, header).map((line) => line.trim()
    .replace(/^(?:command:\s*|\$\s+)/i, "")
    .replace(/^\x60([^\x60]+)\x60$/, "$1"))
    .filter((line) => testCommand.test(line)));
  if (commands.size !== 1) return [];
  const [command] = commands;
  const output = lines.slice(header + 1);
  if (lines.some((line) => exitStatus.test(line.trimStart()) && !passingExit.test(line.trimStart()))
    || output.some((line) => /^\s*(?:not ok\b|Bail out!)/i.test(line))) return [];

  const plan = output.findIndex((line) => /^1\.\.[1-9]\d*$/.test(line));
  if (plan < 0 || output.slice(plan + 1).some((line) => /^(?:1\.\.|ok\b)/.test(line))) return [];
  const points = output.slice(0, plan).filter((line) => /^ok\b/.test(line));
  if (!points.length || points.length !== Number(output[plan].slice(3))) return [];

  const summary = output.slice(plan + 1);
  const tests = summaryCount(summary, "tests");
  if (tests === undefined || tests < points.length || summaryCount(summary, "pass") !== tests
    || summaryCount(summary, "fail") !== 0
    || summary.some((line) => /^# (?:cancelled|skipped|todo) +[1-9]\d*$/.test(line))) return [];

  const testMethod = command.replace(/\s+/g, " ");
  const evidence = [];
  for (const [index, raw] of points.entries()) {
    const point = /^ok\s+([1-9]\d*)\s+-\s+(\S.*)$/.exec(raw);
    if (!point || Number(point[1]) !== index + 1 || /\s+#\s*(?:skip|todo)\b/i.test(point[2])) return [];
    const name = point[2].replace(/\s+/g, " ");
    // Omit volatile timing and numbering so a rerun of the same case is not new evidence.
    const excerpt = testMethod + " | TAP pass: " + name;
    if (excerpt.length <= 360) evidence.push({ excerpt, name: name.slice(0, 120), testMethod, observedOutcome: "TAP test passed: " + name });
  }
  return evidence;
}

type RepairProof = {
  name: string;
  testMethod: string;
  observedOutcome: string;
  evidenceType: "command-output" | "test-log" | "http-response" | "artifact";
  evidenceExcerpt: string;
  caseKey: string;
  resultKey: string;
};

type RepairSelection = { name: string; evidenceExcerpt?: string; evidenceType?: RepairProof["evidenceType"] };

export function readRepairProof(content: string, selection: RepairSelection): { proof: RepairProof } | { finding: string } {
  const lines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const exits = lines.filter(line => exitStatus.test(line));
  if (!exits.length || exits.some(line => !passingExit.test(line))) {
    return { finding: "Include the actual executed command and its successful exit code 0; failed or incomplete runs are not accepted." };
  }

  const tap = readNodeTapEvidence(content);
  if (tap !== undefined) {
    const matches = tap.filter(({ name }) => comparable(name) === comparable(selection.name));
    if (matches.length !== 1) {
      return { finding: "The named test must have one distinct PASS in a complete successful Node TAP report." };
    }
    const { excerpt, ...execution } = matches[0];
    return { proof: { ...execution, evidenceType: "test-log", evidenceExcerpt: excerpt,
      caseKey: comparable(execution.testMethod + " | " + execution.name), resultKey: comparable(excerpt) } };
  }

  if (lines.some(line => failedRun.test(line) || ((genericResult.test(line) || suiteSummary.test(line)) && failedSummary.test(line)))) {
    return { finding: "The tool output contains failed execution results. Fix the tests and rerun them." };
  }
  const commands = new Set(lines.flatMap(line => {
    const match = /^(?:Command:\s*|\$\s+)(\S.+)$/i.exec(line);
    return match ? [match[1].trim().replace(/\s+/g, " ")] : [];
  }));
  if (commands.size !== 1) return { finding: "Include one specific executed command, labeled Command: or prefixed with $." };
  const [command] = commands;
  const requested = selection.evidenceExcerpt?.trim();
  const result = requested && lines.find(line => line === requested);
  if (!result || genericResult.test(result) || suiteSummary.test(result) || exitStatus.test(result) || /^(?:Command:\s*|\$\s+)/i.test(result) ||
      speculativeResult.test(result) || unsuccessfulResult.test(result) || !successfulResult.test(result) ||
      (/\bHTTP\s*\/?\d*(?:\.\d+)?\s+[45]\d\d\b/i.test(result) && !/\b(?:pass(?:ed)?|verified|matched)\b/i.test(result))) {
    return { finding: "Select a verbatim, named successful result line from the tool output; a suite summary or exit code alone is not a test result." };
  }
  const name = comparable(selection.name);
  if (!name || genericResult.test(name) || /^(?:\d+|tests?|scenario|case|result|check)$/i.test(name) ||
      (!comparable(result).includes(name) && !comparable(command).includes(name))) {
    return { finding: "Use the actual executed test name or target found in the selected result or command." };
  }

  const evidenceExcerpt = `${command} | ${result}`;
  const observedOutcome = `Test passed: ${result}`;
  if (evidenceExcerpt.length > 1_200 || observedOutcome.length > 1_200) {
    return { finding: "Use a concise named result from the actual execution output." };
  }
  return { proof: {
    name: selection.name,
    testMethod: `Run ${command}`,
    observedOutcome,
    evidenceType: selection.evidenceType ?? "test-log",
    evidenceExcerpt,
    caseKey: comparable(command + " | " + selection.name),
    resultKey: comparable(command + " | " + result.replace(/\[\s*\d+%\s*\]|\(\s*\d+(?:\.\d+)?\s*(?:ms|s)\s*\)|\b(?:duration(?:_ms)?\s*[:=]\s*|in\s+)\d+(?:\.\d+)?\s*(?:ms|s)\b/gi, ""))
  } };
}

function comparable(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function summaryCount(lines: string[], label: string) {
  const prefix = "# " + label + " ";
  const counts = lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length));
  return counts.length === 1 && /^\d+$/.test(counts[0]) ? Number(counts[0]) : undefined;
}
