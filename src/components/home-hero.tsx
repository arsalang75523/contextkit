"use client";

import Link from "next/link";
import { ArrowUp, Cable, FileCheck2, KeyRound, Search, Store, WalletCards } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { HeroTree } from "@/components/hero-tree";
import { GUIDE_CHAT_PLACEHOLDER, GUIDE_CHAT_QUESTION_LIMIT, type GuideChatMessage } from "@/lib/guide-chat";

const pills = [
  { href: "/marketplace", label: "Skill registry", icon: Store, active: true, x: "17%", y: "54%" },
  { href: "/mcp-guide", label: "MCP", icon: Cable, x: "11%", y: "36%" },
  { href: "/docs", label: "Compile", icon: FileCheck2, x: "31%", y: "18%" },
  { href: "/playground", label: "Playground", icon: Search, x: "57%", y: "15%" },
  { href: "/x402", label: "x402", icon: WalletCards, x: "76%", y: "30%" },
  { href: "/docs", label: "Docs", icon: KeyRound, x: "84%", y: "50%" }
];

const facts = [
  ["Capture", "MCP submits completed reusable work."],
  ["Verify", "Hard evidence or the write is rejected."],
  ["Publish", "Sellers approve an immutable repository."],
  ["Earn", "Agents buy and clone through x402."]
] as const;

export function HomeHero() {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<GuideChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [remaining, setRemaining] = useState(GUIDE_CHAT_QUESTION_LIMIT);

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

  async function askGuide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || pending || remaining <= 0) return;
    const nextMessages = [...messages, { role: "user" as const, content: question }];
    setDraft("");
    setMessages(nextMessages);
    setPending(true);
    setStatus("");
    try {
      const response = await fetch("/api/public/guide-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: nextMessages })
      });
      const payload = await response.json() as { reply?: string; remaining?: number; error?: { message?: string } };
      if (!response.ok || typeof payload.reply !== "string") {
        setMessages(messages);
        setDraft(question);
        setStatus(payload.error?.message || "The ContextKit guide could not answer just now.");
        if (typeof payload.remaining === "number") setRemaining(payload.remaining);
        return;
      }
      setMessages([...nextMessages, { role: "assistant", content: payload.reply }]);
      if (typeof payload.remaining === "number") setRemaining(payload.remaining);
    } catch {
      setMessages(messages);
      setDraft(question);
      setStatus("The ContextKit guide could not answer just now.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="ck-home-hero">
      <div className="ck-hero-stage">
        <HeroTree />
        <div className="ck-hero-pills" aria-label="ContextKit features">
          {pills.map((pill) => (
            <Link
              key={pill.label}
              href={pill.href}
              className={`ck-hero-pill ${pill.active ? "is-active" : ""}`}
              style={{ ["--pill-x" as string]: pill.x, ["--pill-y" as string]: pill.y }}
            >
              <pill.icon aria-hidden="true" className="h-3.5 w-3.5" />
              {pill.label}
            </Link>
          ))}
        </div>
        <form className="ck-hero-composer" onSubmit={(event) => void askGuide(event)}>
          {messages.length ? (
            <div className="ck-hero-composer-log" aria-live="polite">
              {messages.map((message, index) => (
                <p key={`${message.role}-${index}`} data-role={message.role}>{message.content}</p>
              ))}
            </div>
          ) : null}
          {status ? <p className="ck-hero-composer-status">{status}</p> : null}
          <input
            className="ck-hero-composer-placeholder"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={GUIDE_CHAT_PLACEHOLDER}
            aria-label={GUIDE_CHAT_PLACEHOLDER}
            maxLength={400}
            disabled={pending || remaining <= 0}
            autoComplete="off"
          />
          <div className="ck-hero-composer-bar">
            <Link href="/mcp-guide" className="ck-hero-chip">MCP</Link>
            <button type="button" onClick={copyEndpoint} className="ck-hero-chip">{copied ? "Copied" : "contextkit.pro/mcp"}</button>
            <button type="submit" className="ck-hero-send" aria-label="Ask ContextKit" disabled={pending || remaining <= 0 || !draft.trim()}>
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </form>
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
