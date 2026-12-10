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
//   answer (user|dev)     answer: returns a short-lived Gemini Live token locked to this call's AI setup
//   decline / fail (user|dev)
//   finish (user|dev)     outcome + transcript; summary made on the server when the AI gave none
// The Gemini API key never leaves the server.
import { adminClient, corsHeaders } from "../_shared/server.ts";
import { DEFAULT_LIVE_MODEL, DEFAULT_VOICE, LIVE_WS_URL, MAX_CALL_SECONDS, OFFICIAL_CALLER, normalizeOutcome, normalizeTranscript, openingTurn, summaryPrompt, voiceSetup } from "../_shared/voiceCore.js";

const cors = { ...corsHeaders, "Access-Control-Allow-Headers": `${corsHeaders["Access-Control-Allow-Headers"] || "authorization, x-client-info, apikey, content-type"}, x-hw-device, x-hw-device-secret` };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomCode = (n = 8) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown, n = 120) => (v == null ? null : String(v).slice(0, n));

type Who = { userId: string; device: string; deviceId?: string };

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
      user_id: row.user_id, secret_hash: await sha256(secret), platform: "android",
      model: str(b.model), app_version: str(b.app_version, 40), os_version: str(b.os_version, 40),
    }).select("id").single();
    if (error) return reply({ ok: false, error: "could not link" }, 500);
    return reply({ ok: true, device_id: dev.id, secret, caller: OFFICIAL_CALLER });
  }

  // ---------- who is calling this function ----------
  let who: Who | null = null;
  const devId = req.headers.get("x-hw-device") || "";
  const devSecret = req.headers.get("x-hw-device-secret") || "";
  if (devId && devSecret && UUID.test(devId)) {
    const { data: d } = await db.from("hw_call_devices").select("id,user_id,secret_hash,revoked_at").eq("id", devId).maybeSingle();
    if (d && !d.revoked_at && d.secret_hash === await sha256(devSecret)) {
      who = { userId: d.user_id, device: `android:${d.id}`, deviceId: d.id };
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

  const callOf = async (id: unknown) => {
    if (!UUID.test(String(id || ""))) return null;
    const { data } = await db.from("hw_voice_calls").select("*").eq("id", String(id)).maybeSingle();
    return data && data.user_id === who!.userId ? data : null;
  };

  switch (action) {
    case "link_code": {
      if (who.deviceId) return reply({ ok: false, error: "use the website to link" }, 400);
      const code = randomCode(8);
      const expires = new Date(Date.now() + 10 * 60000).toISOString();
      const { error } = await db.from("hw_call_link_codes").insert({ code_hash: await sha256(code), user_id: who.userId, expires_at: expires });
      if (error) return reply({ ok: false, error: "could not create a code" }, 500);
      return reply({ ok: true, code, expires_at: expires, deep_link: `hafizulwaqt://link-device?code=${code}` });
    }
    case "device_update": {
      if (!who.deviceId) return reply({ ok: false, error: "device only" }, 400);
      const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
      await db.from("hw_call_devices").update({
        app_version: str(b.app_version, 40), os_version: str(b.os_version, 40), model: str(b.model),
        can_exact_alarm: bool(b.can_exact_alarm), can_full_screen: bool(b.can_full_screen), can_notify: bool(b.can_notify),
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
        call_kind: c.call_kind || "task", prayer: c.prayer || null, minutes_before: c.minutes_before || 1,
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
    case "answer": {
      const key = Deno.env.get("GEMINI_API_KEY") || "";
      const { data: ans, error } = await db.rpc("hw_voice_answer", { _call: b.call_id, _user: who.userId, _device: who.device });
      if (error) return reply({ ok: false, error: error.message }, 500);
      if (!ans?.ok) return reply(ans, 409);
      if (!key) {
        await db.rpc("hw_voice_fail", { _call: b.call_id, _user: who.userId, _error: "GEMINI_API_KEY is not set" });
        return reply({ ok: false, error: "Voice calls are not configured yet (GEMINI_API_KEY missing)" }, 503);
      }
      const setup = voiceSetup(ans.task, { model: Deno.env.get("GEMINI_LIVE_MODEL") || DEFAULT_LIVE_MODEL, voice: Deno.env.get("GEMINI_LIVE_VOICE") || DEFAULT_VOICE });
      const now = Date.now();
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          uses: 1,
          expireTime: new Date(now + (MAX_CALL_SECONDS + 120) * 1000).toISOString(),
          newSessionExpireTime: new Date(now + 90 * 1000).toISOString(),
          bidiGenerateContentSetup: setup,
        }),
      }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) } as any));
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        await db.rpc("hw_voice_fail", { _call: b.call_id, _user: who.userId, _error: `Gemini token ${res.status}: ${detail}` });
        return reply({ ok: false, error: "The voice service is not reachable right now" }, 502);
      }
      const tok = await res.json();
      return reply({
        ok: true, call: ans.call, caller: OFFICIAL_CALLER, max_seconds: MAX_CALL_SECONDS,
        session: { ws_url: LIVE_WS_URL, token: tok.name, setup, opening: openingTurn(ans.task), input_rate: 16000, output_rate: 24000 },
      });
    }
    case "finish": {
      const c = await callOf(b.call_id);
      if (!c) return reply({ ok: false, error: "not found" }, 404);
      const transcript = normalizeTranscript(b.transcript);
      let { outcome, summary } = normalizeOutcome(b.outcome);
      const key = Deno.env.get("GEMINI_API_KEY") || "";
      if (!summary && transcript.some((t) => t.role === "user") && key) {
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${Deno.env.get("GEMINI_SUMMARY_MODEL") || "gemini-2.5-flash"}:generateContent`, {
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
    default:
      return reply({ ok: false, error: "unknown action" }, 400);
  }
});
