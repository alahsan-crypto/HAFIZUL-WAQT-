// Central Intelligence Engine — server side (Edge Functions only; uses the service role).
// Shared by the central-engine function (admin text questions, the 1-minute tick) and the
// voice-call function (Gemini Live admin tools). Every exchange is logged in ce_bridge_messages
// with source, destination, status and latency; no key, token or personal data is passed.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { brainPrompt, factsForTopic, factsSummary, guessTopic, makeTrace, pickKnowledge, PROPOSABLE_ACTIONS, scrub, BRAIN_TOPICS } from "./centralCore.js";

// gemini-2.5-flash was retired for this key (live 404, 11 Dec 2026); Google's error named this one.
export const DEFAULT_BRAIN_MODEL = "gemini-3.5-flash-lite";
let modelOverride: string | null = null;
export const brainModel = () => modelOverride || Deno.env.get("GEMINI_BRAIN_MODEL") || DEFAULT_BRAIN_MODEL;

/** When Google answers 404 "model no longer available ... use models/X", returns X. */
export function suggestedModel(status: number, body: string): string | null {
  if (status !== 404) return null;
  const m = /use\s+(?:models\/)?(gemini-[a-z0-9.\-]+)/i.exec(body || "");
  return m ? m[1].replace(/[.\-]+$/, "") : null;
}

export async function recordTraces(db: SupabaseClient, rows: any[]) {
  if (!rows.length) return;
  try {
    const { error } = await db.rpc("ce_record_traces", { _rows: rows });
    if (error) console.warn("ce_record_traces", error.message);
  } catch (e) { console.warn("ce_record_traces", String((e as Error)?.message || e)); }
}

export async function bridgeLog(db: SupabaseClient, m: {
  source: string; destination: string; kind: string; topic?: string | null; payload?: Record<string, unknown>;
  status?: string; latency?: number | null; error?: string | null; correlation?: string | null; actor?: string | null; call?: string | null;
}) {
  try {
    const { error } = await db.rpc("ce_bridge_log", {
      _source: m.source, _destination: m.destination, _kind: m.kind, _topic: m.topic ?? null, _payload: m.payload ?? {},
      _status: m.status ?? "delivered", _latency_ms: m.latency ?? null, _error: m.error ? scrub(m.error, 400) : null,
      _correlation: m.correlation ?? null, _actor: m.actor ?? null, _call: m.call ?? null,
    });
    if (error) console.warn("ce_bridge_log", error.message);
  } catch (e) { console.warn("ce_bridge_log", String((e as Error)?.message || e)); }
}

/** Live facts from the database, timed. */
export async function getFacts(db: SupabaseClient, traces: any[], source = "central_engine") {
  const t0 = performance.now();
  const { data, error } = await db.rpc("ce_facts");
  traces.push(makeTrace(source, "database", "facts", performance.now() - t0, !error, { error: error?.message, slowMs: 1500 }));
  if (error) throw new Error(`facts unavailable: ${error.message}`);
  return data || {};
}

async function knowledge(db: SupabaseClient, audience: string) {
  const { data } = await db.from("ce_knowledge_docs").select("slug,title,body,tags,audience").eq("is_active", true).in("audience", ["both", audience]);
  return data || [];
}

/** Text call to the reasoning model with the server key. */
export async function geminiText(prompt: string, traces: any[], source = "central_engine") {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) return { ok: false as const, error: "GEMINI_API_KEY is not set" };
  const t0 = performance.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${brainModel()}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 900 } }),
      signal: AbortSignal.timeout(25000),
    });
    const ms = performance.now() - t0;
    if (!r.ok) {
      const raw = await r.text().catch(() => "");
      const next = suggestedModel(r.status, raw);
      if (next && next !== brainModel() && !modelOverride) {
        traces.push(makeTrace(source, "gemini_api", "generate", ms, false, { error: `HTTP 404 model retired: ${brainModel()} -> ${next}`, slowMs: 8000 }));
        modelOverride = next;           // one retry with the model Google named, for this instance
        return geminiText(prompt, traces, source);
      }
      const detail = raw.slice(0, 200);
      traces.push(makeTrace(source, "gemini_api", "generate", ms, false, { error: `HTTP ${r.status} ${detail}`, slowMs: 8000 }));
      return { ok: false as const, error: `Gemini HTTP ${r.status}` };
    }
    const j = await r.json();
    const text = (j?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
    traces.push(makeTrace(source, "gemini_api", "generate", ms, Boolean(text), { error: text ? null : "empty answer", slowMs: 8000,
      details: { model: brainModel(), tokens: j?.usageMetadata?.totalTokenCount ?? null } }));
    return text ? { ok: true as const, text, ms } : { ok: false as const, error: "empty answer" };
  } catch (e) {
    traces.push(makeTrace(source, "gemini_api", "generate", performance.now() - t0, false, { error: String((e as Error)?.message || e), slowMs: 8000 }));
    return { ok: false as const, error: String((e as Error)?.message || e) };
  }
}

