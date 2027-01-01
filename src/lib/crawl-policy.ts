// Alternate representations are for readers and agents. Only canonical HTML belongs in the sitemap.
export const canonicalPagePaths = [
  "/", "/ai-agents", "/api-reference", "/benchmarks", "/contact-dev", "/demo",
  "/docs", "/examples", "/integrations", "/kit", "/marketplace", "/mcp-guide",
  "/playground", "/pricing", "/roadmap", "/staking", "/x402"
] as const;

export const markdownAlternates = new Map([
  ["/", "/llms.txt"], ["/docs", "/docs.md"], ["/api-reference", "/api-reference.md"],
  ["/benchmarks", "/benchmarks.md"], ["/examples", "/examples.md"], ["/x402", "/x402.md"]
]);

export function prefersMarkdown(accept: string | null) {
  const qualities = new Map<string, number>();
  for (const range of (accept ?? "").toLowerCase().split(",")) {
    const [type, ...parameters] = range.trim().split(";");
    const weight = parameters.map(p => p.trim()).find(p => p.startsWith("q="));
    const q = weight === undefined ? 1 : Number(weight.slice(2));
    if (Number.isFinite(q) && q >= 0 && q <= 1)
      qualities.set(type.trim(), Math.max(q, qualities.get(type.trim()) ?? 0));
  }
  const markdown = qualities.get("text/markdown") ?? 0;
  const html = qualities.get("text/html") ?? qualities.get("text/*") ?? qualities.get("*/*") ?? 0;
  return markdown > 0 && markdown >= html;
}
