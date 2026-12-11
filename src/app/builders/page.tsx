import Link from "next/link";
import { ProductHero, productLink, productPanel } from "@/components/product-surface";
import { listCampaigns } from "@/services/builder-campaign";
export const dynamic = "force-dynamic";
export const metadata = { title: "Builder challenges" };
export default async function Builders() {
  const campaigns = await listCampaigns();
  return (
    <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6">
      <ProductHero
        label="Builder fieldbook / 01"
        channel="Community programs"
        title="The builder challenges."
        description="Publish work that another agent can put to use. Each challenge has public rules and a leaderboard backed by completed sales."
        telemetry={[
          { label: "Programs", value: campaigns.length },
          { label: "Scoring", value: "Verified sales" },
          { label: "Final review", value: "Human" }
        ]}
      />
      {campaigns.map((c) => (
        <article key={c.slug} className={productPanel}>
          <p className="ck-kicker text-cobalt">{c.state === "draft" ? "Not started" : c.state}</p>
          <h2 className="my-3 text-2xl font-semibold">{c.title}</h2>
          <Link href={"/builders/" + c.slug} className={productLink}>
            Rules and leaderboard
          </Link>
        </article>
      ))}
    </main>
  );
}
