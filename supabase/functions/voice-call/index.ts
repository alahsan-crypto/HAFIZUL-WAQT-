// HAFIZUL WAQT AI interactive voice call (official account 09000000000).
//   Web portal / PWA: signed-in user's JWT (Authorization: Bearer ...).
//   Android app: a linked device (x-hw-device + x-hw-device-secret; the secret is stored hashed).
// Actions (POST JSON {action, ...}):
//   link_code (user)      one-time code (10 min) that links the Android app to this account
//   link_claim (public)   the app exchanges the code for its own device secret
//   device_update (dev)   permissions / app version / last seen
//   upcoming (user|dev)   calls to ring in the next hours (the app sets exact alarms)
//   ring (dev)            the app's alarm fired: start ringing (same call as the dispatcher's)
//   status (user|dev)     one call
//   prepare (user|dev)    while the phone rings: a Gemini Live token for this call (nothing is answered),
//                         so the app connects during ringing and the AI speaks within ~1 s of "Answer"
//   answer (user|dev)     answer: marks the call answered; returns a short-lived Gemini Live token locked to
//                         this call's AI setup (skipped with have_session: true when prepare already gave one)
//   reconnect (user|dev)  the line dropped during an answered call: a fresh token for the same call
//   decline / fail (user|dev)
//   finish (user|dev)     outcome + transcript; summary made on the server when the AI gave none
//   assistant_start (user|dev)  headset button: a support call that starts at once (already answered)
//                         + its Gemini Live token (the AI can act through hw_assistant_tool)
//   tool (user|dev)       the AI asked for an action during an assistant call: runs on the server for
//                         this call's own user (hw_assistant_tool) and returns the honest result
// The Gemini API key never leaves the server.
import { adminClient, corsHeaders } from "../_shared/server.ts";
import { adminBrief, bridgeLog, DEFAULT_BRAIN_MODEL, runAdminTool } from "../_shared/centralBrain.ts";
import { ADMIN_TOOL_NAMES, ASSISTANT_TOOL_NAMES, DEFAULT_LIVE_MODEL, DEFAULT_VOICE, FALLBACK_LIVE_MODEL, LIVE_WS_URL, MAX_CALL_SECONDS, OFFICIAL_CALLER, normalizeOutcome, normalizeTranscript, openingTurn, reconnectTurn, summaryPrompt, voiceSetup } from "../_shared/voiceCore.js";

const cors = { ...corsHeaders, "Access-Control-Allow-Headers": `${corsHeaders["Access-Control-Allow-Headers"] || "authorization, x-client-info, apikey, content-type"}, x-hw-device, x-hw-device-secret` };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Call length: MAX_CALL_SECONDS (2 minutes) unless the project sets VOICE_MAX_SECONDS_TASK (task calls) or
// VOICE_MAX_SECONDS (prayer, assistant and support calls); always kept between 60 s and 15 minutes.
const capFor = (kind?: string) => {
  const raw = Number(Deno.env.get(kind === "task" ? "VOICE_MAX_SECONDS_TASK" : "VOICE_MAX_SECONDS") || "");
  return Number.isFinite(raw) && raw > 0 ? Math.min(900, Math.max(60, Math.round(raw))) : MAX_CALL_SECONDS;
};

const MESSAGE_APP_ACTIONS = ["device_update", "chat_call_decline"];
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomCode = (n = 8) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown, n = 120) => (v == null ? null : String(v).slice(0, n));

type Who = { userId: string; device: string; deviceId?: string; app?: string };

/** Bengali digits for the call's clock, same as public.hw_voice_clock(). */
const bnDigits = (v: string) => v.replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
function clockOf(c: any) {
  const d = new Date(c.planned_start);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: c.timezone || "Asia/Dhaka", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const hm = `${get("hour")}:${get("minute")}`;
  const ampm = get("dayPeriod").toUpperCase();
  return c.language === "en" ? `${hm} ${ampm}` : `${bnDigits(hm)} (${ampm})`;
}

