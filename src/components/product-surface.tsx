import { Activity, Radio } from "lucide-react";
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
      <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-7">
        <p className="ck-kicker flex items-center gap-2 text-mint"><Activity aria-hidden="true" className="h-3.5 w-3.5" /> {label}</p>
        <p className="ck-kicker flex items-center gap-1.5 text-amber"><Radio aria-hidden="true" className="h-3.5 w-3.5" /> {channel}</p>
      </div>
      <div className="ck-masthead-content grid min-w-0 gap-5 p-4 sm:gap-8 sm:px-7 sm:py-9 lg:grid-cols-[minmax(0,1.35fr)_minmax(19rem,0.65fr)] lg:items-end lg:gap-12 lg:px-10 lg:py-12">
        <div className="min-w-0 max-w-4xl">
          <h1 className="max-w-[16ch] text-balance text-[clamp(2.3rem,6.4vw,5.4rem)] font-semibold leading-[0.90] tracking-[-0.061em] text-white">{title}</h1>
          <p className="mt-4 max-w-xl text-[15px] leading-[1.6] text-white/75 sm:text-[17px]">{description}</p>
          {actions ? <div className={compact ? "ck-masthead-links" : "mt-5 flex flex-wrap items-center gap-2.5 sm:mt-6"}>{actions}</div> : null}
        </div>
        <div className="ck-console relative min-w-0 overflow-hidden" aria-label="Quick facts">
          <div className="ck-kicker ck-code-toolbar hidden items-center justify-between px-3.5 py-2.5 text-muted-ink sm:flex"><span>Quick facts</span><span aria-hidden="true" className="text-amber">01—03</span></div>
          <dl className="grid grid-cols-3 divide-x divide-line sm:block sm:divide-x-0 sm:divide-y">
            {telemetry.map(({ label: entry, value }, index) => (
              <div key={entry} className="flex min-w-0 flex-col justify-center gap-1 px-2.5 py-2.5 text-xs sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3 sm:px-3.5 sm:text-sm">
                <dt className="flex min-w-0 items-center gap-2.5 text-muted-ink"><span aria-hidden="true" className="hidden font-mono text-[10px] text-mint sm:inline">0{index + 1}</span>{entry}</dt>
                <dd className="font-medium text-white [overflow-wrap:anywhere] sm:max-w-[10rem] sm:text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

export function ProductPanelHeading({ label, title, icon, action }: { label: string; title: string; icon: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4 sm:pb-5">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span aria-hidden="true" className="ck-console grid h-11 w-11 shrink-0 place-items-center text-mint">{icon}</span>
        <div className="min-w-0">
          <p className="ck-kicker text-amber">{label}</p>
          <h2 className="mt-1 text-[1.55rem] font-semibold leading-none tracking-tight text-white sm:text-[1.8rem]">{title}</h2>
        </div>
      </div>
      {action}
    </div>
  );
}
