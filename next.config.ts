import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  async headers() {
    const publicPreviewHeaders = [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Access-Control-Allow-Methods", value: "GET, HEAD, OPTIONS" },
      { key: "Access-Control-Allow-Headers", value: "Content-Type, User-Agent, X-Requested-With, Accept, Range" },
      { key: "Access-Control-Max-Age", value: "86400" }
    ];
    const socialImageHeaders = [
      ...publicPreviewHeaders,
      { key: "Cache-Control", value: "no-store, no-cache, max-age=0, must-revalidate" },
      { key: "Pragma", value: "no-cache" },
      { key: "Expires", value: "0" }
    ];
    const markdownHeaders = [
      { key: "Content-Type", value: "text/markdown; charset=utf-8" },
      { key: "Vary", value: "Accept" },
      { key: "Cache-Control", value: "no-store" }
    ];
    const discoveryLink = { key: "Link", value: "</.well-known/contextkit.json>; rel=\"describedby\"; type=\"application/json\"" };

    return [
      ...["/dashboard/:path*", "/oauth/:path*", "/api/:path*", "/mcp"].map(source => ({
        source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]
      })),
      {
        source: "/:doc(docs|api-reference|benchmarks|examples|x402).md",
        headers: [
          ...markdownHeaders,
          { key: "Link", value: "</:doc>; rel=\"canonical\"" }
        ]
      },
      { source: "/native-x402.md", headers: markdownHeaders },
      ...["/llms.txt", "/llms-full.txt"].map(source => ({
        source, headers: [...markdownHeaders, discoveryLink]
      })),
      ...["/ai-agents", "/openapi.json"].map(source => ({
        source, headers: [discoveryLink]
      })),
      {
        source: "/",
        headers: publicPreviewHeaders
      },
      {
        source: "/share",
        headers: publicPreviewHeaders
      },
      {
        source: "/social-card-v:version(\\d+).jpg",
        headers: socialImageHeaders
      }
    ];
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "framer-motion"]
  }
};

export default nextConfig;
