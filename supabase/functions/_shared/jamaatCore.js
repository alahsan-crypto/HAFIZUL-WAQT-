// =====================================================================
// Al Ahsan Namaz Portal — jamaat (congregation) reminders core.
// Pure JavaScript shared by the React app, the Edge Functions and the tests.
// A jamaat time is either a wall-clock time ("13:30") or minutes after the
// waqt begins ("+10"). The user's own time wins over their mosque's time.
// =====================================================================
import { PRAYERS, zonedTimeToInstant } from "./prayerCore.js";

export const JAMAAT_KEYS = [...PRAYERS, "jumuah"];
export const JAMAAT_RESPONSES = ["going", "later", "prayed", "preparing"];
export const JAMAAT_LEADS = [15, 30, 45, 60];
export const JAMAAT_REPEATS = [5, 10];
/** Tracker status written for each response (null = tracker untouched). */
export const RESPONSE_TRACKER_STATUS = { going: "jamaat", prayed: "on_time", later: null, preparing: null };
/** Longest stretch of "from the start of the waqt" reminders before a jamaat. */
export const MAX_WAQT_WINDOW_MINUTES = 120;
/** Maghrib: reminders start this many minutes before the waqt (the jamaat follows the adhan within minutes). */
export const MAGHRIB_LEAD_MINUTES = 30;
/** When a mosque has no adhan time for a prayer, the adhan is called this many minutes before its jamaat. */
export const ADHAN_BEFORE_JAMAAT_MINUTES = 15;
/** Nasihat emails: first one this long after the jamaat, then every `interval` minutes (admin-set). */
export const NASIHAT_FIRST_AFTER_MINUTES = 5;
export const NASIHAT_DEFAULT_INTERVAL_MINUTES = 15;
export const NASIHAT_MAX_WINDOW_MINUTES = 240;

const SPEC_RE = /^(?:([01]?\d|2[0-3]):([0-5]\d)|\+(\d{1,3}))$/;

/** Is this a valid jamaat time spec ("HH:MM" or "+N")? Empty counts as "not set". */
export function isValidJamaatSpec(spec) {
  return SPEC_RE.test(String(spec ?? "").trim());
}

/** Instant of a jamaat spec on `date` in `timeZone`, or null when unset/invalid. */
export function resolveJamaatSpec(spec, { date, waqt, timeZone }) {
  const m = SPEC_RE.exec(String(spec ?? "").trim());
  if (!m) return null;
  if (m[3] !== undefined) return waqt ? new Date(waqt.getTime() + Number(m[3]) * 60000) : null;
  const [y, mo, d] = date.split("-").map(Number);
  return zonedTimeToInstant(y, mo, d, Number(m[1]), Number(m[2]), timeZone);
}

/** The spec in force for one prayer: user's custom time, else the mosque's. */
export function effectiveSpec(prayer, { custom = {}, mosque = null } = {}) {
  const own = custom?.[prayer];
  if (isValidJamaatSpec(own)) return String(own).trim();
  const m = mosque?.jamaat_times?.[prayer];
  return isValidJamaatSpec(m) ? String(m).trim() : null;
}

/**
 * Jamaat instants for one calendar day.
 * @returns {Record<string, Date>} prayer -> instant (prayers without a time are absent)
 */
export function jamaatTimesForDay({ times, date, timeZone, weekday, custom = {}, mosque = null }) {
  const out = {};
  for (const p of PRAYERS) {
    let spec = effectiveSpec(p, { custom, mosque });
    if (p === "dhuhr" && weekday === 5) spec = effectiveSpec("jumuah", { custom, mosque }) || spec;
    const at = resolveJamaatSpec(spec, { date, waqt: times[p], timeZone });
    if (at) out[p] = at;
  }
  return out;
}

/** Minutes before jamaat at which reminders fire: lead, lead-repeat, ..., 0. */
export function reminderOffsets(lead = 30, repeat = 5) {
  const l = JAMAAT_LEADS.includes(Number(lead)) ? Number(lead) : 30;
  const r = JAMAAT_REPEATS.includes(Number(repeat)) ? Number(repeat) : 5;
  const out = [];
  for (let m = l; m >= 0; m -= r) out.push(m);
  if (out[out.length - 1] !== 0) out.push(0);
  return out;
}

/**
 * Minutes before jamaat at which reminders fire when they start with the waqt:
 * the first one right at the waqt (the adhan), then every `repeat` minutes,
 * and a last one when the jamaat starts. Example: waqt 13:07, jamaat 13:30,
 * repeat 5 -> [23, 18, 13, 8, 3, 0].
 * @param {Date|null} waqt @param {Date} jamaatAt @param {number} repeat
 */
