import assert from "node:assert/strict";
import test from "node:test";
import { brandPalette } from "./brand-palette";

function luminance(hex: string) {
  const values = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  return values.map((color) => color <= 0.04045 ? color / 12.92 : ((color + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(a: string, b: string) {
  const one = luminance(a), two = luminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

test("the brand text and action states retain at least 4.5:1 contrast", () => {
  for (const surface of ["background", "surface", "raised"] as const) {
    for (const ink of ["foreground", "muted", "accent", "secondary", "cobalt", "warm", "error"] as const) {
      assert.ok(contrast(brandPalette[ink], brandPalette[surface]) >= 4.5, `${ink} on ${surface}`);
    }
  }
  for (const action of ["accent", "accentHover", "secondary", "warm", "error"] as const) {
    assert.ok(contrast(brandPalette.onAccent, brandPalette[action]) >= 4.5, `button copy on ${action}`);
  }
  assert.ok(contrast(brandPalette.borderTint, brandPalette.background) >= 3, "input boundary on background");
});

test("registry trace text and status labels are readable on charcoal", () => {
  for (const ink of ["traceText", "traceMuted", "traceGood"] as const) {
    assert.ok(contrast(brandPalette[ink], brandPalette.traceSurface) >= 4.5, ink);
  }
});
