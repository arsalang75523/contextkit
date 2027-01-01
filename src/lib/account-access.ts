export type AccountIntent = "login" | "signup";
export type AccessMode = AccountIntent | "api-key";
export type AccountSearchParams = Record<string, string | string[] | undefined>;

const routingOrigin = "https://contextkit.invalid";

export function liveRequestNeedsSignIn(status: number, payload: unknown) {
  if (status !== 401 || !payload || typeof payload !== "object" || !("error" in payload)) return false;
  const { error } = payload;
  return !!error && typeof error === "object" && "code" in error && error.code === "unauthorized";
}

export function accountReturnTo(value: string | string[] | undefined, intent: AccountIntent) {
  if (typeof value !== "string" || value.length > 4096 || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return;
  const target = new URL(value, routingOrigin);
  if (target.origin !== routingOrigin || target.hash) return;
  if ((target.pathname === "/playground" || target.pathname === "/demo") && !target.search) return target.pathname;
  if (target.pathname === "/oauth/authorize" && target.search) return target.pathname + target.search;
  if (intent === "login" && /^\/dashboard(?:\/(?:profile|skills|readiness|keys|usage|webhooks|payments|credits))?$/.test(target.pathname)) {
    return target.pathname + target.search;
  }
}

export function accountDestination(intent: AccountIntent, returnTo?: string) {
  return accountReturnTo(returnTo, intent) ?? (intent === "signup" ? "/dashboard/profile" : "/dashboard");
}

export function accountAccessHref(mode: AccessMode, returnTo?: string) {
  const params = new URLSearchParams();
  if (mode === "api-key") params.set("method", "api-key");
  const destination = accountReturnTo(returnTo, mode === "signup" ? "signup" : "login");
  if (destination) params.set("returnTo", destination);
  return `${mode === "signup" ? "/dashboard/signup" : "/dashboard/login"}${params.size ? `?${params}` : ""}`;
}
