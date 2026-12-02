import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: "var(--bg-primary)",
        surface: "var(--bg-surface)",
        secondary: "var(--bg-secondary)",
        "secondary-hover": "var(--bg-secondary-hover)",
        "cta-dark": "var(--bg-cta-dark)",
        "cta-dark-hover": "var(--bg-cta-dark-hover)",
        "text-primary": "var(--text-primary)",
        "text-secondary": "var(--text-secondary)",
        "text-on-dark": "var(--text-on-dark)",
        "text-on-dark-muted": "var(--text-on-dark-muted)",
        "border-default": "var(--border-default)",
        "border-strong": "var(--border-strong)",
        accent: "var(--accent-primary)",
        "accent-hover": "var(--accent-hover)",
        "accent-soft": "var(--accent-soft)",
        "accent-soft-text": "var(--accent-soft-text)",
        success: "var(--success)",
        "success-soft": "var(--success-soft)",
        error: "var(--error)",
        "error-soft": "var(--error-soft)",
        warning: "var(--warning)",
        "warning-soft": "var(--warning-soft)",
        discord: "var(--discord)",
        "discord-soft": "var(--discord-soft)",
        telegram: "var(--telegram)",
        "telegram-soft": "var(--telegram-soft)",
        overlay: "var(--overlay)",
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        display: [
          "var(--font-inter-tight)",
          "var(--font-inter)",
          "system-ui",
          "sans-serif",
        ],
      },
      borderRadius: {
        card: "24px",
        featured: "32px",
        hero: "40px",
      },
    },
  },
  plugins: [],
};

export default config;
