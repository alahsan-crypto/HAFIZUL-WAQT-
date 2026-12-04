import { describe, expect, it } from "vitest";
import * as adhan from "adhan";
import {
  adhanForStep, dhakaDayBounds, emailLimit, makeRuleToken, normalizeRule, planRuleJobsForUser, renderRuleMessage, ruleOffsets, ruleOpenUrl,
  rulePushActions, rulesForDay, safeUrl, validateRule, verifyRuleToken,
} from "../../../supabase/functions/_shared/ruleCore.js";
import { nextJobState, normalizeJobRows, planAnnouncementJobs, planJobsForUser, planJamaatJobsForUser, skipReason } from "../../../supabase/functions/_shared/notifyCore.js";
import { computeDay } from "../../../supabase/functions/_shared/prayerCore.js";

const TZ = "Asia/Dhaka";
const DHAKA = { latitude: 23.8103, longitude: 90.4125, timezone: TZ, label: "ঢাকা" };
const prefs = { push_enabled: true, push_consent_at: "2026-01-01", email_enabled: true, email_consent_at: "2026-01-01", in_app_enabled: true, language: "bn" };
const user = { id: "u1", emailVerified: true, hasPush: true };
const rule = (over = {}) => ({
  id: "r1", prayer: "asr", rule_type: "waqt", channels: ["push", "email"], offset_minutes: -10, repeat_count: 3, repeat_interval_minutes: 5,
  title: "{{prayer}} {{time}}", body: "আর {{minutes}} মিনিট", nasihat: "নসিহত", email_subject: "{{prayer}}-এর সময়",
  buttons: [{ label: "পড়েছি", action: "prayed" }, { label: "পরে মনে করান", action: "snooze", snooze_minutes: 15 }],
  adhan_play: "at_time", is_active: true, version: 1, ...over,
});

describe("bug fix: mixed queue rows keep max_attempts", () => {
  it("fills max_attempts on every row so a bulk insert never sends NULL", () => {
    const rows = normalizeJobRows([{ kind: "prayer_reminder" }, { kind: "jamaat_reminder", max_attempts: 2 }, { kind: "x", max_attempts: null }]);
    expect(rows.map((r) => r.max_attempts)).toEqual([4, 2, 4]);
  });
  it("prayer + jamaat rows planned together all carry max_attempts after normalising", () => {
    const now = new Date("2026-12-04T06:00:00Z");
    const prayer = planJobsForUser(adhan, { user, prefs: { ...prefs, prayer_offsets: { asr: [10] } }, location: DHAKA, settings: {}, overrides: [], global: {}, now, lookaheadHours: 6, channels: ["push"] });
    const mosque = { id: "m1", name: "মসজিদ", jamaat_times: { asr: "+15" } };
    const jamaat = planJamaatJobsForUser(adhan, { user, prefs, jamaat: { enabled: true, prayers: ["asr"], mosque_id: "m1" }, mosque, calendar: [], location: DHAKA, settings: {}, overrides: [], now, lookaheadHours: 6, channels: ["push"] });
    const rows = normalizeJobRows([...prayer, ...jamaat]);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every((r) => Number.isInteger(r.max_attempts) && r.max_attempts > 0)).toBe(true);
  });
});

describe("rule validation", () => {
  it("accepts a good rule and explains problems in Bangla", () => {
    expect(validateRule(rule())).toEqual([]);
    const errs = validateRule({ prayer: "x", rule_type: "y", channels: [], title: "", body: "", offset_minutes: 999, repeat_count: 0 });
    expect(errs.length).toBeGreaterThanOrEqual(5);
    expect(errs.join(" ")).toMatch(/মাধ্যম/);
  });
  it("only allows site or http(s) links", () => {
    expect(safeUrl("/namaz/tracker")).toBe("/namaz/tracker");
    expect(safeUrl("javascript:alert(1)")).toBe("");
    expect(safeUrl("//evil.com")).toBe("");
    expect(normalizeRule({ ...rule(), buttons: [{ label: "x", action: "link", url: "javascript:1" }] }).buttons).toEqual([]);
  });
  it("offsets: start, how many, how often", () => {
    expect(ruleOffsets(rule())).toEqual([-10, -5, 0]);
    expect(adhanForStep(normalizeRule(rule()), 2, 0)).toBe(true);
    expect(adhanForStep(normalizeRule(rule()), 0, -10)).toBe(false);
    expect(adhanForStep(normalizeRule(rule({ adhan_play: "first" })), 0, -10)).toBe(true);
  });
});

