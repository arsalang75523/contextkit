import { llmOutputIssues } from "./llm-response";

const recognized = new Map<string, [number, string]>([
  ["llm_invalid_response", [502, "The model did not return a usable structured response."]],
  ["llm_timeout", [504, "Inference did not finish before the deadline."]],
  ["llm_not_configured", [503, "Inference is not configured."]],
  ["llm_gateway_unavailable", [503, "The inference provider is unavailable."]],
  ["llm_credits_unavailable", [503, "The model gateway could not authorize inference. Adding ContextKit account credit will not fix this."]],
  ["native_credits_unavailable", [503, "Native account credit execution requires durable storage."]],
  ["native_x402_unavailable", [503, "The native x402 payment route is not available."]],
  ["internal_error", [500, "ContextKit reported an internal server error."]]
]);

// Hosted errors can contain provider messages or customer input. Only relay known protocol fields.
export function mcpUpstreamFailure(requestId: string, response?: Response, payload?: unknown) {
  const raw = payload && typeof payload === "object" && "error" in payload ? payload.error : null;
  const fields = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const httpStatus = response?.status;
  const candidate = typeof fields.code === "string" ? recognized.get(fields.code) : undefined;
  const known = candidate && candidate[0] === httpStatus ? candidate : undefined;
  const code = known ? String(fields.code) : httpStatus ? "request_failed" : "response_unavailable";
  const reason = code === "llm_invalid_response" ? llmOutputIssues.find(r => r === fields.reason)
    : code === "llm_timeout" && fields.reason === "inference_deadline" ? "inference_deadline" : undefined;
  const message = reason === "truncated_model_output" ? "The model stopped at its output limit."
    : known?.[1] ?? "ContextKit did not return a usable response.";
  const upstreamId = fields.requestId;
  const zeroCharge = response && response.headers.get("x-contextkit-paid-via") === "native-credit" &&
    /^0(?:\.0{1,6})?$/.test(response.headers.get("x-contextkit-credit-charged") ?? "");
  return {
    error: message + " Do not automatically resubmit a paid request.",
    code, httpStatus, reason, requestId, automaticRetry: false,
    upstreamRequestId: known && typeof upstreamId === "string" && /^req_[a-f0-9]{24}$/.test(upstreamId) && upstreamId !== requestId ? upstreamId : undefined,
    creditChargedUsd: zeroCharge ? 0 : undefined
  };
}
