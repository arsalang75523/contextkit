export const llmOutputIssues = ["invalid_gateway_json", "missing_model_content", "truncated_model_output",
  "invalid_model_json", "invalid_output_shape", "model_refused"] as const;
type OutputIssue = typeof llmOutputIssues[number];

export class LlmOutputError extends Error {
  constructor(readonly reason: OutputIssue) {
    super("The model gateway did not return a complete structured response.");
    this.name = "LlmOutputError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readLlmChoice(response: Response) {
  let envelope: unknown;
  try {
    envelope = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new LlmOutputError("invalid_gateway_json");
    throw error;
  }
  const choice: unknown = isObject(envelope) && Array.isArray(envelope.choices) ? envelope.choices[0] : undefined;
  if (!isObject(choice)) throw new LlmOutputError("missing_model_content");
  const message = isObject(choice.message) ? choice.message : undefined;
  if (choice.finish_reason === "content_filter" || message?.refusal) throw new LlmOutputError("model_refused");
  if (typeof message?.content !== "string" || !message.content.trim()) throw new LlmOutputError("missing_model_content");
  return { choice, content: message.content.trim() };
}

export async function readLlmText(response: Response): Promise<string> {
  const { content } = await readLlmChoice(response);
  return content;
}

export async function readLlmJson(response: Response): Promise<Record<string, unknown>> {
  const { choice, content: raw } = await readLlmChoice(response);
  if (choice.finish_reason === "length") throw new LlmOutputError("truncated_model_output");

  const text = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? raw;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const fixed = withoutTrailingCommas(text);
    if (text === fixed) throw new LlmOutputError("invalid_model_json");
    try {
      value = JSON.parse(fixed);
    } catch {
      throw new LlmOutputError("invalid_model_json");
    }
  }
  if (!isObject(value)) throw new LlmOutputError("invalid_model_json");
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