describe("rules for a day", () => {
  const rules = [rule({ id: "d", prayer: "dhuhr" }), rule({ id: "j", prayer: "jumuah" }), rule({ id: "off", prayer: "isha", is_active: false })];
  it("Jumu'ah only on Fridays, and it replaces the Dhuhr rule of the same type", () => {
    expect(rulesForDay(rules, 4).map((r) => r.id)).toEqual(["d"]);
    expect(rulesForDay(rules, 5).map((r) => r.id)).toEqual(["j"]);
  });
});

describe("planning from each day's real prayer time", () => {
  const now = new Date("2026-12-04T08:00:00Z"); // Friday 14:00 Dhaka
  it("plans every message relative to the real Asr time, per channel, with versioned keys", () => {
    const rows = planRuleJobsForUser(adhan, { user, prefs, rules: [rule()], channels: ["push", "email"], location: DHAKA, now, lookaheadHours: 6 });
    const asr = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2026-12-04", timeZone: TZ }).asr;
    const push = rows.filter((r) => r.channel === "push" && r.payload.date === "2026-12-04");
    expect(push.map((r) => (new Date(r.scheduled_at) - asr) / 60000)).toEqual([-10, -5, 0]);
    expect(push[0].idempotency_key).toBe("u1:push:rule:r1:v1:2026-12-04:0");
    expect(push[2].payload.adhan).toBe(true);
    expect(push[0].payload.adhan).toBeUndefined();
    expect(rows.every((r) => r.max_attempts === 4 && r.kind === "rule_reminder")).toBe(true);
    // a new version plans new keys
    const v2 = planRuleJobsForUser(adhan, { user, prefs, rules: [rule({ version: 2 })], channels: ["push"], location: DHAKA, now, lookaheadHours: 6 });
    expect(v2[0].idempotency_key).toContain(":v2:");
  });
  it("times move with the date (Asr on two days differ)", () => {
    const a = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2026-12-04", timeZone: TZ }).asr;
    const b = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2027-06-04", timeZone: TZ }).asr;
    expect(a.getUTCHours() * 60 + a.getUTCMinutes()).not.toBe(b.getUTCHours() * 60 + b.getUTCMinutes());
  });
  it("respects the user's channels and jamaat opt-out", () => {
    const onlyPush = planRuleJobsForUser(adhan, { user, prefs, rules: [rule()], channels: ["push"], location: DHAKA, now });
    expect(onlyPush.every((r) => r.channel === "push")).toBe(true);
    const mosque = { id: "m1", name: "বায়তুল আমান", jamaat_times: { asr: "+15" } };
    const jr = rule({ id: "jr", rule_type: "jamaat", offset_minutes: -5, repeat_count: 1 });
    const planned = planRuleJobsForUser(adhan, { user, prefs, rules: [jr], channels: ["push"], location: DHAKA, mosque, now });
    expect(planned.length).toBeGreaterThan(0);
    expect(planned[0].payload.location).toBe("বায়তুল আমান");
    expect(planRuleJobsForUser(adhan, { user, prefs, rules: [jr], channels: ["push"], location: DHAKA, mosque, now, jamaatOptOut: true })).toEqual([]);
    expect(planRuleJobsForUser(adhan, { user, prefs, rules: [jr], channels: ["push"], location: DHAKA, mosque: null, now })).toEqual([]);
  });
});

describe("rendering", () => {
  const payload = { prayer: "asr", prayer_key: "asr", prayer_time: "2026-12-04T09:45:00Z", timezone: TZ, minutes: -10, date: "2026-12-04", language: "bn", adhan: true };
  it("fills variables, buttons and the unsubscribe link in Bangla", () => {
    const m = renderRuleMessage(rule(), payload, { siteUrl: "https://x.app", actionUrls: { prayed: "https://x.app/namaz/action?a=prayed", snooze: "https://x.app/namaz/action?a=snooze" }, unsubscribeUrl: "https://x.app/u" });
    expect(m.title).toMatch(/^আসর \S/);
    expect(m.body).toBe("আর ১০ মিনিট");
    expect(m.subject).toBe("আসর-এর সময়");
    expect(m.html).toContain("পড়েছি");
    expect(m.html).toContain("ইমেইল বন্ধ করুন");
    expect(m.buttons.map((b) => b.action)).toEqual(["prayed", "snooze"]);
  });
  it("push: 'আজান শুনুন' first, at most two actions", () => {
    const p = rulePushActions(rule(), payload, { adhanUrl: "/namaz?adhan=asr", respondTokens: { prayed: { s: "1" }, snooze: { s: "2" } } });
    expect(p.actions.map((a) => a.action)).toEqual(["adhan", "prayed"]);
    expect(p.links.adhan).toBe("/namaz?adhan=asr");
    expect(ruleOpenUrl(payload, "/namaz-adhan.mp3")).toBe("/namaz?adhan=asr&audio=%2Fnamaz-adhan.mp3");
    expect(ruleOpenUrl({ ...payload, adhan: false })).toBe("/namaz?prayer=asr");
  });
});

