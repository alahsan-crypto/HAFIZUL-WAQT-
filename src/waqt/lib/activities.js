// HAFIZUL WAQT — activity rules for the browser (mirror of the database rules
// in 20261209000100_hafizul_waqt_engine.sql, so previews match what is planned).

export const CATEGORIES = [
  { key: "wake", color: "#F59E0B", bn: "ঘুম থেকে ওঠা", en: "Wake up" },
  { key: "study", color: "#2563EB", bn: "পড়াশোনা", en: "Study" },
  { key: "work", color: "#7C3AED", bn: "কাজ", en: "Work" },
  { key: "exercise", color: "#DC2626", bn: "ব্যায়াম", en: "Exercise" },
  { key: "reading", color: "#0891B2", bn: "বই পড়া", en: "Reading" },
  { key: "meal", color: "#EA580C", bn: "খাবার", en: "Meal" },
  { key: "prayer", color: "#0B6B57", bn: "ইবাদত", en: "Worship" },
  { key: "rest", color: "#64748B", bn: "বিশ্রাম", en: "Rest" },
  { key: "review", color: "#CA8A04", bn: "পর্যালোচনা", en: "Review" },
  { key: "sleep", color: "#4338CA", bn: "ঘুম", en: "Sleep" },
  { key: "personal", color: "#DB2777", bn: "ব্যক্তিগত", en: "Personal" },
  { key: "other", color: "#475569", bn: "অন্যান্য", en: "Other" },
];
export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

export const PRIORITIES = [
  { key: "low", bn: "কম", en: "Low", tone: "slate" },
  { key: "medium", bn: "মাঝারি", en: "Medium", tone: "blue" },
  { key: "high", bn: "বেশি", en: "High", tone: "amber" },
  { key: "critical", bn: "অত্যন্ত জরুরি", en: "Critical", tone: "red" },
];

export const REPEATS = [
  { key: "none", bn: "একবার", en: "Once" },
  { key: "daily", bn: "প্রতিদিন", en: "Daily" },
  { key: "weekly", bn: "সাপ্তাহিক", en: "Weekly" },
  { key: "days", bn: "নির্দিষ্ট দিনে", en: "Custom days" },
  { key: "interval", bn: "প্রতি N দিন পরপর", en: "Every N days" },
];

export const WEEKDAYS = {
  bn: ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহঃ", "শুক্র", "শনি"],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
};

export const QUESTION_TYPES = ["text", "textarea", "number", "scale", "yesno", "choice"];

const q = (id, type, bn, en, extra = {}) => ({ id, type, label_bn: bn, label_en: en, ...extra });

/** Questions asked after the activity, per type (the user can edit them). */
export const QUESTION_PRESETS = {
  study: [
    q("subject", "text", "কোন বিষয় পড়েছেন?", "Which subject did you study?"),
    q("chapter", "text", "কোন অধ্যায় পড়েছেন?", "Which chapter did you study?"),
    q("pages", "number", "কত পৃষ্ঠা পড়েছেন?", "How many pages did you read?"),
    q("understanding", "scale", "কতটা বুঝেছেন? (১–৫)", "How much did you understand? (1–5)"),
    q("learned", "textarea", "কী শিখলেন?", "What did you learn?"),
  ],
  exercise: [
    q("exercise_type", "text", "কোন ব্যায়াম করেছেন?", "What type of exercise?"),
    q("performance", "scale", "পারফরম্যান্স কেমন ছিল? (১–৫)", "How was your performance? (1–5)"),
    q("notes", "textarea", "কোনো নোট?", "Any notes?"),
  ],
  work: [
    q("task", "text", "কোন কাজ সম্পন্ন করেছেন?", "Which task did you complete?"),
    q("output", "textarea", "ফলাফল / আউটপুট কী?", "What was the output?"),
    q("blockers", "textarea", "কোনো বাধা ছিল?", "Any blockers?"),
  ],
  reading: [
    q("book", "text", "কোন বই?", "Book name"),
    q("pages", "number", "কত পৃষ্ঠা পড়েছেন?", "Pages read"),
    q("progress", "text", "কোথায় পর্যন্ত পৌঁছেছেন? (অধ্যায় / %)", "Reading progress (chapter / %)"),
    q("learned", "textarea", "মূল শিক্ষা কী?", "Key takeaway"),
  ],
  review: [
    q("went_well", "textarea", "আজ কী ভালো হয়েছে?", "What went well today?"),
    q("improve", "textarea", "কাল কী উন্নতি করবেন?", "What will you improve tomorrow?"),
  ],
  wake: [q("on_time", "yesno", "সময়মতো উঠেছেন?", "Did you wake up on time?")],
  sleep: [q("on_time", "yesno", "সময়মতো ঘুমাতে গেছেন?", "Did you go to bed on time?")],
  meal: [q("healthy", "yesno", "স্বাস্থ্যকর খাবার খেয়েছেন?", "Was it a healthy meal?")],
  prayer: [q("notes", "textarea", "কোনো নোট?", "Any notes?")],
  rest: [],
  personal: [q("notes", "textarea", "কী করলেন? সংক্ষেপে লিখুন", "What did you do? Write briefly")],
  other: [q("notes", "textarea", "কী করলেন? সংক্ষেপে লিখুন", "What did you do? Write briefly")],
};

