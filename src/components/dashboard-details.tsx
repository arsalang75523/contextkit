import type { ReactNode } from "react";

export function DashboardDetails({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section id="dashboard-details" className="min-w-0" aria-labelledby="dashboard-details-label">
      <p id="dashboard-details-label" className="ck-kicker ck-index-mark mb-3 border-b border-line px-1 pb-2">{label}</p>
      {children}
    </section>
  );
}
