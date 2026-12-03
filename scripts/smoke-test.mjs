import { pathToFileURL } from "node:url";

export async function runSmokeTest({
  baseUrl = "http://localhost:3000",
  paid = false,
  apiKey,
  fetchImplementation = fetch,
  report = console.log
} = {}) {
  const origin = new URL(baseUrl);
  if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error("CONTEXTKIT_BASE_URL must be an HTTP(S) URL without credentials.");
  }
  if (paid && !apiKey) throw new Error("--paid requires CONTEXTKIT_API_KEY with funded account credits.");

  async function check(path, validate, options = {}) {
    const response = await fetchImplementation(new URL(path, origin), {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(paid && options.method === "POST" ? 90_000 : 15_000)
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`${path}: expected a JSON response`);
    }
    if (!validate(data)) throw new Error(`${path}: response contract failed`);
    report(`PASS ${path}`);
    return data;
  }

  await check("/api/health", (data) => data.name === "ContextKit" && data.status === "ok");
  await check("/api/ready", (data) => data.status === "ready"
    && data.checks?.storage?.status === "ok"
    && Object.keys(data.checks?.configuration ?? {}).length > 0
    && Object.values(data.checks.configuration).every((value) => value === true));
  await check("/openapi.json", (data) => typeof data.openapi === "string"
    && Boolean(data.paths?.["/api/summarize"]?.post)
    && Boolean(data.paths?.["/api/handoff"]?.post));
  const readiness = await check("/api/public/launch-readiness", (data) =>
    Array.isArray(data.gates) && data.gates.length > 0
    && data.gates.every((gate) => typeof gate.passed === "boolean")
    && typeof data.tokenLaunch === "string");
  report(`Launch gates: ${readiness.gates.filter((gate) => gate.passed).length}/${readiness.gates.length}; token: ${readiness.tokenLaunch}`);

  if (paid) {
    await check("/api/summarize", (data) => data.mode === "compact"
      && typeof data.compact === "string" && data.compact.length > 0
      && typeof data.state?.goal === "string", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        messages: [{ role: "user", content: "ContextKit deployment validation: preserve the goal of verifying a paid summarization request on Base. No blockers have been reported." }],
        mode: "compact"
      })
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSmokeTest({
    baseUrl: process.env.CONTEXTKIT_BASE_URL,
    apiKey: process.env.CONTEXTKIT_API_KEY,
    paid: process.argv.includes("--paid")
  }).catch((error) => {
    // Do not print response bodies or credentials from a failed paid request.
    console.error(`FAIL ${error.message}`);
    process.exitCode = 1;
  });
}