export function waqtReminderOffsets(waqt, jamaatAt, repeat = 5, maxWindow = MAX_WAQT_WINDOW_MINUTES) {
  const r = JAMAAT_REPEATS.includes(Number(repeat)) ? Number(repeat) : 5;
  if (!waqt || !jamaatAt) return [0];
  let span = Math.floor((jamaatAt.getTime() - waqt.getTime()) / 60000);
  if (span <= 0) return [0];
  span = Math.min(span, Number(maxWindow) > 0 ? Number(maxWindow) : MAX_WAQT_WINDOW_MINUTES);
  const out = [];
  for (let m = span; m > 0; m -= r) out.push(m);
  out.push(0);
  return out;
}

/**
 * The mosque as it stands on one date: the admin's date-wise jamaat calendar
 * (rows of { mosque_id, jamaat_date, jamaat_times }) wins over its usual times.
 */
export function mosqueForDate(mosque, calendar = [], date) {
  if (!mosque) return null;
  const row = (calendar || []).find((c) => c.mosque_id === mosque.id && String(c.jamaat_date).slice(0, 10) === date);
  if (!row) return mosque;
  const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => isValidJamaatSpec(v)).map(([k, v]) => [k, String(v).trim()]));
  return {
    ...mosque,
    jamaat_times: { ...(mosque.jamaat_times || {}), ...clean(row.jamaat_times) },
    adhan_times: { ...(mosque.adhan_times || {}), ...clean(row.adhan_times) },
    calendar_note: row.note || null,
  };
}

/** The user's mosque, else the admin's default mosque. */
export function pickMosque(jamaat, mosques = []) {
  return (mosques || []).find((m) => m.id === jamaat?.mosque_id) || (mosques || []).find((m) => m.is_default) || null;
}

/** The exact string a response link signs. */
export const jamaatTokenMessage = ({ u, d, p, e }) => `jamaat.v1.${u}.${d}.${p}.${e}`;

const b64url = (buf) => {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** HMAC-SHA256 signature (base64url) of a response token, using Web Crypto. */
export async function signJamaatToken(fields, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(jamaatTokenMessage(fields))));
}

/** Constant-time check of a token's signature and expiry. */
export async function verifyJamaatToken(fields, secret, now = new Date()) {
  if (!fields?.u || !fields?.d || !PRAYERS.includes(fields.p) || !fields.s || !secret) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.d)) return false;
  if (!(Number(fields.e) * 1000 > now.getTime())) return false;
  const want = await signJamaatToken(fields, secret);
  if (want.length !== String(fields.s).length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ String(fields.s).charCodeAt(i);
  return diff === 0;
}

/**
 * The admin's rule for jamaat reminders (platform setting `jamaat_reminders`).
 * With `admin_controlled` (the default) every user gets the same rule and only
 * gives permission; otherwise users may change start/repeat themselves.
 */
export const JAMAAT_POLICY_DEFAULT = Object.freeze({
  admin_controlled: true, start_from_waqt: true, repeat_minutes: 5, max_window_minutes: MAX_WAQT_WINDOW_MINUTES,
  maghrib_lead_minutes: MAGHRIB_LEAD_MINUTES, adhan_before_jamaat_minutes: ADHAN_BEFORE_JAMAAT_MINUTES,
  nasihat_interval_minutes: NASIHAT_DEFAULT_INTERVAL_MINUTES,
});
const between = (v, lo, hi, fallback) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : fallback; };
export function jamaatPolicy(value) {
  const v = value && typeof value === "object" ? value : {};
  const repeat = JAMAAT_REPEATS.includes(Number(v.repeat_minutes)) ? Number(v.repeat_minutes) : JAMAAT_POLICY_DEFAULT.repeat_minutes;
  return {
    admin_controlled: v.admin_controlled !== false,
    start_from_waqt: v.start_from_waqt !== false,
    repeat_minutes: repeat,
    max_window_minutes: between(v.max_window_minutes, 15, 240, JAMAAT_POLICY_DEFAULT.max_window_minutes),
    maghrib_lead_minutes: between(v.maghrib_lead_minutes, 0, 60, JAMAAT_POLICY_DEFAULT.maghrib_lead_minutes),
    adhan_before_jamaat_minutes: between(v.adhan_before_jamaat_minutes, 0, 60, JAMAAT_POLICY_DEFAULT.adhan_before_jamaat_minutes),
    nasihat_interval_minutes: between(v.nasihat_interval_minutes, 5, 60, JAMAAT_POLICY_DEFAULT.nasihat_interval_minutes),
  };
}

/** A user's jamaat preferences with the admin's rule applied. */
export function effectiveJamaatPrefs(jp, policyValue) {
  if (!jp) return jp;
  const p = jamaatPolicy(policyValue);
  const base = { ...jp, max_window_minutes: p.max_window_minutes, maghrib_lead_minutes: p.maghrib_lead_minutes, adhan_before_jamaat_minutes: p.adhan_before_jamaat_minutes };
  if (!p.admin_controlled) return base;
  // Jamaat times then come only from the mosque and the admin's calendar.
  return { ...base, start_from_waqt: p.start_from_waqt, repeat_minutes: p.repeat_minutes, custom_times: {} };
}

