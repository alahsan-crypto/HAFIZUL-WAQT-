/**
 * HAFIZUL WAQT (حَافِظُ الْوَقْتِ) — one place for the product identity.
 * Plain JavaScript, no imports: used by the browser, the Vercel API and tests.
 */
export const BRAND = Object.freeze({
  name: "HAFIZUL WAQT",
  arabic: "حَافِظُ الْوَقْتِ",
  bn: "হাফিজুল ওয়াক্ত",
  full: "HAFIZUL WAQT – حَافِظُ الْوَقْتِ",
  tagline_bn: "আপনার ২৪ ঘণ্টার বুদ্ধিমান সময় রক্ষক — রিমাইন্ডার, হাজিরা, অগ্রগতি ও নামাজ এক জায়গায়",
  tagline_en: "Your intelligent 24-hour time keeper — reminders, check-ins, progress and prayer in one place",
  primary: "#0B6B57",
  primaryDark: "#053B33",
  gold: "#D99A2B",
  logo: "/hw-icon-192.png",
  logoLarge: "/hw-icon-512.png",
  url: "https://hafizul-waqt.vercel.app",
});

/** Old names/colours saved by the earlier version that should now show the new identity. */
export const LEGACY_NAMES = [/আহসান/, /ahsan/i, /নামাজ পোর্টাল/, /namaz portal/i];
export const LEGACY_PRIMARY = ["#4a90e2"];
export const isLegacyName = (s) => !s || LEGACY_NAMES.some((re) => re.test(String(s)));
