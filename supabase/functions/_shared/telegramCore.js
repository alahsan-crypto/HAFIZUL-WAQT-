// AL AHSAN NAMAZ Telegram bot: pure logic shared by the webhook (telegram-bot), the scheduler
// (planning Telegram rows in the existing notification_jobs queue) and the dispatcher (sending).
// No I/O here, so every rule is unit-tested (tests/telegramCore.test.js).
import { PRAYERS, PRAYER_LABELS, addDays, computeDay, formatClock, hijriDate, zonedDateString, zonedTimeToInstant } from "./prayerCore.js";
import { BD_DISTRICTS, BD_DIVISIONS } from "./bdDistricts.js";

export const TG_KINDS = ["tg_prayer", "tg_timetable", "tg_daily", "tg_announcement", "tg_test"];
export const TG_STALE_MINUTES = { tg_prayer: 30, tg_timetable: 180, tg_daily: 240, tg_announcement: 24 * 60, tg_test: 30 };
export const TG_MAX_ATTEMPTS = 5;
export const DEFAULT_TG_SETTINGS = Object.freeze({
  enabled: true,
  prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
  daily_timetable_time: "04:00",
  daily_content_time: "07:00",
  templates: {
    prayer_bn: "🕌 {prayer} এর ওয়াক্ত শুরু হয়েছে\n\n🕐 সময়: {time}\n📍 এলাকা: {location}\n📅 {date}\n\nনামাজের প্রস্তুতি নিন। আল্লাহ আমাদের নামাজ কবুল করুন।",
    prayer_en: "🕌 It is time for {prayer}\n\n🕐 Time: {time}\n📍 Location: {location}\n📅 {date}\n\nPlease prepare for the prayer. May Allah accept our salah.",
  },
  welcome_bn: "আসসালামু আলাইকুম। আল আহসান নামাজ বটে আপনাকে স্বাগতম।",
  welcome_en: "Assalamu alaikum. Welcome to the Al Ahsan Namaz bot.",
});

export function normalizeTgSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    ...DEFAULT_TG_SETTINGS, ...s,
    enabled: s.enabled !== false,
    prayers: { ...DEFAULT_TG_SETTINGS.prayers, ...(s.prayers || {}) },
    templates: { ...DEFAULT_TG_SETTINGS.templates, ...(s.templates || {}) },
  };
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHHMM = (v) => HHMM.test(String(v || ""));

/** Telegram HTML parse mode: only &, < and > need escaping. */
export const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** {placeholder} templates (admin editable). Values are escaped; the template itself is plain text. */
export function fillTemplate(tpl, vars) {
  return esc(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? esc(vars[k]) : m));
}

export const lang2 = (l) => (l === "en" ? "en" : "bn");
const T = (lang, bn, en) => (lang === "en" ? en : bn);

/** Same location key the website uses for admin overrides ("BD-dhaka"). */
export function locationKeyOf(loc) {
  if (!loc) return null;
  if (loc.location_key) return loc.location_key;
  return `${String(loc.country_code || "XX").toUpperCase()}-${String(loc.district || loc.city || loc.label || "").toLowerCase().replace(/\s+/g, "-")}`;
}

export function locationLabel(loc, lang) {
  if (!loc) return T(lang, "ঢাকা", "Dhaka");
  const d = BD_DISTRICTS.find((x) => x.name === loc.district || x.name === loc.city);
  if (d) return lang === "en" ? `${d.name}, Bangladesh` : `${d.bn}, বাংলাদেশ`;
  return loc.label || loc.city || T(lang, "আপনার এলাকা", "Your area");
}

/** Bangladesh district → user_locations row (same shape the website's district picker saves). */
export function districtLocation(name) {
  const d = BD_DISTRICTS.find((x) => x.name === name);
  if (!d) return null;
  const div = BD_DIVISIONS.find((x) => x.id === d.division);
  return {
    label: `${d.bn}, বাংলাদেশ`, city: d.name, district: d.name, division: div?.name || null, country: "Bangladesh", country_code: "BD",
    latitude: d.lat, longitude: d.lng, timezone: "Asia/Dhaka", source: "manual",
  };
}

