"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircle, Send, Star } from "lucide-react";

export function SkillReviewForm({ skillId }: { skillId: string }) {
  const router = useRouter();
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setStatus("");
    try {
      const response = await fetch(`/api/dashboard/skills/${skillId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, title: title.trim() || undefined, body })
      });
      const payload = await response.json() as { error?: { message?: string } };
      if (!response.ok) {
        setStatus(payload.error?.message ?? "Review could not be submitted.");
        return;
      }
      setTitle("");
      setBody("");
      setStatus("Review saved. Marketplace reputation updated.");
      router.refresh();
    } catch {
      setStatus("Network error. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="min-w-0 rounded-[1.25rem] border border-line bg-white/[0.025] p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-mint">Buyer signal</p>
          <h2 className="mt-2 text-xl font-semibold text-white">Review this skill</h2>
        </div>
        <fieldset className="min-w-0 sm:shrink-0">
          <legend className="sr-only">Rating</legend>
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((value) => (
              <label key={value} className="relative cursor-pointer">
                <input type="radio" name="rating" value={value} checked={rating === value} onChange={() => setRating(value)} className="peer sr-only" />
                <span className="sr-only">{value} {value === 1 ? "star" : "stars"}</span>
                <span className="grid h-11 w-11 place-items-center rounded-md transition hover:bg-white/[0.06] peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-mint/60">
                  <Star aria-hidden="true" className={`h-5 w-5 ${value <= rating ? "fill-amber text-amber" : "text-muted-ink"}`} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:mt-5">
        <label className="min-w-0">
          <span className="mb-1.5 block text-sm text-muted-ink">Short verdict (optional)</span>
          <input
            name="title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={100}
            className="block h-11 w-full min-w-0 rounded-xl border border-line bg-ink/70 px-3 text-base text-white outline-none focus:border-mint/55 focus:ring-2 focus:ring-mint/20 sm:px-4 lg:text-sm"
          />
        </label>
        <label className="min-w-0">
          <span className="mb-1.5 block text-sm text-muted-ink">Your review</span>
          <textarea
            name="body"
            required
            minLength={8}
            maxLength={1200}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            wrap="soft"
            placeholder="What worked, what was reproducible, and where should another agent be careful?"
            className="block min-h-28 w-full min-w-0 resize-y overflow-y-auto rounded-xl border border-line bg-ink/70 p-3 text-base leading-6 text-white outline-none [overflow-wrap:anywhere] placeholder:text-muted-ink focus:border-mint/55 focus:ring-2 focus:ring-mint/20 sm:p-4 lg:text-sm"
          />
        </label>
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs leading-5 text-muted-ink">Login is required. Reviews linked to a ContextKit purchase receive a verified badge.</p>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-stretch gap-2 sm:flex sm:shrink-0">
          <Link href="/dashboard/login" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line px-3 text-sm text-muted-ink transition hover:text-white focus-visible:ring-2 focus-visible:ring-mint/60">Login</Link>
          <button type="submit" disabled={submitting} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-mint px-3 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-mint/60 disabled:cursor-wait disabled:opacity-60 sm:px-4">
            {submitting ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <Send className="h-4 w-4 shrink-0" />}
            Submit review
          </button>
        </div>
      </div>
      <p className={status ? "mt-4 rounded-lg border border-line bg-ink/50 px-3 py-2 text-sm text-muted-ink [overflow-wrap:anywhere]" : "sr-only"} role="status">{status}</p>
    </form>
  );
}
