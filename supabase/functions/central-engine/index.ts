// HAFIZUL WAQT Central Intelligence Engine.
//   action "tick"  (pg_cron every minute, x-cron-secret; or an admin "Run now")
//       recovery + detection in the database (ce_engine_tick), measured probes of Gemini, FCM and Gmail
//       (OAuth only, no message is sent), host CPU/memory from the Supabase metrics endpoint when it is
//       reachable, critical incidents passed to the Gemini agent's shared context, traces stored.
//   action "ask"   (admin JWT) a question in text -> live facts + knowledge -> Gemini reasoning model,
//       or a rule-based answer from the same facts when the model is not reachable.
// It is not a scheduler: prayer planning stays in notification-scheduler and the routine engine in hw_tick.
import { adminClient, corsHeaders, isCronAuthorized, json } from "../_shared/server.ts";
import { askBrain, bridgeLog, brainModel, recordTraces } from "../_shared/centralBrain.ts";
import { hostMetrics, makeTrace, parsePromMetrics } from "../_shared/centralCore.js";
import { firebaseConfigured, probeFcm } from "../_shared/firebase.ts";
import { gmailConfigured, probeGmail } from "../_shared/gmail.ts";

type Db = ReturnType<typeof adminClient>;

async function probeGemini() {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) return null;
  const t0 = performance.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${brainModel()}`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10000) });
    await r.body?.cancel().catch(() => {});
    return { ok: r.ok, ms: performance.now() - t0, error: r.ok ? undefined : `HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, ms: performance.now() - t0, error: String((e as Error)?.message || e).slice(0, 200) };
  }
}

/** Host CPU / memory / disk from the project's Prometheus endpoint (service role basic auth). */
async function readHost(db: Db, traces: any[]) {
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!base || !key || key.startsWith("sb_secret_")) return { available: false, reason: "metrics endpoint needs the legacy service_role JWT" };
  const t0 = performance.now();
  try {
    const r = await fetch(`${base}/customer/v1/privileged/metrics`, { headers: { Authorization: `Basic ${btoa(`service_role:${key}`)}` }, signal: AbortSignal.timeout(8000) });
    const ms = performance.now() - t0;
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      traces.push(makeTrace("central_engine", "database", "host_metrics", ms, false, { error: `HTTP ${r.status}`, slowMs: 4000 }));
      return { available: false, reason: `HTTP ${r.status}` };
    }
    const cur = parsePromMetrics(await r.text());
    traces.push(makeTrace("central_engine", "database", "host_metrics", ms, true, { slowMs: 4000 }));
    const { data: prevRow } = await db.from("ce_engine_state").select("value").eq("key", "infra_sample").maybeSingle();
    const m = hostMetrics((prevRow as any)?.value || null, cur);
    await db.rpc("ce_state_set", { _key: "infra_sample", _value: cur });
    if (m.cpu_pct === null && m.memory_pct === null) return { available: false, reason: "no host series in the metrics" };
    await db.rpc("ce_state_set", { _key: "infra_metrics", _value: m });
    return { available: true, ...m };
  } catch (e) {
    traces.push(makeTrace("central_engine", "database", "host_metrics", performance.now() - t0, false, { error: String((e as Error)?.message || e), slowMs: 4000 }));
    return { available: false, reason: "unreachable" };
  }
}

async function tick(db: Db) {
  const traces: any[] = [];
  const started = performance.now();
  const minute = new Date().getUTCMinutes();

  // 1) recovery + detection in the database, timed: network = round trip - database time.
  const t0 = performance.now();
  const { data: r, error } = await db.rpc("ce_engine_tick");
  const rt = performance.now() - t0;
  const dbMs = Number((r as any)?.db_ms) || null;
  traces.push(makeTrace("central_engine", "database", "engine_tick", rt, !error, {
    error: error?.message, processing: dbMs, network: dbMs !== null ? Math.max(0, rt - dbMs) : null, slowMs: 3000,
    details: error ? {} : { stale: (r as any).stale_released, dead: (r as any).dead_letters_added, dups: (r as any).duplicates },
  }));

  // 2) provider probes: Gemini every minute; FCM and Gmail OAuth every 5 minutes (no message is sent).
  const [gem, fcm, gm] = await Promise.all([
    probeGemini(),
    firebaseConfigured() && minute % 5 === 0 ? probeFcm() : Promise.resolve(null),
    gmailConfigured() && minute % 5 === 2 ? probeGmail() : Promise.resolve(null),
  ]);
  if (gem) {
    traces.push(makeTrace("central_engine", "gemini_api", "probe", gem.ms, gem.ok, { error: gem.error, slowMs: 3000 }));
    await db.rpc("ce_agent_seen", { _id: "gemini_live", _ok: gem.ok, _error: gem.error || null, _details: { last_probe_ms: Math.round(gem.ms) }, _model: null });
  }
  if (fcm) traces.push(makeTrace("central_engine", "push_service", "fcm_oauth", fcm.ms, fcm.ok, { error: fcm.error, slowMs: 3000 }));
  if (gm) traces.push(makeTrace("central_engine", "gmail", "gmail_oauth", gm.ms, gm.ok, { error: gm.error, slowMs: 3000 }));

  // 3) host metrics (CPU/memory) when the endpoint is reachable; otherwise NOT AVAILABLE.
  const host = await readHost(db, traces);

  // 4) new critical incidents go to the Gemini agent's shared context (it reads them at the next admin call).
  const { data: fresh } = await db.from("ops_incidents").select("id,rule_key,title,severity,opened_at")
    .eq("severity", "critical").neq("status", "resolved").gte("opened_at", new Date(Date.now() - 65000).toISOString()).limit(10);
  for (const i of fresh || []) {
    await bridgeLog(db, { source: "central_engine", destination: "gemini_live", kind: "alert", topic: "incident", status: "delivered",
      payload: { rule: (i as any).rule_key, title: (i as any).title, severity: (i as any).severity } });
  }

  await db.rpc("ce_agent_seen", { _id: "central_engine", _ok: !error, _error: error?.message || null,
    _details: { last_tick_ms: Math.round(performance.now() - started) }, _model: brainModel() });
  await recordTraces(db, traces);
  return { ok: !error, tick: r, error: error?.message, gemini: gem && { ok: gem.ok, ms: Math.round(gem.ms) }, fcm: fcm && { ok: fcm.ok }, gmail: gm && { ok: gm.ok }, host };
}

async function adminOf(db: Db, req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  const uid = data?.user?.id;
  if (!uid) return null;
  const { data: admin } = await db.rpc("is_admin", { _user_id: uid });
  return admin ? uid : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const db = adminClient();
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "tick");
  const cron = isCronAuthorized(req);
  const admin = cron ? null : await adminOf(db, req);
  if (!cron && !admin) return json({ error: "unauthorized" }, 401);
  try {
    if (action === "tick") return json(await tick(db));
    if (!admin) return json({ error: "admin only" }, 403);
    if (action === "ask") {
      const q = String(b.question || "").trim();
      if (!q) return json({ ok: false, error: "empty question" }, 400);
      return json(await askBrain(db, { question: q, topic: b.topic ? String(b.topic) : undefined, actor: admin, lang: b.lang === "en" ? "en" : "bn" }));
    }
    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
