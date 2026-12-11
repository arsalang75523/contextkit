import { createHash } from "node:crypto";
import { z } from "zod";

export const firstCampaign = "make-your-ai-agent-earn";
export const slugSchema = z.string().regex(/^[a-z][a-z0-9-]{2,59}$/);
export const rulesSchema = z
  .object({
    days: z.number().int().min(1).max(90),
    prizes: z.array(z.number().int().min(1).max(10000)).min(1).max(10),
    countRepeats: z.boolean()
  })
  .strict()
  .refine((r) => r.prizes.every((p, i) => !i || p <= r.prizes[i - 1]), "Prizes must be in rank order");
export type Rules = z.infer<typeof rulesSchema>;
export const initialRules: Rules = { days: 5, prizes: [15, 10, 5], countRepeats: false };
export const entrySchema = z
  .object({
    alias: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{1,31}$/),
    marketplace: z.string().regex(/^https:\/\/contextkit\.pro\/marketplace\/exp_[a-f0-9]{24}$/),
    share: z.string().regex(/^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/[1-9][0-9]{0,21}$/)
  })
  .strict();
export type Entry = {
  owner: string;
  alias: string;
  skill: string;
  name: string;
  created: string;
  published: string;
  public: boolean;
  wallet?: string;
};
export type Sale = {
  id: string;
  seller: string;
  skill: string;
  buyer: string;
  strength: string;
  usd: string;
  bought: string;
  completed: string;
  proof: string;
  verified: boolean;
  voided: boolean;
};
export const within = (date: string, start: number, end: number) =>
  Date.parse(date) >= start && Date.parse(date) < end;
function micros(value: string) {
  if (!/^(0|[1-9]\d{0,5})(\.\d{1,6})?$/.test(value)) return 0;
  const [whole, part = ""] = value.split(".");
  return Number(whole) * 1e6 + Number(part.padEnd(6, "0"));
}
export function leaderboard(
  slug: string,
  rules: Rules,
  start: number,
  end: number,
  entries: Entry[],
  sales: Sale[],
  enrolled: Pick<Entry, "owner" | "alias">[] = []
) {
  const participants = new Map<
    string,
    {
      handle: string;
      alias: string;
      skills: { id: string; name: string }[];
      sales: number;
      volumeMicros: number;
      first: number;
    }
  >();
  const empty = (e: Pick<Entry, "owner" | "alias">) => ({
    handle: createHash("sha256")
      .update(slug + ":" + e.owner)
      .digest("hex")
      .slice(0, 12),
    alias: e.alias,
    skills: [] as { id: string; name: string }[],
    sales: 0,
    volumeMicros: 0,
    first: Infinity
  });
  for (const e of enrolled) participants.set(e.owner, empty(e));
  const skills = new Map<string, Entry>();
  for (const e of entries) {
    if (
      !e.public ||
      !within(e.created, start, end) ||
      !within(e.published, start, end) ||
      Date.parse(e.published) < Date.parse(e.created)
    )
      continue;
    const p = participants.get(e.owner) ?? empty(e);
    if (skills.has(e.skill)) continue;
    p.skills.push({ id: e.skill, name: e.name });
    skills.set(e.skill, e);
    participants.set(e.owner, p);
  }
  // Stable order makes the first independent sale independent of database row order.
  const seen = new Set<string>(),
    proofs = new Set<string>(),
    buyers = new Set<string>(),
    licenses = new Set<string>();
  const audit = { independent: 0, repeat: 0, self: 0, excluded: 0 };
  for (const s of [...sales].sort(
    (a, b) => Date.parse(a.completed) - Date.parse(b.completed) || a.id.localeCompare(b.id)
  )) {
    const e = skills.get(s.skill),
      price = micros(s.usd);
    if (
      !e ||
      e.owner !== s.seller ||
      !s.verified ||
      s.voided ||
      !price ||
      !s.proof ||
      !s.id ||
      !within(s.bought, start, end) ||
      !within(s.completed, start, end) ||
      Date.parse(s.bought) < Date.parse(e.published) ||
      Date.parse(s.completed) < Date.parse(s.bought) ||
      !(
        (s.strength === "account" && /^acct_[a-f0-9]+$/.test(s.buyer)) ||
        (s.strength === "wallet" && /^wallet:0x[a-f0-9]{40}$/i.test(s.buyer))
      )
    ) {
      audit.excluded++;
      continue;
    }
    const license = s.buyer.toLowerCase() + ":" + s.skill;
    if (seen.has(s.id) || proofs.has(s.proof.toLowerCase()) || licenses.has(license)) {
      audit.excluded++;
      continue;
    }
    licenses.add(license);
    seen.add(s.id);
    proofs.add(s.proof.toLowerCase());
    if (s.buyer === e.owner || (e.wallet && s.buyer.toLowerCase() === "wallet:" + e.wallet.toLowerCase())) {
      audit.self++;
      continue;
    }
    const buyerKey = s.seller + ":" + s.buyer.toLowerCase(),
      repeat = buyers.has(buyerKey);
    audit[repeat ? "repeat" : "independent"]++;
    buyers.add(buyerKey);
    if (repeat && !rules.countRepeats) continue;
    const p = participants.get(s.seller)!;
    p.sales++;
    p.volumeMicros += price;
    p.first = Math.min(p.first, Date.parse(s.completed));
  }
  const rows = [...participants.values()]
    .sort(
      (a, b) =>
        b.sales - a.sales ||
        b.volumeMicros - a.volumeMicros ||
        a.first - b.first ||
        a.handle.localeCompare(b.handle)
    )
    .map((p, i) => ({
      handle: p.handle,
      alias: p.alias,
      sales: p.sales,
      volumeMicros: p.volumeMicros,
      skills: p.skills.sort((a, b) => a.id.localeCompare(b.id)),
      rank: i + 1,
      prize: p.sales > 0 ? (rules.prizes[i] ?? 0) : 0
    }));
  return {
    board: {
      participants: rows.length,
      skills: skills.size,
      sales: rows.reduce((n, p) => n + p.sales, 0),
      volumeMicros: rows.reduce((n, p) => n + p.volumeMicros, 0),
      rows
    },
    audit
  };
}
export type Board = ReturnType<typeof leaderboard>["board"];
