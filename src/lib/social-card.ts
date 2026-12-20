import type { Metadata } from "next";
import { site } from "./site";

// Change the cache key when replacing the public card artwork.
const url = `${site.url}/social-card-v7.jpg?card=verified-skills-double-page-logo-v11`;

export const socialCardImage = {
  url,
  secureUrl: url,
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "Use your IDE to publish verified agent skills and earn USDC"
};

export const websiteCard = {
  type: "website",
  siteName: site.name,
  images: [socialCardImage]
} satisfies NonNullable<Metadata["openGraph"]>;
