import { describe, expect, it } from "vitest";
import {
  BRAIN_TOPICS, NODES, PROPOSABLE_ACTIONS, applyRetryPolicy, deliveryTarget, factsForTopic, factsSummary, guessTopic,
  hostMetrics, makeTrace, parsePromMetrics, pickKnowledge, scrub, traceStatus, brainPrompt,
} from "../../../../supabase/functions/_shared/centralCore.js";
import { ADMIN_TOOLS, ADMIN_TOOL_NAMES, ADMIN_GREETING_BN, ASSISTANT_TOOL_NAMES, adminInstruction, openingTurn, voiceSetup } from "../../../../supabase/functions/_shared/voiceCore.js";
import { EXPECTED, LAYOUT, edgeState } from "../intelligenceMap";

describe("central engine core", () => {
  it("classifies measured requests", () => {
    expect(traceStatus(true, 100)).toBe("ok");
    expect(traceStatus(true, 5000)).toBe("slow");
    expect(traceStatus(false, 10)).toBe("failed");
    const t = makeTrace("central_engine", "gemini_api", "probe", 123.456, false, { error: "boom user@example.com" });
    expect(t).toMatchObject({ status: "failed", duration_ms: 123.5, network_ms: null });
    expect(t.error).not.toContain("example.com");
  });

  it("scrubs emails and token-like strings", () => {
    const s = scrub("mail a.b@c.org key AIzaSyA1234567890abcdefghijklmnopqrstuv end");
    expect(s).not.toMatch(/c\.org|AIzaSy/);
    expect(s).toContain("end");
  });

  it("maps a job to the node it went through", () => {
    expect(deliveryTarget({ kind: "hw_call", channel: "push" }, "fcm")).toBe("voice_call");
    expect(deliveryTarget({ kind: "x", channel: "email" })).toBe("gmail");
    expect(deliveryTarget({ kind: "x", channel: "push" }, "fcm")).toBe("push_service");
    expect(deliveryTarget({ kind: "x", channel: "in_app" }, "inbox")).toBe("messenger");
  });

  it("applies the admin retry policy without touching other outcomes", () => {
    const pol = { retry: { interval_seconds: 60, backoff: 2, max_interval_seconds: 600, max_attempts: 3 } };
    const now = new Date("2026-12-11T00:00:00Z");
    expect(applyRetryPolicy({ attempts: 1 }, { status: "sent" }, pol, now)).toEqual({ status: "sent" });
    const r1 = applyRetryPolicy({ attempts: 1 }, { status: "retry", next_attempt_at: "x" }, pol, now);
    expect(r1.next_attempt_at).toBe("2026-12-11T00:01:00.000Z");
    const r2 = applyRetryPolicy({ attempts: 2 }, { status: "retry" }, pol, now);
    expect(r2.next_attempt_at).toBe("2026-12-11T00:02:00.000Z");
    expect(applyRetryPolicy({ attempts: 3 }, { status: "retry", last_error: "x" }, pol, now).status).toBe("failed");
    // a deferral (Gmail daily limit) keeps its own wait and attempt count
    const def = { status: "retry", attempts: 0, next_attempt_at: "later" };
    expect(applyRetryPolicy({ attempts: 3 }, def, pol, now)).toBe(def);
    // no policy -> unchanged
    const u = { status: "retry", next_attempt_at: "y" };
    expect(applyRetryPolicy({ attempts: 1 }, u, null, now)).toBe(u);
  });

  it("caps the retry wait", () => {
    const pol = { retry: { interval_seconds: 60, backoff: 10, max_interval_seconds: 300, max_attempts: 10 } };
    const r = applyRetryPolicy({ attempts: 4 }, { status: "retry" }, pol, new Date(0));
    expect(new Date(r.next_attempt_at).getTime()).toBe(300000);
  });

  it("picks relevant knowledge and always keeps the rules", () => {
    const docs = [
      { slug: "ai-rules", title: "Rules", body: "never invent", tags: [] },
      { slug: "delivery", title: "Delivery", body: "gmail push", tags: ["gmail"] },
      { slug: "routine-engine", title: "Routine", body: "hw_tick", tags: [] },
    ];
    const k = pickKnowledge(docs, "why is gmail failing", 60);
    expect(k).toContain("Rules");
    expect(k).toContain("Delivery");
    expect(k).not.toContain("Routine");
  });

  it("answers from facts only and says NOT AVAILABLE for missing numbers", () => {
    const facts = { today: { sent: 10, failed: 2 }, gmail_today: { sent: 3, failed: 1, daily_limit: 500, last_error: "quota" }, incidents_open: [], engines: {} };
    const s = factsSummary(facts, "overview", "en");
    expect(s).toContain("Today sent 10, failed 2, pending NOT AVAILABLE");
    expect(s).toContain("Prayer scheduler: NOT AVAILABLE");
    expect(factsSummary(facts, "gmail", "en")).toContain("quota");
    expect(factsSummary({}, "failures", "bn")).toContain("ব্যর্থ হয়নি");
  });

  it("guesses topics in Bengali and English", () => {
    expect(guessTopic("Gmail কেন যাচ্ছে না?")).toBe("gmail");
    expect(guessTopic("আজ কতজনের রিমাইন্ডার pending")).toBe("pending_reminders");
    expect(guessTopic("which link is slow")).toBe("slow_links");
    expect(guessTopic("এখন কোন ইঞ্জিন চালু")).toBe("engines");
    expect(guessTopic("hello")).toBe("overview");
    for (const t of BRAIN_TOPICS) expect(typeof factsForTopic({ policy: {} }, t)).toBe("object");
  });

  it("builds a grounded prompt", () => {
    const p = brainPrompt({ question: "status?", facts: { a: 1 }, knowledge: "K", lang: "bn" });
    expect(p).toMatch(/ONLY the FACTS/);
    expect(p).toContain("NOT AVAILABLE");
    expect(p).toContain('{"a":1}');
  });

  it("reads host metrics from Prometheus text; one sample has no CPU", () => {
    const a = parsePromMetrics([
      '# HELP x', 'node_cpu_seconds_total{cpu="0",mode="idle"} 100', 'node_cpu_seconds_total{cpu="0",mode="user"} 50',
      "node_memory_MemTotal_bytes 1000", "node_memory_MemAvailable_bytes 250",
      'node_filesystem_size_bytes{mountpoint="/data"} 200', 'node_filesystem_avail_bytes{mountpoint="/data"} 50',
    ].join("\n"));
    expect(hostMetrics(null, a)).toEqual({ cpu_pct: null, memory_pct: 75, disk_pct: 75 });
    const b = { ...a, cpu: { idle: 110, user: 80 } };
    expect(hostMetrics(a, b).cpu_pct).toBe(75);
    expect(hostMetrics(null, parsePromMetrics(""))).toEqual({ cpu_pct: null, memory_pct: null, disk_pct: null });
  });

  it("only proposes known actions", () => {
    expect(PROPOSABLE_ACTIONS).toContain("requeue_dead_letters");
    expect(PROPOSABLE_ACTIONS).not.toContain("delete_user");
  });
});

