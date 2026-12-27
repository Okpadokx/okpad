import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#09090B",
        ink: "#F4F5F7",
        mute: "#8B92A5",
        line: "#22252E",
        card: "#111216",
        raised: "#14161B",
        cobalt: "#3B82F6",
        emerald: "#00E589",
        sell: "#F43F5E",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
