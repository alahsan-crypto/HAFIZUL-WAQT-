import { describe, expect, it } from "vitest";
import * as adhan from "adhan";
import { DEFAULT_VOICE, GREETING_BN, PRAYER_CALL_MINUTES, openingTurn, voiceInstruction, voiceSetup } from "../../../supabase/functions/_shared/voiceCore.js";
import { PRAYER_CALL_PRAYERS, planPrayerCallsForUser, soundOn } from "../../../supabase/functions/_shared/notifyCore.js";
import { hwSkipReason, renderAiCall, renderWaqtMessage } from "../../../supabase/functions/_shared/waqtCore.js";

const dhaka = { latitude: 23.8103, longitude: 90.4125, timezone: "Asia/Dhaka", label: "Dhaka" };
const settings = { method_code: "Karachi", madhab: "hanafi" };
const user = { id: "u1" };

describe("prayer voice call — voice and words", () => {
  it("uses a male voice by default and the exact salam greeting", () => {
    expect(DEFAULT_VOICE).toBe("Charon");
    expect(voiceSetup({ kind: "prayer", prayer: "asr" }).generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Charon");
    const s = voiceInstruction({ kind: "prayer", prayer: "asr", clock: "৩:৪৫", minutes_before: 15 });
    expect(s).toContain(GREETING_BN);
    expect(s).toContain("আসর");
    expect(s).toContain("15");
    expect(s).toMatch(/man/);
    expect(s).toContain("Never introduce yourself as an AI");
    expect(s).toContain("স্বয়ংক্রিয় সহকারী");
    expect(s).toMatch(/stop immediately and listen/);
  });
  it("task calls describe both pre-task reminder stages", () => {
    const five = voiceInstruction({ title: "পড়া", clock: "৭:০০", call_stage: 0, minutes_until_start: 5 });
    const two = voiceInstruction({ title: "পড়া", clock: "৭:০০", call_stage: 1, minutes_until_start: 2 });
    expect(five).toContain("প্রায় 5 মিনিট পর");
    expect(two).toContain("প্রায় 2 মিনিট পর");
    expect(JSON.stringify(openingTurn({ language: "bn" }))).toContain(GREETING_BN);
  });
  it("default minutes is 15", () => { expect(PRAYER_CALL_MINUTES).toBe(15); });
});

describe("prayer call planning", () => {
  const now = new Date("2026-12-18T00:00:00Z"); // 06:00 Dhaka
  it("plans one call per prayer, 15 minutes before, inside the window", () => {
    const rows = planPrayerCallsForUser(adhan, { user, prefs: { language: "bn" }, location: dhaka, settings, now, lookaheadHours: 24 });
    const today = rows.filter((r) => r.prayer_date === "2026-12-18").map((r) => r.prayer);
    expect(today).toEqual(["dhuhr", "asr", "maghrib", "isha"].map((p) => (p === "dhuhr" ? "jumuah" : p))); // 18 Dec 2026 is a Friday
    for (const r of rows) {
      expect(new Date(r.planned_start).getTime()).toBeGreaterThan(now.getTime() + 15 * 60000 - 30000);
      expect(r.timezone).toBe("Asia/Dhaka");
    }
    expect(PRAYER_CALL_PRAYERS).not.toContain("sunrise");
  });
  it("is on by default and stops when the user switched it off", () => {
    expect(planPrayerCallsForUser(adhan, { user, prefs: {}, location: dhaka, settings, now, lookaheadHours: 24 }).length).toBeGreaterThan(0);
    expect(planPrayerCallsForUser(adhan, { user, prefs: { prayer_voice_call: false }, location: dhaka, settings, now, lookaheadHours: 24 })).toEqual([]);
    expect(planPrayerCallsForUser(adhan, { user, prefs: { admin_paused: true }, location: dhaka, settings, now, lookaheadHours: 24 })).toEqual([]);
    expect(planPrayerCallsForUser(adhan, { user, prefs: {}, location: null, settings, now })).toEqual([]);
  });
  it("re-running gives the same rows (the database keys them by user/day/prayer)", () => {
    const a = planPrayerCallsForUser(adhan, { user, prefs: {}, location: dhaka, settings, now, lookaheadHours: 6 });
    const b = planPrayerCallsForUser(adhan, { user, prefs: {}, location: dhaka, settings, now, lookaheadHours: 6 });
    expect(a).toEqual(b);
  });
});

describe("delivery texts and sounds", () => {
  it("prayer call log text has no AI wording", () => {
    const r = renderAiCall({ call_kind: "prayer", title: "আসর", minutes_before: 15, call_id: "c1" });
    expect(r.body).toContain("১৫");
    expect(r.body).not.toMatch(/\bAI\b/);
    expect(renderAiCall({ title: "পড়া" }).body).not.toMatch(/\bAI\b/);
  });
  it("prayer calls are not dropped for lacking an activity", () => {
    expect(hwSkipReason({ kind: "hw_call", payload: { call_kind: "prayer" } }, {})).toBeNull();
    expect(hwSkipReason({ kind: "hw_call", payload: {} }, {})).toBe("activity deleted");
  });
  it("call ringtone has its own switch", () => {
    expect(soundOn("calls", {})).toBe(true);
    expect(soundOn("calls", { sound: false })).toBe(true);
    expect(soundOn("calls", { sound_call: false })).toBe(false);
    expect(soundOn("messages", { sound_call: false })).toBe(true);
  });
});

describe("five reminder steps", () => {
  const activity = { id: "a", status: "active", version: 1, title: "পড়া" };
  const occ = { id: "o", planned_start: "2026-12-18T03:00:00Z", status: "started", start_response: "started" };
  it("one-minute and progress messages render", () => {
    const one = renderWaqtMessage({ kind: "hw_before", payload: { minutes: 1, title: "পড়া", language: "bn" } });
    expect(one.title).toMatch(/এক মিনিট/);
    expect(one.body).toContain("আপনি কি প্রস্তুত?");
    const pr = renderWaqtMessage({ kind: "hw_progress", payload: { minutes: 30, title: "পড়া", language: "bn" } });
    expect(pr.title).toMatch(/কেমন চলছে/);
    expect(pr.body).toContain("৩০");
  });
  it("progress check only while the activity is running", () => {
    const job = { kind: "hw_progress", payload: { version: 1, planned_start: occ.planned_start } };
    expect(hwSkipReason(job, { activity, occurrence: occ })).toBeNull();
    expect(hwSkipReason(job, { activity, occurrence: { ...occ, status: "scheduled", start_response: null } })).toBe("activity not started");
    expect(hwSkipReason(job, { activity, occurrence: occ, hasFeedback: true })).toBe("user already reported");
  });
});
