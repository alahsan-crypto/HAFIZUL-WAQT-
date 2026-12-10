import { describe, expect, it } from "vitest";
import { hwPushOptions, hwSkipReason, makeActivityToken, renderAiCall, renderWaqtMessage, summarizeDay, taskCallBody, taskCallOffset, verifyActivityToken } from "./waqtCore.js";

const payload = { title: "Study Physics", planned_start: "2026-12-05T01:00:00Z", planned_end: "2026-12-05T02:00:00Z", timezone: "Asia/Dhaka", occurrence_id: "o1", version: 2 };
const job = (kind, extra = {}) => ({ id: "j1", kind, scheduled_at: "2026-12-05T01:00:00Z", payload: { ...payload, language: "en", ...extra } });
const activity = { status: "active", version: 2 };
const occurrence = { status: "scheduled", planned_start: payload.planned_start, start_response: null };

describe("reminder text", () => {
  it("writes before / start / end messages with buttons", () => {
    const before = renderWaqtMessage(job("hw_before", { minutes: 5 }));
    expect(before.title + before.body).toMatch(/Physics/);
    expect(before.title + before.body).toMatch(/5/);
    const start = renderWaqtMessage(job("hw_start"));
    expect(start.push.loud).toBe(true);
    expect(start.push.actions.map((a) => a.action)).toEqual(["hw_started", "hw_later"]);
    expect(start.inbox.map((b) => b.kind)).toEqual(["started", "not_started", "later"]);
    const end = renderWaqtMessage(job("hw_end"));
    expect(end.inbox[0].url).toBe("/routine/checkin/o1?step=report");
  });
  it("writes Bangla by default", () => {
    const m = renderWaqtMessage({ kind: "hw_start", payload: { ...payload } });
    expect(m.title + m.body).toMatch(/[\u0980-\u09FF]/);
  });
  it("marks important activities and makes them sticky", () => {
    const j = job("hw_before", { minutes: 15, priority: "critical" });
    const m = renderWaqtMessage(j);
    expect(hwPushOptions(j, m).requireInteraction).toBe(true);
    expect(hwPushOptions(j, m).tag).toBe("hw:o1");
  });
  it("respects sound and vibration choices", () => {
    const j = job("hw_start", { sound: false, vibrate: false });
    const o = hwPushOptions(j, renderWaqtMessage(j));
    expect(o.silent).toBe(true);
    expect(o.vibrate).toBeUndefined();
  });
  it("describes the actual task-call stage in Bengali and English", () => {
    expect(renderAiCall({ language: "bn", title: "পড়া", call_stage: 0 }).body).toMatch(/৫ মিনিট/);
    expect(renderAiCall({ language: "en", title: "Study", call_stage: 1 }).body).toMatch(/two minutes/);
    expect(renderAiCall({ language: "bn", title: "পড়া", call_stage: 2 }).body).toMatch(/পাঁচ মিনিট আগে/);
    expect(renderAiCall({ language: "en", title: "Study", call_stage: 3 }).body).toMatch(/twenty minutes ago/);
  });
  it("summarizes the day from answers only", () => {
    const s = summarizeDay([{ ...occurrence, planned_end: payload.planned_end, status: "completed", actual_minutes: 40 }, { ...occurrence, planned_end: payload.planned_end, status: "scheduled" }], new Date("2026-12-05T01:30:00Z"));
    expect(s).toMatchObject({ total: 2, done: 1, pending: 1, pct: 50, actualMinutes: 40 });
  });
});

describe("send-time checks (duplicate prevention)", () => {
  it("sends when nothing changed", () => {
    expect(hwSkipReason(job("hw_before"), { activity, occurrence })).toBeNull();
  });
  it("drops reminders after an answer, pause, edit, move or report", () => {
    expect(hwSkipReason(job("hw_before"), { activity, occurrence: { ...occurrence, start_response: "started" } })).toMatch(/answered/);
    expect(hwSkipReason(job("hw_start"), { activity: { ...activity, status: "paused" }, occurrence })).toMatch(/paused/);
    expect(hwSkipReason(job("hw_start"), { activity: { ...activity, version: 3 }, occurrence })).toMatch(/changed/);
    expect(hwSkipReason(job("hw_start"), { activity, occurrence: { ...occurrence, planned_start: "2026-12-05T03:00:00Z" } })).toMatch(/moved/);
    expect(hwSkipReason(job("hw_end"), { activity, occurrence, hasFeedback: true })).toMatch(/reported/);
    expect(hwSkipReason(job("hw_start"), { activity: null, occurrence })).toMatch(/deleted/);
  });
  it("keeps only the newest snooze", () => {
    const occ = { ...occurrence, start_response: "later", snooze_until: "2026-12-05T01:20:00Z" };
    expect(hwSkipReason({ ...job("hw_snooze"), scheduled_at: "2026-12-05T01:10:00Z" }, { activity, occurrence: occ })).toMatch(/newer/);
    expect(hwSkipReason({ ...job("hw_snooze"), scheduled_at: "2026-12-05T01:20:00Z" }, { activity, occurrence: occ })).toBeNull();
  });
});

describe("signed one-tap answers", () => {
  it("accepts its own token and rejects tampering or expiry", async () => {
    const t = await makeActivityToken({ userId: "u1", occurrenceId: "o1", action: "started", expiresAt: new Date(Date.now() + 3600e3) }, "secret");
    expect(await verifyActivityToken(t, "secret")).toBe(true);
    expect(await verifyActivityToken({ ...t, a: "done" }, "secret")).toBe(false);
    expect(await verifyActivityToken(t, "other")).toBe(false);
    expect(await verifyActivityToken(t, "secret", new Date(Date.now() + 7200e3))).toBe(false);
  });
});

describe("custom task call times", () => {
  it("reads the offset from the planned start and the call time", () => {
    expect(taskCallOffset({ planned_start: "2026-12-01T10:00:00Z", scheduled_at: "2026-12-01T09:50:00Z", call_stage: 0 })).toBe(-10);
    expect(taskCallOffset({ planned_start: "2026-12-01T10:00:00Z", scheduled_at: "2026-12-01T10:15:00Z", call_stage: 1 })).toBe(15);
    expect(taskCallOffset({ call_stage: 2 })).toBe(5);
  });
  it("words the notification by the real timing", () => {
    expect(taskCallBody("Study", -10, "en")).toMatch(/starts in about ten minutes/);
    expect(taskCallBody("Study", 15, "en")).toMatch(/Follow-up call.*fifteen minutes ago/);
    expect(taskCallBody("পড়া", 3, "bn")).toMatch(/খোঁজের কল/);
  });
});
