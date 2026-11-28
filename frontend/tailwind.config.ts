import type { Config } from "tailwindcss";

// Palette taken from the Jakkar ERP logo: signal red, white and near-black, with sharp corners.
// The token NAMES are unchanged (teal = primary action colour, navy = dark neutral) so every screen picks up the new brand.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: "#FA0000", // the logo red: logo, large graphics. White text on it is 4.2:1, so use teal for small text.
        navy: { DEFAULT: "#1A1A1A", 800: "#262626", 700: "#333333", 100: "#E8E6E6" },
        teal: { DEFAULT: "#D00000", 700: "#A80000", 50: "#FDECEC" }, // primary: 5.7:1 with white, hover/link 7.9:1
        warehouse: { DEFAULT: "#1F4E8C", 50: "#EAF1FA" },
        procure: "#2F6BC4",
        logistics: "#1F7A5A",
        finance: "#6F5BB5",
        van: { DEFAULT: "#A35504", 50: "#FDF3E7" },
        paper: "#F7F6F6",
        ink: { DEFAULT: "#1A1A1A", soft: "#4F4F4F", faint: "#6B6B6B" },
        line: "#E5E2E2",
      },
      // The logo is all straight edges, so corners are nearly square. rounded-full stays for avatars and pills.
      borderRadius: {
        none: "0",
        sm: "2px",
        DEFAULT: "2px",
        md: "3px",
        lg: "4px",
        xl: "6px",
        "2xl": "8px",
        "3xl": "10px",
      },
      fontFamily: {
        sans: ["var(--font-lato)", "system-ui", "sans-serif"],
        serif: ["var(--font-lora)", "Georgia", "serif"],
      },
      boxShadow: {
        panel: "0 1px 2px rgba(26,26,26,.06), 0 4px 16px rgba(26,26,26,.04)",
        pop: "0 24px 60px rgba(26,26,26,.30)",
      },
    },
  },
  plugins: [],
};
export default config;
