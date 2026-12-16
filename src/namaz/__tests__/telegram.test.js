import { describe, expect, it, vi } from "vitest";
import * as adhan from "adhan";
import {
  DEFAULT_TG_SETTINGS, classifyTelegramError, contentMessage, createRateLimiter, currentAndNext, dayTimes, districtLocation, esc, fillTemplate,
  isLinkToken, locationKeyOf, parseCommand, pickDailyContent, planTelegramAnnouncement, planTelegramJobsForUser, prayerMessage, prefPatch,
  settingsKeyboard, telegramSkipReason,
} from "../../../supabase/functions/_shared/telegramCore.js";
import { handleUpdate } from "../../../supabase/functions/_shared/telegramBot.js";
import { BD_DISTRICTS as EDGE_DISTRICTS, BD_DIVISIONS as EDGE_DIVISIONS } from "../../../supabase/functions/_shared/bdDistricts.js";
import { BD_DISTRICTS, BD_DIVISIONS } from "../data/bangladesh";
import { skipReason } from "../../../supabase/functions/_shared/notifyCore.js";
import { deliveryTarget } from "../../../supabase/functions/_shared/centralCore.js";

const dhaka = districtLocation("Dhaka");
const prefs = { enabled: true, fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true, daily_timetable: false, daily_content: false, announcements: true, language: "bn" };

describe("Telegram: shared data", () => {
  it("edge district list is identical to the website's", () => {
    expect(EDGE_DISTRICTS).toEqual(BD_DISTRICTS);
    expect(EDGE_DIVISIONS).toEqual(BD_DIVISIONS);
  });
  it("district → location row with the website's location key", () => {
    expect(dhaka).toMatchObject({ district: "Dhaka", country_code: "BD", timezone: "Asia/Dhaka" });
    expect(locationKeyOf(dhaka)).toBe("BD-dhaka");
    expect(districtLocation("Nowhere")).toBeNull();
  });
});

