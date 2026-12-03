import type { AppBindings } from "@/types/bindings";

export function allowedWebhookUrl(value: string, env: AppBindings["Bindings"] = {}): string | undefined {
  const configured = (env as { CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS?: string }).CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS
    ?? (typeof process !== "undefined" ? process.env.CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS : undefined);
  const hosts = new Set((configured ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean));
  try {
    const url = new URL(value);
    // This is an operator-controlled trust list, not DNS rebinding protection.
    if (url.protocol !== "https:" || url.username || url.password || !hosts.has(url.hostname.toLowerCase())) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
