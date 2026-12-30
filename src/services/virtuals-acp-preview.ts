import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { acpIntentId, acpOperationSpec, acpRequirementSchema, parseAcpInput, type AcpOperation } from "@/lib/virtuals-acp-catalog";
import { acpJobId, acpPreviewChainId, acpWallet } from "@/lib/virtuals-acp-history";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV, type LockedKV } from "@/storage/app-kv";

const intentLifetime = 15 * 60 * 1000;
const resultLifetime = 60 * 60 * 1000;
const maxPayload = 2 * 1024 * 1024;

export type AcpJobRef = { chainId: number; jobId: string };
type Budget = { asset: "USDC"; amountMicros: number };
type JobState = "open" | "budget_set" | "funded" | "submitted" | "completed" | "rejected" | "expired";

export type AcpJobTerms = {
  intentId: string;
  client: string;
  provider: string;
  operation: AcpOperation;
  budget: Budget;
  deliverable: string;
};

export type AcpFixtureJob = AcpJobRef & {
  provider: string;
  client: string;
  requirement: unknown;
  status: JobState;
  budget?: Budget;
  confirmedFunding?: boolean;
  confirmedSettlement?: boolean;
  deliverable?: string;
};

export type AcpFixtureTransport = {
  mode: "fixture-only";
  read(ref: AcpJobRef): Promise<AcpFixtureJob | null>;
  quote(ref: AcpJobRef, budget: Budget, terms: AcpJobTerms): Promise<void>;
  submit(ref: AcpJobRef, deliverable: string, terms: AcpJobTerms): Promise<void>;
};

export type AcpTestnetTransport = Omit<AcpFixtureTransport, "mode"> & {
  mode: "base-sepolia-testnet";
  corroborate(ref: AcpJobRef, terms: AcpJobTerms): Promise<AcpFixtureJob | null>;
};

type Owner = { id: string; keyId: string };
type IntentState = "prepared" | "quoting" | "quoted" | "executing" | "ready" | "submitting" | "submitted" | "completed" | "closed";
type Intent = {
  id: string;
  provider: string;
  client: string;
  operation: AcpOperation;
  body: Record<string, unknown>;
  owner?: Owner;
  resultSecretHash?: string;
  acceptUntil: number;
  retainUntil: number;
  state: IntentState;
  job?: AcpJobRef;
  resultJson?: string;
};

export type AcpPreviewExecution = {
  operation: AcpOperation;
  route: string;
  body: Record<string, unknown>;
  idempotencyKey: string;
  owner?: Owner;
};

type AcpExecutionResult = { fulfilled: true; data: unknown } | { fulfilled: false };

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function matchesJob(a: AcpJobRef | undefined, b: AcpJobRef) {
  return a?.chainId === b.chainId && a.jobId === b.jobId;
}

type Action = "quote" | "execute" | "submit" | "waiting" | "completed" | "ignored" | "review";
type Outcome = Exclude<Action, "quote" | "execute" | "submit"> | "quoted" | "submitted";

type ProcessorOptions = {
  expectedProvider: string;
  store: AppKV;
  apiKeys: Pick<ApiKeyService, "authenticate" | "isLiveWriteKey">;
  transport: AcpFixtureTransport | AcpTestnetTransport;
  execute(input: AcpPreviewExecution): Promise<AcpExecutionResult>;
  canExecute?(operation: AcpOperation, owner?: Owner): Promise<boolean>;
  now?: () => number;
};

export class VirtualsAcpProcessor {
  private readonly provider: string;
  private readonly namespace: string;

  constructor(private readonly deps: ProcessorOptions) {
    const provider = acpWallet(deps.expectedProvider);
    if (!provider || !["fixture-only", "base-sepolia-testnet"].includes(deps.transport.mode) ||
      (deps.transport.mode === "base-sepolia-testnet" && process.env.NODE_ENV !== "test")) throw new Error("acp_processor_configuration");
    this.provider = provider;
    this.namespace = deps.transport.mode === "fixture-only" ? "virtuals-acp-preview" : "virtuals-acp-testnet";
  }

