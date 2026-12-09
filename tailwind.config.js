/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  // Dark mode is scoped to the HAFIZUL WAQT container only.
  darkMode: ["selector", ".namaz-dark"],
  theme: {
    extend: {
      colors: {
        // The whole site uses two colours: this brand blue (editable in Admin) and white.
        primary: "rgb(var(--site-primary-rgb, 74 144 226) / <alpha-value>)",
        secondary: "#1E5FAF",
        DarkGray: "#333333",
        BgColor: "#F7FAFC",
        BtnHover: "#3A76C1",
        // Shade scale of the same brand blue (Messenger / Message Portal). 500-600 follow the
        // admin-editable site colour; darker shades are the HAFIZUL WAQT dark blue.
        brand: {
          50: "#EEF5FD", 100: "#D9E8FA", 200: "#B5D2F4", 300: "#89B7EC", 400: "#6BA4E8",
          500: "rgb(var(--site-primary-rgb, 74 144 226) / <alpha-value>)",
          600: "rgb(var(--site-primary-rgb, 74 144 226) / <alpha-value>)",
          700: "#1E5FAF", 800: "#184C8C", 900: "#123A6B", 950: "#0B2545",
        },
      },
    },
  },
  plugins: [require("daisyui")],
  daisyui: {
    themes: [
      {
        mytheme: {
          primary: "#4A90E2",
        },
      },
    ],
  },
};
