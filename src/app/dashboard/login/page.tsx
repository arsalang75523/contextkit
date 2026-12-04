import type { Metadata } from "next";
import { AccountAccess } from "@/components/account-access";
import { accountReturnTo, type AccountSearchParams } from "@/lib/account-access";

export const metadata: Metadata = { title: "Sign in" };

export default async function DashboardLoginPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  const params = await searchParams;
  const mode = params.method === "api-key" ? "api-key" : "login";
  return <AccountAccess
    key={mode}
    mode={mode}
    returnTo={accountReturnTo(params.returnTo, "login")}
    authError={typeof params.authError === "string" ? params.authError : undefined}
    verified={params.verified === "1"}
  />;
}
