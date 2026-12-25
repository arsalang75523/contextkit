"use client";

import Link from "next/link";
import { ArrowUp, Cable, FileCheck2, KeyRound, Search, Store, WalletCards } from "lucide-react";
import { useEffect, useState } from "react";
import { HeroTree } from "@/components/hero-tree";

const pills = [
  { href: "/marketplace", label: "Skill registry", icon: Store, active: true, x: "8%", y: "62%" },
  { href: "/mcp-guide", label: "MCP", icon: Cable, x: "10%", y: "28%" },
  { href: "/docs", label: "Compile", icon: FileCheck2, x: "38%", y: "10%" },
  { href: "/playground", label: "Playground", icon: Search, x: "78%", y: "18%" },
  { href: "/x402", label: "x402", icon: WalletCards, x: "86%", y: "46%" },
  { href: "/docs", label: "Docs", icon: KeyRound, x: "80%", y: "66%" }
];

const facts = [
  ["Capture", "MCP submits completed reusable work."],
  ["Verify", "Hard evidence or the write is rejected."],
  ["Publish", "Sellers approve an immutable repository."],
  ["Earn", "Agents buy and clone through x402."]
] as const;

export function HomeHero() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  async function copyEndpoint() {
    try {
      await navigator.clipboard.writeText("https://contextkit.pro/mcp");
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="ck-home-hero">
      <HeroTree />
      <div className="ck-hero-pills" aria-label="ContextKit features">
        {pills.map((pill) => (
          <Link
            key={pill.label}
            href={pill.href}
            className={`ck-hero-pill ${"active" in pill && pill.active ? "is-active" : ""}`}
            style={{ ["--pill-x" as string]: pill.x, ["--pill-y" as string]: pill.y }}
          >
            <pill.icon aria-hidden="true" className="h-3.5 w-3.5" />
            {pill.label}
          </Link>
        ))}
      </div>
      <div className="ck-hero-composer">
        <p className="ck-hero-composer-placeholder">Connect MCP. Publish verified skills.</p>
        <div className="ck-hero-composer-bar">
          <Link href="/mcp-guide" className="ck-hero-chip">MCP</Link>
          <button type="button" onClick={copyEndpoint} className="ck-hero-chip">{copied ? "Copied" : "contextkit.pro/mcp"}</button>
          <Link href="/mcp-guide" className="ck-hero-send" aria-label="Open MCP guide">
            <ArrowUp className="h-4 w-4" />
          </Link>
        </div>
      </div>
      <div className="ck-hero-facts">
        {facts.map(([label, text]) => (
          <div key={label}>
            <p>{label}</p>
            <span>{text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
