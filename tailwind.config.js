/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  // Dark mode is scoped to the Namaz Portal container only.
  darkMode: ["selector", ".namaz-dark"],
  theme: {
    extend: {
      colors: {
        // HAFIZUL WAQT: deep emerald (editable in Admin) with a warm gold accent.
        primary: "rgb(var(--site-primary-rgb, 11 107 87) / <alpha-value>)",
        brand: { 50: "#ECFDF6", 100: "#D1FAE8", 200: "#A6F0D3", 300: "#6DDFB8", 400: "#34C499", 500: "#12A37F", 600: "#0B8468", 700: "#0B6B57", 800: "#0B5547", 900: "#053B33", 950: "#03241F" },
        gold: { 100: "#FCF1D6", 200: "#F7DFA3", 300: "#F3C969", 400: "#EBB34A", 500: "#D99A2B", 600: "#B87C1C" },
        secondary: "#053B33",
        DarkGray: "#333333",
        BgColor: "#F7FAFC",
        BtnHover: "#0B5547",
      },
      fontFamily: {
        sans: ['"Hind Siliguri"', "Poppins", "system-ui", "sans-serif"],
        arabic: ['"Amiri"', "serif"],
      },
    },
  },
  plugins: [require("daisyui")],
  daisyui: {
    themes: [
      {
        mytheme: {
          primary: "#0B6B57",
          secondary: "#D99A2B",
          accent: "#D99A2B",
        },
      },
    ],
  },
};
