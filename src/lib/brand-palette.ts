export const brandPalette = {
  background: "#f3f5f3",
  surface: "#ffffff",
  raised: "#e9eeeb",
  border: "#cdd6d0",
  foreground: "#19231f",
  muted: "#4e5b55",
  accent: "#165546",
  accentHover: "#103f34",
  onAccent: "#f3fcf7",
  secondary: "#365956",
  cobalt: "#1e3da0",
  warm: "#655837",
  error: "#a13232",
  borderTint: "#75867d",
  shadow: "#142720",
  actionEdge: "#123b31",
  traceSurface: "#172720",
  traceText: "#e2ebe5",
  traceMuted: "#aec4b8",
  traceGood: "#a4e4c5"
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