// ---------------------------------------------------------------- prayer times
export function dayTimes(adhan, { location, settings = {}, overrides = [], date }) {
  const tz = location?.timezone || "Asia/Dhaka";
  return computeDay(adhan, { latitude: location.latitude, longitude: location.longitude, date, settings, overrides, locationKey: locationKeyOf(location), timeZone: tz });
}

const LOCALE = (lang) => (lang === "en" ? "en-GB" : "bn-BD");
export const clock = (d, tz, lang) => formatClock(d, tz, LOCALE(lang));
export function longDate(dateStr, tz, lang) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat(LOCALE(lang), { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}
export function hijriLine(dateStr, lang, offset = 0) {
  const h = hijriDate(dateStr, offset, lang);
  const n = (v) => new Intl.NumberFormat(LOCALE(lang)).format(v);
  return `${n(h.day)} ${h.monthName} ${n(h.year)} ${T(lang, "হিজরি", "AH")}`;
}

function duration(ms, lang) {
  const total = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(total / 60), m = total % 60;
  const n = (v) => new Intl.NumberFormat(LOCALE(lang)).format(v);
  if (lang === "en") return h ? `${h} h ${m} min` : `${m} min`;
  return h ? `${n(h)} ঘণ্টা ${n(m)} মিনিট` : `${n(m)} মিনিট`;
}

/** Which prayer is running now and which comes next (tomorrow's Fajr after Isha). */
export function currentAndNext(times, tomorrow, now) {
  const t = now.getTime();
  let current = null, next = null;
  for (const p of PRAYERS) {
    if (times[p].getTime() <= t) current = p;
    else if (!next) next = { prayer: p, at: times[p] };
  }
  if (current === "fajr" && times.sunrise.getTime() <= t) current = null;  // between sunrise and Dhuhr: no waqt
  if (!next) next = { prayer: "fajr", at: tomorrow.fajr, tomorrow: true };
  return { current, next };
}

/** /namaz: the five prayers, the running waqt and the time left to the next one. */
export function namazMessage({ times, tomorrow, date, tz, lang, location, now }) {
  const L = PRAYER_LABELS[lang];
  const { current, next } = currentAndNext(times, tomorrow, now);
  const lines = [`🕌 <b>${T(lang, "আজকের নামাজের সময়", "Today's prayer times")}</b>`, `📍 ${esc(locationLabel(location, lang))}`, `📅 ${esc(longDate(date, tz, lang))}`, ""];
  for (const p of PRAYERS) lines.push(`${p === current ? "▶️" : "•"} ${L[p]}: <b>${esc(clock(times[p], tz, lang))}</b>`);
  lines.push("");
  if (current) lines.push(`${T(lang, "এখন চলছে", "Now")}: <b>${L[current]}</b>`);
  lines.push(`${T(lang, "পরবর্তী", "Next")}: <b>${L[next.prayer]}</b>${next.tomorrow ? T(lang, " (আগামীকাল)", " (tomorrow)") : ""} ${esc(clock(next.at, tz, lang))} — ${esc(duration(next.at.getTime() - now.getTime(), lang))} ${T(lang, "বাকি", "left")}`);
  return lines.join("\n");
}

/** /today: the full timetable with sunrise, sunset and the Hijri date. */
export function timetableMessage({ times, date, tz, lang, location, hijriOffset = 0 }) {
  const L = PRAYER_LABELS[lang];
  const row = (k, icon) => `${icon} ${L[k]}: <b>${esc(clock(times[k], tz, lang))}</b>`;
  return [
    `📅 <b>${T(lang, "আজকের সময়সূচি", "Today's timetable")}</b>`,
    `${esc(longDate(date, tz, lang))}`, `🌙 ${esc(hijriLine(date, lang, hijriOffset))}`, `📍 ${esc(locationLabel(location, lang))}`, "",
    row("fajr", "🌄"), row("sunrise", "🌅"), row("dhuhr", "☀️"), row("asr", "🌤"), row("sunset", "🌇"), row("maghrib", "🌆"), row("isha", "🌙"),
    "", T(lang, "সময় আপনার এলাকা ও ওয়েবসাইটের হিসাব-পদ্ধতি অনুযায়ী।", "Times follow your area and the website's calculation method."),
  ].join("\n");
}

/** /fajr: today's and tomorrow's Fajr, sunrise (end of Fajr) and Sehri end. */
export function fajrMessage({ times, tomorrow, date, tz, lang, location }) {
  const L = PRAYER_LABELS[lang];
  return [
    `🌄 <b>${T(lang, "ফজরের তথ্য", "Fajr")}</b>`, `📍 ${esc(locationLabel(location, lang))}`, "",
    `${T(lang, "আজ", "Today")} (${esc(longDate(date, tz, lang))})`,
    `• ${L.fajr} ${T(lang, "শুরু", "begins")}: <b>${esc(clock(times.fajr, tz, lang))}</b>`,
    `• ${T(lang, "ফজরের শেষ সময় (সূর্যোদয়)", "Fajr ends (sunrise)")}: <b>${esc(clock(times.sunrise, tz, lang))}</b>`,
    "",
    `${T(lang, "আগামীকাল", "Tomorrow")}`,
    `• ${L.fajr} ${T(lang, "শুরু", "begins")}: <b>${esc(clock(tomorrow.fajr, tz, lang))}</b>`,
    `• ${T(lang, "সাহরির শেষ সময়", "Sehri ends")}: <b>${esc(clock(tomorrow.fajr, tz, lang))}</b>`,
    "", T(lang, "সতর্কতার জন্য সাহরি কয়েক মিনিট আগে শেষ করুন।", "Finish Sehri a few minutes early to be safe."),
  ].join("\n");
}

export function prayerMessage({ prayer, at, tz, lang, location, date, templates }) {
  const tpl = (templates || DEFAULT_TG_SETTINGS.templates)[`prayer_${lang}`] || DEFAULT_TG_SETTINGS.templates[`prayer_${lang}`];
  return fillTemplate(tpl, { prayer: PRAYER_LABELS[lang][prayer], time: clock(at, tz, lang), location: locationLabel(location, lang), date: longDate(date, tz, lang) });
}

export function contentMessage(item, lang) {
  if (!item) return null;
  const head = { quran: T(lang, "📖 আজকের আয়াত", "📖 Verse of the day"), hadith: T(lang, "📜 আজকের হাদিস", "📜 Hadith of the day"), dua: T(lang, "🤲 আজকের দোয়া", "🤲 Du'a of the day") }[item.kind] || "";
  const text = lang === "en" && item.text_en ? item.text_en : item.text_bn;
  return `<b>${head}</b>\n\n${esc(item.arabic)}\n\n${esc(text)}\n\n— ${esc(item.reference)}`;
}

/** One item a day, the same for everyone, rotating through the active list. */
export function pickDailyContent(items, dateStr) {
  const list = (items || []).filter((x) => x.is_active !== false).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  if (!list.length) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dayNo = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return list[dayNo % list.length];
}

// ---------------------------------------------------------------- planning (rows for the existing queue)
/**
 * Telegram rows for one connected user, today and tomorrow in the user's time zone, inside
 * [now - 2 min, now + lookahead]. Keys are stable, so re-planning never duplicates; the location
 * key is part of the prayer key, so a new district plans new times (old rows are cancelled).
 */
export function planTelegramJobsForUser(adhan, { userId, prefs, settings, location, calc = {}, overrides = [], now = new Date(), lookaheadHours = 6 }) {
  const s = normalizeTgSettings(settings);
  if (!s.enabled || !prefs || prefs.enabled === false || !location) return [];
  const tz = location.timezone || "Asia/Dhaka";
  const lang = lang2(prefs.language);
  const from = now.getTime() - 2 * 60000, to = now.getTime() + lookaheadHours * 3600000;
  const inWindow = (d) => d.getTime() >= from && d.getTime() <= to;
  const today = zonedDateString(now, tz);
  const lk = locationKeyOf(location);
  const base = { location: locationLabel(location, lang), location_key: lk, timezone: tz, language: lang };
  const rows = [];
  for (const date of [addDays(today, -1), today, addDays(today, 1)]) {
    const times = dayTimes(adhan, { location, settings: calc, overrides, date });
    for (const p of PRAYERS) {
      if (s.prayers[p] === false || prefs[p] === false || !inWindow(times[p])) continue;
      rows.push({
        user_id: userId, channel: "telegram", kind: "tg_prayer", template_key: "tg_prayer", scheduled_at: times[p].toISOString(), max_attempts: TG_MAX_ATTEMPTS,
        idempotency_key: `${userId}:telegram:${date}:${p}:${lk}`,
        payload: { ...base, prayer: p, date, prayer_time: times[p].toISOString(), stage: "adhan" },
      });
    }
    const daily = [["daily_timetable", "tg_timetable", s.daily_timetable_time, "timetable"], ["daily_content", "tg_daily", s.daily_content_time, "daily"]];
    for (const [pref, kind, hhmm, tag] of daily) {
      if (!prefs[pref] || !isHHMM(hhmm)) continue;
      const [hh, mm] = hhmm.split(":").map(Number);
      const [y, m, d] = date.split("-").map(Number);
      const at = zonedTimeToInstant(y, m, d, hh, mm, tz);
      if (!inWindow(at)) continue;
      rows.push({
        user_id: userId, channel: "telegram", kind, template_key: kind, scheduled_at: at.toISOString(), max_attempts: TG_MAX_ATTEMPTS,
        idempotency_key: `${userId}:telegram:${date}:${tag}`, payload: { ...base, date },
      });
    }
  }
  return rows;
}

export function planTelegramAnnouncement(announcement, recipients, now = new Date()) {
  const allowed = Array.isArray(announcement.channels) && announcement.channels.length ? announcement.channels : null;
  if (allowed && !allowed.includes("telegram")) return [];
  return recipients.filter((r) => r.prefs?.announcements !== false && r.prefs?.enabled !== false).map((r) => {
    const lang = lang2(r.prefs?.language);
    return {
      user_id: r.user_id, channel: "telegram", kind: "tg_announcement", template_key: "tg_announcement", scheduled_at: now.toISOString(), max_attempts: TG_MAX_ATTEMPTS,
      idempotency_key: `${r.user_id}:telegram:announcement:${announcement.id}${announcement.starts_at ? `:${new Date(announcement.starts_at).getTime()}` : ""}`,
      payload: { language: lang, announcement_id: announcement.id, link: announcement.link || null,
        title: (lang === "en" && announcement.title_en) || announcement.title_bn, body: (lang === "en" && announcement.body_en) || announcement.body_bn },
    };
  });
}

/** Send-time check (consent, block, admin and user switches), or null to send. */
export function telegramSkipReason(job, { account, prefs, settings }) {
  const s = normalizeTgSettings(settings);
  if (!s.enabled && job.kind !== "tg_test") return "Telegram বন্ধ করেছেন অ্যাডমিন";
  if (!account || account.is_active === false) return "Telegram সংযুক্ত নেই";
  if (account.blocked_at) return "ব্যবহারকারী বট ব্লক করেছেন";
  if (job.kind === "tg_test") return null;
  if (!prefs || prefs.enabled === false) return "Telegram নোটিফিকেশন বন্ধ";
  if (job.kind === "tg_prayer") {
    const p = job.payload?.prayer;
    if (s.prayers[p] === false) return "এই ওয়াক্ত অ্যাডমিন বন্ধ রেখেছেন";
    if (prefs[p] === false) return "ব্যবহারকারী এই ওয়াক্ত বন্ধ রেখেছেন";
  }
  if (job.kind === "tg_timetable" && !prefs.daily_timetable) return "দৈনিক সময়সূচি বন্ধ";
  if (job.kind === "tg_daily" && !prefs.daily_content) return "দৈনিক দোয়া/হাদিস বন্ধ";
  if (job.kind === "tg_announcement" && prefs.announcements === false) return "ঘোষণা বন্ধ";
  return null;
}

/** Telegram Bot API failure → queue decision. */
export function classifyTelegramError(status, body) {
  const desc = String(body?.description || "").toLowerCase();
  const code = Number(body?.error_code || status || 0);
  if (code === 429) return { retryAfter: Math.min(3600, Math.max(1, Number(body?.parameters?.retry_after) || 5)), permanent: false };
  if (code === 403) return { permanent: true, blocked: true };              // blocked / deactivated / cannot initiate
  if (code === 400 && /chat not found|user not found|chat_id is empty|peer_id_invalid/.test(desc)) return { permanent: true, blocked: true };
  if (code === 400) return { permanent: true };                              // bad request: retrying does not help
  if (code === 401 || code === 404) return { permanent: false, config: true }; // token wrong/revoked: owner must fix
  return { permanent: false };                                               // 5xx / network: retry with backoff
}

/** Simple token bucket so one dispatcher run stays under Telegram's ~30 messages/second. */
export function createRateLimiter(perSecond = 25, nowFn = () => Date.now(), sleepFn = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let next = 0;
  const gap = 1000 / perSecond;
  return async () => {
    const t = nowFn();
    const at = Math.max(t, next);
    next = at + gap;
    if (at > t) await sleepFn(at - t);
  };
}

// ---------------------------------------------------------------- commands and keyboards
export const BUTTONS = {
  bn: { namaz: "🕌 আজকের নামাজ", today: "📅 আজকের সময়সূচি", fajr: "🌄 ফজর", settings: "⚙️ সেটিংস", location: "📍 এলাকা", help: "❓ সাহায্য" },
  en: { namaz: "🕌 Prayer times", today: "📅 Timetable", fajr: "🌄 Fajr", settings: "⚙️ Settings", location: "📍 Location", help: "❓ Help" },
};
export const COMMANDS = ["start", "help", "namaz", "today", "fajr", "settings", "location", "language", "connect", "stop", "about"];

/** "/today@AlAhsanNamazBot x" or a keyboard button → { cmd, arg }. */
export function parseCommand(text, botUsername = "") {
  const t = String(text || "").trim();
  for (const l of ["bn", "en"]) for (const [cmd, label] of Object.entries(BUTTONS[l])) if (t === label) return { cmd, arg: "" };
  const m = t.match(/^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+(.*))?$/s);
  if (!m) return null;
  if (m[2] && botUsername && m[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  const cmd = m[1].toLowerCase();
  return { cmd: COMMANDS.includes(cmd) ? cmd : "unknown", arg: (m[3] || "").trim() };
}

/** /start payload: our one-time tokens are 64 hex characters; anything else is ignored. */
export const isLinkToken = (s) => /^[a-f0-9]{64}$/.test(String(s || ""));

export function mainKeyboard(lang) {
  const b = BUTTONS[lang2(lang)];
  return { keyboard: [[{ text: b.namaz }, { text: b.today }], [{ text: b.fajr }, { text: b.settings }], [{ text: b.location }, { text: b.help }]], resize_keyboard: true, is_persistent: true };
}

export function settingsKeyboard(prefs, lang) {
  const L = PRAYER_LABELS[lang];
  const on = (v) => (v === false ? "⬜" : "✅");
  const p = prefs || {};
  return { inline_keyboard: [
    [{ text: `${p.enabled === false ? "🔕" : "🔔"} ${T(lang, p.enabled === false ? "সব নোটিফিকেশন বন্ধ — চালু করুন" : "সব নোটিফিকেশন চালু", p.enabled === false ? "All off — turn on" : "All notifications on")}`, callback_data: p.enabled === false ? "p:all1" : "p:all0" }],
    PRAYERS.slice(0, 3).map((k) => ({ text: `${on(p[k])} ${L[k]}`, callback_data: `p:${k}` })),
    PRAYERS.slice(3).map((k) => ({ text: `${on(p[k])} ${L[k]}`, callback_data: `p:${k}` })),
    [{ text: `${on(Boolean(p.daily_timetable))} ${T(lang, "দৈনিক সময়সূচি", "Daily timetable")}`, callback_data: "t:tt" }],
    [{ text: `${on(Boolean(p.daily_content))} ${T(lang, "দৈনিক আয়াত/হাদিস/দোয়া", "Daily verse/hadith/du'a")}`, callback_data: "t:dc" }],
    [{ text: `${on(p.announcements !== false)} ${T(lang, "ঘোষণা", "Announcements")}`, callback_data: "t:an" }],
    [{ text: "🌐 বাংলা / English", callback_data: lang === "en" ? "l:bn" : "l:en" }, { text: `📍 ${T(lang, "এলাকা", "Location")}`, callback_data: "loc" }],
  ] };
}

export function divisionKeyboard(lang) {
  const rows = [];
  const items = BD_DIVISIONS.map((d) => ({ text: lang === "en" ? d.name : d.bn, callback_data: `dv:${d.id}` }));
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return { inline_keyboard: rows };
}

export function districtKeyboard(divisionId, lang) {
  const list = BD_DISTRICTS.map((d, i) => ({ ...d, i })).filter((d) => d.division === String(divisionId)).sort((a, b) => a.name.localeCompare(b.name));
  const rows = [];
  for (let i = 0; i < list.length; i += 3) rows.push(list.slice(i, i + 3).map((d) => ({ text: lang === "en" ? d.name : d.bn, callback_data: `ds:${d.i}` })));
  rows.push([{ text: T(lang, "⬅️ বিভাগ", "⬅️ Divisions"), callback_data: "loc" }]);
  return { inline_keyboard: rows };
}

export const districtByIndex = (i) => BD_DISTRICTS[Number(i)] || null;

/** Callback data → preference patch (null when not a preference button). */
export function prefPatch(data, prefs) {
  const p = prefs || {};
  if (data === "p:all1") return { enabled: true };
  if (data === "p:all0") return { enabled: false };
  const m = String(data).match(/^p:(fajr|dhuhr|asr|maghrib|isha)$/);
  if (m) return { [m[1]]: p[m[1]] === false };
  if (data === "t:tt") return { daily_timetable: !p.daily_timetable };
  if (data === "t:dc") return { daily_content: !p.daily_content };
  if (data === "t:an") return { announcements: p.announcements === false };
  if (data === "l:bn" || data === "l:en") return { language: data.slice(2) };
  return null;
}

export function helpMessage(lang) {
  return T(lang,
    "<b>যা যা করা যায়</b>\n\n/namaz — আজকের পাঁচ ওয়াক্ত ও পরবর্তী নামাজ\n/today — পূর্ণ সময়সূচি (সূর্যোদয়, সূর্যাস্ত, হিজরি তারিখ)\n/fajr — ফজর ও সাহরির সময়\n/settings — কোন ওয়াক্তের বার্তা পাবেন, ভাষা\n/location — জেলা বদলান\n/connect — ওয়েবসাইট অ্যাকাউন্ট যুক্ত করুন\n/stop — সব নোটিফিকেশন বন্ধ\n/about — বট সম্পর্কে\n/language — বাংলা / English",
    "<b>What you can do</b>\n\n/namaz — today's five prayers and the next one\n/today — full timetable (sunrise, sunset, Hijri date)\n/fajr — Fajr and Sehri times\n/settings — which prayers to receive, language\n/location — change district\n/connect — link your website account\n/stop — turn all notifications off\n/about — about this bot\n/language — বাংলা / English");
}
