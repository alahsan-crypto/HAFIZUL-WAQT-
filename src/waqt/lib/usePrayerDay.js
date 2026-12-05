// The prayer module's own calculation, shown alongside the personal schedule.
import { useMemo } from "react";
import { useNamaz } from "../../namaz/context/NamazContext";
import { PRAYERS, computeDay, nextPrayer } from "../../namaz/lib/prayer";
import { prayerLabel } from "../../namaz/lib/format";

export function usePrayerDay(date, minuteKey = 0) {
  const { prayerOpts, lang, locationChosen } = useNamaz();
  return useMemo(() => {
    if (!prayerOpts || !date) return { list: [], next: null, ready: false };
    try {
      const t = computeDay({ ...prayerOpts, date });
      const list = PRAYERS.map((key) => ({ key, time: t[key], label: prayerLabel(key, lang) }));
      const next = nextPrayer(prayerOpts, new Date());
      return { list, next: next ? { ...next, label: prayerLabel(next.prayer, lang) } : null, ready: true, locationChosen };
    } catch {
      return { list: [], next: null, ready: false };
    }
    // minuteKey re-evaluates "next" once a minute
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prayerOpts, date, lang, minuteKey, locationChosen]);
}
