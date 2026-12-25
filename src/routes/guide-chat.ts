import { Hono } from "hono";
import { LlmClient } from "@/lib/llm-client";
import {
  GUIDE_CHAT_GLOBAL_RATE_PER_MINUTE,
  GUIDE_CHAT_QUESTION_LIMIT,
  GUIDE_CHAT_RATE_PER_MINUTE,
  GUIDE_CHAT_WINDOW_SECONDS,
  guideChatSystemPrompt,
  parseGuideChatMessages
} from "@/lib/guide-chat";
import { consumeRateLimit, rateLimitHeaders, requestClientIdentity } from "@/lib/rate-limit";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

export const guideChatRoutes = new Hono<AppBindings>();

guideChatRoutes.post("/public/guide-chat", async (c) => {
  const identity = requestClientIdentity(c.req.raw.headers);
  const kv = new AppKV((c.env ?? {}).CONTEXTKIT_KV);
  const burst = await consumeRateLimit(kv, {
    scope: "guide-chat",
    identity,
    identityLimit: GUIDE_CHAT_RATE_PER_MINUTE,
    globalLimit: GUIDE_CHAT_GLOBAL_RATE_PER_MINUTE,
    windowSeconds: 60
  });
  for (const [name, value] of Object.entries(rateLimitHeaders(burst))) c.header(name, value);
  if (!burst.allowed) {
    return c.json({
      error: {
        code: burst.scope === "global" ? "server_rate_limited" : "rate_limited",
        message: "Too many guide questions. Retry shortly.",
        requestId: c.get("requestId"),
        retryAfterSeconds: burst.retryAfterSeconds
      }
    }, 429);
  }

  let messages;
  try {
    messages = parseGuideChatMessages(await c.req.json());
  } catch {
    return c.json({
      error: { code: "validation_failed", message: "Send a short ContextKit question.", requestId: c.get("requestId") }
    }, 400);
  }

  const quotaKey = `guide-chat:quota:${identity}`;
  const used = Number(await kv.get<number>(quotaKey) ?? 0);
  if (used >= GUIDE_CHAT_QUESTION_LIMIT) {
    c.header("Retry-After", String(GUIDE_CHAT_WINDOW_SECONDS));
    return c.json({
      error: {
        code: "guide_chat_limit",
        message: `This visitor can ask ${GUIDE_CHAT_QUESTION_LIMIT} free ContextKit questions per day.`,
        requestId: c.get("requestId"),
        remaining: 0
      }
    }, 429);
  }

  const reply = await new LlmClient({ env: c.env ?? {}, requestId: c.get("requestId") }).generateText([
    { role: "system", content: guideChatSystemPrompt },
    ...messages
  ]);
  const nextUsed = await kv.increment(quotaKey, GUIDE_CHAT_WINDOW_SECONDS);

  c.header("Cache-Control", "no-store");
  return c.json({
    reply,
    remaining: Math.max(0, GUIDE_CHAT_QUESTION_LIMIT - nextUsed),
    limit: GUIDE_CHAT_QUESTION_LIMIT,
    chargedCredits: false
  });
});
