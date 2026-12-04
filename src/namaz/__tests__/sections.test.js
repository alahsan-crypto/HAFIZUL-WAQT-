import { describe, expect, it } from "vitest";
import * as adhan from "adhan";
import {
  activeRulesFor, basePrayer, followupTimes, normalizeRule, planRuleJobsForUser, renderRuleMessage, rulePushActions,
  sectionButtonActions, sectionEnabled, validateRule, waqtEnd,
} from "../../../supabase/functions/_shared/ruleCore.js";
import { skipReason } from "../../../supabase/functions/_shared/notifyCore.js";
import { computeDay } from "../../../supabase/functions/_shared/prayerCore.js";
import { PLACEHOLDERS, fromFriendly, insertAt, toFriendly } from "../lib/placeholders.js";

const TZ = "Asia/Dhaka";
const DHAKA = { latitude: 23.8103, longitude: 90.4125, timezone: TZ, label: "ঢাকা" };
const prefs = { push_enabled: true, push_consent_at: "2026-01-01", email_enabled: true, email_consent_at: "2026-01-01", in_app_enabled: true, language: "bn", iftar_enabled: true };
const user = { id: "u1", emailVerified: true, hasPush: true };
const rule = (over = {}) => ({
  id: "r1", prayer: "asr", rule_type: "waqt", channels: ["push"], offset_minutes: 0, repeat_count: 2, repeat_interval_minutes: 10,
  title: "{{prayer}}", body: "{{time}}", buttons: [{ label: "পড়েছি", action: "prayed" }, { label: "পড়ে নিব", action: "later" }],
  adhan_play: "none", is_active: true, version: 1, ...over,
});
const RAMADAN = { enabled: true, start_date: "2026-12-01", end_date: "2026-12-30" };

describe("sections: tabs and switches", () => {
  it("a missing section row counts as on; a switched-off tab drops its rules", () => {
    expect(sectionEnabled([], "fajr", "push")).toBe(true);
    const sections = [{ section: "asr", channel: "push", is_enabled: false }];
    expect(activeRulesFor([rule(), rule({ id: "e", channels: ["email"] })], sections).map((r) => r.id)).toEqual(["e"]);
  });
  it("planner skips a switched-off tab", () => {
    const now = new Date("2026-12-04T08:00:00Z");
    const on = planRuleJobsForUser(adhan, { user, prefs, rules: [rule()], channels: ["push"], location: DHAKA, now });
    const off = planRuleJobsForUser(adhan, { user, prefs, rules: [rule()], sections: [{ section: "asr", channel: "push", is_enabled: false }], channels: ["push"], location: DHAKA, now });
    expect(on.length).toBeGreaterThan(0);
    expect(off).toEqual([]);
  });
});

describe("Iftar section", () => {
  it("follows Maghrib, waqt only, with its own buttons", () => {
    expect(basePrayer("iftar")).toBe("maghrib");
    expect(normalizeRule(rule({ prayer: "iftar", rule_type: "jamaat" })).rule_type).toBe("waqt");
    expect(sectionButtonActions("iftar")).toEqual(["done", "link"]);
    expect(validateRule(rule({ prayer: "iftar" })).join(" ")).toMatch(/ইফতার/);
    expect(validateRule(rule({ prayer: "iftar", buttons: [{ label: "ইফতার করেছি", action: "done" }] }))).toEqual([]);
    expect(validateRule(rule({ buttons: [{ label: "ইফতার করেছি", action: "done" }] })).join(" ")).toMatch(/শুধু ইফতারের/);
  });
  it("is planned only in Ramadan and only for users who allowed Iftar reminders", () => {
    const now = new Date("2026-12-04T10:00:00Z"); // 16:00 Dhaka, before sunset
    const r = rule({ id: "if", prayer: "iftar", offset_minutes: -10, repeat_count: 1, buttons: [{ label: "ইফতার করেছি", action: "done" }] });
    const inRamadan = planRuleJobsForUser(adhan, { user, prefs, rules: [r], ramadan: RAMADAN, channels: ["push"], location: DHAKA, now });
    expect(inRamadan).toHaveLength(1);
    const maghrib = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2026-12-04", timeZone: TZ }).maghrib;
    expect(new Date(inRamadan[0].scheduled_at).getTime()).toBe(maghrib.getTime() - 10 * 60000);
    expect(inRamadan[0].payload.prayer_key).toBe("iftar");
    expect(planRuleJobsForUser(adhan, { user, prefs, rules: [r], ramadan: { enabled: false }, channels: ["push"], location: DHAKA, now })).toEqual([]);
    expect(planRuleJobsForUser(adhan, { user, prefs: { ...prefs, iftar_enabled: false }, rules: [r], ramadan: RAMADAN, channels: ["push"], location: DHAKA, now })).toEqual([]);
  });
  it("renders 'ইফতার' and marking Maghrib prayed does not stop it", () => {
    const msg = renderRuleMessage(rule({ prayer: "iftar", buttons: [] }), { prayer: "maghrib", prayer_key: "iftar", prayer_time: new Date().toISOString(), timezone: TZ });
    expect(msg.title).toBe("ইফতার");
    const job = { kind: "rule_reminder", channel: "push", scheduled_at: new Date().toISOString(), payload: { version: 1, prayer: "maghrib", prayer_key: "iftar" } };
    expect(skipReason(job, { prefs, profile: {}, emailVerified: true, rule: { is_active: true, version: 1 }, prayed: true })).toBeNull();
  });
});

