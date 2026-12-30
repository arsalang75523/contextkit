export function paymentProvider(env: Record<string, unknown> = {}) {
  const configured = String(env.CONTEXTKIT_PAYMENT_PROVIDER ?? process.env.CONTEXTKIT_PAYMENT_PROVIDER ?? "").trim();
  return configured === "native" ? "native" as const : "unconfigured" as const;
}
