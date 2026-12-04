import { describe, expect, it } from "vitest";
import * as adhan from "adhan";
import { planRuleJobsForUser, untilJamaatOffsets, validateRule, renderRuleMessage } from "../../../supabase/functions/_shared/ruleCore.js";
import { planSimpleSave, readSimple, simpleKey } from "../admin/simplePrayer.js";
import { folderItems } from "../lib/inbox.js";

const TZ = "Asia/Dhaka";
const DHAKA = { latitude: 23.8103, longitude: 90.4125, timezone: TZ, label: "ঢাকা" };
const prefs = { push_enabled: true, push_consent_at: "2026-01-01", email_enabled: true, email_consent_at: "2026-01-01", in_app_enabled: true, language: "bn" };
const user = { id: "u1" };

describe("waqt start → jamaat spread", () => {
  it("spreads N messages evenly from the waqt, the last one before the jamaat", () => {
    expect(untilJamaatOffsets(5, 30)).toEqual([0, 6, 12, 18, 24]);
    expect(untilJamaatOffsets(10, 20)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
    expect(untilJamaatOffsets(1, 30)).toEqual([0]);
  });
  it("never repeats a minute when the gap is short", () => {
    const o = untilJamaatOffsets(10, 4);
    expect(new Set(o).size).toBe(o.length);
    expect(Math.max(...o)).toBeLessThan(4);
  });
  it("falls back to every 5 minutes without a jamaat", () => {
    expect(untilJamaatOffsets(3, null, 5)).toEqual([0, 5, 10]);
  });
  it("accepts the new rule type", () => {
    expect(validateRule({ prayer: "asr", rule_type: "until_jamaat", channels: ["push"], title: "t", body: "b", offset_minutes: 0, repeat_count: 5, repeat_interval_minutes: 5 })).toEqual([]);
  });
});

describe("engine plans until_jamaat rules per user", () => {
  const now = new Date("2026-12-04T09:00:00Z"); // 15:00 Dhaka, before Asr
  const rule = { id: "r1", prayer: "asr", rule_type: "until_jamaat", channels: ["push"], offset_minutes: 0, repeat_count: 5, repeat_interval_minutes: 5,
    title: "{{prayer}}", body: "জামাত {{jamaat}}", buttons: [{ label: "নামাজ পড়েছি", action: "prayed" }], adhan_play: "first", is_active: true, version: 1, simple_key: "asr:push" };
  const mosque = { id: "m1", name: "মসজিদ", jamaat_times: { asr: "+30" } };
  it("five messages between the waqt and the user's jamaat, adhan on the first", () => {
    const rows = planRuleJobsForUser(adhan, { user, prefs, rules: [rule], channels: ["push", "in_app"], location: DHAKA, settings: {}, overrides: [], mosque, calendar: [], now, lookaheadHours: 6 })
      .filter((r) => r.payload.date === "2026-12-04");
    expect(rows.map((r) => r.payload.minutes)).toEqual([0, 6, 12, 18, 24]);
    expect(rows[0].payload.adhan).toBe(true);
    expect(rows[1].payload.adhan).toBeUndefined();
    expect(rows.every((r) => r.payload.jamaat_time)).toBe(true);
    expect(rows.every((r) => r.channel === "push")).toBe(true);
  });
  it("a user without a phone still gets every message in the inbox (their ID)", () => {
    const rows = planRuleJobsForUser(adhan, { user, prefs, rules: [rule], channels: ["in_app"], location: DHAKA, settings: {}, overrides: [], mosque, calendar: [], now, lookaheadHours: 6 })
      .filter((r) => r.payload.date === "2026-12-04");
    expect(rows.length).toBe(5);
    expect(rows.every((r) => r.channel === "in_app")).toBe(true);
  });
  it("shows the jamaat time in the message", () => {
    const rows = planRuleJobsForUser(adhan, { user, prefs, rules: [rule], channels: ["push"], location: DHAKA, settings: {}, overrides: [], mosque, calendar: [], now, lookaheadHours: 6 });
    const msg = renderRuleMessage(rule, rows[0].payload, {});
    expect(msg.body).toMatch(/^জামাত \S+/);
    expect(msg.body).not.toContain("{{");
  });
});

describe("simple admin page", () => {
  const old = [{ id: "x1", prayer: "dhuhr", simple_key: null, is_active: true }, { id: "x2", prayer: "dhuhr", simple_key: null, is_active: true }];
  it("defaults to 5 messages with the adhan on the first", () => {
    const s = readSimple("dhuhr", []);
    expect(s).toMatchObject({ push_on: true, count: 5, adhan: "first", email_before: 0, email_missed: 0 });
  });
  it("saving writes one push rule, the chosen Gmail rules, and switches off the old messages", () => {
    const { upserts, deactivate } = planSimpleSave("dhuhr", { push_on: true, count: 10, adhan: "all", email_before: 10, email_missed: 0 }, old);
    expect(upserts.map((u) => u.simple_key)).toEqual([simpleKey("dhuhr", "push"), simpleKey("dhuhr", "email_before")]);
    const push = upserts[0].row;
    expect(push).toMatchObject({ rule_type: "until_jamaat", repeat_count: 10, adhan_play: "all", channels: ["push"], is_active: true });
    expect(upserts[1].row).toMatchObject({ rule_type: "jamaat", offset_minutes: -10, channels: ["email"] });
    expect(deactivate).toEqual(["x1", "x2"]);
  });
  it("turning a Gmail rule off keeps it (switched off) instead of deleting", () => {
    const rules = [{ id: "e1", prayer: "fajr", simple_key: "fajr:email_missed", is_active: true, offset_minutes: 30 }];
    const { upserts } = planSimpleSave("fajr", { push_on: true, count: 5, adhan: "first", email_before: 0, email_missed: 0 }, rules);
    const m = upserts.find((u) => u.simple_key === "fajr:email_missed");
    expect(m).toMatchObject({ id: "e1", row: { is_active: false, offset_minutes: 30 } });
  });
});

describe("inbox folders", () => {
  const items = [{ id: 1 }, { id: 2, read_at: "x" }, { id: 3, starred_at: "x", read_at: "x" }, { id: 4, deleted_at: "x" }];
  it("hides deleted messages everywhere but the trash", () => {
    expect(folderItems(items, "all").map((i) => i.id)).toEqual([1, 2, 3]);
    expect(folderItems(items, "unread").map((i) => i.id)).toEqual([1]);
    expect(folderItems(items, "starred").map((i) => i.id)).toEqual([3]);
    expect(folderItems(items, "trash").map((i) => i.id)).toEqual([4]);
  });
});
