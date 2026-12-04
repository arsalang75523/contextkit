import type { Metadata } from "next";
import { DashboardClient } from "@/components/dashboard-client";

export const metadata: Metadata = { title: "Profile" };

export default function DashboardProfilePage() {
  return <DashboardClient view="profile" />;
}
