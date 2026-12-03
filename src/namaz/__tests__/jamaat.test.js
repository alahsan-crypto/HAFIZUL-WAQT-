import { describe, expect, it } from "vitest";
import * as adhan from "adhan";
import {
  adhanTimesForDay, effectiveJamaatPrefs, effectiveSpec, prayerStream, isValidJamaatSpec, jamaatPolicy, jamaatTimesForDay, mosqueForDate, pickMosque, reminderOffsets, resolveJamaatSpec, signJamaatToken, verifyJamaatToken, waqtReminderOffsets,
} from "../../../supabase/functions/_shared/jamaatCore.js";
import { planJamaatJobsForUser, planUserJobs, renderJob, skipReason } from "../../../supabase/functions/_shared/notifyCore.js";
import { computeDay } from "../../../supabase/functions/_shared/prayerCore.js";

const TZ = "Asia/Dhaka";
const DHAKA = { latitude: 23.8103, longitude: 90.4125, timezone: TZ, label: "ঢাকা" };
const prefs = { push_enabled: true, push_consent_at: "2026-01-01", email_enabled: true, email_consent_at: "2026-01-01", in_app_enabled: true, language: "bn" };
const user = { id: "u1", emailVerified: true, hasPush: true };

describe("jamaat time specs", () => {
  it("accepts HH:MM and +N only", () => {
    expect(isValidJamaatSpec("13:30")).toBe(true);
    expect(isValidJamaatSpec("+10")).toBe(true);
    expect(isValidJamaatSpec("25:00")).toBe(false);
    expect(isValidJamaatSpec("1:30pm")).toBe(false);
    expect(isValidJamaatSpec("")).toBe(false);
  });
  it("resolves wall clock in the timezone and offsets after the waqt", () => {
    const at = resolveJamaatSpec("13:30", { date: "2026-12-03", timeZone: TZ });
    expect(at.toISOString()).toBe("2026-12-03T07:30:00.000Z");
    const waqt = new Date("2026-12-03T11:15:00Z");
    expect(resolveJamaatSpec("+10", { date: "2026-12-03", waqt, timeZone: TZ }).toISOString()).toBe("2026-12-03T11:25:00.000Z");
  });
  it("user's own time wins over the mosque's", () => {
    const mosque = { jamaat_times: { dhuhr: "13:15", asr: "16:00" } };
    expect(effectiveSpec("dhuhr", { custom: { dhuhr: "13:30" }, mosque })).toBe("13:30");
    expect(effectiveSpec("asr", { custom: {}, mosque })).toBe("16:00");
    expect(effectiveSpec("isha", { custom: {}, mosque })).toBe(null);
  });
  it("uses the jumuah time for dhuhr on Friday", () => {
    const times = computeDay(adhan, { ...DHAKA, date: "2026-12-04", timeZone: TZ });
    const jt = jamaatTimesForDay({ times, date: "2026-12-04", timeZone: TZ, weekday: 5, mosque: { jamaat_times: { dhuhr: "13:15", jumuah: "13:45" } } });
    expect(jt.dhuhr.toISOString()).toBe("2026-12-04T07:45:00.000Z");
  });
  it("plans reminders every N minutes until the jamaat", () => {
    expect(reminderOffsets(30, 5)).toEqual([30, 25, 20, 15, 10, 5, 0]);
    expect(reminderOffsets(60, 10)).toEqual([60, 50, 40, 30, 20, 10, 0]);
    expect(reminderOffsets(45, 10)).toEqual([45, 35, 25, 15, 5, 0]);
  });
});

