import { acpPreviewChainId } from "@/lib/virtuals-acp-history";
import type { AcpFixtureJob, AcpFixtureTransport, AcpJobRef } from "./virtuals-acp-preview";

export const acpFixtureProvider = "0x" + "a1".repeat(20);
export const acpFixtureBuyer = "0x" + "b2".repeat(20);

export class AcpTestTransport implements AcpFixtureTransport {
  readonly mode = "fixture-only";
  readonly jobs = new Map<string, AcpFixtureJob>();
  readonly quotes: Array<NonNullable<AcpFixtureJob["budget"]>> = [];
  readonly deliveries: string[] = [];

  add(requirement: unknown, client = acpFixtureBuyer): AcpJobRef {
    const ref = { chainId: acpPreviewChainId, jobId: String(this.jobs.size + 1) };
    this.jobs.set(ref.jobId, { ...ref, provider: acpFixtureProvider, client, status: "open", requirement });
    return ref;
  }

  get(ref: AcpJobRef) {
    const job = this.jobs.get(ref.jobId);
    if (!job) throw new Error("unknown_fixture_job");
    return job;
  }

  async read(ref: AcpJobRef) { return structuredClone(this.get(ref)); }

  async quote(ref: AcpJobRef, budget: NonNullable<AcpFixtureJob["budget"]>) {
    const job = this.get(ref);
    if (job.status !== "open") throw new Error("fixture_job_not_open");
    this.quotes.push(budget);
    Object.assign(job, { status: "budget_set", budget });
  }

  fund(ref: AcpJobRef) {
    const job = this.get(ref);
    if (job.status !== "budget_set") throw new Error("fixture_missing_quote");
    Object.assign(job, { status: "funded", confirmedFunding: true });
  }

  async submit(ref: AcpJobRef, deliverable: string) {
    const job = this.get(ref);
    if (job.status !== "funded") throw new Error("fixture_job_not_funded");
    this.deliveries.push(deliverable);
    Object.assign(job, { status: "submitted", deliverable });
  }

  settle(ref: AcpJobRef) {
    const job = this.get(ref);
    if (job.status !== "submitted") throw new Error("fixture_missing_submission");
    Object.assign(job, { status: "completed", confirmedSettlement: true });
  }
}
