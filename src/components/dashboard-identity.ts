type DashboardAccount = {
  name?: string;
  email?: string;
  company?: string;
  createdAt?: string;
  emailVerifiedAt?: string;
  authProvider?: string;
  walletAddress?: string;
  canShowMarketplaceEmail?: boolean;
  showMarketplaceEmail?: boolean;
};

export type DashboardSession =
  | { status: "loading" | "signed-out" | "error" }
  | { status: "api-key"; id?: string }
  | { status: "account"; id?: string; account: DashboardAccount; signInOptions?: "google" | "email" | "separate" | "original-linked" | "both" | "both-with-original" };

export type DashboardBrowserKey = { principal: string; key: string };

function field(value: unknown) {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export function parseDashboardSession(payload: { authenticated?: unknown; mode?: unknown; account?: unknown; signInOptions?: unknown }): DashboardSession {
  if (payload.authenticated === false) return { status: "signed-out" };
  if (payload.authenticated !== true) return { status: "error" };
  if (!payload.account || typeof payload.account !== "object") return { status: "error" };
  const account = payload.account as Record<string, unknown>;
  const id = field(account.id);
  if (payload.mode === "api-key") return { status: "api-key", ...(id ? { id } : {}) };
  const options = payload.signInOptions;
  return {
    status: "account",
    ...((options === "email" || options === "google" || options === "separate" || options === "original-linked" || options === "both" || options === "both-with-original") ? { signInOptions: options } : {}),
    ...(id ? { id } : {}),
    account: {
      name: field(account.name),
      email: field(account.email),
      company: field(account.company),
      createdAt: field(account.createdAt),
      emailVerifiedAt: field(account.emailVerifiedAt),
      authProvider: field(account.authProvider),
      walletAddress: field(account.walletAddress),
      ...(account.canShowMarketplaceEmail === true ? { canShowMarketplaceEmail: true } : {}),
      ...(account.showMarketplaceEmail === true ? { showMarketplaceEmail: true } : {})
    }
  };
}

export function dashboardPrincipal(session: DashboardSession) {
  return (session.status === "account" || session.status === "api-key") && session.id
    ? `${session.status}:${session.id}`
    : "";
}

export function matchingBrowserKey(stored: string | null, principal: string) {
  if (!principal || !stored) return "";
  try {
    const entry = JSON.parse(stored) as Partial<DashboardBrowserKey> | null;
    return entry?.principal === principal && typeof entry.key === "string" ? entry.key : "";
  } catch {
    return "";
  }
}

export function formatAccountDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(date)
    : undefined;
}

export function accountIdentity(account: DashboardAccount) {
  const { name, company, walletAddress, createdAt, emailVerifiedAt } = account;
  const provider = account.authProvider?.toLowerCase();
  const isWallet = provider === "wallet" || (!provider && Boolean(walletAddress));
  // Wallet-only accounts have no email; local placeholders are not contact details.
  const email = !isWallet && account.email && !/@[^@]*(?:\.local|\.invalid)$/i.test(account.email)
    ? account.email
    : undefined;
  const displayName = isWallet && walletAddress && name === `Wallet ${walletAddress.slice(0, 8)}` ? undefined : name;
  const shortWallet = walletAddress && walletAddress.length > 16
    ? `${walletAddress.slice(0, 8)}…${walletAddress.slice(-4)}`
    : walletAddress;
  const method = isWallet ? "Wallet" : provider === "google" ? "Google" : provider === "password" || provider === "email" ? "Email and password" : undefined;
  const label = displayName ?? email ?? (isWallet ? "Wallet account" : "ContextKit account");

  return {
    displayName, company, walletAddress, shortWallet, email, isWallet, method, label,
    secondary: email && email !== label ? email : shortWallet ?? company,
    joined: formatAccountDate(createdAt),
    verified: email ? formatAccountDate(emailVerifiedAt) : undefined,
    canShowMarketplaceEmail: account.canShowMarketplaceEmail === true,
    showMarketplaceEmail: account.showMarketplaceEmail === true
  };
}
