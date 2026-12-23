import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import basic from "next/dist/lib/metadata/generate/basic.js";
import resolvers from "next/dist/lib/metadata/resolvers/resolve-basics.js";

test("the root metadata renders the Virtuals verification tag alongside Google's tag", () => {
  const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
  const match = layout.match(/"virtual-protocol-site-verification":\s*"([a-f0-9]+)"/);
  const google = layout.match(/google:\s*"([^"]+)"/);
  assert.equal(match?.[1], "1ae2255c70cefe29c488e7902d9953e1");
  assert.equal(google?.[1], "3AQtlnuucvn6SHCRA6eJkv40xZtJARUNlgF2LZyglko");
  const verification = resolvers.resolveVerification({ google: google[1], other: { "virtual-protocol-site-verification": match[1] } });
  const markup = renderToStaticMarkup(React.createElement(React.Fragment, null, ...basic.VerificationMeta({ verification })));
  assert.match(markup, /<meta name="virtual-protocol-site-verification" content="1ae2255c70cefe29c488e7902d9953e1"\s*\/>/);
  assert.match(markup, /<meta name="google-site-verification" content="3AQtlnuucvn6SHCRA6eJkv40xZtJARUNlgF2LZyglko"\s*\/>/);
});
