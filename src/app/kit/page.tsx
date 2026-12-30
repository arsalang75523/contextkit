import type { Metadata } from "next";
import { Activity, ArrowRight, ArrowUpRight, Layers, LockKeyhole } from "lucide-react";
import { publishedKitReport } from "@/content/kit-report";
import { formatKitBurn, kitAddress, kitClankerBurnShare, kitClankerUrl, kitExplorerUrl, readKitBurns } from "@/lib/kit-burns";
import { formatKitUsd, kitAllocationCents, kitAllocationPercent, kitFundingTotals } from "@/lib/kit-policy";
import { websiteCard } from "@/lib/social-card";
import { KitContract } from "./kit-contract";
import { KitTrace } from "./kit-trace";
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
export const revalidate = 60;

export default async function KitPage() {
  const report = publishedKitReport;
  const funding = kitFundingTotals(report);
  const burns = await readKitBurns();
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
            ContextKit plans to fund $KIT buybacks and burns with half of each source below.
          </p>
          <KitContract address={kitAddress} explorerUrl={kitExplorerUrl} />
        </div>
        <KitTrace />
      </header>

      <section className={`${styles.section} ${styles.burnSection}`} aria-labelledby="kit-burns">
        <div className={styles.burnHeading}>
          <p className="ck-kicker text-mint">01 / On-chain burns</p>
          <h2 id="kit-burns">$KIT burns on Base</h2>
          <a className={styles.burnLink} href={kitClankerUrl} target="_blank" rel="noreferrer">
            Burn on Clanker <ArrowUpRight aria-hidden="true" />
          </a>
        </div>
        <dl className={`${styles.ledger} ${styles.burnLedger}`}>
          <div><dt>Pending burn</dt><dd><Amount value={burns ? formatKitBurn(burns.pending) : null} fallback="Unavailable" /></dd></div>
          <div><dt>Total burned</dt><dd><Amount value={burns ? formatKitBurn(burns.burned) : null} fallback="Unavailable" /></dd></div>
        </dl>
        <p className={styles.reportNote}>
          Clanker escrows {kitClankerBurnShare}% of the tax after its fee for burns. The total also includes direct transfers to the burn address.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="kit-funding">
        <p className="ck-kicker text-mint">02 / Allocation</p>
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
            <p className="ck-kicker text-mint">03 / Reporting</p>
            <h2 id="kit-totals">Platform buyback report</h2>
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
            <p className="ck-kicker text-mint">04 / Staking</p>
            <h2 id="kit-staking">$KIT staking</h2>
            <p>Staking is not open yet. Eligibility and terms will be published before it opens.</p>
          </div>
          <p className={styles.stakingStatus}>Coming soon</p>
        </div>
      </section>
    </main>
  );
}

function Amount({ value, fallback = "Not reported" }: { value: string | null; fallback?: string }) {
  return <span className={value === null ? styles.unreported : styles.amount}>{value ?? fallback}</span>;
}
