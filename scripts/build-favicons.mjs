// Run with Node and librsvg's rsvg-convert after replacing the canonical brand PNG.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const publicDir = new URL("../public/", import.meta.url);
const logo = readFileSync(new URL("brand/contextkit-logo.png", publicDir));
const width = logo.readUInt32BE(16);
const height = logo.readUInt32BE(20);
if (logo.subarray(1, 4).toString() !== "PNG" || width !== height || width < 180) {
  throw new Error("Expected a square canonical logo PNG of at least 180 pixels.");
}
const logoUri = "data:image/png;base64," + logo.toString("base64");
const fullMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><image width="${width}" height="${height}" href="${logoUri}"/></svg>`;
// At tab sizes, trim the original padding so the circuit mark remains legible.
const tabMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><defs><clipPath id="tile"><rect width="64" height="64" rx="8"/></clipPath></defs><image x="-12" y="-12" width="88" height="88" href="${logoUri}" clip-path="url(#tile)"/></svg>`;
const render = (source, size) => execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size)], { input: source });
const sizes = [16, 32, 48];
const frames = sizes.map(size => render(tabMark, size));
const apple = render(fullMark, 180);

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

writeFileSync(new URL("favicon.svg", publicDir), tabMark + "\n");
writeFileSync(new URL("brand/contextkit-logo-180.png", publicDir), apple);
writeFileSync(new URL("brand/contextkit-logo-32.png", publicDir), frames[sizes.indexOf(32)]);
// Keep cached legacy links working without serving the retired artwork.
writeFileSync(new URL("brand/contextkit-raven-180.png", publicDir), apple);
writeFileSync(new URL("brand/contextkit-raven-32.png", publicDir), frames[sizes.indexOf(32)]);
writeFileSync(new URL("favicon.ico", publicDir), Buffer.concat([directory, ...frames]));
