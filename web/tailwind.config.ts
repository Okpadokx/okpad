import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#F5F1E8",
        ink: "#121316",
        mute: "#5E5B53",
        line: "rgba(18,19,22,0.16)",
        hairline: "rgba(18,19,22,0.12)",
        card: "#FFFDF8",
        raised: "#EAE3D4",
        cobalt: "#1D4ED8",
        lime: "#B8FF2C",
        emerald: "#008A52",
        sell: "#D92D20",
        cta: "#B8FF2C",
        "cta-hover": "#A6F01A",
        "cta-ink": "#121316",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "none",
        "cta-glow": "3px 3px 0 #121316",
        card: "3px 3px 0 #121316",
        "print-sm": "2px 2px 0 #121316",
        "print-lg": "5px 5px 0 #121316",
        lift: "4px 4px 0 #121316",
      },
    },
  },
  plugins: [],
};

export default config;