describe("planJamaatJobsForUser", () => {
  const jamaat = { enabled: true, lead_minutes: 30, repeat_minutes: 5, custom_times: { dhuhr: "13:30" } };
  const now = new Date("2026-12-03T05:00:00Z"); // 11:00 in Dhaka (Thursday)
  const rows = planJamaatJobsForUser(adhan, { user, prefs, jamaat, location: DHAKA, settings: {}, now, lookaheadHours: 6 });

  it("repeats push and sends email / in-app once", () => {
    const push = rows.filter((r) => r.channel === "push");
    expect(push.map((r) => r.payload.minutes)).toEqual([30, 25, 20, 15, 10, 5, 0]);
    expect(rows.filter((r) => r.channel === "email").map((r) => r.payload.minutes)).toEqual([30]);
    expect(rows.filter((r) => r.channel === "in_app").map((r) => r.payload.minutes)).toEqual([30]);
    expect(push[0].scheduled_at).toBe("2026-12-03T07:00:00.000Z");
    expect(push.at(-1).template_key).toBe("jamaat_now");
    expect(new Set(rows.map((r) => r.idempotency_key)).size).toBe(rows.length);
  });
  it("plans nothing when turned off", () => {
    expect(planJamaatJobsForUser(adhan, { user, prefs, jamaat: { ...jamaat, enabled: false }, location: DHAKA, settings: {}, now })).toEqual([]);
  });
  it("skips a reminder once the user answered", () => {
    const job = rows[0];
    const ctx = { prefs, emailVerified: true, now: new Date(job.scheduled_at) };
    expect(skipReason(job, { ...ctx, jamaat: { enabled: true } })).toBe(null);
    expect(skipReason(job, { ...ctx, jamaat: { enabled: true }, jamaatAnswered: true })).toBe("user already answered");
    expect(skipReason(job, { ...ctx, jamaat: { enabled: false } })).toBe("jamaat reminders turned off");
  });
  it("renders the greeting and the answer links", () => {
    const templates = [{ template_key: "jamaat_reminder", language: "bn", title: "আসসালামু আলাইকুম {{prayer}}", body: "{{location}} {{time}}" }];
    const emailTemplates = [{ template_key: "jamaat_reminder", language: "bn", subject: "s", html_body: '<a href="{{going_url}}">go</a>' }];
    const job = rows.find((r) => r.channel === "email");
    const out = renderJob(job, { templates, emailTemplates, extraVars: { going_url: "https://x/namaz/respond?a=1&r=going", respond_url: "/namaz/respond?a=1", _token: { u: "u1" } } });
    expect(out.title).toBe("আসসালামু আলাইকুম যোহর");
    expect(out.html).toContain("https://x/namaz/respond?a=1&r=going");
    expect(out.link).toBe("/namaz/respond?a=1");
    expect(out.token).toEqual({ u: "u1" });
  });
});

describe("answer tokens", () => {
  const fields = { u: "u1", d: "2026-12-03", p: "dhuhr", e: String(Math.floor(Date.now() / 1000) + 3600) };
  it("verifies a signed token and rejects tampering or expiry", async () => {
    const s = await signJamaatToken(fields, "secret-secret-secret");
    expect(await verifyJamaatToken({ ...fields, s }, "secret-secret-secret")).toBe(true);
    expect(await verifyJamaatToken({ ...fields, p: "asr", s }, "secret-secret-secret")).toBe(false);
    expect(await verifyJamaatToken({ ...fields, s }, "other-secret-value!!")).toBe(false);
    expect(await verifyJamaatToken({ ...fields, s }, "secret-secret-secret", new Date(Number(fields.e) * 1000 + 1000))).toBe(false);
  });
});