export const questionLabel = (question, lang) =>
  (lang === "en" ? question.label_en || question.label_bn : question.label_bn || question.label_en) || question.label || question.id;

/** Clean, safe question list (max 20, unique ids). */
export function normalizeQuestions(list = []) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || out.length >= 20) continue;
    let id = String(raw.id || "").toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40) || `q${out.length + 1}`;
    while (seen.has(id)) id = `${id}_${out.length + 1}`;
    seen.add(id);
    const type = QUESTION_TYPES.includes(raw.type) ? raw.type : "text";
    const label_bn = String(raw.label_bn || raw.label || "").trim().slice(0, 300);
    const label_en = String(raw.label_en || "").trim().slice(0, 300);
    if (!label_bn && !label_en) continue;
    const item = { id, type, label_bn, label_en };
    if (type === "choice") item.options = (Array.isArray(raw.options) ? raw.options : String(raw.options || "").split(",")).map((o) => String(o).trim()).filter(Boolean).slice(0, 12);
    if (raw.required) item.required = true;
    out.push(item);
  }
  return out;
}

// ---------- time helpers (timezone aware, no library) ----------
const pad = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" of a moment in a timezone. */
export function localDate(date = new Date(), timeZone = "Asia/Dhaka") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** "HH:MM" of a moment in a timezone. */
export function localTime(date = new Date(), timeZone = "Asia/Dhaka") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

