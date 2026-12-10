import { describe, expect, it } from "vitest";
import { DEFAULT_LIVE_MODEL, FALLBACK_LIVE_MODEL, FINISH_TOOL, MAX_CALL_SECONDS, reconnectTurn, voiceInstruction, voiceSetup } from "../../../supabase/functions/_shared/voiceCore.js";
import { categoryTag } from "../../../supabase/functions/_shared/notifyCore.js";
import { MAX_RECONNECTS, PLAY_LEAD_SECONDS, finishIntent, setupMessage } from "../liveCall";
import { needsSetup } from "../AppSetupPrompt";

const task = { title: "পদার্থবিজ্ঞান পড়া", clock: "৭:০০ (AM)", language: "bn" };

describe("call length and reconnect", () => {
  it("lasts up to 15 minutes (not 1 or 5)", () => {
    expect(MAX_CALL_SECONDS).toBe(900);
  });
  it("setup keeps long calls alive: session resumption + context compression", () => {
    const s = voiceSetup(task);
    expect(s.sessionResumption).toEqual({});
    expect(s.contextWindowCompression).toEqual({ slidingWindow: {} });
    expect(s.model).toBe(DEFAULT_LIVE_MODEL);
    expect(voiceSetup(task, { model: FALLBACK_LIVE_MODEL }).model).toBe(FALLBACK_LIVE_MODEL);
  });
  it("resuming sends the handle, a fresh session does not", () => {
    const s = voiceSetup(task);
    expect(setupMessage(s, null).setup.sessionResumption).toEqual({});
    expect(setupMessage(s, "h1").setup.sessionResumption).toEqual({ handle: "h1" });
    expect(s.sessionResumption).toEqual({}); // not mutated
    expect(MAX_RECONNECTS).toBeGreaterThanOrEqual(3);
  });
  it("after a fresh reconnect the AI does not greet again", () => {
    expect(reconnectTurn(task)).toMatch(/আবার সালাম দেবেন না/);
    expect(reconnectTurn({ language: "en" })).toMatch(/Do NOT greet again/);
  });
});

describe("the user decides when the call ends", () => {
  it("saving the outcome does not hang up", () => {
    expect(finishIntent({ ready: true, summary: "ok" }).hangup).toBe(false);
    expect(finishIntent({ summary: "bye", end_call: true }).hangup).toBe(true);
    expect(finishIntent(null).hangup).toBe(false);
  });
  it("the tool and the instructions say so", () => {
    expect(FINISH_TOOL.parameters.properties.end_call.type).toBe("BOOLEAN");
    expect(FINISH_TOOL.description).toMatch(/does NOT hang up/);
    const s = voiceInstruction(task);
    expect(s).toMatch(/THE USER DECIDES WHEN THE CALL ENDS/);
    expect(s).not.toMatch(/stays silent twice/);
  });
});

describe("listening and natural Bengali", () => {
  it("barge-in on, and the user is not cut off mid-sentence", () => {
    const r = voiceSetup(task).realtimeInputConfig;
    expect(r.activityHandling).toBe("START_OF_ACTIVITY_INTERRUPTS");
    expect(r.automaticActivityDetection.silenceDurationMs).toBeGreaterThanOrEqual(500);
  });
  it("speaks everyday spoken Bengali, not bookish", () => {
    const s = voiceInstruction(task);
    expect(s).toMatch(/প্রমিত চলিত বাংলা/);
    expect(s).toMatch(/stop immediately and listen/);
  });
  it("AI audio starts with a jitter buffer", () => {
    expect(PLAY_LEAD_SECONDS).toBeGreaterThan(0.05);
  });
});

describe("notifications", () => {
  it("AI call web push rings on the Android call channel", () => {
    expect(categoryTag("calls", "aicall:abc")).toBe("hw-calls:aicall:abc");
    expect(categoryTag("calls", "aicall:abc", true)).toBe("hw-calls-s:aicall:abc");
  });
  it("setup card shows only what is missing", () => {
    expect(needsSetup({ pushReady: false, pushSupported: true, app: false, linked: null })).toEqual({ push: true, link: false });
    expect(needsSetup({ pushReady: true, pushSupported: true, app: true, linked: false })).toEqual({ push: false, link: true });
    expect(needsSetup({ pushReady: true, pushSupported: true, app: true, linked: true })).toEqual({ push: false, link: false });
  });
});
