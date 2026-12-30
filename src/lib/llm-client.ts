import { computeConfig, LlmConfigurationError, type ComputeProvider } from "@/lib/compute-config";
import { log } from "@/lib/logger";
import { LlmOutputError, readLlmJson, readLlmText } from "@/lib/llm-response";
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
};

const defaultMaxTokens = 2_048;
const debugSummaryMaxTokens = 3_072;
const summaryGoalMaxTokens = 128;
const minRetryWindowMs = 4_000;

export class LlmTimeoutError extends Error {
  constructor() {
    super("The model gateway exceeded the inference deadline.");
    this.name = "LlmTimeoutError";
  }
}

export class LlmGatewayError extends Error {
  constructor(
    readonly upstreamStatus: number,
    readonly upstreamType?: string,
    readonly upstreamCode?: string,
    readonly provider: ComputeProvider = "virtuals"
  ) {
    super(`Model gateway failed with ${upstreamStatus}`);
    this.name = "LlmGatewayError";
  }
}

export class LlmClient {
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

  async generateText(
    promptMessages: readonly { role: string; content: string }[],
    options: { maxTokens?: number; timeoutMs?: number } = {}
  ): Promise<string> {
    const config = computeConfig(this.context?.env);
    if (!config.apiKey || !config.model) {
      throw new LlmConfigurationError(`Configure ${config.keyName} and an available model before using inference.`);
    }

    try {
      const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        signal: AbortSignal.timeout(options.timeoutMs ?? 18_000),
        redirect: "error",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: options.maxTokens ?? 420,
          messages: promptMessages
        })
      });

      if (!response.ok) throw await gatewayError(response, config.provider);
      return await readLlmText(response);
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new LlmTimeoutError();
      }
      throw error;
    }
  }

  async generateJsonFromPrompt(
    endpoint: ContextEndpoint | "skill-compile",
    promptMessages: readonly { role: string; content: string }[],
    options: GenerationOptions = {}
  ): Promise<JsonObject> {
    const config = computeConfig(this.context?.env);
    if (!config.apiKey || !config.model || !config.skillModel) {
      throw new LlmConfigurationError(`Configure ${config.keyName} and an available model before using inference.`);
    }

    let lastError: unknown;
    const firstModel = options.model ?? (endpoint === "skill-compile" ? config.skillModel : config.model);
    const started = performance.now();
    const deadline = started + (options.timeoutMs ?? Infinity);
    const shared = options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs);
    const attempts = Math.max(1, Math.min(options.attempts ?? 2, 2));
    // Only preempt a primary if a different model has enough time to finish.
    const primaryBudget = options.firstAttemptTimeoutMs ?? 0;
    const reserveFallback = attempts > 1 && options.fallbackModel && options.fallbackModel !== firstModel &&
      primaryBudget > 0 && options.timeoutMs !== undefined && options.timeoutMs - primaryBudget >= minRetryWindowMs;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (shared?.aborted || performance.now() >= deadline) throw new LlmTimeoutError();
      if (attempt > 1 && deadline - performance.now() < minRetryWindowMs) break;
      const model = attempt === 1 ? firstModel : options.fallbackModel ?? firstModel;
      const split = attempt === 1 && reserveFallback;
      const signal = split && shared ? AbortSignal.any([shared, AbortSignal.timeout(primaryBudget)]) : shared;
      const cutoff = split ? started + primaryBudget : deadline;
      const truncated = lastError instanceof LlmOutputError && lastError.reason === "truncated_model_output";
      const baseCap = options.maxTokens ?? defaultMaxTokens;
      const maxTokens = truncated ? options.maxTokensAfterTruncation ?? baseCap : baseCap;
      try {
        const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          signal,
          redirect: "error",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model,
            // Prompts and the strict parser enforce JSON across provider model families.
            max_tokens: maxTokens,
            messages: lastError instanceof LlmOutputError ? repairPrompt(promptMessages, truncated) : promptMessages
          })
        });

        if (!response.ok) {
          throw await gatewayError(response, config.provider);
        }

        const output = await readLlmJson(response);
        if (signal?.aborted || performance.now() >= cutoff) throw new LlmTimeoutError();
        if (options.accept && !options.accept(output)) throw new LlmOutputError("invalid_output_shape");
        return output;
      } catch (error) {
        const now = performance.now();
        const expired = shared?.aborted || now >= deadline;
        const preempted = split && (signal?.aborted || now >= cutoff);
        if (error instanceof LlmOutputError && error.reason === "model_refused") throw error;
        if (error instanceof LlmGatewayError && isNonRetryable(error.upstreamStatus)) {
          const canSwitchModel = attempt < attempts && options.fallbackModel && options.fallbackModel !== model &&
            [400, 404, 422].includes(error.upstreamStatus);
          if (!canSwitchModel) throw error;
        }
        lastError = expired || preempted ? new LlmTimeoutError() : error;
        log("warn", "LLM JSON generation attempt failed", {
          provider: config.provider, endpoint, model, attempt, maxTokens, elapsedMs: Math.round(now - started),
          requestId: /^req_[a-f0-9]{24}$/.test(this.context?.requestId ?? "") ? this.context?.requestId : undefined,
          reason: expired ? "inference_deadline" : preempted ? "primary_model_deadline" :
            error instanceof LlmOutputError ? error.reason : error instanceof LlmGatewayError ? "gateway_error" : "transport_error",
          upstreamStatus: error instanceof LlmGatewayError ? error.upstreamStatus : undefined
        });
        if (expired) throw lastError;
      }
    }

    throw lastError instanceof Error ? lastError : new Error("Model gateway returned malformed JSON");
  }
}


async function gatewayError(response: Response, provider: ComputeProvider) {
  const body: unknown = await response.json().catch(() => undefined);
  const error = body && typeof body === "object" && "error" in body ? body.error : undefined;
  const type = error && typeof error === "object" && "type" in error ? error.type : undefined;
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return new LlmGatewayError(response.status, safeGatewayTag(type), safeGatewayTag(code), provider);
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
