// =====================================================================
// Al Ahsan Namaz Portal — admin notification rules (pure JavaScript).
// The super admin writes rules per prayer (Fajr … Isha, Jumu'ah): waqt- or
// jamaat-based, push and/or email, a start offset, how many times and how
// often, the text, buttons and the adhan. This module turns rules into queue
// rows for each user and each day (from that day's real prayer times), and
// renders a job into push/email content. No I/O; shared with the tests.
// =====================================================================
import { PRAYER_LABELS, addDays, computeDay, formatClock, renderTemplate, zonedDateString, zonedTimeToInstant } from "./prayerCore.js";
import { jamaatTimesForDay, mosqueForDate } from "./jamaatCore.js";

export const RULE_PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha", "jumuah"];
export const RULE_TYPES = ["waqt", "jamaat"];
export const RULE_CHANNELS = ["push", "email"];
export const RULE_BUTTON_ACTIONS = ["prayed", "snooze", "link"];
export const ADHAN_PLAY = ["none", "first", "at_time", "all"];
export const RULE_KINDS = ["rule_reminder", "rule_manual", "rule_test", "rule_snooze"];
/** Kinds the old per-user planner produces that admin rules replace. */
export const LEGACY_REMINDER_KINDS = ["prayer_reminder", "jamaat_reminder", "nasihat", "jumuah"];
export const DEFAULT_EMAIL_DAILY_LIMIT = 500;
export const DEFAULT_SNOOZE_MINUTES = 10;
export const BD_TZ = "Asia/Dhaka";

const int = (v, lo, hi, fallback) => {
  const n = Number(v);
  return v !== null && v !== "" && v !== undefined && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};
const str = (v, max) => String(v ?? "").trim().slice(0, max);

/** A safe link: site-relative ("/namaz/…") or http(s). Anything else is dropped. */
export function safeUrl(url) {
  const u = String(url ?? "").trim();
  if (!u) return "";
  if (u.startsWith("/") && !u.startsWith("//")) return u;
  try { const p = new URL(u); return p.protocol === "https:" || p.protocol === "http:" ? p.href : ""; } catch { return ""; }
}

/** Clean, bounded copy of a rule (DB row or admin form). */
export function normalizeRule(r = {}) {
  const channels = (Array.isArray(r.channels) ? r.channels : []).filter((c) => RULE_CHANNELS.includes(c));
  const buttons = (Array.isArray(r.buttons) ? r.buttons : []).slice(0, 2).map((b) => ({
    label: str(b?.label, 40),
    action: RULE_BUTTON_ACTIONS.includes(b?.action) ? b.action : "link",
    url: b?.action === "link" ? safeUrl(b?.url) : "",
    snooze_minutes: b?.action === "snooze" ? int(b?.snooze_minutes, 1, 120, DEFAULT_SNOOZE_MINUTES) : null,
  })).filter((b) => b.label && (b.action !== "link" || b.url));
  return {
    id: r.id || null,
    prayer: RULE_PRAYERS.includes(r.prayer) ? r.prayer : "fajr",
    rule_type: RULE_TYPES.includes(r.rule_type) ? r.rule_type : "waqt",
    channels: channels.length ? [...new Set(channels)] : ["push"],
    offset_minutes: int(r.offset_minutes, -240, 240, 0),
    repeat_count: int(r.repeat_count, 1, 30, 1),
    repeat_interval_minutes: int(r.repeat_interval_minutes, 1, 180, 5),
    title: str(r.title, 120),
    body: str(r.body, 1000),
    nasihat: str(r.nasihat, 2000),
    email_subject: str(r.email_subject, 160),
    buttons,
    adhan_audio_url: safeUrl(r.adhan_audio_url),
    adhan_play: ADHAN_PLAY.includes(r.adhan_play) ? r.adhan_play : "none",
    is_active: r.is_active !== false,
    version: int(r.version, 1, 1e9, 1),
  };
}

