import { z } from "zod";

const chains = {
  base: { id: 8453, network: "eip155:8453", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", name: "USD Coin", version: "2" },
  robinhood: { id: 4663, network: "eip155:4663", asset: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", name: "Global Dollar", version: "1" }
} as const;
export type NativeX402Chain = keyof typeof chains;
export type NativeTransferMethod = "eip3009" | "permit2";
type Hex = `0x${string}`;

const permit2Address = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const permit2ProxyAddress = "0x402085c248eea27d92e8b30b2c58ed07f9e20001";
const anonymousPaths = ["/api/x402/summarize", "/api/x402/compress-context", "/api/x402/handoff", "/api/x402/extract-profile",
  "/api/x402/memory-enrichment", "/api/x402/skills/search", "/api/x402/skills/inspect"] as const;
const accountPaths = ["/api/summarize", "/api/compress-context", "/api/handoff", "/api/extract-profile", "/api/memory-enrichment",
  "/api/skills/compile", "/api/skills/push", "/api/skills/publish", "/api/skills/search", "/api/skills/inspect", "/api/skills/buy", "/api/skills/clone",
  "/api/experience/save", "/api/experience/consider", "/api/experience/publish", "/api/experience/search", "/api/experience/buy"] as const;
export type NativeOperationPath = typeof anonymousPaths[number] | typeof accountPaths[number];

const wallet = z.string().regex(/^0x(?!0{40}$)[a-f0-9]{40}$/i);
const nonce = z.string().regex(/^0x[a-f0-9]{64}$/i);
const operationId = z.string().regex(/^xop_[a-f0-9]{32}$/);
const invoiceId = z.string().regex(/^ntop_[a-f0-9]{32}$/);
const token = z.string().max(4096).regex(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/);
const chain = z.enum(["base", "robinhood"]);
const network = z.enum(["eip155:8453", "eip155:4663"]);
const amount = z.union([z.literal(5), z.literal(10)]);
const transferMethod = z.enum(["eip3009", "permit2"]);
const requirement = z.object({ scheme: z.literal("exact"), network, asset: wallet, payTo: wallet,
  amount: z.string().regex(/^[1-9]\d{0,15}$/), maxTimeoutSeconds: z.literal(300),
  extra: z.object({ name: z.string(), version: z.string(), assetTransferMethod: transferMethod }) });
const quote = z.object({ x402Version: z.literal(2), resource: z.object({ url: z.string().url(), description: z.string(), mimeType: z.string() }),
  accepts: z.array(requirement).min(1) });
const operationQuote = quote.extend({ extensions: z.object({ "contextkit-operation": z.object({ info: z.object({
  id: operationId, token, statusPath: z.string()
}) }) }) });
const invoiceQuote = quote.extend({ extensions: z.object({ "contextkit-invoice": z.object({ info: z.object({ id: invoiceId, authorizationNonce: nonce }) }) }) });
const operationStatus = z.object({ id: operationId, status: z.enum(["pending", "funded", "executing", "completed", "credited", "expired", "needs_review"]),
  network, asset: z.enum(["USDC", "USDG"]), amountUsd: z.number(), payer: wallet, transactionHash: z.string().optional(),
  purchaseId: z.string().optional(), reconciliationRequired: z.boolean().optional(), statusPath: z.string(), resultAvailable: z.boolean().optional() });
const invoiceStatus = z.object({ id: invoiceId, status: z.enum(["awaiting_payment", "pending", "credited", "expired"]), chain, network,
  asset: z.enum(["USDC", "USDG"]), amountUsd: amount, creditUsd: amount, expiresAt: z.string(), transactionHash: z.string().optional(),
  creditedAt: z.string().optional(), reconciliationRequired: z.boolean().optional(), paymentUrl: z.string().url().optional(),
  authorizationNonce: nonce.optional(), requirement: requirement.optional(), permit2Requirement: requirement.optional() });

export type NativeOperationStatus = z.infer<typeof operationStatus>;
export type NativeInvoiceStatus = z.infer<typeof invoiceStatus>;
export type NativeOperationHandle = { path: NativeOperationPath; bodyJson: string; quote: z.infer<typeof operationQuote> };
export type NativeInvoiceHandle = { invoice: NativeInvoiceStatus; payer: string };
export type NativeX402Approval = { chain: NativeX402Chain; amountUsd: number; recipient: string; transferMethod?: NativeTransferMethod };

const authorizationTypes = { TransferWithAuthorization: [
  { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }
] } as const;
const permit2WitnessTypes = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" }, { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "witness", type: "Witness" }
  ],
  TokenPermissions: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }],
  Witness: [{ name: "to", type: "address" }, { name: "validAfter", type: "uint256" }]
} as const;
export type NativeTransferTypedData = {
  domain: { name: string; version: string; chainId: number; verifyingContract: Hex };
  types: typeof authorizationTypes; primaryType: "TransferWithAuthorization";
  message: { from: Hex; to: Hex; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex };
};
export type NativePermit2TypedData = {
  domain: { name: "Permit2"; chainId: number; verifyingContract: Hex };
  types: typeof permit2WitnessTypes; primaryType: "PermitWitnessTransferFrom";
  message: { permitted: { token: Hex; amount: bigint }; spender: Hex; nonce: bigint; deadline: bigint; witness: { to: Hex; validAfter: bigint } };
};
export type NativeEvmSigner = {
  address: string;
  signTypedData(data: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<Hex>;
};

export class NativeX402ClientError extends Error {
  constructor(message: string, readonly status?: number, readonly paymentId?: string) { super(message); }
}

const invoices = "/api/auth/credits/native-top-ups";
const operations = "/api/x402/operations";

/** Native staging protocol. It never submits a new payment while polling or resuming an existing operation. */
export class NativeX402Client {
  private readonly origin: string;
  private readonly fetcher: typeof fetch;
  private readonly attempted = new Set<string>();

  constructor(private readonly options: { baseUrl: string; apiKey?: string; fetch?: typeof fetch }) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      ["contextkit.pro", "www.contextkit.pro"].includes(url.hostname.replace(/\.$/, ""))) {
      throw new NativeX402ClientError("Native x402 is a staging preview; provide an isolated HTTPS ContextKit origin.");
    }
    this.origin = url.origin;
    this.fetcher = options.fetch ?? fetch;
  }

  /** Persist this private handle before submitting payment, so a lost response never forces another payment. */
  async quoteOperation(path: NativeOperationPath, body: unknown): Promise<NativeOperationHandle> {
    this.checkPath(path);
    const bodyJson = JSON.stringify(body);
    if (typeof bodyJson !== "string") throw new NativeX402ClientError("A JSON operation body is required.");
    const response = await this.request(path, { method: "POST", body: bodyJson,
      headers: { "Content-Type": "application/json", "X-ContextKit-Payment-Mode": "x402" } });
    const handle = { path, bodyJson, quote: await read(response, [402], operationQuote) };
    this.checkOperation(handle);
    return handle;
  }

  async submitOperation(handle: NativeOperationHandle, approval: NativeX402Approval, signer: NativeEvmSigner): Promise<NativeOperationStatus> {
    const { id } = this.checkOperation(handle);
    return this.submitOnce(id, () => sign(handle.quote, approval, signer), async proof => {
      const response = await this.request(handle.path, { method: "POST", body: handle.bodyJson,
        headers: { "Content-Type": "application/json", "Payment-Signature": proof } });
      return this.checkOperationStatus(await read(response, [202], operationStatus), id);
    });
  }

  async operationStatus(handle: NativeOperationHandle): Promise<NativeOperationStatus> {
    const { id, token } = this.checkOperation(handle);
    return this.checkOperationStatus(await read(await this.request(`${operations}/${id}`, { headers: { "X-ContextKit-Operation-Token": token } }),
      [200, 202], operationStatus), id);
  }

  /** Only the original token and exact body are sent. Inspect 202/409 instead of treating every 2xx as a result. */
  resumeOperation(handle: NativeOperationHandle): Promise<Response> {
    const { token } = this.checkOperation(handle);
    return this.request(handle.path, { method: "POST", body: handle.bodyJson,
      headers: { "Content-Type": "application/json", "X-ContextKit-Operation-Token": token } });
  }

  async createInvoice(input: { chain: NativeX402Chain; payer: string; amountUsd: 5 | 10; idempotencyKey: string }): Promise<NativeInvoiceHandle> {
    this.requireAccount();
    const payer = checkedAddress(input.payer);
    if (!chain.safeParse(input.chain).success || !amount.safeParse(input.amountUsd).success || !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) {
      throw new NativeX402ClientError("Provide a supported chain, $5 or $10 and an idempotency key.");
    }
    const response = await this.request(invoices, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify({ chain: input.chain, payer, amountUsd: input.amountUsd }) });
    const invoice = this.checkInvoice(await read(response, [200, 201], invoiceStatus));
    if (invoice.chain !== input.chain || invoice.amountUsd !== input.amountUsd) throw new NativeX402ClientError("Invoice terms do not match the request.");
    return { invoice, payer };
  }

  async submitInvoice(handle: NativeInvoiceHandle, approval: NativeX402Approval, signer: NativeEvmSigner): Promise<NativeInvoiceStatus> {
    this.requireAccount();
    const invoice = this.checkInvoice(handle.invoice);
    if (invoice.status !== "awaiting_payment" || !invoice.authorizationNonce || !invoice.requirement || !invoice.paymentUrl ||
      checkedAddress(handle.payer) !== checkedAddress(signer.address) || invoice.chain !== approval.chain || invoice.amountUsd !== approval.amountUsd) {
      throw new NativeX402ClientError("Use the original unpaid invoice, payer and amount. Poll an existing payment instead.", undefined, invoice.id);
    }
    const path = `${invoices}/${invoice.id}/pay`;
    const response = await this.request(path, { method: "POST" });
    const required = await read(response, [402], invoiceQuote);
    const info = required.extensions["contextkit-invoice"].info;
    const expected = invoiceRequirements(invoice);
    if (required.resource.url !== invoice.paymentUrl || info.id !== invoice.id || info.authorizationNonce !== invoice.authorizationNonce ||
      required.accepts.length !== expected.length || required.accepts.some((terms, index) => JSON.stringify(terms) !== JSON.stringify(expected[index]))) {
      throw new NativeX402ClientError("The payment quote changed the original invoice terms.", undefined, invoice.id);
    }
    return this.submitOnce(invoice.id, () => sign(required, approval, signer, invoice.authorizationNonce, Date.parse(invoice.expiresAt)), async proof => {
      return this.checkInvoice(await read(await this.request(path, { method: "POST", headers: { "Payment-Signature": proof } }), [200, 202], invoiceStatus), invoice.id);
    });
  }

  async invoiceStatus(id: string): Promise<NativeInvoiceStatus> {
    this.requireAccount();
    if (!invoiceId.safeParse(id).success) throw new NativeX402ClientError("Invalid invoice ID.");
    return this.checkInvoice(await read(await this.request(`${invoices}/${id}`), [200], invoiceStatus), id);
  }

  private checkPath(path: NativeOperationPath) {
    if ((accountPaths as readonly string[]).includes(path)) this.requireAccount();
    else if (!(anonymousPaths as readonly string[]).includes(path)) throw new NativeX402ClientError("Unsupported native x402 operation path.");
  }

  private checkOperation(handle: NativeOperationHandle) {
    this.checkPath(handle.path);
    const parsed = operationQuote.parse(handle.quote);
    const info = parsed.extensions["contextkit-operation"].info;
    if (typeof handle.bodyJson !== "string" || parsed.resource.url !== this.origin + handle.path || info.statusPath !== `${operations}/${info.id}`) {
      throw new NativeX402ClientError("Operation belongs to a different resource or origin.");
    }
    return info;
  }

  private checkOperationStatus(status: NativeOperationStatus, id: string) {
    if (status.id !== id || status.statusPath !== `${operations}/${id}`) throw new NativeX402ClientError("Unexpected operation status.");
    return status;
  }

  private checkInvoice(invoice: NativeInvoiceStatus, expectedId = invoice.id) {
    const parsed = invoiceStatus.parse(invoice);
    const config = chains[parsed.chain];
    if (parsed.id !== expectedId || parsed.creditUsd !== parsed.amountUsd || parsed.network !== config.network ||
      parsed.asset !== (parsed.chain === "base" ? "USDC" : "USDG") ||
      (parsed.status === "awaiting_payment" && parsed.paymentUrl !== `${this.origin}${invoices}/${parsed.id}/pay`)) {
      throw new NativeX402ClientError("Unexpected invoice status or payment origin.");
    }
    return parsed;
  }

  private requireAccount() {
    if (!this.options.apiKey) throw new NativeX402ClientError("A live account API key is required for this operation.");
  }

  private request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.options.apiKey) headers.set("Authorization", `Bearer ${this.options.apiKey}`);
    return this.fetcher(this.origin + path, { ...init, headers, redirect: "error", cache: "no-store" });
  }

  private async submitOnce<T>(id: string, build: () => Promise<string>, send: (proof: string) => Promise<T>): Promise<T> {
    if (this.attempted.has(id)) throw new NativeX402ClientError("Payment already attempted. Check the original ID before doing anything else.", undefined, id);
    this.attempted.add(id);
    let proof: string;
    try { proof = await build(); } catch (error) { this.attempted.delete(id); throw error; }
    try { return await send(proof); }
    catch (error) {
      throw new NativeX402ClientError("Payment response not confirmed. Poll the original operation or invoice; do not make a new payment.",
        error instanceof NativeX402ClientError ? error.status : undefined, id);
    }
  }
}

