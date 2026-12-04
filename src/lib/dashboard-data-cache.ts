export type DashboardData = Record<string, unknown>;
type Result = { data: DashboardData; error?: never; status?: never } | { data?: never; error: string; status?: number };
type Resource = { data: DashboardData | null; loading: boolean; error?: string; status?: number };
type Job = { controller: AbortController; promise: Promise<void>; background: boolean; run: () => Promise<void> };

export const pendingDashboardData: Resource = { data: null, loading: true };
const cacheLifetime = 30_000;
const failureLifetime = 8_000;

// Each dashboard access scope owns its own cache. It is never shared or persisted.
export class DashboardDataCache<Key extends string> {
  private entries = new Map<Key, { value: Resource; expiresAt: number }>();
  private requests = new Map<Key, Job>();
  private queue: Job[] = [];
  private running = 0;
  private listeners = new Set<() => void>();

  constructor(private readonly read: (key: Key, signal: AbortSignal) => Promise<Result>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  get(key: Key) {
    return this.entries.get(key)?.value ?? pendingDashboardData;
  }

  load(key: Key, { force = false, background = false } = {}): Promise<void> {
    const current = this.entries.get(key);
    const pending = this.requests.get(key);
    if (!force) {
      if (pending) {
        if (!background) pending.background = false;
        return pending.promise;
      }
      if (current && current.expiresAt > Date.now()) return Promise.resolve();
    }
    pending?.controller.abort();
    const controller = new AbortController();
    const previous = current?.value.data ?? null;
    let finish!: () => void;
    const promise = new Promise<void>((resolve) => { finish = resolve; });
    const read = async () => {
      if (controller.signal.aborted) return;
      let result: Result;
      try {
        result = await this.read(key, controller.signal);
      } catch {
        result = { error: "The request failed. Check your connection and try again." };
      }
      if (controller.signal.aborted) return;
      this.requests.delete(key);
      const denied = result.status === 401 || result.status === 403;
      this.set(key, {
        data: result.data ?? (denied ? null : previous),
        loading: false, error: result.error, status: result.status
      }, result.error ? failureLifetime : cacheLifetime);
    };
    const job = { controller, promise, background, run: async () => { try { await read(); } finally { finish(); } } };
    this.requests.set(key, job);
    this.set(key, { data: previous, loading: true }, 0);
    this.queue.push(job);
    this.drain();
    return promise;
  }

  remove(...keys: Key[]) {
    for (const key of keys) {
      this.requests.get(key)?.controller.abort();
      this.requests.delete(key);
      this.entries.delete(key);
    }
    this.emit();
  }

  clear() {
    this.remove(...new Set([...this.entries.keys(), ...this.requests.keys()]));
  }

  private set(key: Key, value: Resource, ttl: number) {
    this.entries.set(key, { value, expiresAt: Date.now() + ttl });
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private drain() {
    // ContextKit reserves capacity for session checks and dashboard mutations.
    while (this.running < 2 && this.queue.length) {
      const foreground = this.queue.findIndex((job) => !job.background);
      const [job] = this.queue.splice(Math.max(0, foreground), 1);
      if (job.controller.signal.aborted) {
        void job.run();
        continue;
      }
      this.running++;
      void job.run().finally(() => { this.running--; this.drain(); });
    }
  }
}
