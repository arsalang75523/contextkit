// Rebuild the checked-in social artwork using the canonical logo and local fonts.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const root = new URL("../", import.meta.url);
const logo = readFileSync(new URL("public/brand/contextkit-logo.png", root));
const logoUri = "data:image/png;base64," + logo.toString("base64");

const cards = [
  ["public/social-card-v5-source.svg", "public/social-card-v5.jpg"],
  ["public/social-card-v6-source.svg", "public/social-card-v6.jpg"],
  ["public/social-card-v7-source.svg", "public/social-card-v7.jpg"],
  [".github/contextkit-social-preview.svg", ".github/contextkit-social-preview.png"]
];

const selected = process.argv[2];
if (selected && !cards.some(([, destination]) => destination === selected)) {
  throw new Error("Unknown brand card destination");
}
for (const [source, destination] of cards) {
  if (selected && destination !== selected) continue;
  const template = readFileSync(new URL(source, root), "utf8");
  const svg = template.replace(/(?:xlink:)?href="(?:\.\.\/public\/)?brand\/contextkit-logo\.png"/g, `href="${logoUri}"`);
  if (svg === template) throw new Error(`Missing brand logo: ${source}`);
  const png = execFileSync("rsvg-convert", ["--format", "png"], { input: svg, maxBuffer: 12 * 1024 * 1024 });
  const image = destination.endsWith(".jpg") ? await sharp(png).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer() : png;
  writeFileSync(new URL(destination, root), image);
}
