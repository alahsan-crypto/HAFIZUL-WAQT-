// =====================================================================
// HAFIZUL WAQT — shared prayer-time core.
// Pure JavaScript, used by BOTH the React app (src/namaz) and the Supabase
// Edge Functions, so reminders are scheduled with exactly the same maths the
// user sees on screen. The astronomical engine is the `adhan` library
// (https://github.com/batoulapps/adhan-js), injected by the caller.
// =====================================================================

export const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
export const ALL_TIMES = ["fajr", "sunrise", "dhuhr", "asr", "sunset", "maghrib", "isha"];

export const DEFAULT_SETTINGS = Object.freeze({
  method_code: "Karachi",
  fajr_angle: null,
  isha_angle: null,
  madhab: "hanafi",
  high_latitude_rule: "middle_of_the_night",
  adjustments: { fajr: 0, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
  hijri_offset_days: 0,
});

const HIGH_LAT = {
  middle_of_the_night: "MiddleOfTheNight",
  seventh_of_the_night: "SeventhOfTheNight",
  twilight_angle: "TwilightAngle",
};

const toNum = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

/** Build adhan CalculationParameters from portal settings. */
export function buildParams(adhan, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const code = s.method_code || "Karachi";
  const factory = code !== "Custom" && adhan.CalculationMethod[code];
  const params = factory ? factory() : adhan.CalculationMethod.Other();
  const fajr = toNum(s.fajr_angle);
  const isha = toNum(s.isha_angle);
  if (code === "Custom") {
    params.fajrAngle = fajr ?? 18;
    params.ishaAngle = isha ?? 18;
  } else {
    if (fajr !== null) params.fajrAngle = fajr;
    if (isha !== null) { params.ishaAngle = isha; params.ishaInterval = 0; }
  }
  params.madhab = s.madhab === "shafi" ? adhan.Madhab.Shafi : adhan.Madhab.Hanafi;
  params.highLatitudeRule = adhan.HighLatitudeRule[HIGH_LAT[s.high_latitude_rule] || "MiddleOfTheNight"];
  const adj = { ...DEFAULT_SETTINGS.adjustments, ...(s.adjustments || {}) };
  params.adjustments = {
    fajr: Number(adj.fajr) || 0,
    sunrise: Number(adj.sunrise) || 0,
    dhuhr: Number(adj.dhuhr) || 0,
    asr: Number(adj.asr) || 0,
    maghrib: Number(adj.maghrib) || 0,
    isha: Number(adj.isha) || 0,
  };
  return params;
}

/** Calendar parts {year, month, day, hour, minute, weekday(0=Sun)} of an instant in an IANA timezone. */
export function zonedParts(instant, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short",
  });
  const p = Object.fromEntries(fmt.formatToParts(instant).map((x) => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, second: +p.second, weekday: wd };
}

/** "YYYY-MM-DD" of an instant in a timezone. */
export function zonedDateString(instant, timeZone) {
  const p = zonedParts(instant, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Instant for a wall-clock time in a timezone (DST safe, two-pass). */
export function zonedTimeToInstant(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(ts), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    ts += guess - asUtc;
  }
  return new Date(ts);
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/**
 * Compute one day's times for a location.
 * @param adhan   the adhan module
 * @param opts    { latitude, longitude, date: "YYYY-MM-DD" (calendar day at the location), settings, overrides, locationKey, timeZone }
 * @returns       { fajr, sunrise, dhuhr, asr, sunset, maghrib, isha } as Date instants
 */
export function computeDay(adhan, { latitude, longitude, date, settings, overrides = [], locationKey = null, timeZone = "UTC" }) {
  const [y, m, d] = date.split("-").map(Number);
  const coords = new adhan.Coordinates(Number(latitude), Number(longitude));
  // adhan reads the local Y/M/D of this Date; build it from components so the
  // runtime's own timezone never shifts the calendar day.
  const pt = new adhan.PrayerTimes(coords, new Date(y, m - 1, d), buildParams(adhan, settings));
  const out = {};
  for (const k of ALL_TIMES) out[k] = new Date(pt[k].getTime());
  return applyOverrides(out, overrides, { date, locationKey, timeZone });
}

/** Apply admin overrides (offset minutes or fixed wall-clock time). */
export function applyOverrides(times, overrides, { date, locationKey, timeZone }) {
  if (!Array.isArray(overrides) || overrides.length === 0) return times;
  const out = { ...times };
  for (const o of overrides) {
    if (o.is_active === false) continue;
    if (o.location_key && o.location_key !== locationKey) continue;
    if (date < o.start_date || date > o.end_date) continue;
    if (!out[o.prayer]) continue;
    if (o.fixed_time) {
      const [hh, mm] = String(o.fixed_time).split(":").map(Number);
      const [y, m, d] = date.split("-").map(Number);
      out[o.prayer] = zonedTimeToInstant(y, m, d, hh, mm, timeZone);
    } else if (o.offset_minutes) {
      out[o.prayer] = new Date(out[o.prayer].getTime() + Number(o.offset_minutes) * 60000);
    }
  }
  return out;
}

/** Next of the five prayers after `now` (looks into tomorrow). */
export function nextPrayer(adhan, opts, now = new Date()) {
  const today = zonedDateString(now, opts.timeZone);
  for (const date of [today, addDays(today, 1)]) {
    const t = computeDay(adhan, { ...opts, date });
    for (const p of PRAYERS) {
      if (t[p] > now) return { prayer: p, time: t[p], date };
    }
  }
  return null;
}

/** Current prayer window (the last prayer whose time has started), or null before Fajr. */
export function currentPrayer(adhan, opts, now = new Date()) {
  const today = zonedDateString(now, opts.timeZone);
  const t = computeDay(adhan, { ...opts, date: today });
  let cur = null;
  for (const p of PRAYERS) if (t[p] <= now) cur = p;
  if (cur === "fajr" && t.sunrise <= now) return null; // between sunrise and dhuhr: no fard prayer window
  return cur;
}

/** All days of a month: [{ date, times }]. */
export function computeMonth(adhan, { year, month, ...opts }) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rows = [];
  for (let d = 1; d <= days; d++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    rows.push({ date, times: computeDay(adhan, { ...opts, date }) });
  }
  return rows;
}

/** Qibla bearing in degrees from true north. */
export function qiblaDirection(adhan, latitude, longitude) {
  return adhan.Qibla(new adhan.Coordinates(Number(latitude), Number(longitude)));
}

/** Great-circle distance to the Kaaba in km. */
export function distanceToKaaba(latitude, longitude) {
  const R = 6371, toRad = (x) => (x * Math.PI) / 180;
  const lat1 = toRad(latitude), lat2 = toRad(21.4225);
  const dLat = lat2 - lat1, dLng = toRad(39.8262 - longitude);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const HIJRI_MONTHS = {
  en: ["Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Akhirah", "Rajab", "Sha'ban", "Ramadan", "Shawwal", "Dhu al-Qadah", "Dhu al-Hijjah"],
  bn: ["মুহাররম", "সফর", "রবিউল আউয়াল", "রবিউস সানি", "জমাদিউল আউয়াল", "জমাদিউস সানি", "রজব", "শাবান", "রমজান", "শাওয়াল", "জিলকদ", "জিলহজ"],
  ar: ["محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة", "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"],
};

/**
 * Hijri date for a calendar day using the Umm al-Qura calendar (ICU), with a
 * user/admin day offset for local moon sighting (e.g. Bangladesh is often -1).
 */
export function hijriDate(dateStr, offsetDays = 0, lang = "bn") {
  const target = addDays(dateStr, Number(offsetDays) || 0);
  const [y, m, d] = target.split("-").map(Number);
  const fmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
    timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric",
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(Date.UTC(y, m - 1, d, 12))).map((x) => [x.type, x.value]));
  const day = parseInt(p.day, 10), month = parseInt(p.month, 10), year = parseInt(String(p.year).replace(/\D/g, ""), 10);
  const names = HIJRI_MONTHS[lang] || HIJRI_MONTHS.en;
  return { day, month, year, monthName: names[month - 1] };
}

