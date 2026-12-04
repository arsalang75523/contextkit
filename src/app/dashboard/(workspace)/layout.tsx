import { DashboardRouter } from "@/components/dashboard-router";

export default function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <><DashboardRouter />{children}</>;
}