type SignableQuote = z.infer<typeof quote> & { extensions: Record<string, unknown> };

async function sign(required: SignableQuote, approval: NativeX402Approval, signer: NativeEvmSigner, invoiceNonce?: string, invoiceExpiry?: number) {
  const config = chains[approval.chain];
  const units = Math.round(approval.amountUsd * 1_000_000);
  const method = approval.transferMethod ?? "eip3009";
  const selected = required.accepts.filter(r => r.network === config?.network && r.extra.assetTransferMethod === method);
  const terms = selected[0];
  const from = checkedAddress(signer.address), to = checkedAddress(approval.recipient);
  if (!config || selected.length !== 1 || !Number.isSafeInteger(units) || units < 1 || units / 1_000_000 !== approval.amountUsd ||
    terms.asset.toLowerCase() !== config.asset || terms.amount !== String(units) || terms.payTo.toLowerCase() !== to || from === to ||
    terms.extra.name !== config.name || terms.extra.version !== config.version || terms.extra.assetTransferMethod !== method) {
    throw new NativeX402ClientError("The payment quote does not match the approved chain, token, recipient, or amount.");
  }
  const now = Math.floor(Date.now() / 1000);
  const validBefore = Math.min(now + terms.maxTimeoutSeconds - 5, invoiceExpiry === undefined ? Infinity : Math.floor(invoiceExpiry / 1000) - 1);
  if (!Number.isSafeInteger(validBefore) || validBefore <= now + 10) throw new NativeX402ClientError("The payment quote expired.");
  if (method === "permit2") return signPermit2(required, terms, signer, from, to, units, now, validBefore, invoiceNonce);
  const authNonce = nonce.parse(invoiceNonce ?? `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("")}`) as Hex;
  const message = { from, to, value: BigInt(units), validAfter: BigInt(now - 5), validBefore: BigInt(validBefore), nonce: authNonce };
  const signature = await signer.signTypedData({ domain: { name: config.name, version: config.version, chainId: config.id, verifyingContract: config.asset },
    types: authorizationTypes, primaryType: "TransferWithAuthorization", message } as unknown as Parameters<NativeEvmSigner["signTypedData"]>[0]);
  if (!/^0x[a-f0-9]{130}$/i.test(signature)) throw new NativeX402ClientError("The wallet did not return an EIP-3009 EOA signature.");
  const payload = { x402Version: 2, resource: required.resource, accepted: terms, extensions: required.extensions,
    payload: { signature, authorization: { ...message, value: message.value.toString(), validAfter: message.validAfter.toString(), validBefore: message.validBefore.toString() } } };
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(payload))));
}

