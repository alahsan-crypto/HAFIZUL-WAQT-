import { describe, expect, it } from "vitest";
import { currentAndNext, freeGaps, liveStatus, streak, summarize, variance } from "../lib/stats";

const occ = (start, end, status = "scheduled", extra = {}) => ({ planned_start: start, planned_end: end, status, occurrence_date: "2026-12-05", ...extra });
// Dhaka is UTC+6: 01:00Z = 07:00 local.
const study = occ("2026-12-05T01:00:00Z", "2026-12-05T02:00:00Z");
const now = new Date("2026-12-05T01:30:00Z");

describe("live status", () => {
  it("never claims completion without the user's answer", () => {
    expect(liveStatus(study, new Date("2026-12-05T00:30:00Z"))).toBe("upcoming");
    expect(liveStatus(study, now)).toBe("active");
    expect(liveStatus({ ...study, status: "started" }, new Date("2026-12-05T03:00:00Z"))).toBe("awaiting");
    expect(liveStatus(study, new Date("2026-12-05T03:00:00Z"))).toBe("awaiting");
    expect(liveStatus({ ...study, status: "completed" }, now)).toBe("completed");
  });
});

describe("day summary", () => {
  it("counts planned vs actual and completion", () => {
    const s = summarize([
      { ...study, status: "completed", actual_minutes: 50 },
      occ("2026-12-05T03:00:00Z", "2026-12-05T04:00:00Z", "missed"),
      occ("2026-12-05T05:00:00Z", "2026-12-05T05:30:00Z", "skipped"),
      occ("2026-12-05T10:00:00Z", "2026-12-05T11:00:00Z"),
    ], now);
    expect(s).toMatchObject({ total: 4, completed: 1, missed: 1, skipped: 1, pending: 1, plannedMinutes: 210, actualMinutes: 50 });
    expect(s.completionPct).toBe(33);
  });
  it("finds the active and the next activity", () => {
    const later = occ("2026-12-05T03:00:00Z", "2026-12-05T04:00:00Z");
    const { active, next } = currentAndNext([later, study], now);
    expect(active).toEqual([study]);
    expect(next).toBe(later);
  });
  it("finds free time between wake and sleep", () => {
    const gaps = freeGaps([study], { date: "2026-12-05", timeZone: "Asia/Dhaka", wake: "06:00", sleep: "09:00" });
    expect(gaps.map((g) => g.minutes)).toEqual([60, 60]);
  });
  it("measures delay and extra time", () => {
    expect(variance({ ...study, actual_start: "2026-12-05T01:10:00Z", actual_minutes: 45 })).toEqual({ startDelay: 10, durationDiff: -15 });
  });
  it("counts a streak of good days, skipping today while it runs", () => {
    const d = (pct, pending = 0, total = 3) => ({ total, completionPct: pct, pending });
    expect(streak([d(90), d(85), d(40), d(100), d(80), d(10, 2)])).toBe(2);
    expect(streak([d(90), d(0, 0, 0), d(85)])).toBe(2);
  });
});
