// HAFIZUL WAQT Secure Notification API (server-to-server).
//   POST /functions/v1/notify-api
//   Header: x-notify-key: <NOTIFY_API_SECRET>          (server-side secret, never in the browser)
//   Body:   { "to": "all" | ["09xxxxxxxxx", ...], "title": "...", "body": "...", "link": "/routine",
//             "kind": "system", "channels": ["push","in_app"], "key": "unique-id-123" }
//   Body:   { "action": "status", "key": "unique-id-123" }   delivery status of an earlier request
// Every notification lands in the recipient's Message portal Notification Center (in_app_notifications)
// and goes to their phone through the existing dispatcher queue (retry, duplicate prevention, logs).
import { adminClient, corsHeaders, enqueue, json } from "../_shared/server.ts";
import { deliverDueJobs } from "../_shared/delivery.ts";
import { planPortalJobs, validateNotifyRequest } from "../_shared/portalNotify.js";

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  const secret = Deno.env.get("NOTIFY_API_SECRET") || "";
  if (!secret) return json({ ok: false, error: "NOTIFY_API_SECRET is not configured" }, 503);
  if (!safeEqual(req.headers.get("x-notify-key") || "", secret)) return json({ ok: false, error: "unauthorized" }, 401);
  const db = adminClient();
  const b = await req.json().catch(() => ({}));

  if (b?.action === "status") {
    const key = String(b.key || "");
    if (!/^[A-Za-z0-9:._-]{6,120}$/.test(key)) return json({ ok: false, error: "key required" }, 400);
    const { data, error } = await db.rpc("portal_notify_status", { _key: key });
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, key, status: data });
  }

  const { errors, value } = validateNotifyRequest(b || {});
  if (errors.length) return json({ ok: false, errors }, 400);

  // Resolve Customer IDs exactly as stored (profiles.member_id); unknown IDs are reported, not guessed.
  let userIds: string[] = [];
  let unknown: string[] = [];
  if (value.to === "all") {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("profiles").select("id").not("member_id", "is", null).range(from, from + 999);
      if (error) return json({ ok: false, error: error.message }, 500);
      userIds.push(...(data || []).map((r: any) => r.id));
      if (!data || data.length < 1000) break;
    }
  } else {
    const ids = value.to as string[];
    const found = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data, error } = await db.from("profiles").select("id,member_id").in("member_id", ids.slice(i, i + 500));
      if (error) return json({ ok: false, error: error.message }, 500);
      (data || []).forEach((r: any) => found.set(r.member_id, r.id));
    }
    userIds = [...new Set(ids.filter((id) => found.has(id)).map((id) => found.get(id)!))];
    unknown = ids.filter((id) => !found.has(id));
  }
  if (!userIds.length) return json({ ok: false, error: "no matching users", unknown }, 404);

  const rows = planPortalJobs(value, userIds);
  const { error: logErr } = await db.from("portal_notify_requests").upsert({
    idem_key: value.key, audience: value.to === "all" ? "all" : "ids", recipients: userIds.length, unknown_ids: unknown,
    channels: value.channels, kind: value.kind, title: value.title,
  }, { onConflict: "idem_key", ignoreDuplicates: true });
  if (logErr) console.error("portal_notify_requests", logErr.message);
  for (let i = 0; i < rows.length; i += 1000) await enqueue(db, rows.slice(i, i + 1000));
  // Small sends go out right away; large ones are picked up by the existing dispatcher cron.
  let delivered = null;
  if (rows.length <= 200) delivered = await deliverDueJobs(db, { batch: 200, ahead: 0 }).catch((e) => ({ error: String(e?.message || e) }));
  return json({ ok: true, key: value.key, recipients: userIds.length, jobs: rows.length, unknown, delivered });
});
