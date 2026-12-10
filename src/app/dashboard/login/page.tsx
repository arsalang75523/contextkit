import type { Metadata } from "next";
import { AccountAccess } from "@/components/account-access";
import { GoogleWorkspaceConfirmation } from "@/components/google-workspace-confirmation";
import { accountReturnTo, type AccountSearchParams } from "@/lib/account-access";

export const metadata: Metadata = { title: "Sign in" };

export default async function DashboardLoginPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  const params = await searchParams;
  if (params.confirmGoogle === "1") return <GoogleWorkspaceConfirmation />;
  const mode = params.method === "api-key" ? "api-key" : "login";
  return <AccountAccess
    key={mode}
    mode={mode}
    returnTo={accountReturnTo(params.returnTo, "login")}
    authError={typeof params.authError === "string" ? params.authError : undefined}
    verified={params.verified === "1"}
  />;
}
