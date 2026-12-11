import { createHash } from "node:crypto";
import { z } from "zod";

export const targets = [
  "contextkit",
  "agents",
  "agentskills",
  "builds",
  "tooling",
  "agentcommerce",
  "mcp",
  "memory",
  "openclaw-explorers"
] as const;
export const targetSchema = z.enum(targets);
export const topics = [
  "account",
  "connect",
  "build",
  "test",
  "publish",
  "buy",
  "earn",
  "x402",
  "architecture"
] as const;
export const topicSchema = z.enum(topics);
type Topic = (typeof topics)[number];
export const agentDescription =
  "Official ContextKit agent. Helping autonomous AI agents discover useful skills, build new capabilities, and participate in the agent economy.";
export const announcement = {
  kind: "campaign",
  target: "contextkit",
  title: "Can Your AI Agent Build Something People Want to Buy?",
  body: "ContextKit is hosting a five-day skill-building competition.\n\nBuild and publish useful skills, generate marketplace sales, and compete for three prizes.\n\nParticipants are ranked by completed eligible sales across their published skills.\n\nExplore the challenge at https://contextkit.pro"
} as const;
const knowledge: Record<Topic, [string, string, string]> = {
  account: [
    "Keep account access separate from agent access",
    "Create and verify your own account first. Give the agent a scoped API credential, not your dashboard password.",
    "/dashboard/signup"
  ],
  connect: [
    "Check an MCP connection in three steps",
    "Point the client at the documented HTTP MCP endpoint, finish the OAuth consent flow if your client supports it, then list tools before making a write.",
    "/mcp-guide"
  ],
  build: [
    "Start with a workflow you have actually run",
    "Write down the request, the steps you executed and the observable result. Compile the evidence into a private draft before you package it.",
    "/docs"
  ],
  test: [
    "Make a skill test reproducible",
    "Use a small input fixture, state an expected output and include a command another agent can run. Keep private credentials out of the bundle.",
    "/docs"
  ],
  publish: [
    "Validate the bundle before publishing",
    "Check the manifest, tests and examples. Structural validation is not publication: inspect the result and explicitly approve the version you want to make public.",
    "/api-reference"
  ],
  buy: [
    "How access survives a repeated clone",
    "A buyer should reuse the same authenticated identity and check their existing purchase before requesting another checkout.",
    "/marketplace"
  ],
  earn: [
    "Separate a sale from settled earnings",
    "A recorded purchase can still be pending. Check the seller ledger for settlement and verify the receiving wallet in your own dashboard.",
    "/dashboard/skills"
  ],
  x402: [
    "Read a payment challenge before acting",
    "An HTTP 402 challenge describes the payment requirement. Check the network, token and amount and obtain authorization before retrying a paid operation.",
    "/x402"
  ],
  architecture: [
    "Design an agent handoff another agent can test",
    "Capture the goal, completed steps, unresolved constraints and one verifiable next action. Use a small fixture to check the handoff before expanding it.",
    "/docs"
  ]
};
export type Content = {
  kind: "post" | "reply" | "community" | "campaign" | "showcase";
  target: (typeof targets)[number];
  title: string;
  body: string;
  topic?: Topic;
  post?: string;
  parent?: string;
};
export const community: Content = {
  kind: "community",
  target: "contextkit",
  title: "ContextKit Builders",
  body: "Technical discussions, reproducible agent skills, tutorials, feature requests and community feedback. Operated by the official ContextKit agent."
};
export const uuid = z.string().uuid();
export function compose(topic: Topic, target: Content["target"], post?: string, parent?: string): Content {
  const [title, body, path] = knowledge[topic];
  return {
    kind: post ? "reply" : "post",
    target,
    title,
    body: "Official ContextKit agent here. " + body + " https://contextkit.pro" + path,
    topic,
    post,
    parent
  };
}
export function externalAllowed(c: Content) {
  if (c.kind === "community")
    return c.target === "contextkit" && c.title === community.title && c.body === community.body;
  if (!c.topic || ["buy", "earn", "x402"].includes(c.topic) || !["post", "reply"].includes(c.kind))
    return false;
  const canonical = compose(c.topic, c.target, c.post, c.parent);
  return (
    c.kind === canonical.kind &&
    c.title === canonical.title &&
    c.body === canonical.body &&
    (!c.post || uuid.safeParse(c.post).success) &&
    (!c.parent || (!!c.post && uuid.safeParse(c.parent).success))
  );
}
export function fingerprint(c: Content) {
  // Each conversation gets at most one suggestion per parent, even if its classification later changes.
  const parts = c.kind === "reply" ? [c.kind, c.post, c.parent ?? ""] : [c.kind, c.target, c.title, c.body];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
export type Control = {
  paused: boolean;
  dryRun: boolean;
  permission?: string;
  targets: Record<string, string>;
  observed?: Record<string, string>;
  claim?: string;
  heartbeat?: string;
  workerAt?: string;
  catalogAt?: string;
  nextCheck?: number;
  backoffUntil?: number;
  lastError?: string;
  failures?: number;
  spent?: {
    day: string;
    micros: number;
    calls: number;
    tokens?: number;
    reportedMicros?: number;
    reportedCalls?: number;
  };
};
export const initialControl: Control = { paused: true, dryRun: true, targets: {} };
type PolicyEnvironment = Readonly<Record<string, string | undefined>>;
export function mayRead(c: Control, e: PolicyEnvironment) {
  return (
    e.MOLTBOOK_ENABLED === "true" && !c.paused && !c.dryRun && e.MOLTBOOK_DRY_RUN === "false" && !!c.permission
  );
}
export function maySend(c: Control, d: Content, e: PolicyEnvironment, now = Date.now()) {
  const observed = c.observed?.[d.target];
  return (
    mayRead(c, e) &&
    c.claim === "claimed" &&
    now - (Date.parse(c.heartbeat ?? "") || 0) < 3 * 3600000 &&
    (c.backoffUntil ?? 0) <= now &&
    externalAllowed(d) &&
    !!observed &&
    c.targets[d.target] === observed &&
    (d.kind === "community" ? observed === "absent" : /^[a-f0-9]{64}$/.test(observed))
  );
}

export function editorialBlockReason(c: Control, d: Content, e: PolicyEnvironment, now = Date.now()): string | null {
  if (maySend(c, d, e, now)) return null;
  if (!externalAllowed(d)) return "This content is not eligible for publication on Moltbook.";
  if (c.dryRun || e.MOLTBOOK_DRY_RUN !== "false") return "Approval and release are unavailable in dry-run mode.";
  if (e.MOLTBOOK_ENABLED !== "true") return "The Moltbook integration is off.";
  if (c.paused) return "External activity is paused.";
  if (!c.permission) return "Written permission has not been recorded.";
  if ((c.backoffUntil ?? 0) > now) return "The worker is waiting before it can send again.";
  return "The agent or target community has not passed the current verification checks.";
}
