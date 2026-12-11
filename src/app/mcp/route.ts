import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createContextKitMcpServer } from "@/lib/mcp-server";
import {
  consumeRateLimit,
  environmentValue,
  positiveInteger,
  rateLimitHeaders,
  tryAcquireConcurrency,
  type RateLimitDecision
} from "@/lib/rate-limit";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV } from "@/storage/app-kv";
import { createId } from "@/utils/id";
import { McpOAuthService, oauthChallenge } from "@/lib/mcp-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowedOrigins = new Set(["https://contextkit.pro", "https://www.contextkit.pro", "http://localhost:3000"]);
const allowedHostNames = new Set(["contextkit.pro", "www.contextkit.pro", "localhost", "127.0.0.1"]);
const maxRequestsPerMinute = 30;

export async function OPTIONS(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.has(origin)) return jsonError("origin_not_allowed", "Origin is not allowed.", 403, request);
  return withSecurityHeaders(new Response(null, { status: 204 }), request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}

async function handleMcpRequest(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.has(origin)) return jsonError("origin_not_allowed", "Origin is not allowed.", 403, request);

  if (!isTrustedHost(request)) return jsonError("host_not_allowed", "Host is not allowed.", 421, request);

  const credential = readBearerToken(request);
  if (!credential) return unauthorized(request, "Authorization: Bearer <CONTEXTKIT_API_KEY> or OAuth access token is required.");

  const resolved = await resolveApiKey(credential);
  if (!resolved) return unauthorized(request, "OAuth access token or API key is invalid, expired, or revoked.");
  const { apiKey, record } = resolved;
  if (!record.scopes.includes("context:write")) {
    return jsonError("insufficient_scope", "API key requires context:write.", 403, request);
  }

  const rateDecision = await consumeRateLimit(new AppKV(), {
    scope: "mcp",
    identity: record.id,
    identityLimit: positiveInteger(environmentValue("CONTEXTKIT_MCP_RATE_LIMIT_PER_MINUTE"), maxRequestsPerMinute),
    globalLimit: positiveInteger(environmentValue("CONTEXTKIT_MCP_GLOBAL_RATE_LIMIT_PER_MINUTE"), 120),
    windowSeconds: 60
  });
  if (!rateDecision.allowed) {
    return withRateLimitHeaders(
      jsonError("mcp_rate_limited", "MCP request limit exceeded. Retry after the current window.", 429, request),
      rateDecision
    );
  }

  const releaseConcurrency = tryAcquireConcurrency(
    `mcp:${record.id}`,
    positiveInteger(environmentValue("CONTEXTKIT_MAX_CONCURRENT_REQUESTS"), 12),
    positiveInteger(environmentValue("CONTEXTKIT_MAX_CONCURRENT_REQUESTS_PER_CLIENT"), 3)
  );
  if (!releaseConcurrency) {
    return withRateLimitHeaders(
      jsonError("mcp_concurrency_limited", "Too many MCP requests are already running. Retry shortly.", 429, request),
      rateDecision
    );
  }

  const transportRequestId = createId("req");
  try {
    const host = request.headers.get("host");
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      // The host was checked above in production. Passing the exact header also
      // keeps local MCP clients working on arbitrary development ports.
      allowedHosts: host ? [host] : undefined,
      allowedOrigins: Array.from(allowedOrigins),
      enableDnsRebindingProtection: true
    });
    const server = createContextKitMcpServer({
      apiKey,
      clientIp: trustedClientIp(request),
      transportRequestId
    });
    await server.connect(transport);
    const response=await transport.handleRequest(request);
    if(process.env.CONTEXTKIT_BUILDER_WORKER_ENABLED==="true" && record.ownerId && request.method==="POST" && response.ok) {
      try{const {markBuilderConnection}=await import("@/services/builder-connection");await markBuilderConnection(record.ownerId);}
      catch{/* Optional entry checks must not interrupt MCP. */}
    }
    return withRateLimitHeaders(withSecurityHeaders(response, request, transportRequestId), rateDecision);
  } catch {
    return withRateLimitHeaders(
      jsonError("mcp_request_failed", "ContextKit MCP could not process this request.", 500, request, transportRequestId),
      rateDecision
    );
  } finally {
    releaseConcurrency();
  }
}

async function resolveApiKey(credential: string) {
  const apiKeys = new ApiKeyService();
  const directRecord = await apiKeys.authenticate(credential);
  if (directRecord) return { apiKey: credential, record: directRecord };

  const oauthAccess = await new McpOAuthService().resolveAccessToken(credential);
  if (!oauthAccess) return null;
  const oauthRecord = await apiKeys.authenticate(oauthAccess.apiKey);
  if (!oauthRecord) return null;
  return { apiKey: oauthAccess.apiKey, record: oauthRecord };
}

function unauthorized(request: Request, message: string) {
  const response = jsonError("unauthorized", message, 401, request);
  const headers = new Headers(response.headers);
  headers.set("WWW-Authenticate", oauthChallenge(request));
  return new Response(response.body, { status: response.status, headers });
}

function readBearerToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const [scheme, token] = authorization.trim().split(/\s+/, 2);
  return scheme === "Bearer" && token ? token : null;
}

function trustedClientIp(request: Request) {
  // Cloudflare sets this header at the edge; do not accept arbitrary X-Forwarded-For values here.
  return request.headers.get("cf-connecting-ip") ?? undefined;
}

function isTrustedHost(request: Request) {
  if (process.env.NODE_ENV !== "production") return true;
  const host = request.headers.get("host")?.toLowerCase().split(":")[0];
  return Boolean(host && allowedHostNames.has(host));
}

function jsonError(code: string, message: string, status: number, request: Request, requestId = createId("req")) {
  return withSecurityHeaders(
    Response.json({ error: { code, message, requestId } }, { status }),
    request,
    requestId
  );
}

function withSecurityHeaders(response: Response, request: Request, requestId?: string) {
  const headers = new Headers(response.headers);
  const origin = request.headers.get("origin");

  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "false");
    headers.append("Vary", "Origin");
  }

  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID"
  );
  headers.set(
    "Access-Control-Expose-Headers",
    "MCP-Protocol-Version, MCP-Session-Id, X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After"
  );
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Request-Id", requestId ?? headers.get("X-Request-Id") ?? createId("req"));

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function withRateLimitHeaders(response: Response, decision: RateLimitDecision) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(rateLimitHeaders(decision))) {
    headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
