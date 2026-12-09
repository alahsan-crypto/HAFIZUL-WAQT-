import { useNamaz } from "../namaz/context/NamazContext";

/** Bangla or English for Al Ahsan Messenger (Arabic falls back to English). */
export function useMessengerL() {
  const { lang } = useNamaz();
  const l = lang === "bn" ? "bn" : "en";
  return { L: (bn, en) => (l === "bn" ? bn : en), lang: l };
}
