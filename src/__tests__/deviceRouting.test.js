import { describe, expect, it } from "vitest";
import { APPS, isChatJob, isDeadFcmToken, nativeTargets, webTargets } from "../../supabase/functions/_shared/deviceRouting.js";

const hw = { id: "h", user_id: "u", fcm_token: "t-hw", app: APPS.HW };
const legacy = { id: "l", user_id: "u", fcm_token: "t-legacy" }; // rows from before the "app" column
const msg = { id: "m", user_id: "u", fcm_token: "t-msg", app: APPS.MESSAGE };
const other = { id: "o", user_id: "x", fcm_token: "t-other", app: APPS.MESSAGE };
const noToken = { id: "n", user_id: "u", fcm_token: null, app: APPS.MESSAGE };

describe("native app routing", () => {
  it("classifies chat jobs", () => {
    expect(isChatJob({ kind: "chat_message" })).toBe(true);
    expect(isChatJob({ kind: "chat_call" })).toBe(true);
    expect(isChatJob({ kind: "rule_push" }, "messages")).toBe(true);
    expect(isChatJob({ kind: "jamaat_reminder" }, "prayer")).toBe(false);
  });

  it("sends chats and calls to AL AHSAN MESSAGE when linked, else to HAFIZUL WAQT", () => {
    expect(nativeTargets([hw, msg, other, noToken], "u", true).map((d) => d.id)).toEqual(["m"]);
    expect(nativeTargets([hw, legacy, other], "u", true).map((d) => d.id)).toEqual(["h", "l"]);
  });

  it("keeps prayer/routine on HAFIZUL WAQT, falling back to the Messenger app", () => {
    expect(nativeTargets([hw, msg], "u", false).map((d) => d.id)).toEqual(["h"]);
    expect(nativeTargets([legacy, msg], "u", false).map((d) => d.id)).toEqual(["l"]);
    expect(nativeTargets([msg, noToken], "u", false).map((d) => d.id)).toEqual(["m"]);
    expect(nativeTargets([other], "u", false)).toEqual([]);
  });

  it("skips only Android Web Push when the Messenger app got the chat natively", () => {
    const subs = [{ id: 1, user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome" }, { id: 2, user_agent: "Mozilla/5.0 (Windows NT 10.0)" }, { id: 3, user_agent: null }];
    expect(webTargets(subs, [msg], true).map((s) => s.id)).toEqual([2, 3]);
    expect(webTargets(subs, [hw], true)).toHaveLength(3);
    expect(webTargets(subs, [msg], false)).toHaveLength(3);
    expect(webTargets(subs, [], true)).toHaveLength(3);
  });

  it("recognises dead FCM tokens but not payload errors", () => {
    expect(isDeadFcmToken(404, {})).toBe(true);
    expect(isDeadFcmToken(400, { error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } })).toBe(true);
    expect(isDeadFcmToken(400, { error: { details: [{ errorCode: "UNREGISTERED" }] } })).toBe(true);
    expect(isDeadFcmToken(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid value at 'message.data[0].value'" } })).toBe(false);
    expect(isDeadFcmToken(503, "unavailable")).toBe(false);
    expect(isDeadFcmToken(429, { error: { status: "RESOURCE_EXHAUSTED" } })).toBe(false);
  });
});