describe("engine rules at send time", () => {
  const job = { kind: "rule_reminder", channel: "push", scheduled_at: new Date().toISOString(), payload: { version: 1, date: "2026-12-04", prayer: "asr" } };
  const base = { prefs, global: {}, profile: { is_active: true }, emailVerified: true };
  it("stops after 'prayed', when the rule is gone/off, or edited", () => {
    expect(skipReason(job, { ...base, rule: { version: 1 }, prayed: true })).toMatch(/পড়া হয়েছে/);
    expect(skipReason(job, { ...base, rule: null })).toMatch(/নিয়ম/);
    expect(skipReason(job, { ...base, rule: { version: 1, is_active: false } })).toMatch(/নিয়ম/);
    expect(skipReason(job, { ...base, rule: { version: 2 } })).toMatch(/বদলানো/);
    expect(skipReason(job, { ...base, rule: { version: 1 } })).toBeNull();
  });
  it("users who turned email off get no rule emails; tests reach the admin anyway", () => {
    const email = { ...job, channel: "email" };
    expect(skipReason(email, { ...base, prefs: { ...prefs, email_enabled: false }, rule: { version: 1 } })).not.toBeNull();
    expect(skipReason({ ...email, kind: "rule_test" }, { ...base, prefs: { ...prefs, email_enabled: false }, rule: { version: 1 } })).toBeNull();
  });
  it("Gmail limit: deferred without using an attempt", () => {
    const s = nextJobState({ attempts: 1, max_attempts: 4 }, { ok: false, defer_until: "2026-12-05T18:01:00Z", error: "limit" });
    expect(s.status).toBe("retry");
    expect(s.attempts).toBe(0);
    expect(s.next_attempt_at).toBe("2026-12-05T18:01:00Z");
  });
  it("Gmail day is the Bangladesh day; default limit 500", () => {
    const { start, next } = dhakaDayBounds(new Date("2026-12-04T20:00:00Z")); // 02:00 on 5 Dec in Dhaka
    expect(start.toISOString()).toBe("2026-12-04T18:00:00.000Z");
    expect(next.toISOString()).toBe("2026-12-05T18:00:00.000Z");
    expect(emailLimit({})).toBe(500);
    expect(emailLimit({ email_limits: { daily_limit: 100 } })).toBe(100);
  });
  it("announcements go only on the channels the admin picked", () => {
    const rows = planAnnouncementJobs({ id: "a1", title_bn: "t", body_bn: "b", channels: ["push"] }, [{ ...user, prefs: { ...prefs, announcements_enabled: true } }], {}, new Date());
    expect(rows.map((r) => r.channel)).toEqual(["push"]);
  });
});

describe("signed one-tap links", () => {
  it("verifies, binds the action and expires", async () => {
    const t = await makeRuleToken({ userId: "u1", date: "2026-12-04", prayer: "asr", action: "prayed", ruleId: "r1", expiresAt: new Date(Date.now() + 3600000) }, "secret");
    expect(await verifyRuleToken(t, "secret")).toBe(true);
    expect(await verifyRuleToken({ ...t, a: "snooze" }, "secret")).toBe(false);
    expect(await verifyRuleToken({ ...t, u: "u2" }, "secret")).toBe(false);
    expect(await verifyRuleToken(t, "other")).toBe(false);
    const old = await makeRuleToken({ userId: "u1", action: "unsubscribe", expiresAt: new Date(Date.now() - 1000) }, "secret");
    expect(await verifyRuleToken(old, "secret")).toBe(false);
  });
});
