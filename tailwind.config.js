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
