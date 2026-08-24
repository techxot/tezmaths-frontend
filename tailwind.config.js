/** @type {import('tailwindcss').Config} */
module.exports = {
    darkMode: "class",
    content: [
        "./app/**/*.{js,jsx,ts,tsx}",
        "./components/**/*.{js,jsx,ts,tsx}",
        "./utils/**/*.{js,jsx,ts,tsx}",
    ],
    presets: [require("nativewind/preset")],
    theme: {
        extend: {
            colors: {
                // ─── BRAND / PRIMARY ────────────────────────────────────────
                "primary": "#FF5A1F",
                "primary-bright": "#FF6A00",

                // ─── PURPLE / ACCENT ────────────────────────────────────────
                "accent-purple": "#5B21B6",
                "accent-purple-light": "#D8B4FE",
                "accent-premium": "#A21CAF",

                // ─── LIGHT MODE BACKGROUNDS ─────────────────────────────────
                "background": "#FFFFFF",
                "surface": "#FFFDFB",
                "surface-alt": "#F4F4F5",
                "surface-warm": "#FEF4EC",

                // ─── DARK MODE BACKGROUNDS ──────────────────────────────────
                "dark-bg": "#080D14",
                "dark-surface": "#111820",
                "dark-elevated": "#151D27",

                // ─── LIGHT MODE TEXT ────────────────────────────────────────
                "text-primary": "#32153F",
                "text-secondary": "#6B6470",
                "text-muted": "#92929A",

                // ─── DARK MODE TEXT ─────────────────────────────────────────
                "dark-text-primary": "#FFFFFF",
                "dark-text-secondary": "#C9CDD3",
                "dark-text-muted": "#858C96",

                // ─── BORDERS ────────────────────────────────────────────────
                "border-warm": "#ECE8E4",
                "dark-border": "#29313B",
                "dark-divider": "#1F2630",

                // ─── STATUS ─────────────────────────────────────────────────
                "success": "#10B981",
                "error": "#EF4444",

                // ─── LEGACY (widely used across screens) ────────────────────
                "custom-purple": "#5B21B6",
                "light-orange": "#FEF4EC",
                "custom-gray": "#F2F2F2",
            },
        },
    },
    plugins: [],
}
