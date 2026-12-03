"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

export function CodeBlock({ code }: { code: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-line bg-ink/70">
      <div className="flex flex-wrap items-center justify-end gap-x-2 border-b border-line px-1 sm:px-2">
        <span role="status" className="pl-2 text-xs text-white/60">
          {copyState === "copied" ? "Copied" : copyState === "failed" ? "Select the code to copy it." : ""}
        </span>
        <button
          type="button"
          aria-label="Copy code"
          onClick={() => void copyCode()}
          className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-medium text-white/75 transition hover:text-white focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-mint"
        >
          {copyState === "copied" ? <Check className="h-3.5 w-3.5 text-mint" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          Copy
        </button>
      </div>
      <pre className="code-block">
        <code>{code}</code>
      </pre>
    </div>
  );
}
