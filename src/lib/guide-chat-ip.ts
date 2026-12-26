import { createHash } from "node:crypto";
import { isIP } from "node:net";

export function guideChatClientIdentity(headers: Headers) {
  // The reverse proxy must replace this header, not pass through client input.
  const ip = headers.get("x-real-ip")?.trim();
  if (!ip || ip.includes("%")) return null;
  const family = isIP(ip);
  if (!family) return null;

  let canonical = ip;
  if (family === 6) {
    canonical = new URL("http://[" + ip + "]").hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
    if (mapped) {
      canonical = mapped.slice(1).flatMap(part => {
        const word = Number.parseInt(part, 16);
        return [word >> 8, word & 255];
      }).join(".");
    }
  }
  return createHash("sha256").update(canonical).digest("hex");
}
