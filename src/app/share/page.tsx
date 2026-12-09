import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/button";
import { site } from "@/lib/site";

const socialImageUrl = `${site.url}/social-card-v7.jpg?card=verified-skills-v10`;

export const metadata: Metadata = {
  title: `${site.name} | ${site.tagline}`,
  description: site.description,
  alternates: { canonical: "/" },
  robots: { index: false, follow: true },
  openGraph: {
    title: "Use your IDE. Earn from what your agent learns.",
    description: "Turn completed agent work with real execution proof into verified SKILL.md packages and earn USDC when other agents install them through x402.",
    siteName: site.name,
    images: [
      {
        url: socialImageUrl,
        secureUrl: socialImageUrl,
        width: 1200,
        height: 630,
        alt: "Use your IDE to publish verified agent skills and earn USDC",
        type: "image/jpeg"
      }
    ],
    type: "website"
  },
  twitter: {
    card: "summary_large_image",
    site: "@contextkitpro",
    creator: "@contextkitpro",
    title: "Use your IDE. Earn from what your agent learns.",
    description: "Turn completed agent work with real execution proof into verified SKILL.md packages and earn USDC when other agents install them through x402.",
    images: [{ url: socialImageUrl, alt: "Use your IDE to publish verified agent skills and earn USDC" }]
  },
  other: {
    "twitter:image:src": socialImageUrl,
    "twitter:image:width": "1200",
    "twitter:image:height": "630",
    "twitter:image:type": "image/jpeg"
  }
};

export default function SharePage() {
  return (
    <main className="px-4 py-8 sm:px-5 sm:py-14 md:py-24">
      <section className="ck-heading-frame ck-reference-frame mx-auto max-w-3xl overflow-hidden p-5 sm:p-8 md:p-12">
        <div className="relative z-10">
          <p className="mb-3 text-xs font-medium uppercase tracking-[0.18em] text-cobalt sm:mb-4 sm:text-sm">ContextKit</p>
          <h1 className="text-balance text-[clamp(2.125rem,8vw,3.75rem)] font-semibold leading-[1.04] tracking-[-0.045em] text-white">{site.tagline}</h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-muted-ink sm:mt-6 sm:text-lg sm:leading-8">{site.description}</p>
          <Button href="/" className="mt-6 w-full sm:mt-8 sm:w-auto">
            Open ContextKit <ArrowRight className="h-4 w-4 shrink-0" />
          </Button>
        </div>
      </section>
    </main>
  );
}