describe("'পড়ে নিব' follow-ups", () => {
  it("are spaced by the admin's interval and stop at the end of the waqt", () => {
    const now = new Date("2026-12-04T09:00:00Z");
    const end = new Date("2026-12-04T10:00:00Z");
    expect(followupTimes({ now, waqtEnd: end, count: 5, interval: 20 }).map((d) => d.toISOString())).toEqual(["2026-12-04T09:20:00.000Z", "2026-12-04T09:40:00.000Z"]);
    expect(followupTimes({ now, waqtEnd: null, count: 2, interval: 30 })).toHaveLength(2);
    expect(followupTimes({ now, waqtEnd: new Date(now.getTime() + 60000), count: 3, interval: 20 })).toEqual([]);
  });
  it("waqt ends: Fajr at sunrise, Asr at Maghrib, Isha at next Fajr, Iftar at Isha", () => {
    const t = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2026-12-04", timeZone: TZ });
    const n = computeDay(adhan, { latitude: DHAKA.latitude, longitude: DHAKA.longitude, date: "2026-12-05", timeZone: TZ });
    expect(waqtEnd("fajr", t, n)).toEqual(t.sunrise);
    expect(waqtEnd("asr", t, n)).toEqual(t.maghrib);
    expect(waqtEnd("jumuah", t, n)).toEqual(t.asr);
    expect(waqtEnd("isha", t, n)).toEqual(n.fajr);
    expect(waqtEnd("iftar", t, n)).toEqual(t.isha);
  });
  it("planned reminders carry the waqt end and a duplicate key", () => {
    const now = new Date("2026-12-04T08:00:00Z");
    const rows = planRuleJobsForUser(adhan, { user, prefs, rules: [rule()], channels: ["push"], location: DHAKA, now });
    expect(rows[0].payload.waqt_end).toBeTruthy();
    expect(rows[0].payload.dedupe).toMatch(/^r1:2026-12-04:0$/);
    // an edited rule (new version) gets a new queue key but the same duplicate key
    const v2 = planRuleJobsForUser(adhan, { user, prefs, rules: [rule({ version: 2 })], channels: ["push"], location: DHAKA, now });
    expect(v2[0].idempotency_key).not.toBe(rows[0].idempotency_key);
    expect(v2[0].payload.dedupe).toBe(rows[0].payload.dedupe);
  });
  it("use the section's follow-up text, and drop the 'পড়ে নিব' button there", () => {
    const section = { followup_title: "{{prayer}} পড়ে নিয়েছেন?", followup_body: "ওয়াক্ত আছে", followup_nasihat: "নসিহত", followup_email_subject: "বিষয়" };
    const payload = { prayer: "asr", prayer_key: "asr", followup: true, prayer_time: new Date().toISOString(), timezone: TZ };
    const msg = renderRuleMessage(rule(), payload, { section, actionUrls: { prayed: "https://x/p", later: "https://x/l" } });
    expect(msg.title).toBe("আসর পড়ে নিয়েছেন?");
    expect(msg.subject).toBe("বিষয়");
    expect(msg.buttons.map((b) => b.action)).toEqual(["prayed"]);
    const push = rulePushActions(rule(), payload, { respondTokens: { prayed: { a: 1 }, later: { a: 2 } } });
    expect(push.actions.map((a) => a.action)).toEqual(["prayed"]);
  });
  it("send-time checks: waqt over, tab off, duplicate, prayed", () => {
    const base = { channel: "push", scheduled_at: new Date().toISOString(), payload: { version: 1, prayer: "asr", prayer_key: "asr" } };
    const ctx = { prefs, profile: {}, emailVerified: true, rule: { is_active: true, version: 1 } };
    const over = { ...base, kind: "rule_followup", payload: { ...base.payload, waqt_end: new Date(Date.now() - 1000).toISOString() } };
    expect(skipReason(over, ctx)).toBe("ওয়াক্ত শেষ");
    expect(skipReason({ ...base, kind: "rule_followup" }, ctx)).toBeNull();
    expect(skipReason({ ...base, kind: "rule_reminder" }, { ...ctx, sectionOn: false })).toMatch(/বিভাগ বন্ধ/);
    expect(skipReason({ ...base, kind: "rule_reminder" }, { ...ctx, duplicate: true })).toMatch(/আগেই পাঠানো/);
    expect(skipReason({ ...base, kind: "rule_followup" }, { ...ctx, prayed: true })).toMatch(/পড়া হয়েছে/);
    // manual "send now" is not blocked by the tab switch
    expect(skipReason({ ...base, kind: "rule_manual" }, { ...ctx, sectionOn: false })).toBeNull();
  });
});

describe("simple Bangla placeholders in the editor", () => {
  it("round-trips codes and chips", () => {
    const raw = "{{prayer}}-এর সময় {{time}}, {{minutes}} মিনিট {{when}} · {{location}} {{date}}";
    const friendly = toFriendly(raw);
    expect(friendly).not.toMatch(/\{\{/);
    expect(friendly).toContain("«ওয়াক্তের নাম»");
    expect(fromFriendly(friendly)).toBe(raw);
    expect(PLACEHOLDERS).toHaveLength(7);
  });
  it("inserts a chip at the cursor", () => {
    expect(insertAt("এখন  নামাজ", 4, 4, "ওয়াক্তের নাম")).toEqual({ value: "এখন «ওয়াক্তের নাম» নামাজ", cursor: 4 + "«ওয়াক্তের নাম»".length });
    expect(insertAt("", undefined, undefined, "সময়").value).toBe("«সময়»");
  });
});
