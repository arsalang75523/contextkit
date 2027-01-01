import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ChevronDown, Coins, Hourglass, LockKeyhole, MessagesSquare, Sprout, Zap } from "lucide-react";
import kitStyles from "@/app/kit/kit.module.css";
import { ContextMark } from "@/components/context-mark";
import { kitAllocationPercent } from "@/lib/kit-policy";
import { kitStakingRewardPercent, kitStakingUsageTiers, quoteKitStakingAllowance } from "@/lib/kit-staking";
import { formatPrice } from "@/lib/pricing";
import { websiteCard } from "@/lib/social-card";
import { StakingCanopy, StakingLimb } from "./staking-tree";
import styles from "./staking.module.css";

const title = "$KIT Staking";
const description = "Explore ContextKit staking on Base: KITScore, buyback-funded rewards, sponsored usage, and a separate X Score. Deposits and claims are locked.";
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/staking" },
  openGraph: { ...websiteCard, title, description, url: "/staking" }
};

const usageMin = formatPrice(kitStakingUsageTiers[0].weeklyUsd);
const usageMax = formatPrice(kitStakingUsageTiers[kitStakingUsageTiers.length - 1].weeklyUsd);
const usageExamples = kitStakingUsageTiers.map(tier => {
  const search = quoteKitStakingAllowance("skill-search", 0n, tier.id);
  const compile = quoteKitStakingAllowance("skill-compile", 0n, tier.id);
  return {
    ...tier,
    searches: search.covered ? Number(search.remainingMicros / search.costMicros + 1n) : 0,
    compiles: compile.covered ? Number(compile.remainingMicros / compile.costMicros + 1n) : 0
  };
});

const branches = [
  { title: "KITScore", icon: Sprout, lead: "Active $KIT × time staked", detail: [
    "One active $KIT for 24 hours earns one point. Staking 1,000 $KIT for 14 days earns the same 14,000 points as staking 2,000 for seven days. If you add or remove tokens, only the active amount earns points from that moment forward.",
    "Pending deposits do not earn points. Your reward share uses your score for that period, not a lifetime balance. A 2% share of the period's eligible points represents 2% of the $KIT available for that period."
  ] },
  { title: "Buyback-funded rewards", icon: Coins, lead: `${kitStakingRewardPercent}% from each eligible fee source`, detail: [
    `${kitStakingRewardPercent}% of eligible $KIT trading fees and ${kitStakingRewardPercent}% of eligible platform fee revenue come from ContextKit's own proceeds and fund a separate buyback for stakers. The existing ${kitAllocationPercent}% Buyback & Burn allocation stays intact. Seller earnings and unused customer credits are not part of the rewards budget.`,
    "Rewards are divided by KITScore after a buyback settles. They're paid in the $KIT actually purchased, not in the quoted dollar value. If no buyback settles for a period, nothing is claimable for that period. There is no fixed APR."
  ] },
  { title: "Sponsored usage", icon: Zap, lead: `${usageMin} to ${usageMax} per week by tier`, detail: [
    "Mix paid Skill Search and standard Skill Compile within one weekly allowance. Sponsored requests don't debit your existing credits. The examples below show the maximum if you spend the entire allowance on one operation.",
    "Unused allowance does not roll over. Public Marketplace discovery stays free and does not count toward the allowance. Paid Skill purchases do not qualify. After the allowance runs out, a paid request requires your approval. KITScore thresholds for each tier are not final."
  ] },
  { title: "Unstaking", icon: Hourglass, lead: "Withdraw principal after the cooldown", detail: [
    "Request to unstake all or part of your balance. The amount leaving stops earning KITScore when the request is confirmed; the rest keeps earning. Accrued rewards are separate from principal and are not canceled when you exit.",
    "After the cooldown, withdraw the original tokens to the staking wallet. The cooldown length and eligibility rules will be published before deposits are enabled."
  ] },
  { title: "X Score", icon: MessagesSquare, lead: "Community reputation, separate from staking", detail: [
    "Connect X and opt in once. The system looks for new, public ContextKit posts from your connected account. AI reviews the substance of tutorials, demos, and useful feedback; simply mentioning ContextKit, liking, or reposting does not earn points.",
    "You don't submit links, and you can turn off detection at any time. X Score does not change KITScore, token rewards, or your free usage tier."
  ] }
] as const;

export default function StakingPage() {
  return (
    <main className={`${kitStyles.page} ${styles.page}`}>
      <header className={styles.hero}>
        <StakingCanopy />
        <div className={styles.heroTop}>
          <p className={`ck-kicker ${kitStyles.brandLabel}`}><ContextMark /> ContextKit / Base</p>
          <Link className={styles.back} href="/kit"><ArrowLeft aria-hidden="true" /> Token policy</Link>
        </div>
        <div className={styles.heroContent}>
          <h1>$KIT staking</h1>
          <p>KITScore, buyback-funded rewards, and sponsored usage on Base.</p>
        </div>
        <aside className={styles.gate} aria-label="Staking status">
          <span className={styles.status}><LockKeyhole aria-hidden="true" /> Locked</span>
          <div className={styles.actions}>
            <button type="button" disabled>Stake $KIT <LockKeyhole aria-hidden="true" /></button>
            <button type="button" disabled>Claim rewards <LockKeyhole aria-hidden="true" /></button>
          </div>
        </aside>
      </header>

      <section className={styles.timeline} aria-labelledby="staking-details">
        <header className={styles.treeHeading}>
          <h2 id="staking-details">Staking details</h2>
        </header>
        <ol className={styles.branches} role="list">
          {branches.map(({ title, icon: Icon, lead, detail }, index) => (
            <li key={title}>
              <StakingLimb index={index} />
              <details className={styles.branch}>
                <summary>
                  <span className={styles.branchMark}><Icon aria-hidden="true" /></span>
                  <span className={styles.branchTitle}>
                    <span className="ck-kicker text-mint">0{index + 1}</span>
                    <strong>{title}</strong>
                    <span>{lead}</span>
                  </span>
                  <span className={styles.disclosure}><span className={styles.openCopy}>View</span><span className={styles.closeCopy}>Hide</span><ChevronDown aria-hidden="true" /></span>
                </summary>
                <div className={styles.explanation}>
                  {detail.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
                  {title === "Sponsored usage" && (
                    <dl className={styles.usageTiers}>
                      {usageExamples.map(tier => (
                        <div key={tier.id}>
                          <dt>{tier.label}</dt>
                          <dd><strong>{formatPrice(tier.weeklyUsd)} / week</strong></dd>
                          <dd>{tier.searches} paid Searches or {tier.compiles} {tier.compiles === 1 ? "Compile" : "Compiles"}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </details>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
