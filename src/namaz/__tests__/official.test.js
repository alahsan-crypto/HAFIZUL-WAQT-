// Official HAFIZUL WAQT account delivery: which Android channel/sound a push uses, the tag the
// Android app reads, the per-category sound switches, the deep link and the answer texts.
import { describe, expect, it } from "vitest";
import {
  OFFICIAL_MEMBER_ID, OFFICIAL_SENDER, answerText, categoryTag, officialLink, pushCategory, soundOn,
} from "../../../supabase/functions/_shared/notifyCore.js";

describe("pushCategory", () => {
  it("routes each engine to its own channel", () => {
    expect(pushCategory({ kind: "prayer_reminder" })).toBe("prayer");
    expect(pushCategory({ kind: "jamaat_reminder" })).toBe("prayer");
    expect(pushCategory({ kind: "rule_reminder", payload: { prayer: "fajr" } })).toBe("prayer");
    expect(pushCategory({ kind: "hw_reminder" })).toBe("routine");
    expect(pushCategory({ kind: "hw_checkin" })).toBe("routine");
    expect(pushCategory({ kind: "announcement" })).toBe("system");
    expect(pushCategory({ kind: "portal_notice", payload: { important: true } })).toBe("alert");
    expect(pushCategory({ kind: "security_alert" })).toBe("alert");
    expect(pushCategory({ kind: "chat_message" })).toBe("messages");
    expect(pushCategory({ kind: "chat_call" })).toBe("calls");
  });
});

describe("categoryTag", () => {
  it("puts the category in front, once", () => {
    expect(categoryTag("prayer", "jamaat:2026-12-15:fajr")).toBe("hw-prayer:jamaat:2026-12-15:fajr");
    expect(categoryTag("routine", "hw-prayer:x")).toBe("hw-routine:x");
    expect(categoryTag("routine", "hw-routine-s:x", false)).toBe("hw-routine:x");
    expect(categoryTag("unknown", "x")).toBe("hw-system:x");
  });
  it("marks silent pushes for the Android silent channel", () => {
    expect(categoryTag("prayer", "t", true)).toBe("hw-prayer-s:t");
  });
  it("keeps tags short", () => {
    expect(categoryTag("system", "a".repeat(500)).length).toBe(200);
  });
});

describe("soundOn", () => {
  it("defaults to on", () => {
    expect(soundOn("prayer", null)).toBe(true);
    expect(soundOn("routine", {})).toBe(true);
  });
  it("uses each category's switch", () => {
    const s = { sound: false, sound_prayer: false, sound_routine: true, sound_system: false, sound_call: false };
    expect(soundOn("prayer", s)).toBe(false);
    expect(soundOn("routine", s)).toBe(true);
    expect(soundOn("messages", s)).toBe(false);
    expect(soundOn("calls", s)).toBe(false);
    expect(soundOn("system", s)).toBe(false);
    expect(soundOn("alert", s)).toBe(false);
  });
});

describe("officialLink", () => {
  const link = { conversation_id: "c1", message_id: "m1" };
  it("opens the message in the official chat", () => {
    expect(officialLink({ url: "/namaz" }, link)).toBe("/messages/c1?m=m1");
  });
  it("keeps the old link when there is no stored message", () => {
    expect(officialLink({ url: "/namaz" }, null)).toBe("/namaz");
    expect(officialLink({}, null)).toBe("/messages");
  });
  it("leaves calls, chats and the adhan pop-up alone", () => {
    expect(officialLink({ url: "/messages/x", module: "chat" }, link)).toBe("/messages/x");
    expect(officialLink({ url: "/call", call_id: "k" }, link)).toBe("/call");
    expect(officialLink({ url: "/namaz?adhan=1", adhan: true }, link)).toBe("/namaz?adhan=1");
  });
});

describe("official account", () => {
  it("has the reserved identity", () => {
    expect(OFFICIAL_MEMBER_ID).toBe("09000000000");
    expect(OFFICIAL_SENDER).toBe("HAFIZUL WAQT");
  });
  it("writes notification answers as chat replies", () => {
    expect(answerText("done")).toBe("✅ সম্পন্ন হয়েছে");
    expect(answerText("not_done")).toBe("❌ এখনো হয়নি");
    expect(answerText("later")).toBe("⏰ পরে করব");
    expect(answerText("done", "en")).toBe("✅ Done");
    expect(answerText("nonsense")).toBe("");
  });
});