describe("reminders from the start of the waqt (one-tap)", () => {
  it("starts at the waqt and repeats until the jamaat", () => {
    const waqt = new Date("2026-12-03T06:07:00Z");
    const at = new Date("2026-12-03T06:30:00Z");
    expect(waqtReminderOffsets(waqt, at, 5)).toEqual([23, 18, 13, 8, 3, 0]);
    expect(waqtReminderOffsets(waqt, at, 10)).toEqual([23, 13, 3, 0]);
    expect(waqtReminderOffsets(at, waqt, 5)).toEqual([0]);
    expect(waqtReminderOffsets(null, at, 5)).toEqual([0]);
    // never more than two hours of reminders
    expect(waqtReminderOffsets(new Date("2026-12-03T02:00:00Z"), at, 10)[0]).toBe(120);
  });

  it("applies the admin's date-wise calendar over the usual times", () => {
    const mosque = { id: "m1", name: "Baitul Aman", jamaat_times: { fajr: "05:30", dhuhr: "13:30" } };
    const cal = [{ mosque_id: "m1", jamaat_date: "2026-12-03", jamaat_times: { fajr: "05:45", asr: "bad" }, note: "winter" }];
    expect(mosqueForDate(mosque, cal, "2026-12-03").jamaat_times).toEqual({ fajr: "05:45", dhuhr: "13:30" });
    expect(mosqueForDate(mosque, cal, "2026-12-04")).toBe(mosque);
    expect(mosqueForDate(null, cal, "2026-12-03")).toBe(null);
  });

  it("falls back to the admin's default mosque", () => {
    const list = [{ id: "a" }, { id: "b", is_default: true }];
    expect(pickMosque({ mosque_id: "a" }, list).id).toBe("a");
    expect(pickMosque({ mosque_id: null }, list).id).toBe("b");
    expect(pickMosque({}, [{ id: "a" }])).toBe(null);
  });

  const jamaat = { enabled: true, start_from_waqt: true, repeat_minutes: 5, custom_times: {} };
  const mosque = { id: "m1", name: "Baitul Aman", jamaat_times: { dhuhr: "12:30" } };
  const now = new Date("2026-12-03T05:00:00Z"); // 11:00 in Dhaka (Thursday)
  const times = computeDay(adhan, { ...DHAKA, date: "2026-12-03", timeZone: TZ });

  it("asks to get ready from the waqt, calls the adhan before the jamaat and uses the calendar time", () => {
    const calendar = [{ mosque_id: "m1", jamaat_date: "2026-12-03", jamaat_times: { dhuhr: "12:40" } }];
    const rows = planJamaatJobsForUser(adhan, { user, prefs, jamaat, mosque, calendar, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    const push = rows.filter((r) => r.channel === "push" && r.payload.prayer === "dhuhr");
    expect(push[0].scheduled_at).toBe(times.dhuhr.toISOString());
    expect(push[0].template_key).toBe("jamaat_prepare");
    const adhanRow = push.find((r) => r.payload.adhan);
    // No adhan time set for the mosque: 15 minutes before the 12:40 jamaat.
    expect(adhanRow.scheduled_at).toBe("2026-12-03T06:25:00.000Z");
    expect(adhanRow.template_key).toBe("jamaat_adhan");
    expect(push.filter((r) => new Date(r.scheduled_at) < new Date(adhanRow.scheduled_at)).every((r) => r.template_key === "jamaat_prepare")).toBe(true);
    expect(push.at(-1).payload.prayer_time).toBe("2026-12-03T06:40:00.000Z");
    expect(push.at(-1).template_key).toBe("jamaat_now");
    // Email (Gmail) and in-app go once, at the adhan.
    const email = rows.filter((r) => r.channel === "email" && r.payload.prayer === "dhuhr");
    expect(email).toHaveLength(1);
    expect(email[0].scheduled_at).toBe(adhanRow.scheduled_at);
  });

  it("uses the mosque's own adhan time", () => {
    const m2 = { ...mosque, jamaat_times: { dhuhr: "13:00" }, adhan_times: { dhuhr: "12:45" } };
    const rows = planJamaatJobsForUser(adhan, { user, prefs, jamaat, mosque: m2, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    const push = rows.filter((r) => r.channel === "push" && r.payload.prayer === "dhuhr");
    expect(push.find((r) => r.payload.adhan).scheduled_at).toBe("2026-12-03T06:45:00.000Z");
    expect(push.at(-1).scheduled_at).toBe("2026-12-03T07:00:00.000Z");
  });

  it("does not send the regular 'prayer time' message on top of the adhan message", () => {
    const p2 = { ...prefs, prayer_offsets: { dhuhr: [15, 0] } };
    const rows = planUserJobs(adhan, { user, prefs: p2, jamaat, mosque, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    const dhuhrRegular = rows.filter((r) => r.kind === "prayer_reminder" && r.payload.prayer === "dhuhr");
    expect(dhuhrRegular.map((r) => r.payload.minutes).sort()).toEqual([15, 15, 15]);
    const withoutJamaat = planUserJobs(adhan, { user, prefs: p2, jamaat: null, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    expect(withoutJamaat.filter((r) => r.payload.prayer === "dhuhr" && r.payload.minutes === 0)).toHaveLength(3);
  });

  it("'Getting ready' stops the repeats but keeps the 'jamaat is starting' call", () => {
    const rows = planJamaatJobsForUser(adhan, { user, prefs, jamaat, mosque, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    const push = rows.filter((r) => r.channel === "push");
    const mid = push[1];
    const last = push.at(-1);
    const ctx = { prefs, emailVerified: true, jamaat: { enabled: true }, jamaatAnswered: "preparing" };
    expect(skipReason(mid, { ...ctx, now: new Date(mid.scheduled_at) })).toBe("user already answered");
    expect(skipReason(last, { ...ctx, now: new Date(last.scheduled_at) })).toBe(null);
    expect(skipReason(last, { ...ctx, jamaatAnswered: "later", now: new Date(last.scheduled_at) })).toBe("user already answered");
  });
});

describe("one rule from the admin panel", () => {
  it("reads the admin's rule with safe defaults", () => {
    expect(jamaatPolicy(undefined)).toEqual({ admin_controlled: true, start_from_waqt: true, repeat_minutes: 5, max_window_minutes: 120, maghrib_lead_minutes: 30, adhan_before_jamaat_minutes: 15 });
    expect(jamaatPolicy({ maghrib_lead_minutes: 99, adhan_before_jamaat_minutes: 10 })).toMatchObject({ maghrib_lead_minutes: 30, adhan_before_jamaat_minutes: 10 });
    expect(jamaatPolicy({ repeat_minutes: 7, max_window_minutes: 9999 })).toMatchObject({ repeat_minutes: 5, max_window_minutes: 120 });
    expect(jamaatPolicy({ repeat_minutes: 10, max_window_minutes: 60, admin_controlled: false })).toMatchObject({ repeat_minutes: 10, max_window_minutes: 60, admin_controlled: false });
  });

  it("overrides old per-user values and custom times when the admin is in control", () => {
    const old = { enabled: true, start_from_waqt: false, lead_minutes: 15, repeat_minutes: 15, custom_times: { dhuhr: "13:00" } };
    expect(effectiveJamaatPrefs(old, { repeat_minutes: 5 })).toMatchObject({ start_from_waqt: true, repeat_minutes: 5, custom_times: {}, max_window_minutes: 120 });
    expect(effectiveJamaatPrefs(old, { admin_controlled: false })).toMatchObject({ start_from_waqt: false, repeat_minutes: 15, custom_times: { dhuhr: "13:00" } });
    expect(effectiveJamaatPrefs(null, {})).toBe(null);
  });

  it("caps the window at the admin's limit", () => {
    const waqt = new Date("2026-12-03T12:00:00Z");
    const at = new Date("2026-12-03T14:00:00Z");
    expect(waqtReminderOffsets(waqt, at, 10, 30)).toEqual([30, 20, 10, 0]);
  });

  it("the scheduler's rule replaces a user's old 'N minutes before' setting", () => {
    const old = { enabled: true, start_from_waqt: false, lead_minutes: 15, repeat_minutes: 15, custom_times: { dhuhr: "12:30" } };
    const mosque = { id: "m1", name: "Baitul Aman", jamaat_times: { dhuhr: "12:30" } };
    const now = new Date("2026-12-03T05:00:00Z");
    const rows = planJamaatJobsForUser(adhan, { user, prefs, jamaat: old, policy: {}, mosque, location: DHAKA, settings: {}, now, lookaheadHours: 6 });
    const push = rows.filter((r) => r.channel === "push" && r.payload.prayer === "dhuhr");
    expect(push[0].template_key).toBe("jamaat_prepare");
    expect(push.some((r) => r.template_key === "jamaat_adhan")).toBe(true);
    expect(push.length).toBeGreaterThan(3);
  });
});

describe("prayer stream: get ready, adhan, jamaat", () => {
  const at = (hm) => new Date(`2026-12-03T${hm}:00Z`);
  it("Dhuhr: every 5 minutes from the waqt; the adhan at its own time; the jamaat call last", () => {
    const ev = prayerStream({ prayer: "dhuhr", waqt: at("05:30"), adhanAt: at("06:45"), jamaatAt: at("07:00"), repeat: 5 });
    expect(ev[0]).toMatchObject({ step: "prepare", minutes: 90 });
    expect(ev.find((e) => e.step === "adhan").at).toEqual(at("06:45"));
    expect(ev.filter((e) => e.step === "adhan")).toHaveLength(1);
    expect(ev.at(-1)).toMatchObject({ step: "now", minutes: 0 });
    expect(ev.filter((e) => e.step === "reminder").map((e) => e.minutes)).toEqual([10, 5]);
    const gaps = ev.slice(1).map((e, i) => (e.at - ev[i].at) / 60000);
    expect(gaps.every((g) => g === 5)).toBe(true);
  });

  it("Maghrib: starts 30 minutes before the waqt; the adhan right at the waqt", () => {
    const ev = prayerStream({ prayer: "maghrib", waqt: at("11:15"), adhanAt: at("11:15"), jamaatAt: at("11:20"), repeat: 5, maghribLead: 30 });
    expect(ev[0]).toMatchObject({ step: "prepare", minutes: 35 });
    expect(ev[0].at).toEqual(at("10:45"));
    expect(ev.find((e) => e.step === "adhan").at).toEqual(at("11:15"));
    expect(ev.map((e) => e.step)).toEqual(["prepare", "prepare", "prepare", "prepare", "prepare", "prepare", "adhan", "now"]);
  });

  it("drops a slot that would ring within two minutes of the adhan", () => {
    const ev = prayerStream({ prayer: "asr", waqt: at("10:00"), adhanAt: at("10:11"), jamaatAt: at("10:30"), repeat: 5 });
    expect(ev.map((e) => e.at.toISOString().slice(11, 16))).toEqual(["10:00", "10:05", "10:11", "10:15", "10:20", "10:25", "10:30"]);
  });

  it("without a jamaat only the adhan is called, at the waqt", () => {
    expect(prayerStream({ prayer: "isha", waqt: at("12:30"), adhanAt: null, jamaatAt: null })).toEqual([{ at: at("12:30"), step: "adhan", minutes: 0 }]);
  });

  it("adhan times: the mosque's time, else before the jamaat, Maghrib at the waqt, never before the waqt", () => {
    const times = { fajr: at("23:10"), dhuhr: at("05:45"), asr: at("08:55"), maghrib: at("11:15"), isha: at("12:35") };
    const jt = { dhuhr: at("07:00"), asr: at("09:00"), maghrib: at("11:20") };
    const out = adhanTimesForDay({ times, date: "2026-12-03", timeZone: "UTC", weekday: 4, mosque: { adhan_times: { isha: "12:50" } }, jamaatTimes: jt, adhanBefore: 15 });
    expect(out.dhuhr).toEqual(at("06:45"));
    expect(out.asr).toEqual(at("08:55")); // 08:45 would be before the waqt
    expect(out.maghrib).toEqual(at("11:15"));
    expect(out.isha).toEqual(at("12:50"));
  });

  it("the admin's calendar can change the adhan time for one date", () => {
    const m = { id: "m1", jamaat_times: { dhuhr: "13:00" }, adhan_times: { dhuhr: "12:45" } };
    const cal = [{ mosque_id: "m1", jamaat_date: "2026-12-03", jamaat_times: {}, adhan_times: { dhuhr: "12:30" } }];
    expect(mosqueForDate(m, cal, "2026-12-03").adhan_times).toEqual({ dhuhr: "12:30" });
  });
});
