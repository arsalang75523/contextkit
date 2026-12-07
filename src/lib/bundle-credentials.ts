const literalRules = [
  ["token-literal", /\b(?:sk|bk|ck|re)_[A-Za-z0-9_-]{12,}\b/i],
  ["bearer-literal", /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/i],
  ["private-key-header", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i]
] as const;
type Rule = (typeof literalRules)[number][0] | "credential-assignment";

const name = /\b(?:api[_-]?key|private[_-]?key|client[_-]?secret|password|access[_-]?token)\b["']?/i;
const value = /(["']?)([^\s,"'}]{8,})/y;
const assignments = (gap: string) => new RegExp(name.source + gap + "[:=]" + gap, "gi");
const sourceAssignments = assignments("\\s*");
const dotenvAssignments = assignments("[\\t ]*");
const placeholder = /^(?:replace(?:[_-]?me)?|example|placeholder|changeme|your[_-].*|<[^>]+>|\$\{[^}]+\})$/i;
const jsPath = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

// Accept an unquoted, complete env lookup, not an expression with a literal fallback.
const envLookup = /process\.env(?:\.[A-Za-z_]\w*|\[\s*(?:"[A-Za-z_]\w*"|'[A-Za-z_]\w*')\s*\])/y;
const expressionEnd = /(?:\s*(?:[,;)}\]]|$)|[ \t]*(?:\r\n|[\n\r])[ \t]*(?:const|let|if|return|throw|export|import)\b)/y;

function isEnvLookup(text: string, offset: number) {
  envLookup.lastIndex = offset;
  if (!envLookup.test(text)) return false;
  expressionEnd.lastIndex = envLookup.lastIndex;
  return expressionEnd.test(text);
}

export function firstBundleCredentialFinding(path: string, text: string): { line: number; rule: Rule } | undefined {
  let first: { offset: number; rule: Rule } | undefined;
  for (const [rule, pattern] of literalRules) {
    const match = pattern.exec(text);
    if (match && (!first || match.index < first.offset)) first = { offset: match.index, rule };
  }

  const pattern = /(?:^|\/)\.env\.example$/i.test(path) ? dotenvAssignments : sourceAssignments;
  for (const assignment of text.matchAll(pattern)) {
    const start = assignment.index + assignment[0].length;
    value.lastIndex = start;
    const match = value.exec(text);
    if (!match) continue;
    const [, quote, candidate] = match;
    const offset = start + quote.length;
    if (first && first.offset <= offset) break;
    if (placeholder.test(candidate)) continue;
    if (!quote && jsPath.test(path) && isEnvLookup(text, offset)) continue;
    first = { offset, rule: "credential-assignment" };
    break;
  }
  if (!first) return undefined;
  const breaks = text.slice(0, first.offset).match(/\r\n|[\n\r\u2028\u2029]/g);
  return { line: 1 + (breaks?.length ?? 0), rule: first.rule };
}
