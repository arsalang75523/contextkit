import { cn } from "@/lib/cn";

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4", className)}>
      <div className="min-w-0 sm:flex-[1_1_16rem]">
        <h1 className="text-balance text-[clamp(2rem,4vw,2.75rem)] font-medium tracking-[-0.03em] text-white [overflow-wrap:anywhere]">{title}</h1>
        {description && (
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-ink [overflow-wrap:anywhere]">{description}</p>
        )}
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:gap-3">{actions}</div>}
    </div>
  );
}
