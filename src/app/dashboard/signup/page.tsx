import type { Metadata } from "next";
import { AccountAccess } from "@/components/account-access";
import { accountReturnTo, type AccountSearchParams } from "@/lib/account-access";

export const metadata: Metadata = { title: "Create an account" };

export default async function DashboardSignupPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  const params = await searchParams;
  return <AccountAccess
    mode="signup"
    returnTo={accountReturnTo(params.returnTo, "signup")}
    authError={typeof params.authError === "string" ? params.authError : undefined}
  />;
}