describe("Telegram: planning rows for the existing queue", () => {
  const now = new Date("2026-12-16T00:00:00Z"); // 06:00 Dhaka
  const plan = (over = {}) => planTelegramJobsForUser(adhan, { userId: "u1", prefs, settings: {}, location: dhaka, now, lookaheadHours: 24, ...over });

  it("plans the five prayers at the computed waqt times, once each", () => {
    const rows = plan().filter((r) => r.kind === "tg_prayer" && r.payload.date === "2026-12-16");
    const times = dayTimes(adhan, { location: dhaka, date: "2026-12-16" });
    expect(rows.map((r) => r.payload.prayer).sort()).toEqual(["asr", "dhuhr", "isha", "maghrib"]); // Fajr already passed at 06:00
    for (const r of rows) {
      expect(r.channel).toBe("telegram");
      expect(r.scheduled_at).toBe(times[r.payload.prayer].toISOString());
      expect(r.idempotency_key).toBe(`u1:telegram:2026-12-16:${r.payload.prayer}:BD-dhaka`);
    }
    const keys = plan().map((r) => r.idempotency_key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(plan().map((r) => r.idempotency_key)).toEqual(keys); // stable: re-planning never duplicates
  });
  it("respects the user's and the admin's switches", () => {
    expect(plan({ prefs: { ...prefs, asr: false } }).some((r) => r.payload.prayer === "asr")).toBe(false);
    expect(plan({ settings: { prayers: { isha: false } } }).some((r) => r.payload.prayer === "isha")).toBe(false);
    expect(plan({ prefs: { ...prefs, enabled: false } })).toEqual([]);
    expect(plan({ settings: { enabled: false } })).toEqual([]);
    expect(plan({ location: null })).toEqual([]);
  });
  it("daily timetable and content only when switched on, at the admin's Dhaka time", () => {
    const rows = plan({ prefs: { ...prefs, daily_timetable: true, daily_content: true } });
    const tt = rows.find((r) => r.kind === "tg_timetable" && r.payload.date === "2026-12-17");
    expect(tt.scheduled_at).toBe("2026-12-16T22:00:00.000Z"); // 04:00 Dhaka
    expect(rows.find((r) => r.kind === "tg_daily" && r.payload.date === "2026-12-16").scheduled_at).toBe("2026-12-16T01:00:00.000Z");
    expect(plan().some((r) => r.kind !== "tg_prayer")).toBe(false);
  });
  it("announcements honour the admin's channel list and the user's switch", () => {
    const a = { id: "a1", title_bn: "ঘোষণা", body_bn: "বিস্তারিত", channels: ["telegram", "push"] };
    const rec = [{ user_id: "u1", prefs }, { user_id: "u2", prefs: { ...prefs, announcements: false } }];
    expect(planTelegramAnnouncement(a, rec).map((r) => r.user_id)).toEqual(["u1"]);
    expect(planTelegramAnnouncement({ ...a, channels: ["push"] }, rec)).toEqual([]);
  });
});

describe("Telegram: send-time checks and errors", () => {
  const account = { is_active: true, blocked_at: null };
  const job = { channel: "telegram", kind: "tg_prayer", payload: { prayer: "asr" } };
  it("skip reasons", () => {
    expect(telegramSkipReason(job, { account, prefs, settings: {} })).toBeNull();
    expect(telegramSkipReason(job, { account: null, prefs, settings: {} })).toMatch(/সংযুক্ত নেই/);
    expect(telegramSkipReason(job, { account: { ...account, blocked_at: "x" }, prefs, settings: {} })).toMatch(/ব্লক/);
    expect(telegramSkipReason(job, { account, prefs: { ...prefs, asr: false }, settings: {} })).toBeTruthy();
    expect(telegramSkipReason(job, { account, prefs, settings: { enabled: false } })).toBeTruthy();
    expect(telegramSkipReason({ ...job, kind: "tg_test" }, { account, prefs: null, settings: { enabled: false } })).toBeNull();
  });
  it("the shared skipReason uses the Telegram gate for Telegram jobs", () => {
    const base = { prefs: { is_paused: false }, global: {}, profile: { is_active: true } };
    expect(skipReason(job, { ...base, telegramReason: "blocked" })).toBe("blocked");
  });
  it("classifies Bot API failures", () => {
    expect(classifyTelegramError(429, { error_code: 429, parameters: { retry_after: 7 } })).toMatchObject({ retryAfter: 7 });
    expect(classifyTelegramError(403, { error_code: 403, description: "Forbidden: bot was blocked by the user" })).toMatchObject({ permanent: true, blocked: true });
    expect(classifyTelegramError(400, { error_code: 400, description: "Bad Request: chat not found" })).toMatchObject({ blocked: true });
    expect(classifyTelegramError(400, { error_code: 400, description: "can't parse entities" })).toMatchObject({ permanent: true });
    expect(classifyTelegramError(502, {})).toMatchObject({ permanent: false });
    expect(classifyTelegramError(0, null)).toMatchObject({ permanent: false });
  });
  it("rate limiter spaces messages", async () => {
    let t = 0; const waits = [];
    const lim = createRateLimiter(25, () => t, async (ms) => { waits.push(ms); });
    await lim(); await lim(); await lim();
    expect(waits).toEqual([40, 80]);
  });
  it("traces Telegram deliveries as Telegram, not Messenger", () => {
    expect(deliveryTarget({ channel: "telegram", kind: "tg_prayer" })).toBe("telegram");
  });
});

describe("Telegram: messages", () => {
  it("escapes HTML in templates and values", () => {
    expect(esc("<b>&")).toBe("&lt;b&gt;&amp;");
    expect(fillTemplate("<{prayer}>", { prayer: "<x>" })).toBe("&lt;&lt;x&gt;&gt;");
  });
  it("prayer message uses the admin template", () => {
    const at = new Date("2026-12-16T09:45:00Z");
    const m = prayerMessage({ prayer: "asr", at, tz: "Asia/Dhaka", lang: "en", location: dhaka, date: "2026-12-16", templates: { prayer_en: "{prayer} at {time} in {location}" } });
    expect(m).toBe("Asr at 3:45 pm in Dhaka, Bangladesh");
    expect(prayerMessage({ prayer: "fajr", at, tz: "Asia/Dhaka", lang: "bn", location: dhaka, date: "2026-12-16" })).toContain("ফজর");
    expect(DEFAULT_TG_SETTINGS.templates.prayer_bn).toContain("{time}");
  });
  it("current and next prayer", () => {
    const times = dayTimes(adhan, { location: dhaka, date: "2026-12-16" });
    const tomorrow = dayTimes(adhan, { location: dhaka, date: "2026-12-17" });
    expect(currentAndNext(times, tomorrow, new Date(times.isha.getTime() + 60000))).toMatchObject({ current: "isha", next: { prayer: "fajr", tomorrow: true } });
    expect(currentAndNext(times, tomorrow, new Date(times.sunrise.getTime() + 60000)).current).toBeNull();
  });
  it("daily content rotates and is the same for everyone that day", () => {
    const items = [{ id: 1, kind: "dua", arabic: "x", text_bn: "a", reference: "r", sort_order: 1 }, { id: 2, kind: "quran", arabic: "y", text_bn: "b", reference: "s", sort_order: 2 }];
    expect(pickDailyContent(items, "2026-12-16")).toBe(pickDailyContent(items, "2026-12-16"));
    expect(pickDailyContent(items, "2026-12-16")).not.toBe(pickDailyContent(items, "2026-12-17"));
    expect(contentMessage(items[0], "bn")).toContain("দোয়া");
    expect(pickDailyContent([], "2026-12-16")).toBeNull();
  });
});

describe("Telegram: commands", () => {
  it("parses commands, bot mentions and keyboard buttons", () => {
    expect(parseCommand("/today")).toEqual({ cmd: "today", arg: "" });
    expect(parseCommand("/start abc", "Bot")).toEqual({ cmd: "start", arg: "abc" });
    expect(parseCommand("/today@OtherBot", "AlAhsanNamazBot")).toBeNull();
    expect(parseCommand("/nope")).toEqual({ cmd: "unknown", arg: "" });
    expect(parseCommand("🕌 আজকের নামাজ")).toEqual({ cmd: "namaz", arg: "" });
    expect(parseCommand("hello")).toBeNull();
  });
  it("only 64-hex link tokens", () => {
    expect(isLinkToken("a".repeat(64))).toBe(true);
    expect(isLinkToken("a".repeat(63))).toBe(false);
    expect(isLinkToken("Z".repeat(64))).toBe(false);
  });
  it("preference buttons → patches; keyboard stays within Telegram's 64-byte callback limit", () => {
    expect(prefPatch("p:asr", prefs)).toEqual({ asr: false });
    expect(prefPatch("p:asr", { asr: false })).toEqual({ asr: true });
    expect(prefPatch("t:tt", prefs)).toEqual({ daily_timetable: true });
    expect(prefPatch("p:all0", prefs)).toEqual({ enabled: false });
    expect(prefPatch("l:en", prefs)).toEqual({ language: "en" });
    expect(prefPatch("zz", prefs)).toBeNull();
    for (const row of settingsKeyboard(prefs, "bn").inline_keyboard) for (const b of row) expect(new TextEncoder().encode(b.callback_data).length).toBeLessThanOrEqual(64);
  });
});

function fakeDeps({ account = null, consume = { ok: true } } = {}) {
  const sent = [];
  const seen = new Set();
  const state = { account, prefs: account ? { ...prefs } : null, location: null };
  const deps = {
    sent, state,
    api: vi.fn(async (method, params) => { sent.push({ method, ...params }); return { message_id: sent.length }; }),
    hash: async (t) => `h:${t}`,
    times: (location, date) => dayTimes(adhan, { location, date }),
    settings: {}, siteUrl: "https://example.org", botUsername: "AlAhsanNamazBot", defaultLocation: dhaka,
    now: () => new Date("2026-12-16T06:00:00Z"),
    store: {
      registerUpdate: vi.fn(async (id) => { const fresh = !seen.has(id); seen.add(id); return { fresh, rate_limited: false }; }),
      finishUpdate: vi.fn(async () => {}),
      consumeLink: vi.fn(async () => { if (consume.ok) { state.account = { user_id: "u1" }; state.prefs = { ...prefs }; } return consume; }),
      accountByTg: vi.fn(async () => (state.account ? { account: state.account, prefs: state.prefs, location: state.location } : null)),
      updatePrefs: vi.fn(async (_u, patch) => { state.prefs = { ...state.prefs, ...patch }; return state.prefs; }),
      setLocation: vi.fn(async (_u, loc) => { state.location = loc; }),
      setBlocked: vi.fn(async () => {}),
    },
  };
  return deps;
}
const msg = (id, text, from = { id: 42, first_name: "A" }) => ({ update_id: id, message: { message_id: id, text, from, chat: { id: 42, type: "private" } } });

describe("Telegram: webhook conversation", () => {
  it("/start with a valid one-time token links the account (token sent hashed)", async () => {
    const d = fakeDeps();
    const tok = "b".repeat(64);
    const r = await handleUpdate(msg(1, `/start ${tok}`), d);
    expect(r.status).toBe("handled");
    expect(d.store.consumeLink).toHaveBeenCalledWith(`h:${tok}`, 42, 42, null, "A", "bn");
    expect(d.sent[0].text).toContain("যুক্ত হয়েছে");
  });
  it("expired / used tokens are explained, never linked", async () => {
    const d = fakeDeps({ consume: { ok: false, error: "used" } });
    await handleUpdate(msg(1, `/start ${"c".repeat(64)}`), d);
    expect(d.sent[0].text).toContain("আগেই ব্যবহার");
    expect(d.state.account).toBeNull();
  });
  it("duplicate updates are processed once", async () => {
    const d = fakeDeps();
    await handleUpdate(msg(5, "/help"), d);
    expect((await handleUpdate(msg(5, "/help"), d)).status).toBe("duplicate");
    expect(d.sent).toHaveLength(1);
  });
  it("/namaz works without an account (default area, with a note)", async () => {
    const d = fakeDeps();
    await handleUpdate(msg(2, "/namaz"), d);
    expect(d.sent[0].text).toContain("আজকের নামাজের সময়");
    expect(d.sent[0].text).toContain("ডিফল্ট");
  });
  it("/stop turns notifications off for a linked user", async () => {
    const d = fakeDeps({ account: { user_id: "u1" } });
    await handleUpdate(msg(3, "/stop"), d);
    expect(d.store.updatePrefs).toHaveBeenCalledWith("u1", { enabled: false });
  });
  it("settings button toggles a prayer and edits the message", async () => {
    const d = fakeDeps({ account: { user_id: "u1" } });
    await handleUpdate({ update_id: 9, callback_query: { id: "cb", data: "p:fajr", from: { id: 42 }, message: { message_id: 7, text: "⚙️", chat: { id: 42, type: "private" } } } }, d);
    expect(d.state.prefs.fajr).toBe(false);
    expect(d.sent.map((s) => s.method)).toEqual(["answerCallbackQuery", "editMessageText"]);
  });
  it("district picker saves the district", async () => {
    const d = fakeDeps({ account: { user_id: "u1" } });
    const i = BD_DISTRICTS.findIndex((x) => x.name === "Sylhet");
    await handleUpdate({ update_id: 10, callback_query: { id: "cb", data: `ds:${i}`, from: { id: 42 }, message: { message_id: 7, chat: { id: 42, type: "private" } } } }, d);
    expect(d.state.location.district).toBe("Sylhet");
  });
  it("group chats are ignored; blocking is recorded", async () => {
    const d = fakeDeps();
    const r = await handleUpdate({ update_id: 11, message: { text: "/namaz", from: { id: 1 }, chat: { id: -5, type: "group" } } }, d);
    expect(r.status).toBe("ignored");
    await handleUpdate({ update_id: 12, my_chat_member: { from: { id: 42 }, chat: { id: 42, type: "private" }, new_chat_member: { status: "kicked" } } }, d);
    expect(d.store.setBlocked).toHaveBeenCalledWith(42, true);
  });
  it("a failing Telegram API call is recorded as an error, not thrown", async () => {
    const d = fakeDeps();
    d.api = async () => { throw new Error("boom"); };
    const r = await handleUpdate(msg(13, "/help"), d);
    expect(r.status).toBe("error");
    expect(d.store.finishUpdate).toHaveBeenCalledWith(13, "error", "boom", expect.any(Number));
  });
});
