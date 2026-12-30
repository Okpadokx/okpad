import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#090A0C",
        ink: "#F7F9FC",
        mute: "#8C95A4",
        line: "rgba(230,235,242,0.14)",
        hairline: "rgba(230,235,242,0.09)",
        card: "#111317",
        raised: "#181B21",
        chrome: "#E6EBF2",
        cobalt: "#7EC4FF",
        lime: "#D4FF00",
        emerald: "#2AD981",
        sell: "#F2546B",
        cta: "#E6EBF2",
        "cta-hover": "#FFFFFF",
        "cta-ink": "#090A0C",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "none",
        "cta-glow": "none",
        slab: "inset 0 1px 0 rgba(255,255,255,0.16)",
        card: "inset 0 1px 0 rgba(255,255,255,0.08)",
        lift: "0 10px 26px rgba(0,0,0,0.55)",
      },
    },
  },
  plugins: [],
};

export default config;