function tzOffsetMs(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The moment when the clock in `timeZone` shows `date` + `time` (like Postgres `(d + t) at time zone tz`). */
export function zonedDateTime(dateStr, timeStr, timeZone = "Asia/Dhaka") {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = String(timeStr || "00:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm || 0, 0);
  let ts = guess - tzOffsetMs(new Date(guess), timeZone);
  ts = guess - tzOffsetMs(new Date(ts), timeZone);
  return new Date(ts);
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export const weekday = (dateStr) => {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

const dayDiff = (a, b) => {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400000);
};

/** Does the activity happen on this local date? (same rule as hw_repeats_on) */
export function repeatsOn(a, dateStr) {
  if (!a?.start_date || dateStr < a.start_date) return false;
  if (a.repeat_until && dateStr > a.repeat_until) return false;
  const dow = weekday(dateStr);
  const days = Array.isArray(a.repeat_days) ? a.repeat_days.map(Number) : [];
  switch (a.repeat_type) {
    case "none": return dateStr === a.start_date;
    case "daily": return true;
    case "weekly": return (days.length ? days : [weekday(a.start_date)]).includes(dow);
    case "days": return days.includes(dow);
    case "interval": return dayDiff(dateStr, a.start_date) % Math.max(1, Number(a.repeat_interval) || 1) === 0;
    default: return false;
  }
}

/** Minutes before the start that get a reminder (same rule as hw_before_offsets). */
export function beforeOffsets(advance = [], repeatEvery = 0, max = 6) {
  const explicit = [...new Set((advance || []).map(Number).filter((m) => m >= 1 && m <= 1440))].sort((a, b) => b - a);
  const first = explicit.length ? Math.max(...explicit) : Math.min((Number(repeatEvery) || 0) * (Number(max) || 6), 1440);
  let fill = [];
  if (Number(repeatEvery) > 0) {
    for (let m = Math.max(first, repeatEvery); m >= repeatEvery; m -= repeatEvery) if (!explicit.includes(m)) fill.push(m);
  }
  const room = Math.max((Number(max) || 6) - explicit.length, 0);
  fill = fill.sort((a, b) => a - b).slice(0, room);
  return [...new Set([...explicit, ...fill])].sort((a, b) => b - a);
}

/** Every notification one day of the activity will send (for the preview). */
export function reminderPlan(a, dateStr) {
  const start = zonedDateTime(dateStr, a.start_time, a.timezone);
  const end = new Date(start.getTime() + (Number(a.duration_minutes) || 0) * 60000);
  const out = beforeOffsets(a.advance_minutes, a.repeat_every_minutes, a.max_reminders)
    .map((m) => ({ kind: "hw_before", minutes: m, at: new Date(start.getTime() - m * 60000) }));
  out.push({ kind: "hw_start", minutes: 0, at: start });
  if (a.ask_on_start && Number(a.followup_every_minutes) > 0) {
    for (let k = 1; k <= Number(a.followup_max || 0); k++) {
      const at = new Date(start.getTime() + k * a.followup_every_minutes * 60000);
      if (at < end) out.push({ kind: "hw_start_followup", minutes: k * a.followup_every_minutes, at });
    }
  }
  if (a.ask_on_end) {
    out.push({ kind: "hw_end", minutes: 0, at: end });
    out.push({ kind: "hw_end_followup", minutes: 30, at: new Date(end.getTime() + 30 * 60000) });
  }
  return out;
}

/** End time "HH:MM" from start + duration (wraps past midnight). */
export function endTime(start, duration) {
  const [h, m] = String(start || "00:00").split(":").map(Number);
  const total = (h * 60 + m + (Number(duration) || 0)) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** True when start + duration passes midnight. */
export function endsNextDay(start, duration) {
  const [h, m] = String(start || "00:00").split(":").map(Number);
  return h * 60 + m + (Number(duration) || 0) > 1440;
}

/** Duration in minutes between two "HH:MM" (an end before the start means the next day). */
export function durationBetween(start, end) {
  const [h1, m1] = String(start || "00:00").split(":").map(Number);
  const [h2, m2] = String(end || "00:00").split(":").map(Number);
  let d = h2 * 60 + m2 - (h1 * 60 + m1);
  if (d <= 0) d += 1440;
  return d;
}

/** A new activity with the user's defaults. */
export function newActivity(prefs = {}, { date, time = "07:00", category = "study" } = {}) {
  const tz = prefs.timezone || "Asia/Dhaka";
  return {
    title: "", description: "", category, priority: "medium", color: null,
    start_date: date || localDate(new Date(), tz), start_time: time, duration_minutes: 60, timezone: tz,
    repeat_type: "daily", repeat_days: [], repeat_interval: 1, repeat_until: null,
    advance_minutes: Array.isArray(prefs.default_advance) ? prefs.default_advance : [30, 15, 10, 5],
    repeat_every_minutes: prefs.default_repeat_every ?? 5, max_reminders: prefs.default_max_reminders ?? 6,
    channels: Array.isArray(prefs.default_channels) ? prefs.default_channels : ["push", "in_app"],
    ask_on_start: true, ask_on_end: true, followup_every_minutes: 10, followup_max: 2,
    questions: normalizeQuestions(QUESTION_PRESETS[category] || []),
    sound: prefs.sound ?? true, vibrate: prefs.vibrate ?? true, status: "active",
    // Every reminder also arrives as a message from HAFIZUL WAQT (09000000000); the AI call is opt-in.
    messenger_enabled: true, voice_call: false, call_offsets: null,
  };
}

const FIELDS = ["title", "description", "category", "priority", "color", "start_date", "start_time", "duration_minutes", "timezone",
  "repeat_type", "repeat_days", "repeat_interval", "repeat_until", "advance_minutes", "repeat_every_minutes", "max_reminders",
  "channels", "ask_on_start", "ask_on_end", "followup_every_minutes", "followup_max", "questions", "sound", "vibrate", "status",
  "messenger_enabled", "voice_call", "call_offsets"];

/** Only the columns the database accepts, with clean values. */
export function toRow(a) {
  const row = {};
  for (const f of FIELDS) row[f] = a[f];
  row.title = String(a.title || "").trim();
  row.description = String(a.description || "").trim() || null;
  row.start_time = String(a.start_time || "07:00").slice(0, 5);
  row.duration_minutes = Math.round(Number(a.duration_minutes) || 0);
  row.repeat_interval = Math.max(1, Math.round(Number(a.repeat_interval) || 1));
  row.repeat_until = a.repeat_until || null;
  row.repeat_days = (a.repeat_days || []).map(Number);
  row.advance_minutes = [...new Set((a.advance_minutes || []).map(Number).filter((m) => m >= 1 && m <= 1440))].sort((x, y) => y - x);
  row.repeat_every_minutes = Math.round(Number(a.repeat_every_minutes) || 0);
  row.max_reminders = Math.round(Number(a.max_reminders) || 1);
  row.followup_every_minutes = Math.round(Number(a.followup_every_minutes) || 0);
  row.followup_max = Math.round(Number(a.followup_max) || 0);
  row.questions = normalizeQuestions(a.questions);
  row.messenger_enabled = a.messenger_enabled !== false;
  row.voice_call = a.voice_call === true;
  // Custom AI call times for this reminder (minutes from the start, negative = before); null = the user's default.
  row.call_offsets = Array.isArray(a.call_offsets) && a.call_offsets.length
    ? [...new Set(a.call_offsets.map((v) => Math.round(Number(v))).filter((v) => Number.isFinite(v) && v >= -180 && v <= 180))].sort((x, y) => x - y).slice(0, 4)
    : null;
  if (row.call_offsets && !row.call_offsets.length) row.call_offsets = null;
  row.color = /^#[0-9a-f]{6}$/i.test(a.color || "") ? a.color : null;
  return row;
}

/** Problems with the form, by field (empty object = ok). */
export function validateActivity(a, lang = "bn") {
  const e = {};
  const L = (bn, en) => (lang === "en" ? en : bn);
  if (!String(a.title || "").trim()) e.title = L("কাজের নাম লিখুন", "Enter a title");
  if (String(a.title || "").length > 200) e.title = L("নাম ২০০ অক্ষরের মধ্যে রাখুন", "Keep the title under 200 characters");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.start_date || "")) e.start_date = L("তারিখ দিন", "Pick a date");
  if (!/^\d{2}:\d{2}/.test(a.start_time || "")) e.start_time = L("শুরুর সময় দিন", "Pick a start time");
  const d = Number(a.duration_minutes);
  if (!(d >= 1 && d <= 1440)) e.duration_minutes = L("সময়কাল ১ মিনিট থেকে ২৪ ঘণ্টা", "Duration must be 1 minute to 24 hours");
  if (a.repeat_type === "days" && !(a.repeat_days || []).length) e.repeat_days = L("অন্তত একটি দিন বেছে নিন", "Pick at least one day");
  if (a.repeat_until && a.repeat_until < a.start_date) e.repeat_until = L("শেষ তারিখ শুরুর পরে হতে হবে", "End date must be after the start");
  if ((a.advance_minutes || []).some((m) => !(Number(m) >= 1 && Number(m) <= 1440))) e.advance_minutes = L("১–১৪৪০ মিনিটের মধ্যে দিন", "Use 1–1440 minutes");
  if ((a.advance_minutes || []).length > 12) e.advance_minutes = L("সর্বোচ্চ ১২টি অগ্রিম রিমাইন্ডার", "At most 12 advance reminders");
  const r = Number(a.repeat_every_minutes);
  if (!(r >= 0 && r <= 240)) e.repeat_every_minutes = L("০–২৪০ মিনিট", "0–240 minutes");
  const mx = Number(a.max_reminders);
  if (!(mx >= 1 && mx <= 50)) e.max_reminders = L("১–৫০ বার", "1–50 times");
  if (!(a.channels || []).length) e.channels = L("অন্তত একটি মাধ্যম বেছে নিন", "Pick at least one channel");
  return e;
}

/** "Daily", "Sun, Tue", "Every 3 days until 31 Dec" … */
export function describeRepeat(a, lang = "bn") {
  const days = (a.repeat_days || []).map((d) => WEEKDAYS[lang === "en" ? "en" : "bn"][d]).join(", ");
  const until = a.repeat_until ? (lang === "en" ? ` until ${a.repeat_until}` : ` (${a.repeat_until} পর্যন্ত)`) : "";
  switch (a.repeat_type) {
    case "none": return lang === "en" ? `Once on ${a.start_date}` : `একবার, ${a.start_date}`;
    case "daily": return (lang === "en" ? "Daily" : "প্রতিদিন") + until;
    case "weekly": return (lang === "en" ? `Weekly${days ? ` (${days})` : ""}` : `সাপ্তাহিক${days ? ` (${days})` : ""}`) + until;
    case "days": return days + until;
    case "interval": return (lang === "en" ? `Every ${a.repeat_interval} days` : `প্রতি ${a.repeat_interval} দিন পরপর`) + until;
    default: return "";
  }
}

/** "1h 30m" / "১ ঘ ৩০ মি". */
export function fmtDuration(minutes, lang = "bn") {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60), r = m % 60;
  const n = (v) => (lang === "bn" ? String(v).replace(/\d/g, (x) => "০১২৩৪৫৬৭৮৯"[x]) : String(v));
  if (lang === "bn") return [h ? `${n(h)} ঘ` : "", r || !h ? `${n(r)} মি` : ""].filter(Boolean).join(" ");
  return [h ? `${h}h` : "", r || !h ? `${r}m` : ""].filter(Boolean).join(" ");
}

/** "7:00 AM" in the timezone, Bangla digits for Bangla. */
export function fmtClock(date, timeZone = "Asia/Dhaka", lang = "bn") {
  if (!date) return "";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(d);
}

export function fmtDate(dateStr, lang = "bn", opts = { weekday: "short", day: "numeric", month: "short" }) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const toBnDigits = (v) => String(v).replace(/\d/g, (x) => "০১২৩৪৫৬৭৮৯"[x]);
export const numL = (v, lang) => (lang === "bn" ? toBnDigits(v) : String(v));