async function signPermit2(required: SignableQuote, terms: z.infer<typeof requirement>, signer: NativeEvmSigner,
  from: Hex, to: Hex, units: number, now: number, validBefore: number, invoiceNonce?: string) {
  const config = chains[terms.network === "eip155:8453" ? "base" : "robinhood"];
  const permitNonce = invoiceNonce ? BigInt(invoiceNonce) : randomPermit2Nonce();
  const message = { permitted: { token: config.asset as Hex, amount: BigInt(units) }, spender: permit2ProxyAddress as Hex,
    nonce: permitNonce, deadline: BigInt(validBefore), witness: { to, validAfter: BigInt(now - 5) } };
  const signature = await signer.signTypedData({ domain: { name: "Permit2", chainId: config.id, verifyingContract: permit2Address },
    types: permit2WitnessTypes, primaryType: "PermitWitnessTransferFrom", message } as unknown as Parameters<NativeEvmSigner["signTypedData"]>[0]);
  if (!/^0x[a-f0-9]{130}$/i.test(signature)) throw new NativeX402ClientError("The wallet did not return a Permit2 EOA signature.");
  const payload = { x402Version: 2, resource: required.resource, accepted: terms, extensions: required.extensions,
    payload: { signature, permit2Authorization: { permitted: { token: config.asset, amount: String(units) }, from,
      spender: permit2ProxyAddress, nonce: permitNonce.toString(), deadline: String(validBefore),
      witness: { to, validAfter: String(now - 5) } } } };
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(payload))));
}

function invoiceRequirements(invoice: NativeInvoiceStatus) {
  if (!invoice.requirement) return [];
  return invoice.permit2Requirement ? [invoice.requirement, invoice.permit2Requirement] : [invoice.requirement];
}

function randomPermit2Nonce() {
  return BigInt(`0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("")}`);
}

function checkedAddress(value: string) { return wallet.parse(value).toLowerCase() as Hex; }

async function read<T>(response: Response, statuses: number[], schema: z.ZodType<T>): Promise<T> {
  if (!statuses.includes(response.status)) throw new NativeX402ClientError(`Unexpected ContextKit HTTP ${response.status}.`, response.status);
  const result = schema.safeParse(await response.json().catch(() => undefined));
  if (!result.success) throw new NativeX402ClientError("Unexpected native x402 response format.", response.status);
  return result.data;
}