  async prepare(input: { operation: string; body: unknown; clientWallet: string; apiKey?: string }) {
    const operation = acpOperationSpec(input.operation);
    const client = acpWallet(input.clientWallet);
    if (!operation || !client || client === this.provider) throw new Error("invalid_acp_intent");
    const owner = input.apiKey ? await this.owner(input.apiKey) : undefined;
    if (operation.accountRequired && !owner) throw new Error("acp_account_required");
    if (!operation.accountRequired && input.apiKey) throw new Error("acp_anonymous_operation");
    const body = parseAcpInput(operation.operation, input.body);
    if (Buffer.byteLength(JSON.stringify(body)) > maxPayload) throw new Error("acp_input_too_large");
    const id = "aci_" + randomBytes(24).toString("hex");
    const resultSecret = !owner ? randomBytes(32).toString("hex") : undefined;
    const now = this.now();
    const intent: Intent = {
      id, provider: this.provider, client, operation: operation.operation, body, owner,
      ...(resultSecret && { resultSecretHash: digest(resultSecret) }),
      acceptUntil: now + intentLifetime, retainUntil: now + resultLifetime, state: "prepared"
    };
    await this.deps.store.set(this.intentKey(id), intent, new Date(intent.retainUntil));
    return { requirement: { intentId: id }, resultSecret, priceMicros: operation.priceMicros };
  }

  async handle(ref: AcpJobRef): Promise<Outcome> {
    if (ref.chainId !== acpPreviewChainId || acpJobId(ref.jobId) !== ref.jobId) return "ignored";
    let job: AcpFixtureJob | null;
    try { job = await this.deps.transport.read(ref); }
    catch { return "review"; }
    if (!job || !matchesJob(job, ref) || acpWallet(job.provider) !== this.provider) return "ignored";
    const requirement = acpRequirementSchema.safeParse(job.requirement);
    if (!requirement.success) return "ignored";
    const key = this.intentKey(requirement.data.intentId);
    const intent = await this.deps.store.get<Intent>(key);
    if (!intent || intent.provider !== this.provider || acpWallet(job.client) !== intent.client || intent.retainUntil <= this.now()) return "ignored";
    const spec = acpOperationSpec(intent.operation);
    if (!spec) return "review";
    const budget: Budget = { asset: "USDC", amountMicros: spec.priceMicros };
    const deliverable = JSON.stringify({
      type: this.deps.transport.mode === "fixture-only" ? "contextkit-preview-result" : "contextkit-testnet-result",
      intentId: intent.id, operation: intent.operation
    });
    const terms = { intentId: intent.id, operation: intent.operation, client: intent.client, provider: this.provider, budget, deliverable };
    if (this.deps.transport.mode === "base-sepolia-testnet") {
      try { job = await this.deps.transport.corroborate(ref, terms); }
      catch { return "review"; }
      if (!job) return "waiting";
      const confirmedRequirement = acpRequirementSchema.safeParse(job.requirement);
      if (!matchesJob(job, ref) || acpWallet(job.provider) !== this.provider || acpWallet(job.client) !== intent.client ||
        !confirmedRequirement.success || confirmedRequirement.data.intentId !== intent.id) return "ignored";
    }
    const currentJob = job;
    if (intent.owner && (currentJob.status === "open" || currentJob.status === "funded")
      && !await this.deps.apiKeys.isLiveWriteKey(intent.owner.keyId, intent.owner.id)) return "ignored";
    if ((currentJob.status === "open" || currentJob.status === "funded") &&
      this.deps.canExecute && !await this.deps.canExecute(intent.operation, intent.owner)) return "waiting";

    const decide = async () => this.deps.store.withLocks([key, this.jobKey(ref)], async (store): Promise<Action> => {
      const current = await store.get<Intent>(key);
      if (!current) return "ignored";
      return this.plan(store, current, ref, currentJob, terms);
    });
    const action = await decide();
    try {
      if (action === "quote") {
        await this.deps.transport.quote(ref, budget, terms);
        await this.advance(intent.id, "quoting", "quoted");
        return "quoted";
      }
      if (action === "execute") {
        const result = await this.deps.execute({
          operation: intent.operation, route: spec.route, body: intent.body, owner: intent.owner,
          idempotencyKey: "acp_" + digest(this.namespace + ":" + ref.chainId + ":" + ref.jobId + ":" + intent.id)
        });
        if (!result.fulfilled) return "review";
        const resultJson = JSON.stringify(result.data);
        if (!resultJson || Buffer.byteLength(resultJson) > maxPayload) return "review";
        await this.advance(intent.id, "executing", "ready", resultJson);
        return this.handle(ref);
      }
      if (action === "submit") {
        await this.deps.transport.submit(ref, deliverable, terms);
        await this.advance(intent.id, "submitting", "submitted");
        return "submitted";
      }
      return action;
    } catch {
      // An uncertain effect is never retried from an event alone.
      return "review";
    }
  }

