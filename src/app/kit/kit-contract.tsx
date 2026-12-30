"use client";

import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./kit.module.css";

export function KitContract({ address, explorerUrl }: { address: string; explorerUrl: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const addressText = useRef<HTMLElement>(null);

  useEffect(() => {
    if (state !== "copied") return;
    const timeout = window.setTimeout(() => setState("idle"), 2200);
    return () => window.clearTimeout(timeout);
  }, [state]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setState("copied");
    } catch {
      if (addressText.current) window.getSelection()?.selectAllChildren(addressText.current);
      setState("failed");
    }
  }

  return (
    <div className={styles.contract}>
      <a className={styles.contractLink} href={explorerUrl} target="_blank" rel="noreferrer" aria-label={`Base contract ${address} on BaseScan`}>
        <span>Base</span><code ref={addressText}>{address}</code><ArrowUpRight aria-hidden="true" />
      </a>
      <button className={styles.contractCopy} type="button" aria-label="Copy $KIT contract address" onClick={copyAddress}>
        {state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span>{state === "copied" ? "Copied" : state === "failed" ? "Retry" : "Copy"}</span>
      </button>
      <span className="sr-only" role="status">
        {state === "copied" ? "Contract address copied." : state === "failed" ? "Could not access the clipboard. Copy the selected address manually." : ""}
      </span>
    </div>
  );
}
