import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { Activity } from "lucide-react";
import "./globals.css";
import "./interface.css";
import { CookieConsent, CookiePreferencesButton } from "@/components/cookie-consent";
import { GitHubNavigation } from "@/components/github-navigation";
import { site } from "@/lib/site";
import { safeJsonLd } from "@/lib/marketplace-seo";
import { brandColorScheme, brandCssVariables, brandPalette } from "@/lib/brand-palette";

// Keep a new, stable cache key for social crawlers when the card artwork changes.
const socialImageUrl = `${site.url}/social-card-v7.jpg?card=verified-skills-v10`;
const githubUrl = `https://github.com/${site.githubRepository}`;
const tabIcon = "/favicon.svg?v=pearl-coral";
const displayFace = localFont({ src: "./fonts/bricolage-grotesque.woff2", weight: "200 800", variable: "--ck-display-face", display: "swap" });
const bodyFace = localFont({ src: "./fonts/instrument-sans.woff2", weight: "400 700", variable: "--ck-body-face", display: "swap" });
const codeFace = localFont({ src: "./fonts/geist-mono.woff2", weight: "100 900", variable: "--ck-code-face", display: "swap", preload: false });

export const viewport: Viewport = { themeColor: brandPalette.background, colorScheme: brandColorScheme };

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: `${site.name} | ${site.tagline}`,
    template: `%s | ${site.name}`
  },
  description: site.description,
  icons: {
    icon: { url: tabIcon, type: "image/svg+xml", sizes: "any" },
    shortcut: tabIcon,
    apple: tabIcon
  },
  keywords: [
    "AI agents",
    "AI infrastructure",
    "context compression",
    "token optimization",
    "x402 APIs",
    "Bankr ecosystem",
    "agent handoff",
    "verified agent skills",
    "AI skill marketplace",
    "MCP skills",
    "portable agent workflows"
  ],
  alternates: { canonical: "/" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1
    }
  },
  authors: [{ name: "ContextKit" }],
  creator: "ContextKit",
  publisher: "ContextKit",
  openGraph: {
    title: "Use your IDE. Earn from what your agent learns.",
    description: "Turn proven agent work into complete versioned skill repositories and earn USDC when other agents clone them through x402.",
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
    description: "Turn proven agent work into complete versioned skill repositories and earn USDC when other agents clone them through x402.",
    images: [{ url: socialImageUrl, alt: "Use your IDE to publish verified agent skills and earn USDC" }]
  },
  other: {
    "base:app_id": "6a6a42c5093428c69105b938",
    "twitter:image:src": socialImageUrl,
    "twitter:image:width": "1200",
    "twitter:image:height": "630",
    "twitter:image:type": "image/jpeg"
  },
  verification: {
    google: "3AQtlnuucvn6SHCRA6eJkv40xZtJARUNlgF2LZyglko"
  }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${site.url}/#organization`,
        name: site.name,
        url: site.url,
        logo: `${site.url}/favicon.svg`,
        sameAs: [
          githubUrl,
          "https://x.com/contextkitpro",
          "https://farcaster.xyz/arsalang.eth"
        ]
      },
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        name: site.name,
        url: site.url,
        description: site.description,
        publisher: { "@id": `${site.url}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: `${site.url}/marketplace?q={search_term_string}`,
          "query-input": "required name=search_term_string"
        }
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${site.url}/#application`,
        name: site.name,
        applicationCategory: "DeveloperApplication",
        description: site.description,
        operatingSystem: "Web, Node.js, MCP hosts",
        offers: { "@type": "Offer", price: "0.03", priceCurrency: "USD" }
      }
    ]
  };

  return (
    <html lang="en" style={{ ...brandCssVariables, colorScheme: brandColorScheme }} className={`${displayFace.variable} ${bodyFace.variable} ${codeFace.variable}`}>
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(structuredData) }} />
        <div className="fixed inset-0 -z-10 grid-bg" />
        <a href="#main-content" className="sr-only z-50 rounded-lg bg-mint px-4 py-3 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
        <header className="ck-site-header sticky top-0 z-40 border-b border-line">
          <div className="mx-auto flex h-[62px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5">
            <Link href="/" className="group flex min-h-11 shrink-0 items-center gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint sm:gap-3">
              <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-md border border-mint/35 bg-mint/[0.09] transition group-hover:border-mint/65 group-hover:bg-mint/[0.14]">
                <Activity className="h-[18px] w-[18px] text-mint" />
                <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border-2 border-ink bg-amber" />
              </span>
              <span>
                <span className="block font-display text-lg font-extrabold leading-none tracking-[-0.035em] text-white">{site.name}</span>
                <span className="hidden font-mono text-[9px] uppercase tracking-[0.15em] text-muted-ink sm:block">agent continuity layer</span>
              </span>
            </Link>
            <GitHubNavigation githubUrl={githubUrl} />
          </div>
        </header>
        <div id="main-content" tabIndex={-1}>{children}</div>
        <footer className="ck-site-footer border-t border-line px-4 py-7 text-sm leading-relaxed text-muted-ink sm:px-5 sm:py-9 [body:has(.dashboard-frame)_&]:hidden">
          <div className="mx-auto flex max-w-7xl flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-md">
              <p className="flex items-center gap-2 font-display text-xl font-bold text-white"><Activity aria-hidden="true" className="h-4 w-4 text-amber" /> ContextKit</p>
              <p className="mt-1">Durable agent context and verified, cloneable skills.</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <Link href="/docs" className="inline-flex min-h-11 items-center rounded hover:text-mint focus-visible:outline focus-visible:outline-mint">Docs</Link>
              <Link href="/marketplace" className="inline-flex min-h-11 items-center rounded hover:text-mint focus-visible:outline focus-visible:outline-mint">Marketplace</Link>
              <Link href="/x402" className="inline-flex min-h-11 items-center rounded hover:text-mint focus-visible:outline focus-visible:outline-mint">Bankr x402</Link>
              <CookiePreferencesButton />
            </div>
          </div>
        </footer>
        <CookieConsent />
      </body>
    </html>
  );
}