function localDayBounds(timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  const y = get("year"); const m = get("month"); const d = get("day");
  const midnight = (yy: number, mm: number, dd: number) => {
    const target = Date.UTC(yy, mm - 1, dd);
    let guess = target;
    for (let i = 0; i < 3; i += 1) {
      const shown = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
      const n = (type: string) => Number(shown.find((p) => p.type === type)?.value || 0);
      guess += target - Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"));
    }
    return new Date(guess);
  };
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return { start: midnight(y, m, d), end: midnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) };
}

type Minted = { ok: true; session: Record<string, unknown> } | { ok: false; status: number; error: string; detail: string };

/** A short-lived Gemini Live token locked to this call's AI setup (the API key never leaves the server). */
async function mintSession(task: any, fallback = false, maxSeconds = MAX_CALL_SECONDS): Promise<Minted> {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) return { ok: false, status: 503, error: "Voice calls are not configured yet (GEMINI_API_KEY missing)", detail: "GEMINI_API_KEY is not set" };
  const model = fallback ? (Deno.env.get("GEMINI_LIVE_FALLBACK_MODEL") || FALLBACK_LIVE_MODEL) : (Deno.env.get("GEMINI_LIVE_MODEL") || DEFAULT_LIVE_MODEL);
  const setup = voiceSetup(task, { model, voice: Deno.env.get("GEMINI_LIVE_VOICE") || DEFAULT_VOICE });
  const now = Date.now();
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      uses: 1,
      // The whole call plus margin; the same short-lived token can resume a brief network drop.
      expireTime: new Date(now + (maxSeconds + 180) * 1000).toISOString(),
      newSessionExpireTime: new Date(now + 120 * 1000).toISOString(),
      bidiGenerateContentSetup: setup,
    }),
  }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) } as any));
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    return { ok: false, status: 502, error: "The voice service is not reachable right now", detail: `Gemini token ${res.status}: ${detail}` };
  }
  const tok = await res.json();
  return {
    ok: true,
    session: { ws_url: LIVE_WS_URL, token: tok.name, setup, opening: openingTurn(task), reconnect: reconnectTurn(task), model: setup.model, fallback, input_rate: 16000, output_rate: 24000 },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "method not allowed" }, 405);
  const db = adminClient();
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");

  // ---------- link the Android app (no session yet) ----------
  if (action === "link_claim") {
    const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 6) return reply({ ok: false, error: "invalid code" }, 400);
    const { data: row } = await db.from("hw_call_link_codes").select("*").eq("code_hash", await sha256(code)).maybeSingle();
    if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) return reply({ ok: false, error: "code expired or already used" }, 400);
    const { data: used } = await db.from("hw_call_link_codes").update({ used_at: new Date().toISOString() })
      .eq("code_hash", row.code_hash).is("used_at", null).select("code_hash");
    if (!used?.length) return reply({ ok: false, error: "code already used" }, 400);
    const secret = randomHex(32);
    const { data: dev, error } = await db.from("hw_call_devices").insert({
      user_id: row.user_id, secret_hash: await sha256(secret), platform: "android", app: row.app || "hafizul_waqt",
      model: str(b.model), app_version: str(b.app_version, 40), os_version: str(b.os_version, 40),
    }).select("id").single();
    if (error) return reply({ ok: false, error: "could not link" }, 500);
    return reply({ ok: true, device_id: dev.id, secret, caller: OFFICIAL_CALLER, app: row.app || "hafizul_waqt" });
  }

  // ---------- who is calling this function ----------
  let who: Who | null = null;
  const devId = req.headers.get("x-hw-device") || "";
  const devSecret = req.headers.get("x-hw-device-secret") || "";
  if (devId && devSecret && UUID.test(devId)) {
    const { data: d } = await db.from("hw_call_devices").select("id,user_id,secret_hash,revoked_at,app").eq("id", devId).maybeSingle();
    if (d && !d.revoked_at && d.secret_hash === await sha256(devSecret)) {
      who = { userId: d.user_id, device: `android:${d.id}`, deviceId: d.id, app: d.app || "hafizul_waqt" };
      await db.from("hw_call_devices").update({ last_seen_at: new Date().toISOString() }).eq("id", d.id);
    } else {
      return reply({ ok: false, error: "device not linked", relink: true }, 401);
    }
  } else {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (jwt) {
      const { data } = await db.auth.getUser(jwt);
      if (data?.user) who = { userId: data.user.id, device: "web" };
    }
  }
  if (!who) return reply({ ok: false, error: "sign in first" }, 401);
  // AL AHSAN MESSAGE phones may only report their push token and answer Messenger call notifications.
  if (who.app === "al_ahsan_message" && !MESSAGE_APP_ACTIONS.includes(action)) return reply({ ok: false, error: "not allowed for this app" }, 403);

  const callOf = async (id: unknown) => {
    if (!UUID.test(String(id || ""))) return null;
    const { data } = await db.from("hw_voice_calls").select("*").eq("id", String(id)).maybeSingle();
    return data && data.user_id === who!.userId ? data : null;
  };
  /** Admin voice mode: only a signed-in web session whose user the database says is an admin.
   *  Checked on the server for every start, reconnect and tool call — never from the voice. */
  const verifiedAdmin = async () => {
    if (who!.device !== "web") return false;
    const { data } = await db.rpc("is_admin", { _user_id: who!.userId });
    return data === true;
  };
  const isAdminCall = async (c: any) => c?.call_kind === "assistant" && c?.assistant_state?.admin === true && await verifiedAdmin();
  const withAdmin = async (task: any, lang?: string) => ({ ...task, admin: true, admin_brief: await adminBrief(db, lang === "en" ? "en" : "bn") });

  /** Build the same trusted context for prewarming, answer and reconnect. */
  const taskOf = async (c: any) => {
    if (await isAdminCall(c)) {
      const { data: t } = await db.rpc("hw_assistant_task_for", { _call: c.id });
      return withAdmin(t || { title: c.title, language: c.language, kind: "assistant", origin: "direct", purpose: c.purpose }, c.language);
    }
    const { data: prof } = await db.from("profiles").select("full_name").eq("id", c.user_id).maybeSingle();
    const base = { title: c.title, planned_start: c.planned_start, timezone: c.timezone, clock: clockOf(c), language: c.language, user_name: prof?.full_name ?? null };
    if (c.call_kind === "assistant") {
      const { data: t } = await db.rpc("hw_assistant_task_for", { _call: c.id });
      return t || { ...base, kind: "assistant", origin: c.ring_started_at ? "callback" : "direct", purpose: c.purpose };
    }
    if (c.call_kind === "prayer") return { ...base, kind: "prayer", prayer: c.prayer, minutes_before: c.minutes_before };
    const [{ data: a }, { data: prefs }] = await Promise.all([
      c.activity_id ? db.from("hw_activities").select("description,category,priority,duration_minutes").eq("id", c.activity_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from("hw_preferences").select("timezone").eq("user_id", c.user_id).maybeSingle(),
    ]);
    const timezone = prefs?.timezone || c.timezone || "Asia/Dhaka";
    const bounds = localDayBounds(timezone);
    const now = new Date();
    const [remainingResult, historyResult] = c.activity_id ? await Promise.all([
      db.from("hw_occurrences").select("id,activity_id,planned_start,status,start_response,hw_activities(title)")
        .eq("user_id", c.user_id).in("status", ["scheduled", "started", "delayed"])
        .gte("planned_start", now.toISOString()).lt("planned_start", bounds.end.toISOString()).order("planned_start").limit(8),
      db.from("hw_occurrences").select("planned_start,status,start_response,actual_start")
        .eq("user_id", c.user_id).eq("activity_id", c.activity_id)
        .gte("planned_start", new Date(now.getTime() - 7 * 86400000).toISOString())
        .lte("planned_start", now.toISOString())
        .lt("planned_start", c.planned_start).order("planned_start", { ascending: false }).limit(5),
    ]) : [{ data: [] }, { data: [] }];
    const statusBn: Record<string, string> = { scheduled: "বাকি", started: "শুরু করেছেন", delayed: "পিছিয়েছে", completed: "শেষ", incomplete: "অসম্পূর্ণ", skipped: "বাদ দিয়েছেন", missed: "মিস" };
    const today_remaining = (remainingResult.data || []).filter((o: any) => o.id !== c.occurrence_id && o.planned_start !== c.planned_start).map((o: any) => {
      const relation = Array.isArray(o.hw_activities) ? o.hw_activities[0] : o.hw_activities;
      return { title: relation?.title || "কাজ", time: clockOf({ planned_start: o.planned_start, timezone, language: c.language }), status: c.language === "en" ? o.status : (statusBn[o.status] || o.status) };
    });
    const recent_history = (historyResult.data || []).map((o: any) => ({
      date: new Intl.DateTimeFormat(c.language === "en" ? "en-GB" : "bn-BD", { timeZone: timezone, dateStyle: "medium" }).format(new Date(o.planned_start)),
      status: c.language === "en" ? o.status : (statusBn[o.status] || o.status),
      started: o.start_response === "started" || o.actual_start ? (c.language === "en" ? "started" : "শুরু করেছেন") : "",
    }));
    return { ...base, timezone, description: a?.description ?? null, category: a?.category ?? null, priority: a?.priority ?? null,
      duration_minutes: a?.duration_minutes ?? null, call_stage: Number(c.call_stage || 0),
      minutes_until_start: Math.round((new Date(c.planned_start).getTime() - Date.now()) / 60000), today_remaining, recent_history };
  };

  switch (action) {
    case "link_code": {
      if (who.deviceId) return reply({ ok: false, error: "use the website to link" }, 400);
      const app = b.app === "al_ahsan_message" ? "al_ahsan_message" : "hafizul_waqt";
      const code = randomCode(8);
      const expires = new Date(Date.now() + 10 * 60000).toISOString();
      const { error } = await db.from("hw_call_link_codes").insert({ code_hash: await sha256(code), user_id: who.userId, expires_at: expires, app });
      if (error) return reply({ ok: false, error: "could not create a code" }, 500);
      const scheme = app === "al_ahsan_message" ? "alahsanmessage" : "hafizulwaqt";
      return reply({ ok: true, code, expires_at: expires, app, deep_link: `${scheme}://link-device?code=${code}` });
    }
    case "chat_call_decline": {
      if (!UUID.test(String(b.call_id || ""))) return reply({ ok: false, error: "invalid call" }, 400);
      const { error } = await db.rpc("chat_call_decline_as", { _call: String(b.call_id), _user: who.userId });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply({ ok: true });
    }
    case "device_update": {
      if (!who.deviceId) return reply({ ok: false, error: "device only" }, 400);
      const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
      await db.from("hw_call_devices").update({
        app_version: str(b.app_version, 40), os_version: str(b.os_version, 40), model: str(b.model),
        can_exact_alarm: bool(b.can_exact_alarm), can_full_screen: bool(b.can_full_screen), can_notify: bool(b.can_notify),
        fcm_token: str(b.fcm_token, 4096) || null, push_provider: str(b.push_provider, 20) || "none",
      }).eq("id", who.deviceId);
      return reply({ ok: true });
    }
    case "upcoming": {
      const { data, error } = await db.rpc("hw_voice_upcoming", { _user: who.userId, _hours: Math.min(96, Math.max(1, Number(b.hours) || 36)) });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply({ ok: true, calls: data || [], now: new Date().toISOString() });
    }
    case "status": {
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      return reply({ ok: true, call: {
        id: c.id, status: c.status, title: c.title, planned_start: c.planned_start, scheduled_at: c.scheduled_at,
        call_kind: c.call_kind || "task", prayer: c.prayer || null, purpose: c.purpose || null, minutes_before: c.minutes_before || 1,
        timezone: c.timezone, language: c.language, ring_started_at: c.ring_started_at,
        ring_expires_at: c.ring_started_at ? new Date(new Date(c.ring_started_at).getTime() + 60000).toISOString() : null,
        answered_at: c.answered_at, ended_at: c.ended_at, summary: c.summary, outcome: c.outcome,
        caller_name: OFFICIAL_CALLER.name, caller_id: OFFICIAL_CALLER.id,
      } });
    }
    case "ring": {
      if (!(await callOf(b.call_id))) return reply({ ok: false, error: "not found" }, 404);
      const { data, error } = await db.rpc("hw_voice_ring", { _call: b.call_id, _source: who.deviceId ? "android" : "web" });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply({ ok: true, ...data });
    }
    case "decline": {
      const { data, error } = await db.rpc("hw_voice_decline", { _call: b.call_id, _user: who.userId });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply(data);
    }
    case "fail": {
      const { data, error } = await db.rpc("hw_voice_fail", { _call: b.call_id, _user: who.userId, _error: str(b.error, 500) });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply(data);
    }
    case "prepare": {
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      if (c.status !== "ringing") return reply({ ok: false, reason: c.status }, 409);
      const minted = await mintSession(await taskOf(c), !!b.fallback, capFor(c.call_kind));
      if (!minted.ok) return reply({ ok: false, error: minted.error }, minted.status);
      return reply({ ok: true, caller: OFFICIAL_CALLER, max_seconds: capFor(c.call_kind), session: minted.session });
    }
    case "answer": {
      const { data: ans, error } = await db.rpc("hw_voice_answer", { _call: b.call_id, _user: who.userId, _device: who.device });
      if (error) return reply({ ok: false, error: error.message }, 500);
      if (!ans?.ok) return reply(ans, 409);
      const c = await callOf(b.call_id);
      const cap = capFor(c?.call_kind || ans.call?.call_kind);
      if (b.have_session) return reply({ ok: true, call: ans.call, caller: OFFICIAL_CALLER, max_seconds: cap });
      const minted = await mintSession(c ? await taskOf(c) : ans.task, !!b.fallback, cap);
      if (!minted.ok) {
        await db.rpc("hw_voice_fail", { _call: b.call_id, _user: who.userId, _error: minted.detail });
        return reply({ ok: false, error: minted.error }, minted.status);
      }
      return reply({ ok: true, call: ans.call, caller: OFFICIAL_CALLER, max_seconds: cap, session: minted.session });
    }
    case "reconnect": {
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      if (c.status !== "answered" || c.answered_device !== who.device) return reply({ ok: false, reason: c.status }, 409);
      const answeredAt = c.answered_at ? new Date(c.answered_at).getTime() : 0;
      const cap = capFor(c.call_kind);
      const left = Math.floor((answeredAt + cap * 1000 - Date.now()) / 1000);
      if (left < 10) return reply({ ok: false, reason: "call time is over" }, 409);
      const minted = await mintSession(await taskOf(c), !!b.fallback, cap);
      if (!minted.ok) return reply({ ok: false, error: minted.error }, minted.status);
      return reply({ ok: true, max_seconds: cap, seconds_left: left, session: minted.session });
    }
    case "finish": {
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      const transcript = normalizeTranscript(b.transcript);
      let { outcome, summary } = normalizeOutcome(b.outcome);
      const key = Deno.env.get("GEMINI_API_KEY") || "";
      if (!summary && transcript.some((t) => t.role === "user") && key) {
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${Deno.env.get("GEMINI_SUMMARY_MODEL") || Deno.env.get("GEMINI_BRAIN_MODEL") || DEFAULT_BRAIN_MODEL}:generateContent`, {
            method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: summaryPrompt({ title: c.title, language: c.language, kind: c.call_kind }, transcript) }] }],
              generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
            }),
          });
          if (r.ok) {
            const j = await r.json();
            const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "{}";
            const parsed = normalizeOutcome(JSON.parse(text));
            outcome = { ...parsed.outcome, ...outcome };
            summary = parsed.summary;
          }
        } catch { /* the call is saved without a summary */ }
      }
      const { data, error } = await db.rpc("hw_voice_finish", {
        _call: c.id, _user: who.userId, _outcome: outcome, _summary: summary || null, _transcript: transcript, _reason: str(b.reason, 120) || "ended",
      });
      if (error) return reply({ ok: false, error: error.message }, 500);
      return reply(data);
    }
    case "assistant_start": {
      const adminMode = b.admin === true;
      if (adminMode && !(await verifiedAdmin())) return reply({ ok: false, error: "admin sign-in required" }, 403);
      const { data: st, error } = await db.rpc("hw_voice_assistant_start", { _user: who.userId, _device: who.device });
      if (error) return reply({ ok: false, error: error.message }, 500);
      if (!st?.ok) return reply({ ok: false, error: st?.reason || "could not start the call" }, 429);
      const cap = capFor(st.call?.call_kind || "assistant");
      let task = st.task;
      if (adminMode) {
        // Merge (never overwrite) the call's assistant state, so the reconnect path rebuilds admin mode.
        const { data: row } = await db.from("hw_voice_calls").select("assistant_state").eq("id", st.call.id).maybeSingle();
        await db.from("hw_voice_calls").update({ assistant_state: { ...(row?.assistant_state || {}), admin: true } }).eq("id", st.call.id);
        task = await withAdmin(st.task, st.task?.language);
      }
      const t0 = performance.now();
      const minted = await mintSession(task, !!b.fallback, cap);
      const ms = performance.now() - t0;
      await db.rpc("ce_record_traces", { _rows: [{ source: "voice_call", target: "gemini_live", operation: adminMode ? "admin_session" : "assistant_session",
        status: minted.ok ? (ms > 4000 ? "slow" : "ok") : "failed", duration_ms: Math.round(ms * 10) / 10, error: minted.ok ? null : minted.detail.slice(0, 300) }] }).then(() => {}, () => {});
      await db.rpc("ce_agent_seen", { _id: "gemini_live", _ok: minted.ok, _error: minted.ok ? null : minted.detail.slice(0, 300), _details: { last_session_ms: Math.round(ms) }, _model: minted.ok ? String((minted.session as any).model || "") : null }).then(() => {}, () => {});
      if (!minted.ok) {
        await db.rpc("hw_voice_fail", { _call: st.call.id, _user: who.userId, _error: minted.detail });
        return reply({ ok: false, error: minted.error }, minted.status);
      }
      if (adminMode) await bridgeLog(db, { source: "admin", destination: "gemini_live", kind: "report", topic: "admin_voice_session", status: "delivered", latency: ms, actor: who.userId, call: st.call.id });
      return reply({ ok: true, call: st.call, caller: OFFICIAL_CALLER, max_seconds: cap, admin: adminMode, session: minted.session });
    }
    case "tool": {
      const name = String(b.name || "");
      if (ADMIN_TOOL_NAMES.includes(name)) {
        const c = await callOf(b.call_id);
        if (!c) return reply({ ok: false, error: "not found" }, 404);
        if (!(await isAdminCall(c))) return reply({ result: { ok: false, error: "admin access is not verified for this call" } }, 403);
        const args = b.args && typeof b.args === "object" && !Array.isArray(b.args) ? b.args : {};
        if (JSON.stringify(args).length > 4000) return reply({ ok: false, error: "too long" }, 400);
        return reply({ result: await runAdminTool(db, { name, args, actor: who.userId, callId: c.id, lang: c.language }) });
      }
      if (!ASSISTANT_TOOL_NAMES.includes(name)) return reply({ ok: false, error: "unknown action" }, 400);
      const args = b.args && typeof b.args === "object" && !Array.isArray(b.args) ? b.args : {};
      if (JSON.stringify(args).length > 4000) return reply({ ok: false, error: "too long" }, 400);
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      if (c.answered_device && c.answered_device !== who.device) return reply({ ok: false, error: "this call is on another device" }, 409);
      const { data, error } = await db.rpc("hw_assistant_tool", { _call: c.id, _user: who.userId, _name: name, _args: args });
      if (error) return reply({ ok: false, error: "the server could not do it right now" }, 500);
      return reply({ result: data });
    }
    default:
      return reply({ ok: false, error: "unknown action" }, 400);
  }
});
