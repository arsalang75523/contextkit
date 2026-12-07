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

// Recognize the complete runtime expression, never a prefix of a nonempty fallback.
const envStart = /(?:\(\s*)?process\.env\b/y;
const envMember = /process\.env(?:\.[A-Za-z_]\w*|\[\s*(?:"[A-Za-z_]\w*"|'[A-Za-z_]\w*')\s*\])/.source;
const trimCall = /(?:\s*\??\.trim\s*\(\s*\))?/.source;
const emptyDefault = /(?:\s*(?:\?\?|\|\|)\s*(?:''|""))?/.source;
const envValue = envMember + trimCall + emptyDefault;
const envLookup = new RegExp(`(?:\\(\\s*${envValue}\\s*\\)${trimCall}|${envValue})`, "y");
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
    let offset = start;
    envStart.lastIndex = start;
    if (jsPath.test(path) && envStart.test(text)) {
      if (isEnvLookup(text, start)) continue;
    } else {
      value.lastIndex = start;
      const match = value.exec(text);
      if (!match || placeholder.test(match[2])) continue;
      offset += match[1].length;
    }
    if (first && first.offset <= offset) break;
    first = { offset, rule: "credential-assignment" };
    break;
  }
  if (!first) return undefined;
  const breaks = text.slice(0, first.offset).match(/\r\n|[\n\r\u2028\u2029]/g);
  return { line: 1 + (breaks?.length ?? 0), rule: first.rule };
}
