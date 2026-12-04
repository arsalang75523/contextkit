export const brandPalette = {
  background: "#f6f3ed",
  surface: "#fffcf7",
  raised: "#ede8e0",
  border: "#cfc1b2",
  foreground: "#2c2724",
  muted: "#655b55",
  accent: "#9f3448",
  accentHover: "#84293b",
  onAccent: "#fff7f5",
  secondary: "#2d6b61",
  warm: "#80503b",
  error: "#a13232",
  borderTint: "#8f7769",
  shadow: "#49302b",
  actionEdge: "#6f2133"
} as const;

export const brandColorScheme = "light";

function channels(hex: string) {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)).join(" ");
}

export const brandCssVariables = {
  "--ck-background": channels(brandPalette.background),
  "--ck-surface": channels(brandPalette.surface),
  "--ck-raised": channels(brandPalette.raised),
  "--ck-foreground": channels(brandPalette.foreground),
  "--ck-muted": channels(brandPalette.muted),
  "--ck-accent": channels(brandPalette.accent),
  "--ck-accent-hover": channels(brandPalette.accentHover),
  "--ck-on-accent": channels(brandPalette.onAccent),
  "--ck-secondary": channels(brandPalette.secondary),
  "--ck-warm": channels(brandPalette.warm),
  "--ck-error": channels(brandPalette.error),
  "--ck-border": channels(brandPalette.border),
  "--ck-line": channels(brandPalette.borderTint),
  "--ck-shadow": channels(brandPalette.shadow),
  "--ck-action-edge": channels(brandPalette.actionEdge)
} as const;

export const brandCssDeclarations = Object.entries(brandCssVariables)
  .map(([name, value]) => `${name}:${value}`).join(";");