/** Problems with a rule form, in Bangla (empty = valid). */
export function validateRule(raw = {}) {
  const errs = [];
  if (!RULE_PRAYERS.includes(raw.prayer)) errs.push("ওয়াক্ত বাছাই করুন");
  if (!RULE_TYPES.includes(raw.rule_type)) errs.push("ধরন বাছাই করুন (ওয়াক্ত বা জামাত)");
  if (!(Array.isArray(raw.channels) && raw.channels.some((c) => RULE_CHANNELS.includes(c)))) errs.push("অন্তত একটি মাধ্যম বাছাই করুন");
  if (!String(raw.title ?? "").trim()) errs.push("শিরোনাম লিখুন");
  if (!String(raw.body ?? "").trim()) errs.push("মূল লেখা লিখুন");
  const n = (v) => Number(v);
  if (!Number.isFinite(n(raw.offset_minutes)) || Math.abs(n(raw.offset_minutes)) > 240) errs.push("শুরুর সময় −২৪০ থেকে +২৪০ মিনিটের মধ্যে দিন");
  if (!(n(raw.repeat_count) >= 1 && n(raw.repeat_count) <= 30)) errs.push("কতবার যাবে: ১ থেকে ৩০");
  if (n(raw.repeat_count) > 1 && !(n(raw.repeat_interval_minutes) >= 1 && n(raw.repeat_interval_minutes) <= 180)) errs.push("কত মিনিট পরপর: ১ থেকে ১৮০");
  for (const b of Array.isArray(raw.buttons) ? raw.buttons : []) {
    if (!String(b?.label ?? "").trim()) errs.push("বাটনের লেখা দিন");
    if (b?.action === "link" && !safeUrl(b?.url)) errs.push(`"${b?.label || "বাটন"}"-এর লিংক সঠিক নয় (/namaz/… বা https://…)`);
  }
  if ((raw.buttons || []).length > 2) errs.push("সর্বোচ্চ ২টি বাটন");
  return errs;
}

/** Minutes from the base time (waqt/jamaat) for each message of a rule. */
export function ruleOffsets(rule) {
  const r = normalizeRule(rule);
  return Array.from({ length: r.repeat_count }, (_, i) => r.offset_minutes + i * r.repeat_interval_minutes);
}

/** Should the message at index `i` (offset `minutes`) carry the adhan? */
export function adhanForStep(rule, i, minutes) {
  const play = rule.adhan_play;
  if (play === "all") return true;
  if (play === "first") return i === 0;
  if (play === "at_time") return minutes === 0;
  return false;
}

/**
 * Rules that apply on one date. Jumu'ah rules run on Fridays (on the Dhuhr
 * waqt / Jumu'ah jamaat); on a Friday with any Jumu'ah rule, the matching
 * Dhuhr rules (same type) step aside.
 */
export function rulesForDay(rules = [], weekday) {
  const active = rules.filter((r) => r && r.is_active !== false);
  const friday = weekday === 5;
  const jumuahTypes = new Set(active.filter((r) => r.prayer === "jumuah").map((r) => r.rule_type));
  return active.filter((r) => {
    if (r.prayer === "jumuah") return friday;
    if (r.prayer === "dhuhr" && friday && jumuahTypes.has(r.rule_type)) return false;
    return true;
  });
}

/** The waqt a rule follows ("jumuah" follows Dhuhr). */
export const basePrayer = (prayer) => (prayer === "jumuah" ? "dhuhr" : prayer);

/**
 * Queue rows for one user from the admin's rules, inside
 * [now - graceMinutes, now + lookaheadHours]. Every day uses that day's own
 * prayer times (and the admin's jamaat calendar), so times move with the sun.
 * Idempotency keys carry the rule's version: editing a rule plans fresh rows.
 * @param {any} adhan
 * @param {any} opts
 * @returns {any[]}
 */
export function planRuleJobsForUser(adhan, { user, prefs, rules = [], channels = [], location, settings = {}, overrides = [], mosque = null, calendar = [], jamaatOptOut = false, now = new Date(), lookaheadHours = 6, graceMinutes = 2 }) {
  if (!location || !channels.length) return [];
  const tz = settings?.timezone_override || location.timezone || BD_TZ;
  const from = now.getTime() - graceMinutes * 60000;
  const to = now.getTime() + lookaheadHours * 3600000;
  const today = zonedDateString(now, tz);
  const lang = prefs?.language === "en" ? "en" : "bn";
  const rows = [];
  for (const date of [addDays(today, -1), today, addDays(today, 1)]) {
    const [y, m, d] = date.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const dayRules = rulesForDay(rules, weekday);
    if (!dayRules.length) continue;
    const times = computeDay(adhan, {
      latitude: location.latitude, longitude: location.longitude, date, settings, overrides, timeZone: tz,
      locationKey: location.location_key || null,
    });
    const dayMosque = mosqueForDate(mosque, calendar, date);
    const jt = dayMosque ? jamaatTimesForDay({ times, date, timeZone: tz, weekday, custom: {}, mosque: dayMosque }) : {};
    for (const raw of dayRules) {
      const rule = normalizeRule(raw);
      const prayer = basePrayer(rule.prayer);
      let base = null;
      if (rule.rule_type === "waqt") base = times[prayer] || null;
      else if (!jamaatOptOut) base = jt[prayer] || null;
      if (!base) continue;
      const chans = rule.channels.filter((c) => channels.includes(c));
      if (!chans.length) continue;
      const place = (rule.rule_type === "jamaat" && dayMosque?.name) || location.label || location.city || "";
      ruleOffsets(rule).forEach((minutes, i) => {
        const at = new Date(base.getTime() + minutes * 60000);
        const t = at.getTime();
        if (t < from || t > to) return;
        const adhanOn = adhanForStep(rule, i, minutes);
        for (const channel of chans) {
          rows.push({
            user_id: user.id, channel, kind: "rule_reminder", template_key: "rule",
            scheduled_at: at.toISOString(), max_attempts: 4,
            idempotency_key: `${user.id}:${channel}:rule:${rule.id}:v${rule.version}:${date}:${i}`,
            payload: {
              rule_id: rule.id, version: rule.version, prayer, prayer_key: rule.prayer, rule_type: rule.rule_type,
              date, timezone: tz, prayer_time: base.toISOString(), minutes, step: i + 1, total: rule.repeat_count,
              location: place, language: lang, tag: `rule:${date}:${prayer}`,
              ...(adhanOn ? { adhan: true, adhan_url: rule.adhan_audio_url || null } : {}),
            },
          });
        }
      });
    }
  }
  return rows;
}

