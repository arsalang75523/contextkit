import type { Metadata } from "next";
import { Activity, ArrowRight, ArrowUpRight, Layers, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { ContextMark } from "@/components/context-mark";
import { publishedKitReport } from "@/content/kit-report";
import { formatKitBurn, kitAddress, kitClankerBurnShare, kitClankerUrl, kitExplorerUrl, readKitBurns } from "@/lib/kit-burns";
import { formatKitUsd, kitAllocationCents, kitAllocationPercent, kitFundingTotals } from "@/lib/kit-policy";
import { kitStakingUsageTiers, kitStakingRewardPercent } from "@/lib/kit-staking";
import { formatPrice } from "@/lib/pricing";
import { websiteCard } from "@/lib/social-card";
import { KitBranch, KitBranchBridge } from "./kit-branch";
import { KitContract } from "./kit-contract";
import { KitGrove } from "./kit-grove";
import { KitTrace } from "./kit-trace";
import styles from "./kit.module.css";

const title = "$KIT Token Policy";
const description = "$KIT has launched on Base. See the token contract, on-chain burns, and ContextKit's planned buyback and burn policy.";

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
const minUsage = kitStakingUsageTiers[0].weeklyUsd;
const maxUsage = kitStakingUsageTiers[kitStakingUsageTiers.length - 1].weeklyUsd;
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
          <p className={`ck-kicker ${styles.brandLabel}`}><ContextMark /> ContextKit / Token policy</p>
          <h1>$KIT</h1>
          <p className={styles.lead}>Buyback and burn.</p>
          <p className={styles.intro}>
            $KIT is live on Base. ContextKit plans to fund buybacks and burns with half of each source below.
          </p>
          <KitContract address={kitAddress} explorerUrl={kitExplorerUrl} />
        </div>
        <KitTrace />
      </header>

      <KitGrove>
      <section className={`${styles.section} ${styles.burnSection}`} aria-labelledby="kit-burns">
        <KitBranch variant="burn" />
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

      <section className={styles.flowSection} aria-labelledby="kit-funding">
        <header className={`${styles.section} ${styles.flowIntro}`}>
          <KitBranchBridge variant="funding" />
          <p className="ck-kicker text-mint">02 / Allocation</p>
          <h2 id="kit-funding">Two funding sources</h2>
          <p className={styles.detail}>Half of each eligible source goes to buybacks and burns.</p>
        </header>
        <ul className={styles.sources} role="list">
          {sourceCopy.map(({ name, detail, icon: Icon, key }, index) => (
            <li key={key}>
              {index === 1 && <div className={styles.flowGap} aria-hidden="true"><KitBranchBridge variant="sources" /></div>}
              <article className={styles.source}>
                <KitBranch variant={index === 0 ? "trading" : "revenue"} />
                <div className={styles.sourceHeader}>
                  <p className="ck-kicker">Source 0{index + 1}</p>
                  <Icon className={styles.sourceIcon} aria-hidden="true" />
                </div>
                <h3>{name}</h3>
                <p className={styles.detail}>{detail}</p>
                <div className={styles.split}>
                  <p className={styles.percent}>{kitAllocationPercent}<span>%</span></p>
                  <p className={styles.splitLabel}>For buybacks<br />and burns</p>
                </div>
                <dl className={styles.sourceTotal}>
                  <dt>Reported allocation</dt>
                  <dd><Amount value={formatKitUsd(funding[key])} /></dd>
                </dl>
              </article>
            </li>
          ))}
        </ul>
        <div className={styles.flowExample}>
          <KitBranchBridge variant="reporting" />
          <p className={styles.example}>
            <span className="ck-kicker">Illustrative example</span>
            <span>{formatKitUsd(10_000)} from either source</span>
            <ArrowRight className={styles.exampleArrow} aria-hidden="true" />
            <strong>{formatKitUsd(kitAllocationCents(10_000))} to buybacks and burns</strong>
          </p>
        </div>
      </section>

      <section className={`${styles.section} ${styles.reportingPanel}`} aria-labelledby="kit-totals">
        <KitBranch variant="report" />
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

      <div className={styles.flowGap} aria-hidden="true"><KitBranchBridge variant="staking" /></div>
      <section className={`${styles.section} ${styles.flowSection}`} aria-labelledby="kit-staking">
        <div className={styles.staking}>
          <KitBranch variant="staking" />
          <div className={styles.stakingMark}><LockKeyhole aria-hidden="true" /></div>
          <div className={styles.stakingCopy}>
            <p className="ck-kicker text-mint">04 / Staking</p>
            <h2 id="kit-staking">$KIT staking</h2>
            <p>In development on Base. See how KITScore, rewards, and sponsored usage will work before the pilot opens.</p>
          </div>
          <p className={styles.stakingStatus}>Coming soon</p>
          <dl className={styles.stakingFacts}>
            <div><dt>Reward funding</dt><dd>{kitStakingRewardPercent}% of eligible fees</dd></div>
            <div><dt>Usage pilot</dt><dd>{formatPrice(minUsage)} to {formatPrice(maxUsage)} per week by tier</dd></div>
            <div><dt>Community</dt><dd>Separate X Score</dd></div>
          </dl>
          <Link className={`ck-button ${styles.stakingLink}`} href="/staking">View staking details <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
      </section>
      </KitGrove>
    </main>
  );
}

function Amount({ value, fallback = "Not reported" }: { value: string | null; fallback?: string }) {
  return <span className={value === null ? styles.unreported : styles.amount}>{value ?? fallback}</span>;
}