/** Format an instant as local clock time in a timezone. */
export function formatClock(instant, timeZone, locale = "bn-BD", hour12 = true) {
  return new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit", hour12 }).format(instant);
}

/** Replace {{key}} placeholders. */
export function renderTemplate(text, vars) {
  return String(text ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] ?? ""));
}

export const PRAYER_LABELS = {
  bn: { fajr: "ফজর", sunrise: "সূর্যোদয়", dhuhr: "যোহর", asr: "আসর", sunset: "সূর্যাস্ত", maghrib: "মাগরিব", isha: "এশা", jumuah: "জুমা" },
  en: { fajr: "Fajr", sunrise: "Sunrise", dhuhr: "Dhuhr", asr: "Asr", sunset: "Sunset", maghrib: "Maghrib", isha: "Isha", jumuah: "Jumu'ah" },
  ar: { fajr: "الفجر", sunrise: "الشروق", dhuhr: "الظهر", asr: "العصر", sunset: "الغروب", maghrib: "المغرب", isha: "العشاء", jumuah: "الجمعة" },
};

/**
 * Plan reminder instants for one user/day — pure, deterministic and used by the
 * scheduler. Returns [{ kind, template_key, prayer, offset, fire_at, prayer_time, key }].
 * `key` is stable, so re-planning never creates duplicates.
 */
export function planReminders({ times, date, prefs, weekday, ramadan }) {
  const out = [];
  const offsets = prefs?.prayer_offsets || {};
  for (const p of PRAYERS) {
    const list = Array.isArray(offsets[p]) ? offsets[p] : [];
    for (const raw of new Set(list.map(Number))) {
      if (![60, 30, 15, 5, 0].includes(raw)) continue;
      out.push({
        kind: "prayer_reminder", template_key: raw === 0 ? "prayer_now" : "prayer_reminder",
        prayer: p, offset: raw, prayer_time: times[p],
        fire_at: new Date(times[p].getTime() - raw * 60000), key: `${date}:${p}:${raw}`,
      });
    }
  }
  if (prefs?.jumuah_enabled && weekday === 5) {
    const off = Number(prefs.jumuah_offset_minutes ?? 60);
    out.push({ kind: "jumuah", template_key: "jumuah", prayer: "dhuhr", offset: off, prayer_time: times.dhuhr,
      fire_at: new Date(times.dhuhr.getTime() - off * 60000), key: `${date}:jumuah:${off}` });
  }
  const isRamadan = ramadan?.enabled && ramadan.start_date && ramadan.end_date && date >= ramadan.start_date && date <= ramadan.end_date;
  if (isRamadan && prefs?.sehri_enabled) {
    const off = Number(prefs.sehri_offset_minutes ?? 30);
    out.push({ kind: "sehri", template_key: "sehri", prayer: "fajr", offset: off, prayer_time: times.fajr,
      fire_at: new Date(times.fajr.getTime() - off * 60000), key: `${date}:sehri:${off}` });
  }
  if (isRamadan && prefs?.iftar_enabled) {
    const off = Number(prefs.iftar_offset_minutes ?? 10);
    out.push({ kind: "iftar", template_key: "iftar", prayer: "maghrib", offset: off, prayer_time: times.maghrib,
      fire_at: new Date(times.maghrib.getTime() - off * 60000), key: `${date}:iftar:${off}` });
  }
  return out;
}
