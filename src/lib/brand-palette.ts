export const brandPalette = {
  background: "#000000",
  surface: "#0a0a0a",
  raised: "#1e1e1e",
  border: "#2a2a2a",
  foreground: "#f5f5f5",
  muted: "#a3a3a3",
  accent: "#22c55e",
  accentHover: "#16a34a",
  onAccent: "#050505",
  secondary: "#86efac",
  cobalt: "#d4d4d4",
  warm: "#bef264",
  error: "#f87171",
  borderTint: "#737373",
  shadow: "#000000",
  actionEdge: "#16a34a",
  traceSurface: "#121212",
  traceText: "#f5f5f5",
  traceMuted: "#a3a3a3",
  traceGood: "#4ade80"
} as const;

export const brandColorScheme = "dark";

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
  "--ck-cobalt": channels(brandPalette.cobalt),
  "--ck-warm": channels(brandPalette.warm),
  "--ck-error": channels(brandPalette.error),
  "--ck-border": channels(brandPalette.border),
  "--ck-line": channels(brandPalette.borderTint),
  "--ck-shadow": channels(brandPalette.shadow),
  "--ck-action-edge": channels(brandPalette.actionEdge),
  "--ck-trace": channels(brandPalette.traceSurface),
  "--ck-trace-text": channels(brandPalette.traceText),
  "--ck-trace-muted": channels(brandPalette.traceMuted),
  "--ck-trace-good": channels(brandPalette.traceGood)
} as const;

export const brandCssDeclarations = Object.entries(brandCssVariables)
  .map(([name, value]) => `${name}:${value}`).join(";");
