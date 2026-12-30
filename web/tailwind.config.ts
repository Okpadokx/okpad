import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#0D0C0B",
        ink: "#FAF5EE",
        mute: "#9C9388",
        line: "rgba(250,245,238,0.10)",
        hairline: "rgba(250,245,238,0.08)",
        card: "#161412",
        raised: "#211D19",
        cobalt: "#7DD3FC",
        lime: "#C8FF33",
        emerald: "#9EF01A",
        sell: "#FF4D6A",
        cta: "#FF6B1A",
        "cta-hover": "#FF823D",
        "cta-ink": "#0D0C0B",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "none",
        "cta-glow": "none",
        card: "inset 0 1px 0 rgba(250,245,238,0.06), 0 12px 28px -20px rgba(0,0,0,0.9)",
        lift: "0 10px 26px rgba(0,0,0,0.55)",
      },
    },
  },
  plugins: [],
};

export default config;
