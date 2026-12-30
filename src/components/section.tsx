import type { ReactNode } from "react";

export function Section({ eyebrow, title, children }: { eyebrow?: string; title: string; children: ReactNode; indexed?: boolean }) {
  const [lead, ...rest] = title.split(/(?<=\.)\s+/);
  const hasLead = rest.length > 0;
  return (
    <section className="ck-section px-[5vw]">
      <div className="mx-auto max-w-[1360px]">
        {eyebrow ? <p className="ck-kicker mb-3 text-muted-ink">{eyebrow}</p> : null}
        <h2 className="ck-display max-w-3xl text-balance text-[clamp(1.75rem,3.2vw,2.75rem)] font-medium leading-[1.05] tracking-[-0.03em] text-white">
          {hasLead ? <><span className="text-muted-ink">{lead} </span>{rest.join(" ")}</> : title}
        </h2>
        <div className="mt-8 min-w-0 sm:mt-10">{children}</div>
      </div>
    </section>
  );
}
