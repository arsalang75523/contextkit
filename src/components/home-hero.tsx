"use client";

import Link from "next/link";
import { ArrowUp, Cable, Code2, LockKeyhole, Map, Play, WalletCards, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { HeroTree } from "@/components/hero-tree";
import { homeNavigation } from "@/lib/home-navigation";
import {
  GUIDE_CHAT_MAX_QUESTION_CHARS,
  GUIDE_CHAT_PLACEHOLDER,
  guideChatLimitNotice,
  guideChatRequestMessages,
  parseGuideChatReply,
  type GuideChatInline,
  type GuideChatMessage
} from "@/lib/guide-chat";

const pillLayout: Record<(typeof homeNavigation.tree)[number]["href"], { icon: LucideIcon; x: string; y: string }> = {
  "/staking": { icon: LockKeyhole, x: "17%", y: "54%" },
  "/mcp-guide": { icon: Cable, x: "11%", y: "36%" },
  "/demo": { icon: Play, x: "31%", y: "18%" },
  "/api-reference": { icon: Code2, x: "57%", y: "15%" },
  "/x402": { icon: WalletCards, x: "76%", y: "30%" },
  "/roadmap": { icon: Map, x: "84%", y: "50%" }
};

const facts = [
  ["Capture", "MCP submits completed reusable work."],
  ["Verify", "Hard evidence or the write is rejected."],
  ["Publish", "Sellers approve an immutable repository."],
  ["Earn", "Agents buy and clone through x402."]
] as const;

const guideSuggestions = [
  { question: "How do I build my first skill?", shortLabel: "Build a skill?" },
  { question: "How do I connect via MCP?", shortLabel: "Connect MCP?" }
] as const;

function renderGuideChatInline(parts: GuideChatInline[]): ReactNode {
  return parts.map((part, index) => {
    if (part.type === "strong") return <strong key={index}>{part.value}</strong>;
    if (part.type === "code") return <code key={index}>{part.value}</code>;
    return <Fragment key={index}>{part.value}</Fragment>;
  });
}

function GuideChatAnswer({ content }: { content: string }) {
  return (
    <div className="ck-hero-answer">
      {parseGuideChatReply(content).map((block, index) => (
        block.type === "list" ? (
          <ul key={index}>
            {block.items.map((item, itemIndex) => <li key={itemIndex}>{renderGuideChatInline(item)}</li>)}
          </ul>
        ) : (
          <p key={index}>
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                {renderGuideChatInline(line)}
              </Fragment>
            ))}
          </p>
        )
      ))}
    </div>
  );
}

