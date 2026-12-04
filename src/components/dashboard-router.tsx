"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { DashboardClient } from "@/components/dashboard-client";
import { dashboardSections, type DashboardViewName } from "@/components/dashboard-workspace";

export function DashboardRouter() {
  const segment = useSelectedLayoutSegment();
  const view = segment && Object.hasOwn(dashboardSections, segment) ? segment as DashboardViewName : "overview";
  return <DashboardClient view={view} />;
}