/**
 * When the adhan is called for each prayer on one day. The mosque's adhan time
 * (or the admin's date-wise calendar) wins; otherwise the adhan is called
 * `adhanBefore` minutes before the jamaat, and at the start of the waqt for
 * Maghrib or when there is no jamaat. Never before the waqt, never after the jamaat.
 * @returns {Record<string, Date>}
 */
export function adhanTimesForDay({ times, date, timeZone, weekday, mosque = null, jamaatTimes = {}, adhanBefore = ADHAN_BEFORE_JAMAAT_MINUTES }) {
  const out = {};
  const own = (k) => { const v = mosque?.adhan_times?.[k]; return isValidJamaatSpec(v) ? String(v).trim() : null; };
  for (const p of PRAYERS) {
    const waqt = times?.[p];
    if (!waqt) continue;
    const spec = (p === "dhuhr" && weekday === 5 && own("jumuah")) || own(p);
    const jamaatAt = jamaatTimes[p] || null;
    let at = resolveJamaatSpec(spec, { date, waqt, timeZone });
    if (!at) at = p === "maghrib" || !jamaatAt ? waqt : new Date(jamaatAt.getTime() - Number(adhanBefore) * 60000);
    if (at < waqt) at = waqt;
    if (jamaatAt && at > jamaatAt) at = jamaatAt;
    out[p] = at;
  }
  return out;
}

/**
 * The reminder stream for one prayer. Every `repeat` minutes from the start
 * (the waqt, or `maghribLead` minutes before it for Maghrib) until the jamaat:
 *  - "prepare"  before the adhan: get ready, the time for prayer is near;
 *  - "adhan"    at the adhan: the pop-up plays the adhan;
 *  - "reminder" after the adhan, until the jamaat;
 *  - "now"      when the jamaat starts.
 * Slots closer than two minutes to the adhan are dropped so the phone does not ring twice.
 * `minutes` is always the number of minutes left until the jamaat.
 * @returns {Array<{ at: Date, step: "prepare"|"adhan"|"reminder"|"now", minutes: number }>}
 */
export function prayerStream({ prayer, waqt, adhanAt, jamaatAt, repeat = 5, maghribLead = MAGHRIB_LEAD_MINUTES, maxWindow = MAX_WAQT_WINDOW_MINUTES }) {
  if (!waqt) return [];
  const adhanT = (adhanAt || waqt).getTime();
  if (!jamaatAt || jamaatAt.getTime() < adhanT) return [{ at: new Date(adhanT), step: "adhan", minutes: 0 }];
  const r = (JAMAAT_REPEATS.includes(Number(repeat)) ? Number(repeat) : 5) * 60000;
  const end = jamaatAt.getTime();
  let start = prayer === "maghrib" ? waqt.getTime() - Math.max(0, Number(maghribLead) || 0) * 60000 : waqt.getTime();
  const win = Number(maxWindow) > 0 ? Number(maxWindow) : MAX_WAQT_WINDOW_MINUTES;
  start = Math.max(start, end - win * 60000);
  const slots = new Set();
  for (let t = start; t < end; t += r) if (Math.abs(t - adhanT) >= 2 * 60000) slots.add(t);
  slots.add(adhanT);
  slots.add(end);
  const left = (t) => Math.round((end - t) / 60000);
  return [...slots].sort((a, b) => a - b).map((t) => ({
    at: new Date(t),
    step: t === end && t !== adhanT ? "now" : t === adhanT ? "adhan" : t < adhanT ? "prepare" : "reminder",
    minutes: left(t),
  }));
}

/**
 * Nasihat (Gmail) times after a jamaat: the first one `NASIHAT_FIRST_AFTER_MINUTES`
 * after the jamaat starts, then every `interval` minutes. They stop at the next
 * waqt or after `NASIHAT_MAX_WINDOW_MINUTES`, whichever is first.
 * @returns {Date[]}
 */
export function nasihatSlots({ jamaatAt, nextWaqt = null, interval = NASIHAT_DEFAULT_INTERVAL_MINUTES, maxWindow = NASIHAT_MAX_WINDOW_MINUTES }) {
  if (!jamaatAt) return [];
  const step = Math.min(60, Math.max(5, Math.round(Number(interval) || NASIHAT_DEFAULT_INTERVAL_MINUTES))) * 60000;
  const start = jamaatAt.getTime() + NASIHAT_FIRST_AFTER_MINUTES * 60000;
  let end = jamaatAt.getTime() + maxWindow * 60000;
  if (nextWaqt && nextWaqt.getTime() < end) end = nextWaqt.getTime();
  const out = [];
  for (let t = start; t < end; t += step) out.push(new Date(t));
  return out;
}

/** Template used for each step of the stream. */
export const STEP_TEMPLATE = { prepare: "jamaat_prepare", adhan: "jamaat_adhan", reminder: "jamaat_reminder", now: "jamaat_now" };
