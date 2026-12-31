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
const burnStem = "M358 164 C333 154 322 141 312 116 C299 82 277 66 254 58 C225 46 205 52 179 48 C143 42 112 31 89 0";
const burnBough = "M330 145 C323 127 330 107 319 85 C309 65 290 49 282 25 Q277 12 276 0";
const burnFork = [
  "M300 5 C290 12 280 14 265 16 C231 21 193 15 166 22 Q151 25 148 30",
  "M300 5 C310 12 318 16 334 18 C365 23 407 17 432 23 Q447 26 452 30"
];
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
            $KIT is live on Base. ContextKit plans to fund buybacks and burns with half of each source below.
          </p>
          <KitContract address={kitAddress} explorerUrl={kitExplorerUrl} />
        </div>
        <KitTrace />
      </header>

      <section className={`${styles.section} ${styles.burnSection}`} aria-labelledby="kit-burns">
        <svg className={styles.burnCanopy} viewBox="0 0 360 180" fill="none" aria-hidden="true" focusable="false">
          <path className={styles.burnStem} d={burnStem} />
          <path className={styles.burnBough} d={burnBough} />
          <path className={styles.burnBough} d="M304 100 Q293 67 310 38 L334 11 M254 58 Q239 36 244 11 M218 50 Q185 27 177 0 M148 41 Q129 49 105 68 L84 72 M333 150 Q309 141 288 155 L267 159 M301 51 Q322 44 328 29" />
          <path className={styles.burnTwig} d="M305 53 Q297 37 307 19 M320 27 L326 9 M297 73 Q283 62 271 63 M242 34 L225 17 M243 22 L251 8 M192 32 L170 29 L159 23 M184 20 L192 6 M111 64 L100 82 M130 52 Q120 48 110 49 M309 147 L301 171 M288 155 L280 168 M319 42 L332 44 L343 39 M281 23 L258 12 M126 34 Q117 29 114 18 M98 10 L77 5" />
          <path className={styles.framePulse} d={burnStem} pathLength="100" />
          <path className={styles.framePulse} d={burnBough} pathLength="100" />
        </svg>
        <div className={styles.burnHeading}>
          <p className="ck-kicker text-mint">01 / On-chain burns</p>
          <h2 id="kit-burns">$KIT burns on Base</h2>
          <a className={styles.burnLink} href={kitClankerUrl} target="_blank" rel="noreferrer">
            Burn on Clanker <ArrowUpRight aria-hidden="true" />
          </a>
        </div>
        <div className={styles.burnFork} aria-hidden="true">
          <svg viewBox="0 0 600 30" preserveAspectRatio="none" fill="none" focusable="false">
            <path className={styles.forkTwig} d="M231 19 Q212 17 200 10 L188 8 M206 13 L201 7 M365 20 Q380 17 393 9 L408 6 M389 12 L392 4" vectorEffect="non-scaling-stroke" />
            {burnFork.map((path) => <path key={path} d={path} vectorEffect="non-scaling-stroke" />)}
            {burnFork.map((path) => <path key={path} className={styles.framePulse} d={path} pathLength="100" vectorEffect="non-scaling-stroke" />)}
          </svg>
          <span />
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