describe("admin voice mode", () => {
  it("adds the brain tools only to admin calls and keeps every user tool", () => {
    const user = voiceSetup({ kind: "assistant", language: "bn" }, { model: "m", voice: "v" });
    const admin = voiceSetup({ kind: "assistant", language: "bn", admin: true, admin_brief: "Today sent 5" }, { model: "m", voice: "v" });
    const names = (s) => s.tools[0].functionDeclarations.map((d) => d.name);
    for (const n of ADMIN_TOOL_NAMES) expect(names(user)).not.toContain(n);
    for (const n of [...ASSISTANT_TOOL_NAMES, ...ADMIN_TOOL_NAMES]) expect(names(admin)).toContain(n);
    const text = admin.systemInstruction.parts[0].text;
    expect(text).toContain("ADMIN MODE");
    expect(text).toContain("Today sent 5");
    expect(text).toContain(ADMIN_GREETING_BN);
    // reminder calls are unchanged
    expect(names(voiceSetup({ kind: "task", language: "bn" }, { model: "m", voice: "v" }))).toEqual(["finish_call"]);
  });

  it("greets the admin and never claims an action is done", () => {
    expect(openingTurn({ kind: "assistant", admin: true, language: "bn" })).toContain(ADMIN_GREETING_BN);
    expect(adminInstruction({ language: "en" })).toMatch(/never say it is done/);
    const propose = ADMIN_TOOLS.find((t) => t.name === "propose_admin_action");
    expect(propose.parameters.properties.action.enum).toEqual(PROPOSABLE_ACTIONS);
  });
});

describe("live network map", () => {
  it("places every node and expected link", () => {
    for (const n of NODES) expect(LAYOUT[n]).toBeTruthy();
    for (const k of EXPECTED) { const [a, b] = k.split(">"); expect(LAYOUT[a] && LAYOUT[b]).toBeTruthy(); }
  });
  it("colours links from real counters only", () => {
    expect(edgeState({ calls: 0 })).toBe("none");
    expect(edgeState(undefined)).toBe("none");
    expect(edgeState({ calls: 5, ok: 5, slow: 0, failed: 0, last_status: "ok" })).toBe("ok");
    expect(edgeState({ calls: 5, ok: 4, slow: 1, failed: 0, last_status: "ok" })).toBe("slow");
    expect(edgeState({ calls: 2, ok: 0, slow: 0, failed: 2, last_status: "failed" })).toBe("failed");
  });
});
