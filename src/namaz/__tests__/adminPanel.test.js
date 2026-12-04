import { describe, expect, it } from "vitest";
import { OLD_ADMIN_PATHS, annState, copyRuleRow, modeColumns, modeOf } from "../admin/adminHelpers";
import { CHANNEL_SHORT, KIND_BN, SECTION_BN, STATUS_BN, TEMPLATE_BN } from "../admin/labels";
import { SECTIONS, sectionButtonActions } from "../lib/rules";

describe("admin side menu", () => {
  it("sends every old admin address to a new page", () => {
    // "prayer" is a real page now (one simple page per prayer).
    for (const k of ["notify-email", "notifications", "templates", "waqt-calendar", "mosques", "platform"]) expect(OLD_ADMIN_PATHS[k]).toBeTruthy();
    expect(OLD_ADMIN_PATHS["notify-email"]).toBe("prayer/fajr");
    expect(OLD_ADMIN_PATHS["waqt-calendar"]).toBe("calendar/waqt");
    expect(OLD_ADMIN_PATHS["mosques"]).toBe("calendar/jamaat");
  });
  it("has a Bangla name for every section, channel, status and template", () => {
    for (const s of SECTIONS) expect(SECTION_BN[s]).toMatch(/[\u0980-\u09FF]/);
    for (const c of ["push", "email", "in_app"]) expect(CHANNEL_SHORT[c]).toMatch(/[\u0980-\u09FF]/);
    for (const s of ["pending", "processing", "sent", "failed", "retry", "cancelled", "skipped"]) expect(STATUS_BN[s]).toBeTruthy();
    for (const k of ["announcement", "iftar", "jamaat_adhan"]) expect(TEMPLATE_BN[k]).toMatch(/[\u0980-\u09FF]/);
    for (const k of ["rule_followup", "announcement", "rule_reminder"]) expect(KIND_BN[k]).toBeTruthy();
  });
  it("offers Iftar its own button instead of prayer buttons", () => {
    expect(sectionButtonActions("iftar")).not.toContain("prayed");
    expect(sectionButtonActions("iftar")).toContain("done");
    expect(sectionButtonActions("fajr")).toEqual(expect.arrayContaining(["prayed", "later"]));
  });
});

describe("announcements", () => {
  const now = new Date("2026-12-04T06:00:00Z");
  it("maps the three sending modes onto the existing columns and back", () => {
    for (const m of ["draft", "auto", "manual"]) expect(modeOf(modeColumns(m))).toBe(m);
  });
  it("labels each state", () => {
    expect(annState({ is_published: false }, now)[0]).toBe("খসড়া");
    expect(annState({ is_published: true, notify_users: false }, now)[0]).toMatch("হাতে");
    expect(annState({ is_published: true, notify_users: true, starts_at: "2026-12-05T00:00:00Z" }, now)[0]).toMatch("নির্ধারিত");
    expect(annState({ is_published: true, notify_users: true, notified_at: "x" }, now)[0]).toBe("পাঠানো হয়েছে");
    expect(annState({ cancelled_at: "x", notified_at: "x" }, now)[0]).toBe("বাতিল");
  });
});

describe("copy a message", () => {
  it("makes a new switched-off row without id/version and keeps the title within the limit", () => {
    const c = copyRuleRow({ id: "a", version: 3, created_at: "x", updated_at: "y", split_from: "z", title: "ক".repeat(118), is_active: true, prayer: "fajr" });
    expect(c.id).toBeUndefined(); expect(c.version).toBeUndefined(); expect(c.split_from).toBeUndefined();
    expect(c.is_active).toBe(false); expect(c.prayer).toBe("fajr"); expect(c.title.length).toBeLessThanOrEqual(120);
  });
});
