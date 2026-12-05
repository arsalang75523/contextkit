import { readEnv } from "@/lib/env";
import { log } from "@/lib/logger";
import type { ContextEndpoint, ConversationMessage } from "@/types/api";
import { buildContextPrompt } from "@/prompts/context";

type JsonObject = Record<string, unknown>;
type GenerationOptions = {
  model?: string;
  maxTokens?: number;
  attempts?: number;
};

const defaultMaxTokens = 2_048;
const debugSummaryMaxTokens = 3_072;
const summaryGoalMaxTokens = 128;

export class BankrLlmGatewayError extends Error {
  constructor(
    readonly upstreamStatus: number,
    readonly upstreamType?: string,
    readonly upstreamCode?: string
  ) {
    super(`Bankr LLM Gateway failed with ${upstreamStatus}`);
    this.name = "BankrLlmGatewayError";
  }
}

export class BankrLlmClient {
  constructor(private readonly context?: { env?: Record<string, unknown> }) {}

  async generateJson(endpoint: ContextEndpoint, messages: ConversationMessage[], mode?: string): Promise<JsonObject> {
    return this.generateJsonFromPrompt(endpoint, buildContextPrompt(endpoint, messages, mode), {
      maxTokens: endpoint === "summarize" && mode === "debug" ? debugSummaryMaxTokens : defaultMaxTokens
    });
  }

  async generateSummaryGoal(messages: ConversationMessage[], attempt = 1): Promise<JsonObject> {
    const retryInstruction = attempt > 1
      ? " Your previous goal was invalid. Return one concrete durable outcome now; unknown and placeholder values are forbidden."
      : "";
    return this.generateJsonFromPrompt("summarize", [
      {
        role: "system",
        content: `Extract the single durable goal from this conversation for an autonomous-agent continuation state. Return only valid JSON: {"goal":"string"}. The goal must be grounded in the conversation and preserve concrete targets, limits, and scope. Do not return unknown, a status, a blocker, or a next action. If no sentence explicitly says goal/objective/aim/target, infer only the directly requested outcome from the source.${retryInstruction}`
      },
      {
        role: "user",
        content: JSON.stringify({ conversation: messages })
      }
    ], { maxTokens: summaryGoalMaxTokens });
  }

  async generateJsonFromPrompt(
    endpoint: ContextEndpoint,
    promptMessages: readonly { role: string; content: string }[],
    options: GenerationOptions = {}
  ): Promise<JsonObject> {
    const env = readEnv(this.context);
    if (!env.bankrLlmKey) {
      throw new Error("BANKR_LLM_KEY is required for ContextKit generation.");
    }

    let lastError: unknown;

    const attempts = Math.max(1, Math.min(options.attempts ?? 2, 2));
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetch(`${env.bankrLlmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.bankrLlmKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: options.model ?? env.bankrLlmModel,
            temperature: 0,
            response_format: { type: "json_object" },
            // Without a cap, Bankr reserves credit for the model's full output window.
            max_tokens: options.maxTokens ?? defaultMaxTokens,
            messages: attempt === 1 ? promptMessages : repairPrompt(promptMessages)
          })
        });

        if (!response.ok) {
          throw await gatewayError(response);
        }

        const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
        const content = payload.choices?.[0]?.message?.content ?? "{}";
        return parseJsonObject(content);
      } catch (error) {
        if (error instanceof BankrLlmGatewayError && isNonRetryable(error.upstreamStatus)) {
          throw error;
        }
        lastError = error;
        log("warn", "Bankr LLM JSON generation attempt failed", { endpoint, attempt, error: String(error) });
      }
    }

    throw lastError instanceof Error ? lastError : new Error("Bankr LLM Gateway returned malformed JSON");
  }
}

async function gatewayError(response: Response) {
  const body: unknown = await response.json().catch(() => undefined);
  const error = body && typeof body === "object" && "error" in body ? body.error : undefined;
  const type = error && typeof error === "object" && "type" in error ? error.type : undefined;
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return new BankrLlmGatewayError(response.status, safeGatewayTag(type), safeGatewayTag(code));
}

function safeGatewayTag(value: unknown) {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : undefined;
}

function isNonRetryable(status: number) {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function repairPrompt(messages: readonly { role: string; content: string }[]) {
  return [
    ...messages,
    {
      role: "user",
      content: "The previous response was malformed. Return only parseable JSON matching the schema, without markdown."
    }
  ];
}

function parseJsonObject(content: string): JsonObject {
  const normalized = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    return JSON.parse(normalized) as JsonObject;
  } catch {
    const start = normalized.indexOf("{");
    const end = normalized.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(normalized.slice(start, end + 1)) as JsonObject;
    }
    throw new SyntaxError("Bankr LLM Gateway returned content without a parseable JSON object.");
  }
}
