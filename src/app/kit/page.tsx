import type { Metadata } from "next";
import { Activity, ArrowRight, Layers, LockKeyhole } from "lucide-react";
import { publishedKitReport } from "@/content/kit-report";
import { formatKitUsd, kitAllocationCents, kitAllocationPercent, kitFundingTotals } from "@/lib/kit-policy";
import { websiteCard } from "@/lib/social-card";
import styles from "./kit.module.css";

const title = "$KIT Token Policy";
const description = "The planned $KIT buyback and burn policy allocates 50% of trading fees received by ContextKit and 50% of platform revenue.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/kit" },
  openGraph: { ...websiteCard, title, description, url: "/kit" }
};

const sourceCopy = [
  { name: "$KIT trading fees", detail: "Fees ContextKit receives from $KIT trades.", icon: Activity, key: "tradingFees" },
  { name: "Platform revenue", detail: "Revenue ContextKit earns from its platform.", icon: Layers, key: "platformRevenue" }
] as const;

const reportDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export default function KitPage() {
  const report = publishedKitReport;
  const funding = kitFundingTotals(report);
  const metrics = [
    { label: "Total allocated", value: formatKitUsd(funding.total) },
    { label: "Spent on buybacks", value: formatKitUsd(report?.buybackSpentCents ?? null) },
    { label: "Tokens burned", value: report?.burnedKit == null ? null : report.burnedKit + " $KIT" }
  ];

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroContent}>
          <p className="ck-kicker ck-index-mark">ContextKit / Token policy</p>
          <h1>$KIT</h1>
          <p className={styles.lead}>Buyback and burn.</p>
          <p className={styles.intro}>
            ContextKit plans to allocate half of each funding source below to buy back $KIT and permanently remove the repurchased tokens from circulation.
          </p>
        </div>
        <KitTrace />
      </header>

      <section className={styles.section} aria-labelledby="kit-funding">
        <p className="ck-kicker text-mint">01 / Allocation</p>
        <h2 id="kit-funding">Two funding sources</h2>
        <ul className={styles.sources} role="list">
          {sourceCopy.map(({ name, detail, icon: Icon, key }, index) => (
            <li key={key} className={styles.source}>
              <div className={styles.sourceHeader}>
                <p className="ck-kicker">Source 0{index + 1}</p>
                <Icon className={styles.sourceIcon} aria-hidden="true" />
              </div>
              <h3>{name}</h3>
              <p className={styles.detail}>{detail}</p>
              <div className={styles.split}>
                <p className={styles.percent}>{kitAllocationPercent}<span>%</span></p>
                <div className={styles.splitLabel}>
                  <p>For buybacks and burns</p>
                  <div className={styles.track} aria-hidden="true"><span style={{ width: kitAllocationPercent + "%" }} /></div>
                </div>
              </div>
              <dl className={styles.sourceTotal}>
                <dt>Reported allocation</dt>
                <dd><Amount value={formatKitUsd(funding[key])} /></dd>
              </dl>
            </li>
          ))}
        </ul>
        <p className={styles.example}>
          <span className="ck-kicker">Illustrative example</span>
          <span>{formatKitUsd(100)} from either source</span>
          <ArrowRight className={styles.exampleArrow} aria-hidden="true" />
          <strong>{formatKitUsd(kitAllocationCents(100))} allocated</strong>
        </p>
      </section>

      <section className={styles.section} aria-labelledby="kit-totals">
        <div className={styles.reportHeading}>
          <div>
            <p className="ck-kicker text-mint">02 / Reporting</p>
            <h2 id="kit-totals">Buyback and burn totals</h2>
          </div>
          <p className={styles.reportStatus}>
            {report === null ? "No report published" : <>As of <time dateTime={report.asOf}>{reportDate.format(new Date(report.asOf))}</time></>}
          </p>
        </div>
        <dl className={styles.ledger}>
          {metrics.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><Amount value={value} /></dd>
            </div>
          ))}
        </dl>
        <p className={styles.reportNote}>
          {report === null
            ? "Amounts will appear once a verified report is published. Not reported does not mean zero."
            : "Figures are cumulative through the report date. Allocations are shown separately from completed buybacks and burns."}
        </p>
      </section>

      <section className={styles.section} aria-labelledby="kit-staking">
        <div className={styles.staking}>
          <div className={styles.stakingMark}><LockKeyhole aria-hidden="true" /></div>
          <div className={styles.stakingCopy}>
            <p className="ck-kicker text-mint">03 / Staking</p>
            <h2 id="kit-staking">$KIT staking</h2>
            <p>Staking is not open yet. Eligibility and terms will be published before it opens.</p>
          </div>
          <p className={styles.stakingStatus}>Coming soon</p>
        </div>
      </section>
    </main>
  );
}

function Amount({ value }: { value: string | null }) {
  return <span className={value === null ? styles.unreported : styles.amount}>{value ?? "Not reported"}</span>;
}

const incomingTraces = ["M38 78h47c70 0 80 72 150 72", "M38 222h47c70 0 80-72 150-72"];
const traceToCenter = "H310";

function KitTrace() {
  return (
    <svg viewBox="0 0 480 300" className={styles.artwork} fill="none" aria-hidden="true" focusable="false">
      <g className={styles.guides}>
        <path d="M30 49V30h19m382 0h19v19m0 202v19h-19m-382 0H30v-19" />
        <path d="M30 150h420M310 30v240" strokeDasharray="2 7" />
        <circle cx="310" cy="150" r="106" strokeDasharray="1 5" />
        <circle cx="310" cy="150" r="84" />
        <circle cx="310" cy="150" r="59" />
      </g>
      <g className={styles.trace}>
        <path d={incomingTraces[0] + traceToCenter + incomingTraces[1]} />
        <circle cx="38" cy="78" r="3.5" />
        <circle cx="38" cy="222" r="3.5" />
        {incomingTraces.map(trace => (
          <path key={trace} className={styles.tracePulse} pathLength="100" d={trace + traceToCenter} />
        ))}
      </g>
      <circle className={styles.orbit} cx="310" cy="150" r="39" />
      <g className={styles.rotor}>
        <circle className={styles.orbitArc} cx="310" cy="150" r="39" pathLength="100" />
        <path className={styles.spark} d="M310 127v46m-23-23h46m-39-16 32 32m0-32-32 32" />
      </g>
      <circle className={styles.anchor} cx="310" cy="150" r="5" />
    </svg>
  );
}