/** Template variables for a rule message. */
export function ruleVars(payload = {}, lang = "bn") {
  const locale = lang === "en" ? "en-GB" : "bn-BD";
  const p = payload || {};
  const minutes = Math.abs(Number(p.minutes) || 0);
  const labelKey = p.prayer_key === "jumuah" ? "jumuah" : p.prayer;
  return {
    prayer: PRAYER_LABELS[lang]?.[labelKey] || PRAYER_LABELS.bn[labelKey] || "",
    time: p.prayer_time ? formatClock(new Date(p.prayer_time), p.timezone || BD_TZ, locale) : "",
    minutes: new Intl.NumberFormat(locale).format(minutes),
    location: p.location || "",
    date: p.date || "",
    when: Number(p.minutes) < 0 ? (lang === "en" ? "before" : "আগে") : Number(p.minutes) > 0 ? (lang === "en" ? "after" : "পরে") : "",
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const absUrl = (siteUrl, u) => (u && u.startsWith("/") ? `${siteUrl}${u}` : u);

/**
 * Content for one rule message.
 * actionUrls: { prayed, snooze } — signed one-tap links (email buttons);
 * unsubscribeUrl: one-click "stop emails" link.
 * Returns { title, body, subject, html, text, buttons:[{label, action, href}] }.
 */
export function renderRuleMessage(rawRule, payload = {}, { siteUrl = "", actionUrls = {}, unsubscribeUrl = "", manageUrl = "" } = {}) {
  const rule = normalizeRule(rawRule);
  const lang = payload?.language === "en" ? "en" : "bn";
  const vars = ruleVars(payload, lang);
  const title = renderTemplate(rule.title, vars) || "আল আহসান নামাজ পোর্টাল";
  const body = renderTemplate(rule.body, vars);
  const nasihat = renderTemplate(rule.nasihat, vars);
  const subject = renderTemplate(rule.email_subject, vars) || title;
  const buttons = rule.buttons.map((b) => ({
    label: b.label, action: b.action, snooze_minutes: b.snooze_minutes,
    href: b.action === "link" ? absUrl(siteUrl, b.url) : (actionUrls[b.action] || ""),
  })).filter((b) => b.href);
  const btnHtml = buttons.map((b) => `<a href="${esc(b.href)}" style="display:inline-block;margin:4px 6px 4px 0;padding:10px 18px;border-radius:8px;background:${b.action === "prayed" ? "#15803d" : "#C9A227"};color:#fff;text-decoration:none;font-weight:600">${esc(b.label)}</a>`).join("");
  const para = (s) => esc(s).replace(/\n/g, "<br>");
  const html = `<!doctype html><html lang="bn"><body style="margin:0;background:#f6f7f9;font-family:'Noto Sans Bengali','Hind Siliguri',Arial,sans-serif;color:#1f2937">
<div style="max-width:560px;margin:0 auto;padding:20px">
<div style="background:#fff;border-radius:12px;padding:22px;border-top:4px solid #C9A227">
<h2 style="margin:0 0 10px;font-size:20px">🕌 ${esc(title)}</h2>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7">${para(body)}</p>
${nasihat ? `<div style="margin:12px 0;padding:12px 14px;background:#fffbeb;border-radius:8px;font-size:14px;line-height:1.7">📖 ${para(nasihat)}</div>` : ""}
${btnHtml ? `<div style="margin-top:14px">${btnHtml}</div>` : ""}
</div>
<p style="font-size:12px;color:#6b7280;text-align:center;margin-top:14px;line-height:1.6">আল আহসান ফাউন্ডেশন বাংলাদেশ · আল আহসান নামাজ পোর্টাল<br>
${unsubscribeUrl ? `<a href="${esc(unsubscribeUrl)}" style="color:#6b7280">এই ইমেইল আর চাই না (ইমেইল বন্ধ করুন)</a>` : ""}${manageUrl ? ` · <a href="${esc(manageUrl)}" style="color:#6b7280">রিমাইন্ডার সেটিংস</a>` : ""}</p>
</div></body></html>`;
  const text = [title, "", body, nasihat ? `\n${nasihat}` : "", ...buttons.map((b) => `${b.label}: ${b.href}`), "", unsubscribeUrl ? `ইমেইল বন্ধ করুন: ${unsubscribeUrl}` : ""].filter((x) => x !== undefined).join("\n").trim();
  return { title, body: nasihat && !body ? nasihat : body, nasihat, subject, html, text, buttons };
}

/**
 * Push notification actions (browsers show at most two). When the message
 * carries the adhan, "🔊 আজান শুনুন" comes first.
 * Returns { actions, links, respond } for the service worker.
 */
export function rulePushActions(rule, payload = {}, { adhanUrl = "", respondTokens = {} } = {}) {
  const r = normalizeRule(rule);
  const actions = []; const links = {}; const respond = {};
  if (payload?.adhan) {
    actions.push({ action: "adhan", title: "🔊 আজান শুনুন" });
    links.adhan = adhanUrl;
  }
  r.buttons.forEach((b, i) => {
    if (actions.length >= 2) return;
    if (b.action === "link") { const id = `link${i}`; actions.push({ action: id, title: b.label }); links[id] = b.url; }
    else if (respondTokens[b.action]) { actions.push({ action: b.action, title: b.label }); respond[b.action] = respondTokens[b.action]; }
  });
  return { actions, links, respond };
}

/** The page that opens (and plays the adhan) for a rule message. */
export function ruleOpenUrl(payload = {}, defaultAudio = "") {
  if (!payload?.prayer) return "/namaz";
  if (!payload.adhan) return `/namaz?prayer=${payload.prayer}`;
  const audio = payload.adhan_url || defaultAudio;
  return `/namaz?adhan=${payload.prayer}${audio ? `&audio=${encodeURIComponent(audio)}` : ""}`;
}

// ---------- Gmail daily limit (counted per Bangladesh calendar day) ----------
/** Start of the current day in Asia/Dhaka, and the start of the next one. */
export function dhakaDayBounds(now = new Date()) {
  const [y, m, d] = zonedDateString(now, BD_TZ).split("-").map(Number);
  const start = zonedTimeToInstant(y, m, d, 0, 0, BD_TZ);
  return { start, next: new Date(start.getTime() + 86400000) };
}
export function emailLimit(settings = {}) {
  return int(settings?.email_limits?.daily_limit, 1, 100000, DEFAULT_EMAIL_DAILY_LIMIT);
}

// ---------- signed one-tap links (prayed / snooze / unsubscribe) ----------
export const RULE_TOKEN_ACTIONS = ["prayed", "snooze", "unsubscribe"];
export const ruleTokenMessage = ({ u, d, p, a, r, e }) => `rule.v1.${u}.${d}.${p}.${a}.${r}.${e}`;
const b64url = (buf) => {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export async function signRuleToken(fields, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ruleTokenMessage(fields))));
}
export async function verifyRuleToken(fields, secret, now = new Date()) {
  if (!fields?.u || !fields?.s || !secret || !RULE_TOKEN_ACTIONS.includes(fields.a)) return false;
  if (!(Number(fields.e) * 1000 > now.getTime())) return false;
  if (fields.a !== "unsubscribe" && !/^\d{4}-\d{2}-\d{2}$/.test(String(fields.d))) return false;
  const want = await signRuleToken(fields, secret);
  const got = String(fields.s);
  if (want.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
/** Build signed token fields. `r` carries the rule id (or "-"), `a` the action ("snooze" may add ":N" minutes). */
export async function makeRuleToken({ userId, date = "-", prayer = "-", action, ruleId = "-", expiresAt }, secret) {
  const fields = { u: userId, d: date, p: prayer, a: action, r: ruleId || "-", e: String(Math.floor(expiresAt.getTime() / 1000)) };
  return { ...fields, s: await signRuleToken(fields, secret) };
}
