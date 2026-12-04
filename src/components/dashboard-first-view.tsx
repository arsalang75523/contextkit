import { ArrowDown, ArrowUp, Layers3 } from "lucide-react";
import type { ReactNode } from "react";

export type DashboardFact = { label: string; value: ReactNode };

function focusPanel(id: string) {
  const panel = document.getElementById(id);
  panel?.focus({ preventScroll: true });
  panel?.scrollIntoView({ block: "start" });
}

export function DashboardFirstView({ heading, title, facts, status, detailLabel = "View full details" }: {
  heading: ReactNode;
  title: string;
  facts?: DashboardFact[];
  status?: string;
  detailLabel?: string;
}) {
  return (
    <div id="dashboard-first-view" className="dashboard-first-view" tabIndex={-1}>
      {heading}
      <section className="ck-surface dashboard-snapshot" aria-labelledby="dashboard-snapshot-title">
        <div className="dashboard-snapshot-heading">
          <span className="ck-console grid h-9 w-9 shrink-0 place-items-center text-amber"><Layers3 className="h-4 w-4" aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="ck-kicker text-mint">At a glance</p>
            <h2 id="dashboard-snapshot-title" className="mt-0.5 text-xl font-bold leading-tight tracking-tight text-white">{title}</h2>
          </div>
        </div>
        {facts?.length ? <dl className="dashboard-snapshot-facts">
          {facts.map(({ label, value }) => (
            <div key={label} className="dashboard-snapshot-fact">
              <dt className="text-xs font-medium text-white/70">{label}</dt>
              <dd className="min-w-0 font-semibold tabular-nums text-white [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl> : null}
        {status ? <p role="status" className="dashboard-snapshot-status text-sm leading-5 text-white/75 [overflow-wrap:anywhere]">{status}</p> : null}
        <div className="dashboard-snapshot-actions">
          <button type="button" className="ck-button ck-button--secondary ck-button--compact" onClick={() => focusPanel("dashboard-details")}>
            {detailLabel} <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  );
}

export function DashboardDetails({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section id="dashboard-details" className="dashboard-details-view min-w-0" aria-label={label} tabIndex={-1}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <p className="ck-kicker text-mint">{label}</p>
        <button type="button" className="ck-button ck-button--quiet ck-button--compact" onClick={() => focusPanel("dashboard-first-view")}>
          Back to summary <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {children}
    </section>
  );
}
