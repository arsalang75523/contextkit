"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { ArrowUpRight, Copy, Download, Share2, X } from "lucide-react";
import { skillShareLinks, type SkillShareRef } from "@/lib/skill-sharing";

type Props = SkillShareRef & { compact?: boolean };
type Preview = { blob: Blob; url: string };

export function SkillShareButton({ compact, ...skill }: Props) {
  const [open, setOpen] = useState(false);
  const dialogId = useId();
  return <>
    <button type="button" aria-label={`Share ${skill.name}`} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? dialogId : undefined} onClick={() => setOpen(true)}
      className={`ck-button ck-button--secondary relative z-[1] ${compact ? "ck-button--compact !min-h-11" : ""}`}>
      <Share2 aria-hidden="true" className="h-4 w-4" /> Share
    </button>
    {open ? <ShareDialog skill={skill} id={dialogId} onClose={() => setOpen(false)} /> : null}
  </>;
}

function ShareDialog({ skill, id, onClose }: { skill: SkillShareRef; id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const { url, imagePath } = skillShareLinks(skill);
  const filename = (skill.name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90) || "contextkit-skill") + ".png";
  const caption = `${skill.name} · ${skill.version} on ContextKit`;
  const xIntent = "https://twitter.com/intent/tweet?" + new URLSearchParams({ text: caption, url });
  const native = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    // Load one public PNG on demand; use the same bytes for preview, download and native sharing.
    void (async () => {
      try {
        const res = await fetch(imagePath, { credentials: "omit", redirect: "error", signal: controller.signal });
        if (!res.ok || res.headers.get("content-type")?.split(";")[0] !== "image/png") throw new Error();
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({ blob, url: objectUrl });
      } catch { if (!controller.signal.aborted) setImageFailed(true); }
    })();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [imagePath]);

  async function copy() {
    try { await navigator.clipboard.writeText(url); setNotice("Link copied."); }
    catch { input.current?.focus(); input.current?.select(); setNotice("Link selected. Use your browser's Copy command."); }
  }
  async function share() {
    const link = { title: skill.name, text: caption, url };
    try {
      const file = preview && typeof File !== "undefined" ? new File([preview.blob], filename, { type: "image/png" }) : null;
      const withImage = file ? { ...link, files: [file] } : null;
      await navigator.share(withImage && navigator.canShare?.(withImage) ? withImage : link);
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setNotice("Sharing is unavailable here. Copy the link or save the image instead.");
    }
  }
  return <dialog ref={dialog} id={id} onClose={onClose} aria-labelledby={id + "-title"}
    onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-line bg-carbon p-0 text-white shadow-xl backdrop:bg-scrim/55">
    <div className="space-y-4 p-4 text-left sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="ck-kicker text-cobalt">Marketplace / Share</p>
          <h2 id={id + "-title"} className="mt-1 break-words text-lg font-semibold">{skill.name}</h2></div>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close share dialog"
          className="ck-button ck-button--quiet ck-button--compact min-h-11 w-11 shrink-0"><X aria-hidden="true" className="h-4 w-4" /></button>
      </div>
      <div className="flex aspect-[1200/630] items-center justify-center overflow-hidden rounded-md border border-line bg-ink/60">
        {preview ? <Image unoptimized src={preview.url} width={1200} height={630} alt={`Share card for ${skill.name}, version ${skill.version}`} className="block h-auto w-full" />
          : <p role="status" className="px-4 text-center text-sm text-muted-ink">{imageFailed ? "Image unavailable. You can still copy the listing link." : "Preparing the share image..."}</p>}
      </div>
      <div><label htmlFor={id + "-link"} className="ck-kicker text-muted-ink">Public listing link</label>
        <input ref={input} id={id + "-link"} value={url} readOnly onFocus={e => e.target.select()}
          className="mt-1 w-full min-w-0 rounded-md border border-line bg-transparent px-3 py-2 font-mono text-xs" /></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="ck-button ck-button--primary ck-button--compact"><Copy aria-hidden="true" className="h-4 w-4" /> Copy link</button>
        {native ? <button type="button" onClick={share} className="ck-button ck-button--secondary ck-button--compact"><Share2 aria-hidden="true" className="h-4 w-4" /> Share via...</button> : null}
        <a href={xIntent} target="_blank" rel="noopener noreferrer" className="ck-button ck-button--quiet ck-button--compact">Post on X <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></a>
        {preview ? <a href={preview.url} download={filename} className="ck-button ck-button--quiet ck-button--compact"><Download aria-hidden="true" className="h-4 w-4" /> Save PNG</a> : null}
      </div>
      <p role="status" aria-live="polite" className="empty:hidden text-xs text-muted-ink">{notice}</p>
    </div>
  </dialog>;
}