  async result(id: string, credential: { apiKey?: string; resultSecret?: string }) {
    if (!acpIntentId.safeParse(id).success) return null;
    const intent = await this.deps.store.get<Intent>(this.intentKey(id));
    if (!intent || intent.state !== "completed" || !intent.resultJson || intent.retainUntil <= this.now()) return null;
    if (intent.owner) {
      const owner = credential.apiKey ? await this.owner(credential.apiKey) : undefined;
      if (owner?.id !== intent.owner.id) return null;
    } else {
      if (!credential.resultSecret || !/^[a-f0-9]{64}$/.test(credential.resultSecret) || !intent.resultSecretHash ||
        !timingSafeEqual(Buffer.from(digest(credential.resultSecret), "hex"), Buffer.from(intent.resultSecretHash, "hex"))) return null;
    }
    return { operation: intent.operation, data: JSON.parse(intent.resultJson) as unknown };
  }

  private async plan(store: LockedKV, intent: Intent, ref: AcpJobRef, job: AcpFixtureJob, terms: AcpJobTerms): Promise<Action> {
    const { budget } = terms;
    const bound = await store.get<string>(this.jobKey(ref));
    if ((bound && bound !== intent.id) || (intent.job && !matchesJob(intent.job, ref))) return "ignored";
    if (intent.state === "completed") return "completed";
    if (intent.state === "closed") return "ignored";
    if (job.status === "open" && intent.state === "prepared" && this.now() < intent.acceptUntil) {
      await store.set(this.jobKey(ref), intent.id, new Date(intent.retainUntil));
      await this.save(store, intent, "quoting", { job: ref });
      return "quote";
    }
    if (bound !== intent.id || !matchesJob(intent.job, ref)) return "ignored";
    if (job.status === "rejected" || job.status === "expired") {
      await this.save(store, intent, "closed", { resultJson: undefined });
      return "ignored";
    }
    if (job.status === "open") return "waiting";
    if (job.budget?.asset !== budget.asset || job.budget.amountMicros !== budget.amountMicros) return "review";
    if (job.status === "budget_set") {
      if (intent.state === "quoting") await this.save(store, intent, "quoted");
      return "waiting";
    }
    if (job.status === "funded" && job.confirmedFunding === true) {
      if (intent.state === "quoted" || intent.state === "quoting") {
        if (this.now() >= intent.acceptUntil) return "review";
        await this.save(store, intent, "executing");
        return "execute";
      }
      if (intent.state === "ready" && intent.resultJson) {
        await this.save(store, intent, "submitting");
        return "submit";
      }
      return intent.state === "executing" || intent.state === "submitting" ? "review" : "waiting";
    }
    if ((job.status === "submitted" || job.status === "completed") && job.confirmedFunding === true &&
      job.deliverable === terms.deliverable && (intent.state === "submitting" || intent.state === "submitted") && intent.resultJson) {
      if (job.status === "completed" && job.confirmedSettlement === true) {
        await this.save(store, intent, "completed");
        return "completed";
      }
      if (intent.state === "submitting") await this.save(store, intent, "submitted");
      return "waiting";
    }
    return "review";
  }

  private async advance(id: string, from: IntentState, state: IntentState, resultJson?: string) {
    const key = this.intentKey(id);
    return this.deps.store.withLock(key, async store => {
      const intent = await store.get<Intent>(key);
      if (intent?.state === from) await this.save(store, intent, state, resultJson ? { resultJson } : {});
    });
  }

  private async owner(apiKey: string) {
    const record = await this.deps.apiKeys.authenticate(apiKey);
    return record?.ownerId && record.environment === "live" && record.scopes.includes("context:write") && !record.revokedAt
      ? { id: record.ownerId, keyId: record.id } : undefined;
  }

  private intentKey(id: string) { return this.namespace + ":intent:" + id; }
  private jobKey(ref: AcpJobRef) { return this.namespace + ":job:" + ref.chainId + ":" + ref.jobId; }
  private save(store: LockedKV, intent: Intent, state: IntentState, extra: Partial<Pick<Intent, "job" | "resultJson">> = {}) {
    return store.set(this.intentKey(intent.id), { ...intent, ...extra, state }, new Date(intent.retainUntil));
  }
  private now() { return this.deps.now?.() ?? Date.now(); }
}

export class VirtualsAcpPreview extends VirtualsAcpProcessor {
  constructor({ executeFixture, ...deps }: Omit<ProcessorOptions, "transport" | "execute"> & {
    transport: AcpFixtureTransport;
    executeFixture(input: AcpPreviewExecution): Promise<AcpExecutionResult>;
  }) {
    super({ ...deps, execute: executeFixture });
  }
}