/** Admin question in text: facts + knowledge -> reasoning model (or the rule-based answer). */
export async function askBrain(db: SupabaseClient, { question, topic, actor, lang = "bn" }: { question: string; topic?: string; actor: string; lang?: string }) {
  const traces: any[] = [];
  const corr = crypto.randomUUID();
  const t0 = performance.now();
  const q = String(question || "").slice(0, 1000);
  const tp = topic && BRAIN_TOPICS.includes(topic) ? topic : guessTopic(q);
  await bridgeLog(db, { source: "admin", destination: "central_engine", kind: "query", topic: tp, payload: { question: scrub(q, 500) }, correlation: corr, actor });
  let answer = ""; let via = "rules"; let err: string | null = null;
  try {
    const facts = await getFacts(db, traces);
    const docs = await knowledge(db, "central_engine");
    const g = await geminiText(brainPrompt({ question: q, facts: factsForTopic(facts, tp === "overview" ? "overview" : tp), knowledge: pickKnowledge(docs, q), lang }), traces);
    if (g.ok) { answer = g.text; via = "gemini"; }
    else { err = g.error; answer = factsSummary(facts, tp, lang); }
    const ms = performance.now() - t0;
    await bridgeLog(db, { source: "central_engine", destination: "admin", kind: "answer", topic: tp, status: "answered", latency: ms,
      payload: { via, chars: answer.length, model: via === "gemini" ? brainModel() : null }, error: err, correlation: corr, actor });
    await db.from("ce_decisions").insert({ source: "central_engine", kind: "answer", subject: scrub(`Q: ${q}`, 200), reasoning: scrub(answer, 4000),
      evidence: { topic: tp, via, fallback_reason: err }, outcome: via, actor_id: actor });
    await recordTraces(db, traces);
    return { ok: true, answer, via, topic: tp, latency_ms: Math.round(ms), fallback_reason: err };
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    await bridgeLog(db, { source: "central_engine", destination: "admin", kind: "answer", topic: tp, status: "failed", latency: performance.now() - t0, error: msg, correlation: corr, actor });
    await recordTraces(db, traces);
    return { ok: false, error: msg };
  }
}

/** A short brief for the start of an admin voice call (no personal data). */
export async function adminBrief(db: SupabaseClient, lang = "bn") {
  const traces: any[] = [];
  try {
    const facts = await getFacts(db, traces, "gemini_live");
    await recordTraces(db, traces);
    return factsSummary(facts, "overview", lang);
  } catch { await recordTraces(db, traces); return ""; }
}

/** Gemini Live admin tools (the caller has already been verified as an admin by the server). */
export async function runAdminTool(db: SupabaseClient, { name, args, actor, callId, lang = "bn" }: { name: string; args: any; actor: string; callId: string; lang?: string }) {
  const traces: any[] = [];
  const corr = crypto.randomUUID();
  const t0 = performance.now();
  await bridgeLog(db, { source: "gemini_live", destination: "central_engine", kind: "tool_call", topic: name,
    payload: { topic: typeof args?.topic === "string" ? args.topic.slice(0, 40) : null, action: typeof args?.action === "string" ? args.action.slice(0, 40) : null,
      text: scrub(String(args?.question || args?.summary || args?.reason || ""), 500) }, correlation: corr, actor, call: callId });
  let result: Record<string, unknown>;
  try {
    if (name === "brain_status") {
      const tp = BRAIN_TOPICS.includes(String(args?.topic)) ? String(args.topic) : guessTopic(String(args?.question || ""));
      const facts = await getFacts(db, traces, "ai_bridge");
      result = { ok: true, topic: tp, summary: factsSummary(facts, tp, lang), facts: factsForTopic(facts, tp) };
    } else if (name === "report_to_brain") {
      const summary = scrub(String(args?.summary || ""), 1000);
      if (!summary) result = { ok: false, error: "empty report" };
      else {
        const severity = ["info", "warning", "critical"].includes(args?.severity) ? args.severity : "info";
        await db.from("ce_decisions").insert({ source: "gemini_live", kind: "report", subject: summary.slice(0, 200), reasoning: summary, evidence: { severity, call_id: callId }, actor_id: actor });
        result = { ok: true, done: true, logged: true };
      }
    } else if (name === "propose_admin_action") {
      const action = String(args?.action || "");
      if (!PROPOSABLE_ACTIONS.includes(action)) result = { ok: false, error: "unknown action" };
      else {
        const params: Record<string, string> = {};
        if (action === "resolve_incident" && args?.rule) params.rule = String(args.rule).slice(0, 120);
        if (action === "requeue_dead_letters" && ["push", "email", "in_app"].includes(args?.channel)) params.channel = args.channel;
        const { data, error } = await db.rpc("ce_action_propose", { _by: "gemini_live", _action: action, _params: params, _reason: scrub(String(args?.reason || ""), 800), _user: actor });
        result = error ? { ok: false, error: "could not save the proposal" } : { ok: true, done: false, proposal_id: data, waiting_for_admin_approval: true };
      }
    } else result = { ok: false, error: "unknown tool" };
  } catch (e) {
    result = { ok: false, error: scrub(String((e as Error)?.message || e), 200) };
  }
  const ms = performance.now() - t0;
  traces.push(makeTrace("gemini_live", "ai_bridge", name, ms, result.ok !== false, { error: result.ok === false ? String(result.error) : null, slowMs: 2000 }));
  await bridgeLog(db, { source: "central_engine", destination: "gemini_live", kind: "tool_result", topic: name, status: result.ok === false ? "failed" : "answered",
    latency: ms, payload: { ok: result.ok !== false, keys: Object.keys(result) }, error: result.ok === false ? String(result.error) : null, correlation: corr, actor, call: callId });
  await recordTraces(db, traces);
  return result;
}
