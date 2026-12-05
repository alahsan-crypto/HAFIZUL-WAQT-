// Sends a test notification to the signed-in user on every channel they enabled.
// Body { module: "waqt" } sends the HAFIZUL WAQT test (real device push); the
// answer lists what happened on each channel, read back from the delivery log.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { adminClient, corsHeaders, enqueue, env, json } from "../_shared/server.ts";
import { deliverDueJobs } from "../_shared/delivery.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization") || "";
  const userClient = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const waqt = body?.module === "waqt";
  const db = adminClient();
  const { data: prefs } = await db.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle();
  const { count: devices } = await db.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("is_active", true);
  const channels = ["in_app"];
  if (prefs?.email_enabled && prefs.email_consent_at && user.email_confirmed_at) channels.push("email");
  if (prefs?.push_enabled && prefs.push_consent_at && (devices || 0) > 0) channels.push("push");

  // One test per channel per minute per user (idempotent, also acts as a rate limit).
  const minute = new Date().toISOString().slice(0, 16);
  const lang = prefs?.language === "en" ? "en" : "bn";
  const { data: hwPrefs } = waqt ? await db.from("hw_preferences").select("timezone").eq("user_id", user.id).maybeSingle() : { data: null };
  const rows = channels.map((channel) => ({
    user_id: user.id, channel, kind: waqt ? "hw_test" : "test", template_key: waqt ? "hw_test" : "test", scheduled_at: new Date().toISOString(),
    idempotency_key: `${user.id}:${channel}:${waqt ? "hw_test" : "test"}:${minute}`,
    payload: { language: lang, ...(waqt ? { timezone: hwPrefs?.timezone || "Asia/Dhaka", dedupe: `hw:test:${minute}` } : {}) }, max_attempts: 1,
  }));
  const inserted = await enqueue(db, rows);
  if (!inserted) return json({ error: "Please wait a minute before sending another test." }, 429);
  const result = await deliverDueJobs(db, { batch: 50, ahead: 0 });
  // What really happened per channel (provider status, device count, errors).
  const keys = rows.map((r) => r.idempotency_key);
  const { data: jobs } = await db.from("notification_jobs").select("id,channel,status,last_error").in("idempotency_key", keys);
  const ids = (jobs || []).map((j: any) => j.id);
  const { data: logs } = ids.length
    ? await db.from("notification_logs").select("job_id,channel,status,provider,provider_status,error,provider_response,created_at").in("job_id", ids)
    : { data: [] };
  const report = (jobs || []).map((j: any) => ({
    channel: j.channel, status: j.status, error: j.last_error,
    attempts: (logs || []).filter((l: any) => l.job_id === j.id).map((l: any) => ({ status: l.status, provider: l.provider, code: l.provider_status, device: l.provider_response?.device || null, error: l.error })),
  }));
  return json({ ok: true, channels, devices: devices || 0, pushReady: Boolean(Deno.env.get("VAPID_PRIVATE_KEY")), result, report });
});
