type Data = Record<string, unknown>;
type View = "overview" | "usage" | "skills" | "payments" | "credits" | "keys" | "webhooks" | "readiness";

export const dashboardSummaryLabels = {
  overview: { title: "API activity", detail: "View workspace details" },
  usage: { title: "Request activity", detail: "View request logs" },
  skills: { title: "Seller activity", detail: "Manage listings and payouts" },
  payments: { title: "x402 settlement", detail: "View payment history" },
  credits: { title: "API credit balance", detail: "Manage credits" },
  keys: { title: "Workspace credentials", detail: "Manage API keys" },
  webhooks: { title: "Webhook activity", detail: "Open webhook tools" },
  readiness: { title: "Launch progress", detail: "Review launch gates" }
} satisfies Record<View, { title: string; detail: string }>;

const int = new Intl.NumberFormat("en");
const unavailable = "Not available";

function object(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function rows(value: unknown): Data[] | undefined {
  return Array.isArray(value) ? value.map(object) : undefined;
}

function numeric(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function count(value: unknown): string {
  const number = numeric(value);
  return number === undefined ? unavailable : int.format(number);
}

function usd(value: unknown): string {
  const number = numeric(value);
  return number === undefined ? unavailable : `$${number.toFixed(3)}`;
}

export function dashboardSummaryFacts(view: View, data: Data, webhookView: "deliveries" | "endpoints") {
  const summary = object(data.summary);
  const totals = object(data.totals);
  const keys = rows(data.keys);
  const label = (label: string, value: string) => ({ label, value });
  switch (view) {
    case "overview": return [
      label("Requests", count(data.totalRequests)),
      label("Saved tokens", count(data.savedTokens)),
      label("Tracked x402", usd(data.paymentTotal))
    ];
    case "usage": return [
      label("Endpoints in report", count(rows(data.endpoints)?.length)),
      label("Recent requests", count(rows(data.requests)?.length))
    ];
    case "skills": return [
      label("Published skills", count(totals.published)),
      label("Paid installs", count(totals.installs)),
      label("Recorded revenue", usd(totals.revenueUsd))
    ];
    case "payments": return [
      label("Tracked revenue", usd(summary.paymentTotal)),
      label("Payment events", count(summary.paymentCount ?? rows(data.payments)?.length))
    ];
    case "credits": return [
      label("Available balance", usd(data.balanceUsd)),
      label("Credit events in report", count(rows(data.events)?.length))
    ];
    case "keys": return [
      label("Active keys", count(keys?.filter((key) => !key.revokedAt).length)),
      label("Revoked keys", count(keys?.filter((key) => key.revokedAt).length))
    ];
    case "webhooks": return [
      label(webhookView === "deliveries" ? "Deliveries in report" : "Endpoints in report", count(rows(data[webhookView])?.length))
    ];
    case "readiness": {
      const progress = numeric(summary.progressPercent);
      return [
        label("Gate completion", progress === undefined ? unavailable : `${Math.max(0, Math.min(100, progress))}%`),
        label("Gates passed", count(summary.passed)),
        label("Total gates", count(summary.total ?? rows(data.gates)?.length))
      ];
    }
  }
}
