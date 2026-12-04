import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "rgb(var(--ck-ink) / <alpha-value>)",
        carbon: "rgb(var(--ck-carbon) / <alpha-value>)",
        alloy: "rgb(var(--ck-alloy) / <alpha-value>)",
        mint: "rgb(var(--ck-accent) / <alpha-value>)",
        aqua: "rgb(var(--ck-sage) / <alpha-value>)",
        amber: "rgb(var(--ck-amber) / <alpha-value>)",
        coral: "rgb(var(--ck-coral) / <alpha-value>)",
        white: "rgb(var(--ck-white) / <alpha-value>)",
        line: "rgb(var(--ck-line) / 0.2)"
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular"]
      },
      borderRadius: {
        md: "4px",
        lg: "6px",
        xl: "8px",
        "2xl": "10px",
        "3xl": "14px"
      },
      boxShadow: {
        glow: "0 0 64px rgb(var(--ck-accent) / 0.2)"
      }
    }
  },
  plugins: []
};

export default config;
