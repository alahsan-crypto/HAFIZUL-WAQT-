import { describe, expect, it, vi } from "vitest";
import * as adhan from "adhan";
import {
  backoffMinutes, chatSkipReason, enabledChannels, inboxKey, nextJobState, planAnnouncementJobs, planJobsForUser, processJob, renderChatMessage, renderJob, skipReason,
} from "../../../supabase/functions/_shared/notifyCore.js";

const dhaka = { label: "ঢাকা", latitude: 23.8103, longitude: 90.4125, timezone: "Asia/Dhaka" };
const settings = { method_code: "Karachi", madhab: "hanafi" };
const basePrefs = {
  in_app_enabled: true, email_enabled: true, push_enabled: true, email_consent_at: "2026-01-01", push_consent_at: "2026-01-01",
  language: "bn", prayer_offsets: { fajr: [15, 0], dhuhr: [0], asr: [0], maghrib: [0], isha: [0] },
  jumuah_enabled: true, jumuah_offset_minutes: 60, sehri_enabled: true, sehri_offset_minutes: 30, iftar_enabled: true, iftar_offset_minutes: 10,
  announcements_enabled: true, admin_paused: false,
};
const user = { id: "u1", emailVerified: true, hasPush: true };
const templates = [
  { template_key: "prayer_reminder", language: "bn", title: "{{prayer}} নামাজের সময় হয়ে আসছে", body: "{{location}}-এ {{prayer}} শুরু {{time}}-এ ({{minutes}} মিনিট বাকি)।" },
  { template_key: "prayer_reminder", language: "en", title: "{{prayer}} in {{minutes}} minutes", body: "{{prayer}} starts at {{time}} in {{location}}." },
];

describe("enabledChannels", () => {
  it("requires consent, verified email and a push device", () => {
    expect(enabledChannels(basePrefs, {}, user)).toEqual(["in_app", "email", "push"]);
    expect(enabledChannels({ ...basePrefs, email_consent_at: null }, {}, user)).toEqual(["in_app", "push"]);
    expect(enabledChannels(basePrefs, {}, { ...user, emailVerified: false, hasPush: false })).toEqual(["in_app"]);
  });
  it("honours admin pause and global switches", () => {
    expect(enabledChannels({ ...basePrefs, admin_paused: true }, {}, user)).toEqual([]);
    expect(enabledChannels(basePrefs, { paused: true }, user)).toEqual([]);
    expect(enabledChannels(basePrefs, { email: false, push: false }, user)).toEqual(["in_app"]);
  });
});

describe("planJobsForUser", () => {
  // 2026-12-03 03:00 Asia/Dhaka = 2026-12-02T21:00Z; Fajr is ~05:05 local.
  const now = new Date("2026-12-02T21:00:00Z");
  const plan = (extra = {}) => planJobsForUser(adhan, { user, prefs: basePrefs, location: dhaka, settings, now, lookaheadHours: 6, ...extra });

  it("plans Fajr 15-min and at-time reminders on every channel inside the window", () => {
    const jobs = plan();
    const fajr = jobs.filter((j) => j.payload.prayer === "fajr");
    expect(fajr).toHaveLength(6); // 2 offsets × 3 channels
    expect(new Set(fajr.map((j) => j.channel))).toEqual(new Set(["in_app", "email", "push"]));
    const at = fajr.find((j) => j.payload.minutes === 0 && j.channel === "in_app");
    const before = fajr.find((j) => j.payload.minutes === 15 && j.channel === "in_app");
    expect(new Date(at.scheduled_at) - new Date(before.scheduled_at)).toBe(15 * 60000);
    // nothing outside the 6 h window (Dhuhr ~11:49 local is excluded)
    expect(jobs.some((j) => j.payload.prayer === "dhuhr")).toBe(false);
  });

  it("is idempotent: re-planning yields the same keys", () => {
    const a = plan().map((j) => j.idempotency_key).sort();
    const b = plan({ now: new Date(now.getTime() + 10 * 60000) }).map((j) => j.idempotency_key);
    expect(new Set(a).size).toBe(a.length);
    for (const k of b) expect(a).toContain(k);
    expect(a[0]).toMatch(/^u1:(email|in_app|push):2026-12-03:fajr:(0|15)$/);
  });

  it("adds Jumu'ah only on Friday and Sehri/Iftar only inside Ramadan", () => {
    const friday = new Date("2026-12-04T03:00:00Z"); // Friday 09:00 Dhaka
    expect(plan({ now: friday }).some((j) => j.kind === "jumuah")).toBe(true);
    expect(plan({ now: new Date("2026-12-03T03:00:00Z") }).some((j) => j.kind === "jumuah")).toBe(false);
    const ramadan = { enabled: true, start_date: "2026-12-01", end_date: "2026-12-30" };
    expect(plan({ ramadan }).some((j) => j.kind === "sehri")).toBe(true);
    expect(plan({ ramadan: { ...ramadan, enabled: false } }).some((j) => j.kind === "sehri")).toBe(false);
  });

  it("returns nothing when the user has no channel", () => {
    expect(plan({ prefs: { ...basePrefs, in_app_enabled: false, email_enabled: false, push_enabled: false } })).toEqual([]);
  });
});

describe("announcements", () => {
  it("only targets users who opted in", () => {
    const rows = planAnnouncementJobs({ id: "a1", title_bn: "ঘোষণা", body_bn: "বিস্তারিত" },
      [{ ...user, prefs: basePrefs }, { id: "u2", emailVerified: true, hasPush: false, prefs: { ...basePrefs, announcements_enabled: false } }]);
    expect(rows.every((r) => r.user_id === "u1")).toBe(true);
    expect(rows.map((r) => r.idempotency_key)).toContain("u1:in_app:announcement:a1");
  });
});

