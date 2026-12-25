import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "rgb(var(--ck-background) / <alpha-value>)",
        carbon: "rgb(var(--ck-surface) / <alpha-value>)",
        alloy: "rgb(var(--ck-raised) / <alpha-value>)",
        mint: "rgb(var(--ck-accent) / <alpha-value>)",
        aqua: "rgb(var(--ck-secondary) / <alpha-value>)",
        cobalt: "rgb(var(--ck-cobalt) / <alpha-value>)",
        amber: "rgb(var(--ck-warm) / <alpha-value>)",
        coral: "rgb(var(--ck-error) / <alpha-value>)",
        white: "rgb(var(--ck-foreground) / <alpha-value>)",
        "muted-ink": "rgb(var(--ck-muted) / <alpha-value>)",
        "on-accent": "rgb(var(--ck-on-accent) / <alpha-value>)",
        "accent-hover": "rgb(var(--ck-accent-hover) / <alpha-value>)",
        scrim: "rgb(var(--ck-shadow) / <alpha-value>)",
        line: "rgb(var(--ck-border) / <alpha-value>)"
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular"]
      },
      borderRadius: {
        md: "10px",
        lg: "14px",
        xl: "18px",
        "2xl": "24px",
        "3xl": "28px"
      },
      boxShadow: {
        glow: "0 0 64px rgb(var(--ck-accent) / 0.2)"
      }
    }
  },
  plugins: []
};

export default config;
