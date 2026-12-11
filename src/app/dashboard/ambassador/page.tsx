import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { AccountService } from "@/services/account-service";
import { isAmbassadorOperator } from "@/lib/ambassador-role";
import { AmbassadorConsole } from "@/components/ambassador-console";
export const dynamic = "force-dynamic";
export const metadata = { title: "Ambassador operations", robots: { index: false, follow: false } };
export default async function Ambassador() {
  const session = await new AccountService().getSession((await cookies()).get("ck_session")?.value);
  if (!isAmbassadorOperator(session?.accountId)) notFound();
  return <AmbassadorConsole />;
}
