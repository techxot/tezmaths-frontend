/** @type {import('tailwindcss').Config} */
module.exports = {
    // Force light-mode only: "class" strategy means dark mode only activates
    // when a "dark" class is applied — and we never apply one.
    darkMode: "class",
    // NOTE: Update this to include the paths to all of your component files.
    content: [
        "./app/**/*.{js,jsx,ts,tsx}",
        "./components/**/*.{js,jsx,ts,tsx}",
        "./utils/**/*.{js,jsx,ts,tsx}",
    ],
    presets: [require("nativewind/preset")],
    theme: {
        extend: {
            colors: {
                "primary": "#F05A2A",
                "custom-purple": "#76184F",
                "light-orange": "#FEF4EC",
                "custom-gray": "#F2F2F2",
                "dark-bg": "#1A1A2E",
                "dark-surface": "#25253A",
                "dark-border": "#374151",
            },
        },
    },
    plugins: [],
}
