const tapMarker = /^(?:TAP version\b|(?:not )?ok\s+\d+\s+-\s|#\s*(?:tests|pass|fail)\s+\d+\s*$)/i;
const tapHeader = /^TAP version 1[34]$/;
const testCommand = /^(?:(?:node(?:\.exe)?|(?:npx\s+)?tsx)\s+(?:--\S+\s+)*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w.-]+)*)(?:\s|$)/;
const exitStatus = /^(?:(?:process|command) exited with code|exit code)\b/i;
const passingExit = /^(?:(?:process|command) exited with code|exit code)\s*[:=]?\s*0[.]?$/i;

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

function summaryCount(lines: string[], label: string) {
  const prefix = "# " + label + " ";
  const counts = lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length));
  return counts.length === 1 && /^\d+$/.test(counts[0]) ? Number(counts[0]) : undefined;
}
