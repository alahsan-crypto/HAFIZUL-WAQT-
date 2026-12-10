import { describe, expect, it } from "vitest";
import { grade, incidentPoints, schedulerScore, score, serviceScores, speedPoints } from "../admin/opsHealth";
import { isChatJob, isDeadFcmToken, nativeTargets, webTargets } from "../../../supabase/functions/_shared/deviceRouting.js";

describe("ops health scores", () => {
  it("is not available without enough samples", () => {
    expect(score({ ok: 1, total: 2, latencyMs: 10 })).toBeNull();
    expect(grade(null)).toBe("na");
  });
  it("rewards success, speed and no incidents", () => {
    expect(score({ ok: 10, total: 10, latencyMs: 100, goodMs: 1000, badMs: 10000, service: "push" })).toBe(100);
    expect(score({ ok: 5, total: 10, latencyMs: 10000, goodMs: 1000, badMs: 10000, service: "push" })).toBe(45);
    expect(speedPoints(5500, 1000, 10000)).toBe(10);
  });
  it("critical incidents cost points", () => {
    const inc = [{ service: "push", status: "open", severity: "critical" }];
    expect(incidentPoints(inc, "push")).toBe(0);
    expect(incidentPoints(inc, "calls")).toBe(10);
    expect(score({ ok: 10, total: 10, latencyMs: 100, incidents: inc, service: "push" })).toBe(90);
  });
  it("scales when latency is unknown", () => {
    expect(score({ ok: 10, total: 10, latencyMs: null, service: "messaging" })).toBe(100);
  });
  it("scheduler score follows heartbeats", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    const snap = { scheduler: { heartbeat: { scheduler: { at: "2026-12-20T09:55:00Z" }, dispatcher: { at: "2026-12-20T09:59:50Z" } } }, incidents: [] };
    expect(schedulerScore(snap, now)).toBe(100);
    expect(schedulerScore({ scheduler: { heartbeat: { scheduler: { at: "2026-12-20T09:00:00Z" } } }, incidents: [] }, now)).toBe(10);
    expect(schedulerScore({ scheduler: {} }, now)).toBeNull();
  });
  it("builds rows from a snapshot", () => {
    const rows = serviceScores({ notifications: { sent: 9, failed: 1, p95_dispatch_ms: 2000, push_sent: 5, push_receipts: 5, avg_device_ms: 1000 }, messaging: { messages: 0 }, calls: {}, scheduler: {}, incidents: [] });
    expect(rows.find((r) => r.key === "notifications").score).toBe(93);
    expect(rows.find((r) => r.key === "messaging").score).toBeNull();
  });
});

describe("native device routing", () => {
  const devices = [
    { user_id: "u", fcm_token: "hw", app: "hafizul_waqt" },
    { user_id: "u", fcm_token: "msg", app: "al_ahsan_message" },
    { user_id: "v", fcm_token: "old", app: null },
  ];
  it("chats go to AL AHSAN MESSAGE, prayer/routine to HAFIZUL WAQT", () => {
    expect(nativeTargets(devices, "u", true).map((d) => d.fcm_token)).toEqual(["msg"]);
    expect(nativeTargets(devices, "u", false).map((d) => d.fcm_token)).toEqual(["hw"]);
  });
  it("falls back to the other app and treats old rows as HAFIZUL WAQT", () => {
    expect(nativeTargets(devices, "v", true).map((d) => d.fcm_token)).toEqual(["old"]);
    expect(nativeTargets([devices[1]], "u", false).map((d) => d.fcm_token)).toEqual(["msg"]);
    expect(nativeTargets(devices, "nobody", true)).toEqual([]);
  });
  it("skips Android browsers when the Messenger app rang", () => {
    const subs = [{ user_agent: "Mozilla/5.0 (Linux; Android 14)" }, { user_agent: "Mozilla/5.0 (Windows NT 10.0)" }];
    expect(webTargets(subs, [devices[1]], true)).toHaveLength(1);
    expect(webTargets(subs, [devices[0]], true)).toHaveLength(2);
    expect(webTargets(subs, [devices[1]], false)).toHaveLength(2);
  });
  it("recognises chat jobs and dead tokens", () => {
    expect(isChatJob({ kind: "chat_message" })).toBe(true);
    expect(isChatJob({ kind: "prayer_reminder" }, "prayer")).toBe(false);
    expect(isDeadFcmToken(404, "")).toBe(true);
    expect(isDeadFcmToken(400, '{"error":{"status":"INVALID_ARGUMENT","message":"The registration token is not a valid FCM registration token"}}')).toBe(true);
    expect(isDeadFcmToken(500, "")).toBe(false);
  });
});
