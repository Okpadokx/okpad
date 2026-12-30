import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#050505",
        ink: "#FFFFFF",
        mute: "#949494",
        line: "rgba(255,255,255,0.12)",
        hairline: "rgba(255,255,255,0.08)",
        card: "#0E0E0E",
        raised: "#161616",
        cobalt: "#7DD3FC",
        volt: "#D4FF00",
        lime: "#D4FF00",
        emerald: "#2FE38B",
        sell: "#FF4757",
        cta: "#FFFFFF",
        "cta-hover": "#D4FF00",
        "cta-ink": "#050505",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "none",
        "cta-glow": "none",
        volt: "8px 8px 0 #D4FF00",
        "volt-sm": "5px 5px 0 #D4FF00",
        "volt-card": "4px 4px 0 #D4FF00",
        card: "none",
        lift: "0 8px 24px rgba(0,0,0,0.65)",
      },
    },
  },
  plugins: [],
};

export default config;
