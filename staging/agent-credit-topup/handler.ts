function reject(code: string, status: number) {
  return Response.json({ error: { code } }, { status, headers: { "Cache-Control": "no-store" } });
}

export function createBankrTopUpHandler(amountUsdc: 5 | 10) {
  return (req: Request) => handle(req, amountUsdc);
}

async function handle(req: Request, amountUsdc: 5 | 10) {
  if (req.method !== "POST") return reject("method_not_allowed", 405);
  const payer = req.headers.get("x-402-payer");
  const paymentSignature = req.headers.get("payment-signature");
  if (!payer || !/^0x[0-9a-f]{40}$/i.test(payer) || !paymentSignature || paymentSignature.length > 8_192 ||
      !/^[A-Za-z0-9+/_-]+={0,2}$/.test(paymentSignature) || req.headers.has("x-payment") || req.headers.has("x402-payment")) {
    // Never return success if the router did not forward the original, unambiguous v2 authorization.
    return reject("bankr_authorization_unavailable", 422);
  }

  let body;
  try {
    const text = await req.text();
    if (text.length > 256) return reject("invalid_top_up_request", 400);
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Object.keys(body).length !== 1 ||
        typeof body.paymentToken !== "string" || !/^ctop_[0-9a-f]{32}\.[0-9a-f]{64}$/.test(body.paymentToken)) {
      return reject("invalid_top_up_request", 400);
    }
  } catch {
    return reject("invalid_top_up_request", 400);
  }

  try {
    const backend = new URL(process.env.CONTEXTKIT_AGENT_TOPUP_BACKEND_URL ?? "");
    const callbackToken = process.env.CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN ?? "";
    if (backend.protocol !== "https:" || backend.username || backend.password || !/^[A-Za-z0-9_-]{32,128}$/.test(callbackToken)) {
      return reject("top_up_backend_not_configured", 503);
    }
    const accepted = await fetch(new URL("/api/internal/credits/top-ups/bankr", backend.origin), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${callbackToken}` },
      body: JSON.stringify({ paymentToken: body.paymentToken, payer, paymentSignature, amountUsdc }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000)
    });
    if (accepted.status !== 202) {
      if ([404, 409, 410, 422].includes(accepted.status)) {
        const failure = await accepted.json().catch(() => null) as { error?: { code?: unknown } } | null;
        const error = failure?.error?.code;
        return reject(typeof error === "string" && /^[a-z_]{1,64}$/.test(error) ? error : "top_up_not_accepted", accepted.status);
      }
      return reject("top_up_not_accepted", 503);
    }
    const result = await accepted.json() as { id?: unknown; status?: unknown } | null;
    const id = body.paymentToken.split(".")[0];
    if (result?.id !== id || result?.status !== "pending") return reject("top_up_not_accepted", 503);
    return Response.json({ id, status: "pending" }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch {
    return reject("top_up_not_accepted", 503);
  }
}
