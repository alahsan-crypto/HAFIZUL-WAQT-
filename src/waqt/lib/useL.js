import { useNamaz } from "../../namaz/context/NamazContext";

/** Bangla or English for the HAFIZUL WAQT screens (Arabic UI falls back to English). */
export function useL() {
  const { lang } = useNamaz();
  const l = lang === "bn" ? "bn" : "en";
  const L = (bn, en) => (l === "bn" ? bn : en);
  return { L, lang: l };
}
