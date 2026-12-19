"use client";

import { Check, Copy } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

export function CodeBlock({ code, variant = "snippet", scrollLabel }: {
  code: string;
  variant?: "snippet" | "api-key" | "prompt";
  scrollLabel?: string;
}) {
  const isKey = variant === "api-key";
  const copyLabel = isKey ? "Copy key" : variant === "prompt" ? "Copy prompt" : "Copy code";
  const toolbarLabel = isKey ? "Secret key" : variant === "prompt" ? "Agent prompt" : "Snippet";
  const scrollHeight = variant === "prompt" ? "max-h-64" : "h-44";
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const snippet = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      if (snippet.current) {
        snippet.current.focus({ preventScroll: true });
        window.getSelection()?.selectAllChildren(snippet.current);
      }
      setCopyState("failed");
    }
  }

  return (
    <div className="ck-console min-w-0 max-w-full overflow-hidden">
      <div className="ck-code-toolbar flex flex-wrap items-center justify-end gap-x-2 px-2 sm:px-3">
        <span className="ck-kicker mr-auto pl-1 text-mint">{toolbarLabel}</span>
        <span role="status" className="pl-2 text-xs text-muted-ink">
          {copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy manually" : ""}
        </span>
        <button
          type="button"
          aria-label={copyLabel}
          onClick={() => void copyCode()}
          className="ck-button ck-button--quiet ck-button--compact my-1 text-white/80"
        >
          {copyState === "copied" ? <Check className="h-3.5 w-3.5 text-mint" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          {variant === "snippet" ? "Copy" : copyLabel}
        </button>
      </div>
      <pre
        ref={snippet}
        role={scrollLabel ? "region" : undefined}
        aria-label={scrollLabel}
        tabIndex={scrollLabel ? 0 : -1}
        onBlur={() => setCopyState("idle")}
        className={`code-block focus-visible:-outline-offset-2 focus-visible:outline-mint${scrollLabel ? ` ${scrollHeight} overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable]` : ""}`}
      >
        <code className={isKey ? "select-all" : undefined}>{code}</code>
      </pre>
    </div>
  );
}
