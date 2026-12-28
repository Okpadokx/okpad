import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#06070A",
        ink: "#F5F7FA",
        mute: "#8B93A7",
        line: "rgba(255,255,255,0.08)",
        hairline: "#1C222D",
        card: "#0B0D12",
        raised: "#10141C",
        cobalt: "#7DD3FC",
        lime: "#B8FF2C",
        emerald: "#00E599",
        sell: "#FF5C7A",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(184,255,44,0.28), 0 12px 40px rgba(0,0,0,0.35)",
      },
    },
  },
  plugins: [],
};

export default config;
