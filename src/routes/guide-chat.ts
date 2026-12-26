import { Hono } from "hono";
import { LlmClient } from "@/lib/llm-client";
import { guideChatClientIdentity } from "@/lib/guide-chat-ip";
import { log } from "@/lib/logger";
import {
  GUIDE_CHAT_GLOBAL_RATE_PER_MINUTE,
  GUIDE_CHAT_LIMIT_MESSAGE,
  GUIDE_CHAT_QUESTION_LIMIT,
  GUIDE_CHAT_RATE_PER_MINUTE,
  GUIDE_CHAT_WINDOW_SECONDS,
  guideChatSystemPrompt,
  parseGuideChatMessages
} from "@/lib/guide-chat";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/rate-limit";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

export const guideChatRoutes = new Hono<AppBindings>();

type GuideQuota = { used: number; resetAt: number };

guideChatRoutes.post("/public/guide-chat", async (c) => {
  c.header("Cache-Control", "no-store");
  const identity = guideChatClientIdentity(c.req.raw.headers);
  if (!identity) {
    return c.json({
      error: {
        code: "guide_chat_ip_unavailable",
        message: "The guide could not identify this connection. Please try again later.",
        requestId: c.get("requestId")
      }
    }, 503);
  }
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

  // Use a new namespace so the old shared proxy bucket cannot block visitors.
  const quotaKey = `guide-chat:quota:v2:${identity}`;
  const quota = await kv.withLock(quotaKey, async (store) => {
    const now = Date.now();
    const previous = await store.get<GuideQuota>(quotaKey);
    const current = previous && previous.resetAt > now ? previous
      : { used: 0, resetAt: now + GUIDE_CHAT_WINDOW_SECONDS * 1000 };
    if (current.used >= GUIDE_CHAT_QUESTION_LIMIT) return { allowed: false, ...current };

    const reserved = { ...current, used: current.used + 1 };
    await store.set(quotaKey, reserved, new Date(reserved.resetAt));
    return { allowed: true, ...reserved };
  });
  const resetAt = new Date(quota.resetAt).toISOString();
  if (!quota.allowed) {
    const retryAfterSeconds = Math.max(1, Math.ceil((quota.resetAt - Date.now()) / 1000));
    c.header("Retry-After", String(retryAfterSeconds));
    return c.json({
      error: {
        code: "guide_chat_limit",
        message: `${GUIDE_CHAT_LIMIT_MESSAGE} Try again when your daily allowance resets.`,
        requestId: c.get("requestId"),
        retryAfterSeconds,
        remaining: 0
      },
      remaining: 0,
      limit: GUIDE_CHAT_QUESTION_LIMIT,
      resetAt
    }, 429);
  }

  let reply: string;
  try {
    reply = await new LlmClient({ env: c.env ?? {}, requestId: c.get("requestId") }).generateText([
      { role: "system", content: guideChatSystemPrompt },
      ...messages
    ]);
  } catch (error) {
    await kv.withLock(quotaKey, async (store) => {
      const current = await store.get<GuideQuota>(quotaKey);
      if (current?.resetAt === quota.resetAt && current.used > 0) {
        await store.set(quotaKey, { ...current, used: current.used - 1 }, new Date(current.resetAt));
      }
    }).catch(() => log("warn", "Guide quota release failed", { requestId: c.get("requestId") }));
    throw error;
  }

  return c.json({
    reply,
    remaining: GUIDE_CHAT_QUESTION_LIMIT - quota.used,
    limit: GUIDE_CHAT_QUESTION_LIMIT,
    resetAt,
    chargedCredits: false
  });
});
