export const bankrOutputIssues = ["invalid_gateway_json", "missing_model_content", "truncated_model_output",
  "invalid_model_json", "invalid_output_shape", "model_refused"] as const;
type OutputIssue = typeof bankrOutputIssues[number];

export class BankrLlmOutputError extends Error {
  constructor(readonly reason: OutputIssue) {
    super("The model gateway did not return a complete structured response.");
    this.name = "BankrLlmOutputError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export type GatewayUsage = { input: number; output: number; costUsd?: number };
export async function readBankrJson(response: Response, onUsage?: (usage: GatewayUsage) => void): Promise<Record<string, unknown>> {
  let envelope: unknown;
  try {
    envelope = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new BankrLlmOutputError("invalid_gateway_json");
    throw error;
  }
  const choice: unknown = isObject(envelope) && Array.isArray(envelope.choices) ? envelope.choices[0] : undefined;
  if (onUsage && isObject(envelope) && isObject(envelope.usage)) {
    const u = envelope.usage, input = u.prompt_tokens, output = u.completion_tokens, cost = u.cost_usd;
    if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0 &&
        typeof output === "number" && Number.isSafeInteger(output) && output >= 0) {
      onUsage({input, output, ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? {costUsd: cost} : {})});
    }
  }
  if (!isObject(choice)) throw new BankrLlmOutputError("missing_model_content");
  const message = isObject(choice.message) ? choice.message : undefined;
  if (choice.finish_reason === "content_filter" || message?.refusal) throw new BankrLlmOutputError("model_refused");
  if (choice.finish_reason === "length") throw new BankrLlmOutputError("truncated_model_output");
  if (typeof message?.content !== "string" || !message.content.trim()) throw new BankrLlmOutputError("missing_model_content");

  const raw = message.content.trim();
  const text = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? raw;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const fixed = withoutTrailingCommas(text);
    if (text === fixed) throw new BankrLlmOutputError("invalid_model_json");
    try {
      value = JSON.parse(fixed);
    } catch {
      throw new BankrLlmOutputError("invalid_model_json");
    }
  }
  if (!isObject(value)) throw new BankrLlmOutputError("invalid_model_json");
  return value;
}

// Remove only separators after a value and before a closing delimiter.
// Never edit an evidence string, invent a missing delimiter, or extract a nested object.
function withoutTrailingCommas(text: string): string {
  let quoted = false;
  let previous = "";
  let from = 0;
  const parts: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (/[ \t\r\n]/.test(ch)) continue;
    if (ch === '"') quoted = true;
    if (ch === "," && previous && !"[{,:".includes(previous)) {
      let next = i + 1;
      while (next < text.length && /[ \t\r\n]/.test(text[next])) next++;
      if (text[next] === "}" || text[next] === "]") {
        parts.push(text.slice(from, i));
        from = i + 1;
      }
    }
    previous = ch;
  }
  return from ? parts.join("") + text.slice(from) : text;
}
