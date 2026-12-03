import { readEnv } from "@/lib/env";
import { log } from "@/lib/logger";
import { AppFiles } from "@/storage/files";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";
import type { WebhookEvent } from "@/types/api";
import { signWebhook } from "@/webhooks/signature";
import { allowedWebhookUrl } from "@/webhooks/destination";

type Registration = { id: string; apiKeyId: string; url: string; events: string[]; secret: string };
type Attempt = { attempt: number; status?: number; error?: string; at: string };
export const MAX_WEBHOOK_DESTINATIONS = 10;
const DELIVERY_BUDGET_MS = 5_000;

type DispatchOptions = {
  url?: string;
  event: WebhookEvent;
  context: { env?: AppBindings["Bindings"] };
};

export async function dispatchWebhook({ url, event: inputEvent, context }: DispatchOptions) {
  const env = context.env ?? {};
  const kv = new AppKV(env.CONTEXTKIT_KV);
  const request = await kv.get<{ apiKeyId?: string }>(`request:${inputEvent.requestId}`);
  const event = { ...inputEvent, apiKeyId: inputEvent.apiKeyId ?? request?.apiKeyId };
  const files = new AppFiles(env.CONTEXTKIT_FILES, env.CONTEXTKIT_KV);
  const auditPath = `webhooks/${event.createdAt.slice(0, 10)}/${event.id}.json`;
  const index = event.apiKeyId ? await kv.getMany<{ id: string }>("webhook-index:") : [];
  const registrations = (await Promise.all(index.map(({ id }) => kv.get<Registration>(`webhook:${id}`))))
    .filter((registration): registration is Registration => Boolean(registration && registration.apiKeyId === event.apiKeyId));
  const destinations: { url: string; secret: string; registrationId?: string }[] = registrations
    .filter((registration) => registration.events?.includes(event.type))
    .map((registration) => ({ url: registration.url, secret: registration.secret, registrationId: registration.id }));
  // An explicit URL matching a registration must not bypass its subscription or secret.
  if (url && !registrations.some((registration) => sameUrl(registration.url, url))) {
    destinations.push({ url, secret: readEnv({ env }).webhookSecret });
  }

  await files.writeJson(auditPath, {
    event,
    delivery: destinations.length ? "queued" : "no_endpoint",
    attempts: []
  });
  await files.writeJson(`webhooks/replay/${event.id}.json`, event);

  await kv.set(`webhook-event:${event.id}`, event);
  if (!destinations.length) return;

  const payload = JSON.stringify(event);
  const deliveries = [];
  const deadline = Date.now() + DELIVERY_BUDGET_MS;
  const selected = destinations.slice(0, MAX_WEBHOOK_DESTINATIONS);
  const omittedDestinations = destinations.length - selected.length;

  for (const destination of selected) {
    const attempts: Attempt[] = [];
    const safeUrl = allowedWebhookUrl(destination.url, env);
    if (!safeUrl || !destination.secret) {
      attempts.push({ attempt: 0, error: safeUrl ? "missing_signing_secret" : "webhook_url_not_allowed", at: new Date().toISOString() });
    } else {
      const signature = await signWebhook(payload, destination.secret);

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          attempts.push({ attempt, error: "webhook_delivery_budget_exhausted", at: new Date().toISOString() });
          break;
        }
        try {
          const response = await fetch(safeUrl, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(remaining),
            headers: {
              "Content-Type": "application/json",
              "ContextKit-Signature": signature,
              "ContextKit-Event": event.type,
              "ContextKit-Request-Id": event.requestId
            },
            body: payload
          });

          attempts.push({ attempt, status: response.status, at: new Date().toISOString() });
          await response.body?.cancel();
          if (response.ok) {
            await kv.increment("analytics:webhook-deliveries");
            break;
          }
        } catch (error) {
          attempts.push({ attempt, error: String(error), at: new Date().toISOString() });
          log("warn", "Webhook delivery failed", { eventId: event.id, attempt, error: String(error) });
        }
      }
    }

    const succeeded = attempts.some((attempt) => Number(attempt.status) >= 200 && Number(attempt.status) < 300);
    if (!succeeded) {
      await kv.increment("analytics:webhook-failures");
    }

    deliveries.push({ registrationId: destination.registrationId, url: destination.url, attempts, succeeded });
  }
  const attempts = deliveries.flatMap((delivery) => delivery.attempts);
  await kv.set(`webhook-delivery:${event.id}`, {
    event, apiKeyId: event.apiKeyId, attempts, deliveries,
    omittedDestinations,
    succeeded: omittedDestinations === 0 && deliveries.every((delivery) => delivery.succeeded),
    url: url ?? destinations[0]?.url, updatedAt: new Date().toISOString()
  });
  await kv.set(`webhook-delivery-index:${event.id}`, { id: event.id });
  await files.writeJson(auditPath, { event, delivery: "attempted", attempts, deliveries, omittedDestinations });
}

function sameUrl(left: string, right: string) {
  try { return new URL(left).href === new URL(right).href; } catch { return left === right; }
}
