import { readEnv } from "@/lib/env";
import { log } from "@/lib/logger";
import { BankrLlmOutputError, readBankrJson, type GatewayUsage } from "@/lib/bankr-response";
import type { ContextEndpoint, ConversationMessage } from "@/types/api";
import { buildContextPrompt } from "@/prompts/context";

type JsonObject = Record<string, unknown>;
type GenerationOptions = {
  model?: string;
  fallbackModel?: string;
  maxTokens?: number;
  maxTokensAfterTruncation?: number;
  attempts?: number;
  timeoutMs?: number;
  firstAttemptTimeoutMs?: number;
  accept?: (value: JsonObject) => boolean;
  onUsage?: (usage: GatewayUsage) => void;
};

const defaultMaxTokens = 2_048;
const debugSummaryMaxTokens = 3_072;
const summaryGoalMaxTokens = 128;
const minRetryWindowMs = 4_000;

export class BankrLlmTimeoutError extends Error {
  constructor() {
    super("The model gateway exceeded the inference deadline.");
    this.name = "BankrLlmTimeoutError";
  }
}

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
  constructor(private readonly context?: { env?: Record<string, unknown>; requestId?: string }) {}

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
    endpoint: ContextEndpoint | "skill-compile",
    promptMessages: readonly { role: string; content: string }[],
    options: GenerationOptions = {}
  ): Promise<JsonObject> {
    const env = readEnv(this.context);
    if (!env.bankrLlmKey) {
      throw new Error("BANKR_LLM_KEY is required for ContextKit generation.");
    }

    let lastError: unknown;
    const firstModel = options.model ?? env.bankrLlmModel;
    const started = performance.now();
    const deadline = started + (options.timeoutMs ?? Infinity);
    const shared = options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs);
    const attempts = Math.max(1, Math.min(options.attempts ?? 2, 2));
    // Only preempt a primary if a different model has enough time to finish.
    const primaryBudget = options.firstAttemptTimeoutMs ?? 0;
    const reserveFallback = attempts > 1 && options.fallbackModel && options.fallbackModel !== firstModel &&
      primaryBudget > 0 && options.timeoutMs !== undefined && options.timeoutMs - primaryBudget >= minRetryWindowMs;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (shared?.aborted || performance.now() >= deadline) throw new BankrLlmTimeoutError();
      if (attempt > 1 && deadline - performance.now() < minRetryWindowMs) break;
      const model = attempt === 1 ? firstModel : options.fallbackModel ?? firstModel;
      const split = attempt === 1 && reserveFallback;
      const signal = split && shared ? AbortSignal.any([shared, AbortSignal.timeout(primaryBudget)]) : shared;
      const cutoff = split ? started + primaryBudget : deadline;
      const truncated = lastError instanceof BankrLlmOutputError && lastError.reason === "truncated_model_output";
      const baseCap = options.maxTokens ?? defaultMaxTokens;
      const maxTokens = truncated ? options.maxTokensAfterTruncation ?? baseCap : baseCap;
      try {
        const response = await fetch(`${env.bankrLlmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          signal,
          headers: {
            Authorization: `Bearer ${env.bankrLlmKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: { type: "json_object" },
            // Without a cap, Bankr reserves credit for the model's full output window.
            max_tokens: maxTokens,
            messages: lastError instanceof BankrLlmOutputError ? repairPrompt(promptMessages, truncated) : promptMessages
          })
        });

        if (!response.ok) {
          throw await gatewayError(response);
        }

        const output = await readBankrJson(response, options.onUsage);
        if (signal?.aborted || performance.now() >= cutoff) throw new BankrLlmTimeoutError();
        if (options.accept && !options.accept(output)) throw new BankrLlmOutputError("invalid_output_shape");
        return output;
      } catch (error) {
        const now = performance.now();
        const expired = shared?.aborted || now >= deadline;
        const preempted = split && (signal?.aborted || now >= cutoff);
        if (error instanceof BankrLlmOutputError && error.reason === "model_refused") throw error;
        if (error instanceof BankrLlmGatewayError && isNonRetryable(error.upstreamStatus)) {
          const canSwitchModel = attempt < attempts && options.fallbackModel && options.fallbackModel !== model &&
            [400, 404, 422].includes(error.upstreamStatus);
          if (!canSwitchModel) throw error;
        }
        lastError = expired || preempted ? new BankrLlmTimeoutError() : error;
        log("warn", "Bankr LLM JSON generation attempt failed", {
          endpoint, model, attempt, maxTokens, elapsedMs: Math.round(now - started),
          requestId: /^req_[a-f0-9]{24}$/.test(this.context?.requestId ?? "") ? this.context?.requestId : undefined,
          reason: expired ? "inference_deadline" : preempted ? "primary_model_deadline" :
            error instanceof BankrLlmOutputError ? error.reason : error instanceof BankrLlmGatewayError ? "gateway_error" : "transport_error",
          upstreamStatus: error instanceof BankrLlmGatewayError ? error.upstreamStatus : undefined
        });
        if (expired) throw lastError;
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

function repairPrompt(messages: readonly { role: string; content: string }[], truncated: boolean) {
  return [
    ...messages,
    {
      role: "user",
      content: truncated
        ? "The previous response reached its output limit. Start again from the original input, not from the cut-off JSON. Use the shortest concrete field values allowed by the schema; omit optional prose. Return one complete JSON object. Do not omit required evidence or invent results."
        : "The previous response was malformed. Regenerate one complete JSON object from the original input. Keep it concise, escape quotes and newlines inside strings, and do not invent evidence. No markdown or commentary."
    }
  ];
}
