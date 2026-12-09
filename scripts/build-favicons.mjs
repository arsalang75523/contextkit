// Run with Node and librsvg's rsvg-convert when the tab mark changes.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const publicDir = new URL("../public/", import.meta.url);
const source = fileURLToPath(new URL("favicon.svg", publicDir));
const sizes = [16, 32, 48];
const frames = sizes.map(size => execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), source]));

// Each 32-bit ICO directory entry points to a complete transparent PNG.
const directory = Buffer.alloc(6 + sizes.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
for (const [i, size] of sizes.entries()) {
  const entry = 6 + i * 16;
  directory[entry] = directory[entry + 1] = size;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(frames[i].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += frames[i].length;
}

writeFileSync(new URL("brand/contextkit-raven-32.png", publicDir), frames[sizes.indexOf(32)]);
writeFileSync(new URL("favicon.ico", publicDir), Buffer.concat([directory, ...frames]));
