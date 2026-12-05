import { describe, expect, it } from "vitest";
import {
  addDays, beforeOffsets, durationBetween, endTime, endsNextDay, localDate, localTime, newActivity,
  normalizeQuestions, reminderPlan, repeatsOn, toRow, validateActivity, weekday, zonedDateTime,
} from "../lib/activities";

const physics = {
  ...newActivity({ timezone: "Asia/Dhaka" }, { date: "2026-12-05", time: "07:00", category: "study" }),
  title: "Study Physics", advance_minutes: [30, 15, 10, 5], repeat_every_minutes: 5, max_reminders: 4,
};
const hm = (d) => localTime(d, "Asia/Dhaka");

describe("time helpers", () => {
  it("turns a local date + time into the right moment", () => {
    expect(zonedDateTime("2026-12-05", "07:00", "Asia/Dhaka").toISOString()).toBe("2026-12-05T01:00:00.000Z");
    expect(zonedDateTime("2026-07-01", "09:30", "Europe/London").toISOString()).toBe("2026-07-01T08:30:00.000Z");
    expect(zonedDateTime("2026-01-15", "09:30", "America/New_York").toISOString()).toBe("2026-01-15T14:30:00.000Z");
  });
  it("reads local date and time back", () => {
    const d = new Date("2026-12-04T19:30:00Z");
    expect(localDate(d, "Asia/Dhaka")).toBe("2026-12-05");
    expect(localTime(d, "Asia/Dhaka")).toBe("01:30");
  });
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(weekday("2026-12-05")).toBe(6);
  });
  it("handles end times past midnight", () => {
    expect(endTime("23:00", 480)).toBe("07:00");
    expect(endsNextDay("23:00", 480)).toBe(true);
    expect(endsNextDay("07:00", 60)).toBe(false);
    expect(durationBetween("23:00", "06:00")).toBe(420);
    expect(durationBetween("07:00", "08:30")).toBe(90);
  });
});

describe("repetition", () => {
  const base = { start_date: "2026-12-01" };
  it("follows each repeat type", () => {
    expect(repeatsOn({ ...base, repeat_type: "none" }, "2026-12-01")).toBe(true);
    expect(repeatsOn({ ...base, repeat_type: "none" }, "2026-12-02")).toBe(false);
    expect(repeatsOn({ ...base, repeat_type: "daily" }, "2026-12-20")).toBe(true);
    expect(repeatsOn({ ...base, repeat_type: "daily" }, "2026-11-30")).toBe(false);
    expect(repeatsOn({ ...base, repeat_type: "weekly" }, "2026-12-08")).toBe(true); // both Tuesdays
    expect(repeatsOn({ ...base, repeat_type: "weekly" }, "2026-12-09")).toBe(false);
    expect(repeatsOn({ ...base, repeat_type: "days", repeat_days: [0, 6] }, "2026-12-05")).toBe(true);
    expect(repeatsOn({ ...base, repeat_type: "days", repeat_days: [0, 6] }, "2026-12-07")).toBe(false);
    expect(repeatsOn({ ...base, repeat_type: "interval", repeat_interval: 3 }, "2026-12-07")).toBe(true);
    expect(repeatsOn({ ...base, repeat_type: "interval", repeat_interval: 3 }, "2026-12-08")).toBe(false);
  });
  it("stops after the end date", () => {
    expect(repeatsOn({ ...base, repeat_type: "daily", repeat_until: "2026-12-31" }, "2027-01-01")).toBe(false);
  });
});

describe("reminder engine plan", () => {
  it("matches the Physics example: 6:30, 6:45, 6:50, 6:55 then 7:00", () => {
    const plan = reminderPlan(physics, "2026-12-05");
    const before = plan.filter((p) => p.kind === "hw_before").map((p) => hm(p.at));
    expect(before).toEqual(["06:30", "06:45", "06:50", "06:55"]);
    expect(hm(plan.find((p) => p.kind === "hw_start").at)).toBe("07:00");
    expect(hm(plan.find((p) => p.kind === "hw_end").at)).toBe("08:00");
  });
  it("fills repeat reminders up to the limit, nearest the start first", () => {
    expect(beforeOffsets([30, 15, 10, 5], 5, 6)).toEqual([30, 25, 20, 15, 10, 5]);
    expect(beforeOffsets([], 5, 3)).toEqual([15, 10, 5]);
    expect(beforeOffsets([60], 0, 6)).toEqual([60]);
    expect(beforeOffsets([10, 10, 0, 5000], 0, 6)).toEqual([10]);
  });
  it("asks again during the activity only while it runs", () => {
    const plan = reminderPlan({ ...physics, followup_every_minutes: 25, followup_max: 5 }, "2026-12-05");
    expect(plan.filter((p) => p.kind === "hw_start_followup").map((p) => hm(p.at))).toEqual(["07:25", "07:50"]);
  });
});

describe("activity form", () => {
  it("validates required fields and limits", () => {
    expect(validateActivity(physics)).toEqual({});
    const e = validateActivity({ ...physics, title: " ", duration_minutes: 0, channels: [], repeat_type: "days", repeat_days: [] }, "en");
    expect(Object.keys(e).sort()).toEqual(["channels", "duration_minutes", "repeat_days", "title"]);
  });
  it("cleans a row for the database", () => {
    const row = toRow({ ...physics, title: "  Physics ", advance_minutes: [5, 30, 30, 0], color: "red", start_time: "07:00:00" });
    expect(row.title).toBe("Physics");
    expect(row.advance_minutes).toEqual([30, 5]);
    expect(row.color).toBeNull();
    expect(row.start_time).toBe("07:00");
    expect(row).not.toHaveProperty("id");
  });
  it("keeps question ids unique and drops empty ones", () => {
    const q = normalizeQuestions([{ id: "pages", label_bn: "পৃষ্ঠা", type: "number" }, { id: "pages", label_en: "Again" }, { id: "x" }, { label: "c", type: "choice", options: "a, b," }]);
    expect(q.map((x) => x.id)).toEqual(["pages", "pages_2", "q3"]);
    expect(q[2].options).toEqual(["a", "b"]);
  });
  it("study activities come with study questions", () => {
    expect(physics.questions.length).toBeGreaterThan(2);
  });
});
