const apiOrigin = "https://contextkit.pro";
const paths: Record<string, string> = {
  "contextkit-core": "/api/summarize", "contextkit-skill-compile": "/api/skills/compile",
  "contextkit-experience-write": "/api/skills/push", "contextkit-experience-search": "/api/skills/search", "contextkit-experience-buy": "/api/skills/buy",
  "experience-consider": "/api/experience/consider", "experience-save": "/api/experience/save", "experience-publish": "/api/experience/publish",
  "experience-search": "/api/experience/search", "experience-buy": "/api/experience/buy", "skill-repository-publish": "/api/skills/publish"
};
for (const action of ["compile", "validate", "push", "publish", "search", "inspect", "buy", "clone"]) {
  paths[`skill-${action}`] = `/api/skills/${action}`;
}

export function apiEndpointUrl(slug: string) {
  return apiOrigin + (paths[slug] ?? `/api/${encodeURIComponent(slug)}`);
}

export function apiCreditCommand(slug: string, payload: unknown) {
  const body = JSON.stringify(payload).replaceAll("'", "'\\''");
  return `curl --fail-with-body -X POST "${apiEndpointUrl(slug)}" \\
  -H "Authorization: Bearer $CONTEXTKIT_API_KEY" \\
  -H "Content-Type: application/json" \\
  --data '${body}'`;
}
