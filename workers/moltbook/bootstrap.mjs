import { mkdir, lstat, open, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ApiError, client, claimStatus, description, origin } from "./api.mjs";

async function exclusive(file, value) {
  const f = await open(file, "wx", 0o600);
  try {
    await f.writeFile(value);
    await f.sync();
  } finally {
    await f.close();
  }
}
export async function bootstrap(env, dir, mode, fetcher = fetch) {
  if (!["status", "register", "reconnect"].includes(mode)) throw Error("choose_status_register_or_reconnect");
  dir = resolve(dir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || st.mode & 0o077 || st.uid !== process.getuid())
    throw Error("private_operator_directory_required");
  const keyFile = join(dir, "api-key");
  let saved = "";
  try {
    const k = await lstat(keyFile);
    if (!k.isFile() || k.isSymbolicLink() || k.mode & 0o077 || k.uid !== process.getuid())
      throw Error("unsafe_key_file");
    saved = (await readFile(keyFile, "utf8")).trim();
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const key = saved || env.MOLTBOOK_API_KEY;
  const api = client({ ...env, MOLTBOOK_API_KEY: key }, fetcher);
  if (key) {
    const status = await api.call("/agents/status");
    const me = await api.call("/agents/me");
    if (String((me.agent ?? me.data?.agent)?.name ?? "").toLowerCase() !== "contextkit")
      throw Error("different_agent");
    if (mode === "reconnect" && !saved) await exclusive(keyFile, key + "\n");
    return { status: claimStatus(status, me) };
  }
  if (mode !== "register") return { status: "not_connected" };
  if (!env.MOLTBOOK_WRITTEN_PERMISSION_REF || env.MOLTBOOK_NAME_CHECKED !== "true")
    throw Error("permission_and_human_name_check_required");
  // A permission-denied profile lookup is not evidence that the name is free.
  const lookup = client({ ...env, MOLTBOOK_API_KEY: env.MOLTBOOK_LOOKUP_API_KEY }, fetcher);
  try {
    await lookup.call("/agents/profile", {
      query: { name: "ContextKit" },
      auth: !!env.MOLTBOOK_LOOKUP_API_KEY
    });
    return { status: "existing_agent_reconnect" };
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404 || e.message !== "agent_not_found")
      throw Error("name_availability_not_confirmed");
  }
  await exclusive(join(dir, "registration-intent"), "ContextKit\n");
  const data = await api.call("/agents/register", {
    method: "POST",
    auth: false,
    body: { name: "ContextKit", description }
  });
  const a = data?.agent;
  if (typeof a?.api_key !== "string" || !a.api_key.trim())
    throw Error("registration_needs_manual_reconciliation");
  await exclusive(keyFile, a.api_key + "\n");
  const u = new URL(a.claim_url);
  if (u.origin !== origin || u.username || u.password || typeof a.verification_code !== "string")
    throw Error("claim_needs_manual_reconciliation");
  await exclusive(
    join(dir, "claim.json"),
    JSON.stringify({ claimUrl: u.href, verificationCode: a.verification_code }) + "\n"
  );
  return { status: "pending_claim", claimFile: join(dir, "claim.json") };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.env.MOLTBOOK_CREDENTIAL_DIR) {
    console.error("Set MOLTBOOK_CREDENTIAL_DIR to a private directory outside the checkout.");
    process.exitCode = 1;
  } else
    try {
      console.log(await bootstrap(process.env, process.env.MOLTBOOK_CREDENTIAL_DIR, process.argv[2]));
    } catch (e) {
      console.error(
        e instanceof ApiError
          ? "official_api_unavailable"
          : /^[a-z_]+$/.test(e.message)
            ? e.message
            : "operator_review_required"
      );
      process.exitCode = 1;
    }
}
