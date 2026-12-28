import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#06080B",
        ink: "#F5F7FA",
        mute: "#8B93A7",
        line: "rgba(255,255,255,0.08)",
        hairline: "rgba(255,255,255,0.07)",
        card: "#0C1017",
        raised: "#101620",
        cobalt: "#7DD3FC",
        lime: "#B8FF2C",
        emerald: "#00E38A",
        sell: "#FF5C7A",
        cta: "#00E38A",
        "cta-hover": "#00CC7A",
        "cta-ink": "#05070B",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "none",
        "cta-glow": "0 0 20px rgba(0,227,138,0.22)",
        card: "inset 0 1px 0 rgba(255,255,255,0.06), 0 18px 40px -28px rgba(0,0,0,0.8)",
        lift: "0 8px 30px rgba(0,0,0,0.45)",
      },
    },
  },
  plugins: [],
};

export default config;