export function HomeHero() {
  const [litPill, setLitPill] = useState<string | null>(null);
  const pillsRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<GuideChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [exhaustedQuota, setExhaustedQuota] = useState<{ resetAt?: string } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const requestPending = useRef(false);

  useEffect(() => {
    if (!exhaustedQuota?.resetAt) return;
    const reset = Date.parse(exhaustedQuota.resetAt);
    if (!Number.isFinite(reset)) return;
    const timeout = window.setTimeout(() => setExhaustedQuota(null), Math.max(0, reset - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [exhaustedQuota]);

  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const latestAnswer = !pending && messages.at(-1)?.role === "assistant"
      ? log.querySelector<HTMLElement>('.ck-hero-turn[data-role="assistant"]:last-of-type')
      : null;
    if (latestAnswer) {
      log.scrollTop += latestAnswer.getBoundingClientRect().top - log.getBoundingClientRect().top;
      return;
    }
    log.scrollTop = log.scrollHeight;
  }, [messages, pending, status]);

  async function askGuide(value: string, fromInput: boolean) {
    const question = value.trim();
    if (!question || requestPending.current || exhaustedQuota) return;
    requestPending.current = true;
    const nextMessages = [...messages, { role: "user" as const, content: question }];
    if (fromInput) setDraft("");
    setMessages(nextMessages);
    setPending(true);
    setStatus("");
    try {
      const response = await fetch("/api/public/guide-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: guideChatRequestMessages(nextMessages) })
      });
      const payload = await response.json() as {
        reply?: string; remaining?: number; resetAt?: string; error?: { code?: string; message?: string };
      };
      if (!response.ok || typeof payload.reply !== "string") {
        setMessages(messages);
        if (fromInput) setDraft(value);
        if (response.status === 429 && payload.error?.code === "guide_chat_limit") {
          setExhaustedQuota({ resetAt: payload.resetAt });
        } else {
          setStatus(payload.error?.message || "The ContextKit guide could not answer just now.");
        }
        return;
      }
      setMessages([...nextMessages, { role: "assistant", content: payload.reply }]);
      if (payload.remaining === 0) setExhaustedQuota({ resetAt: payload.resetAt });
    } catch {
      setMessages(messages);
      if (fromInput) setDraft(value);
      setStatus("The ContextKit guide could not answer just now.");
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  const showLog = messages.length > 0 || pending;
  const notice = exhaustedQuota ? guideChatLimitNotice(exhaustedQuota.resetAt) : status;

  return (
    <section className="ck-home-hero">
      <div className="ck-hero-stage">
        <HeroTree targetsRef={pillsRef} onArrival={setLitPill} />
        <div ref={pillsRef} className="ck-hero-pills" aria-label="ContextKit features">
          {homeNavigation.tree.map(({ href, label }) => {
            const { icon: Icon, x, y } = pillLayout[href];
            return (
              <Link
                key={href}
                href={href}
                data-signal-target={href}
                className={`ck-hero-pill${litPill === href ? " is-active" : ""}`}
                style={{ ["--pill-x" as string]: x, ["--pill-y" as string]: y }}
              >
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {label}
              </Link>
            );
          })}
        </div>
        <form className="ck-hero-composer" onSubmit={event => {
          event.preventDefault();
          void askGuide(draft, true);
        }} aria-busy={pending}>
          {showLog ? (
            <div className="ck-hero-composer-log" aria-live="polite" ref={logRef}>
              {messages.map((message, index) => (
                <article key={`${message.role}-${index}`} className="ck-hero-turn" data-role={message.role}>
                  <p className="ck-hero-turn-label">{message.role === "user" ? "You" : "ContextKit"}</p>
                  {message.role === "assistant" ? <GuideChatAnswer content={message.content} /> : <p>{message.content}</p>}
                </article>
              ))}
              {pending ? (
                <div className="ck-hero-thinking" role="status">
                  <p className="ck-hero-turn-label">ContextKit</p>
                  <p className="ck-hero-thinking-copy">
                    <span className="ck-hero-thinking-dots" aria-hidden="true"><i /><i /><i /></span>
                    Thinking through the ContextKit guide
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
          <p role="status" className={notice ? "ck-hero-composer-status" : "sr-only"}>{notice}</p>
          <input
            className="ck-hero-composer-placeholder"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={GUIDE_CHAT_PLACEHOLDER}
            aria-label={GUIDE_CHAT_PLACEHOLDER}
            maxLength={GUIDE_CHAT_MAX_QUESTION_CHARS}
            disabled={pending || Boolean(exhaustedQuota)}
            autoComplete="off"
          />
          <div className="ck-hero-composer-bar">
            <div className="ck-hero-suggestions" role="group" aria-label="Suggested questions">
              {guideSuggestions.map(({ question, shortLabel }) => (
                <button key={question} type="button" className="ck-hero-chip ck-hero-suggestion" aria-label={question}
                  onClick={() => void askGuide(question, false)} disabled={pending || Boolean(exhaustedQuota)}>
                  <span className="ck-hero-suggestion-full">{question}</span>
                  <span className="ck-hero-suggestion-short">{shortLabel}</span>
                </button>
              ))}
            </div>
            <button type="submit" className="ck-hero-send" aria-label="Ask ContextKit" disabled={pending || Boolean(exhaustedQuota) || !draft.trim()}>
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
