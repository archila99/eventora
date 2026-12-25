import animate from "tailwindcss-animate";
import plugin from "tailwindcss/plugin";

/** The values are in src/index.css, once for the day and once for the night theme. */
const token = (name) => `hsl(var(--${name}) / <alpha-value>)`;
const pair = (name) => ({ DEFAULT: token(name), foreground: token(`${name}-foreground`) });
/** A colour that carries a meaning: for text and icons, and a quiet background for them. */
const meaning = (name) => ({ DEFAULT: token(name), soft: token(`${name}-soft`) });

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    fontFamily: {
      sans: ["DM Sans Variable", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
      mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
    },
    extend: {
      maxWidth: { page: "75rem" },
      borderRadius: { lg: "var(--radius)", md: "calc(var(--radius) - 2px)", sm: "calc(var(--radius) - 4px)" },
      boxShadow: {
        card: "0 1px 2px hsl(var(--shadow) / 0.06)",
        raised: "0 2px 4px hsl(var(--shadow) / 0.05), 0 10px 24px -8px hsl(var(--shadow) / 0.18)",
      },
      colors: {
        border: token("border"),
        input: token("input"),
        ring: token("ring"),
        background: token("background"),
        foreground: token("foreground"),
        card: pair("card"),
        popover: pair("popover"),
        primary: { ...pair("primary"), hover: token("primary-hover") },
        secondary: pair("secondary"),
        muted: pair("muted"),
        accent: pair("accent"),
        link: token("link"),
        navy: { ...pair("navy"), muted: token("navy-muted"), line: token("navy-line"), raised: token("navy-raised") },
        success: meaning("success"),
        warning: meaning("warning"),
        danger: { ...meaning("danger"), solid: token("danger-solid"), hover: token("danger-hover") },
        info: meaning("info"),
      },
    },
  },
  plugins: [animate, plugin(({ addVariant }) => addVariant("coarse", "@media (pointer: coarse)"))],
};
