import type { ReactNode } from "react";

export const productPanel = "ck-surface min-w-0 p-4 sm:p-6";
export const productLink = "ck-button ck-button--secondary";

export function ProductHero({ label, title, description, channel, telemetry, actions, accent = "mint", compact = false }: {
  label: string;
  title: ReactNode;
  description: ReactNode;
  channel: string;
  telemetry: { label: string; value: ReactNode }[];
  actions?: ReactNode;
  accent?: "mint" | "aqua";
  compact?: boolean;
}) {
  return (
    <section data-accent={accent} className={`ck-masthead isolate overflow-hidden${compact ? " ck-masthead--compact" : ""}`}>
      <div className="relative flex flex-wrap items-center justify-between gap-2 px-1 py-2 sm:px-0">
        <p className="ck-kicker text-white/40">{label}</p>
        <p className="ck-kicker text-white/40">{channel}</p>
      </div>
      <div className="ck-masthead-content grid min-w-0 gap-5 px-0 py-6 sm:gap-8 sm:py-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(19rem,0.65fr)] lg:items-end lg:gap-16 lg:py-14">
        <div className="min-w-0 max-w-4xl">
          <h1 className="max-w-[16ch] text-balance text-[clamp(2.3rem,5.4vw,4.4rem)] font-medium leading-[1.02] tracking-[-0.04em] text-white">{title}</h1>
          <p className="mt-4 max-w-xl text-[15px] leading-[1.6] text-white/55 sm:text-[17px]">{description}</p>
          {actions ? <div className={compact ? "ck-masthead-links" : "mt-5 flex flex-wrap items-center gap-2.5 sm:mt-6"}>{actions}</div> : null}
        </div>
        <dl className="min-w-0" aria-label="Quick facts">
          {telemetry.map(({ label: entry, value }, index) => (
            <div key={entry} className="flex min-w-0 items-baseline justify-between gap-3 border-t border-white/10 py-3 text-sm">
              <dt className="flex min-w-0 items-center gap-2.5 text-white/45"><span aria-hidden="true" className="font-mono text-[10px] text-white/35">0{index + 1}</span>{entry}</dt>
              <dd className="font-medium text-white [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export function ProductPanelHeading({ label, title, icon, action }: { label: string; title: string; icon: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4 sm:pb-5">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span aria-hidden="true" className="ck-panel-symbol grid h-11 w-11 shrink-0 place-items-center">{icon}</span>
        <div className="min-w-0">
          <p className="ck-kicker text-amber">{label}</p>
          <h2 className="mt-1 text-[1.55rem] font-semibold leading-none tracking-tight text-white sm:text-[1.8rem]">{title}</h2>
        </div>
      </div>
      {action}
    </div>
  );
}