describe("send-time rules", () => {
  const job = { kind: "prayer_reminder", channel: "email", scheduled_at: "2026-12-03T00:00:00Z", attempts: 1, max_attempts: 4 };
  const ctx = { prefs: basePrefs, global: {}, profile: { is_active: true }, emailVerified: true, now: new Date("2026-12-03T00:01:00Z") };
  it("sends a fresh job and skips stale / disabled / paused ones", () => {
    expect(skipReason(job, ctx)).toBeNull();
    expect(skipReason(job, { ...ctx, now: new Date("2026-12-03T01:00:00Z") })).toMatch(/late/);
    expect(skipReason(job, { ...ctx, prefs: { ...basePrefs, email_enabled: false } })).toMatch(/email/);
    expect(skipReason(job, { ...ctx, global: { paused: true } })).toMatch(/paused/);
    expect(skipReason(job, { ...ctx, emailVerified: false })).toMatch(/verified/);
    expect(skipReason(job, { ...ctx, profile: { is_active: false } })).toMatch(/deactivated/);
  });
  it("retries with backoff, then fails", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    const r = nextJobState({ attempts: 1, max_attempts: 4 }, { ok: false, error: "x" }, now);
    expect(r.status).toBe("retry");
    expect(new Date(r.next_attempt_at) - now).toBe(backoffMinutes(1) * 60000);
    expect(nextJobState({ attempts: 4, max_attempts: 4 }, { ok: false, error: "x" }, now).status).toBe("failed");
    expect(nextJobState({ attempts: 1, max_attempts: 4 }, { ok: false, permanent: true, error: "x" }, now).status).toBe("failed");
    expect(nextJobState({ attempts: 1, max_attempts: 4 }, { ok: true }, now).status).toBe("sent");
  });
  it("processJob logs provider failures and schedules a retry", async () => {
    const send = { email: vi.fn().mockRejectedValue(new Error("timeout")) };
    const out = await processJob({ ...job, payload: { language: "bn", prayer_label: "ফজর" }, template_key: "prayer_reminder" }, {
      send, templates, now: ctx.now, getContext: async () => ctx,
    });
    expect(send.email).toHaveBeenCalledOnce();
    expect(out.update.status).toBe("retry");
    expect(out.logs[0]).toMatchObject({ status: "failed", error: "timeout" });
  });
  it("processJob never calls a provider for a skipped job", async () => {
    const send = { email: vi.fn() };
    const out = await processJob(job, { send, now: new Date("2026-12-03T05:00:00Z"), getContext: async () => ctx });
    expect(send.email).not.toHaveBeenCalled();
    expect(out.update.status).toBe("skipped");
  });
});

describe("renderJob", () => {
  it("renders bilingual templates with local time and escapes email HTML", () => {
    const job = { template_key: "prayer_reminder", payload: { language: "en", prayer_label: "Fajr", prayer_time: "2026-12-02T23:05:00Z", timezone: "Asia/Dhaka", minutes: 15, location: "<Dhaka>" } };
    const msg = renderJob(job, { templates, emailTemplates: [{ template_key: "prayer_reminder", language: "en", subject: "{{prayer}}", html_body: "<p>{{location}}</p>", text_body: "{{location}}" }] });
    expect(msg.title).toBe("Fajr in 15 minutes");
    expect(msg.body).toContain("5:05");
    expect(msg.html).toBe("<p>&lt;Dhaka&gt;</p>");
    const bn = renderJob({ ...job, payload: { ...job.payload, language: "bn", prayer_label: "ফজর" } }, { templates });
    expect(bn.title).toBe("ফজর নামাজের সময় হয়ে আসছে");
    expect(bn.body).toContain("১৫");
  });
});

describe("messenger rings (chat_message)", () => {
  const job = { id: "j1", user_id: "u2", channel: "push", kind: "chat_message", scheduled_at: new Date().toISOString(), idempotency_key: "u2:push:chat:m1",
    payload: { conversation_id: "c1", message_id: "m1", sender_name: "Chat A", preview: "আসসালামু আলাইকুম", sent_at: "2026-12-01T10:00:00Z", count: 3 } };
  it("skips a chat that was read, muted or left", () => {
    expect(chatSkipReason(job, null)).toBeTruthy();
    expect(chatSkipReason(job, { muted: true })).toBeTruthy();
    expect(chatSkipReason(job, { muted: false, last_read_at: "2026-12-01T10:00:01Z" })).toBeTruthy();
    expect(chatSkipReason(job, { muted: false, last_read_at: "2026-12-01T09:00:00Z" })).toBeNull();
    const prefs = { push_enabled: true, push_consent_at: "2026-01-01" };
    expect(skipReason(job, { prefs, chatReason: "মেসেজ পড়া হয়েছে" })).toBe("মেসেজ পড়া হয়েছে");
    expect(skipReason(job, { prefs })).toBeNull();
  });
  it("renders sender, count and the conversation link; stays out of the bell inbox", () => {
    const msg = renderChatMessage(job.payload);
    expect(msg.title).toBe("Chat A (৩টি নতুন মেসেজ)");
    expect(msg.body).toBe("আসসালামু আলাইকুম");
    expect(msg.link).toBe("/messages/c1");
    expect(renderChatMessage({ ...job.payload, language: "en", count: 1 }).title).toBe("Chat A");
    expect(inboxKey(job)).toBeNull();
  });
});
