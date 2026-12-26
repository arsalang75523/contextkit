import { Activity, Coins, Cpu, Hammer, PackageCheck, ShoppingBag, Store } from "lucide-react";
import { earningCategories, type DashboardEarning, type EarningCategory } from "@/lib/dashboard-earning";

const cards = {
  requests: { label: "API requests", description: "All calls; points from other API spend.", icon: Activity },
  core: { label: "Core API", description: "Summarize, compress, handoff, profile, and memory.", icon: Cpu },
  created: { label: "Skills created", description: "Distinct skills, including drafts.", icon: Hammer },
  published: { label: "Skills published", description: "Distinct skills ever published.", icon: PackageCheck },
  bought: { label: "Skill purchases", description: "Confirmed purchases only.", icon: ShoppingBag },
  sold: { label: "Skill sales", description: "Sales don't add spending points.", icon: Store }
} satisfies Record<EarningCategory, { label: string; description: string; icon: typeof Activity }>;

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });

export function DashboardEarningPanel({ report }: { report: DashboardEarning }) {
  return (
    <section aria-labelledby="earning-points" className="space-y-2 sm:space-y-3">
      <div className="grid grid-cols-2 items-center gap-3 rounded-xl border border-mint/25 bg-gradient-to-br from-mint/[0.09] to-carbon px-3 py-2 sm:px-4 sm:py-3">
        <div className="min-w-0">
          <h2 id="earning-points" className="ck-kicker flex items-center gap-2 text-mint">
            <Coins aria-hidden="true" className="h-4 w-4 shrink-0" /> Total points
          </h2>
          <p className="mt-1 break-words font-mono text-2xl font-semibold leading-none tracking-tight text-mint sm:text-3xl">{number.format(report.totalPoints)}</p>
        </div>
        <dl className="min-w-0 border-l border-line pl-3 sm:pl-4">
          <dt className="ck-kicker text-muted-ink">Net spending</dt>
          <dd className="mt-1 break-words font-mono text-xl leading-none text-white sm:text-2xl">{usd.format(report.spentUsd)}</dd>
        </dl>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3">
        {earningCategories.map(key => {
          const { label, description, icon: Icon } = cards[key];
          const { count, points, spentUsd } = report.activity[key];
          const positive = points > 0;
          const share = report.totalPoints > 0 ? Math.min(100, 100 * points / report.totalPoints) : 0;
          const cardTone = positive ? "border-mint/20 bg-mint/[0.045]" : "border-line bg-white/[0.025]";
          const badgeTone = positive ? "text-mint" : "text-muted-ink";
          return (
            <article key={key} className={`min-w-0 rounded-xl border p-2 sm:p-3 ${cardTone}`}>
              <h3 className="ck-kicker flex items-center gap-1 !tracking-normal text-muted-ink sm:gap-1.5 sm:!tracking-widest">
                <Icon aria-hidden="true" className="h-3 w-3 shrink-0 text-mint sm:h-3.5 sm:w-3.5" /> {label}
              </h3>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 sm:mt-1.5">
                <p className="min-w-0 break-words font-mono text-xl leading-none text-white sm:text-2xl">{number.format(count)}</p>
                <span className={`max-w-full break-words rounded-full border border-line px-1.5 py-0.5 font-mono text-[10px] ${badgeTone}`}>{number.format(points)} pts</span>
              </div>
              <p className="mt-0.5 break-words text-[11px] leading-4 text-muted-ink sm:mt-1 sm:text-xs">{key === "sold" ? `${usd.format(report.sellerRevenueUsd)} seller revenue` : `${usd.format(spentUsd)} net spend`}</p>
              <div aria-hidden="true" className="mt-2 hidden h-0.5 overflow-hidden rounded-full bg-white/[0.08] sm:block">
                <div className="h-full rounded-full bg-mint" style={{ width: `${share}%` }} />
              </div>
              <p className="sr-only text-[11px] leading-4 text-muted-ink sm:not-sr-only sm:mt-1.5">{description}</p>
            </article>
          );
        })}
      </div>

      <p className="px-1 text-xs leading-5 text-muted-ink">
        1 point per $0.01 of lifetime spend after refunds. Top-ups do not count. Points are not credits, cash, or a token.
      </p>
    </section>
  );
}
