export default async function handler(req: Request) {
  const baseUrl = process.env.CONTEXTKIT_BACKEND_URL;
  const token = process.env.CONTEXTKIT_INTERNAL_TOKEN;
  if (!baseUrl || !token) {
    return Response.json({ error: "ContextKit backend is not configured." }, { status: 503 });
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-ContextKit-X402-Hosted": "bankr",
    "X-ContextKit-X402-Service": "contextkit-skill-compile",
    "X-ContextKit-X402-Amount-Micros": "290000"
  };
  const delegation = req.headers.get("X-ContextKit-Delegation");
  const paymentId = req.headers.get("X-ContextKit-X402-Payment-Id");
  if (delegation) headers["X-ContextKit-Delegation"] = delegation;
  if (paymentId) headers["X-ContextKit-X402-Payment-Id"] = paymentId;

  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/internal/experience/consider`, {
    method: "POST",
    headers,
    body: await req.text()
  });
  return new Response(await response.text(), {
    status: response.status,
    headers: { "Content-Type": response.headers.get("Content-Type") ?? "application/json" }
  });
}
