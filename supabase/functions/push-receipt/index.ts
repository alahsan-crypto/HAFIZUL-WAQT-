// Push delivery receipt: the service worker posts { j, s } when the phone shows a notification.
// Public (no JWT): the HMAC signature proves the receipt belongs to that job.
// action "renew": the service worker re-registers a subscription the browser rotated while the site was
// closed. The old endpoint together with its auth secret (only the browser and this server know it) proves
// ownership; the row keeps its user and is moved to the new endpoint, so pushes do not stop.
import { adminClient, corsHeaders, json } from "../_shared/server.ts";
import { verifyReceipt } from "../_shared/receipt.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const b = await req.json().catch(() => ({}));
  if (b?.action === "renew") return renew(b);
  const secret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
  const jobId = String(b?.j || "");
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !(await verifyReceipt(jobId, b?.s, secret))) return json({ ok: false }, 403);
  const db = adminClient();
  // First receipt wins; repeated receipts (several devices) keep the first time.
  await db.from("notification_jobs").update({ device_received_at: new Date().toISOString() }).eq("id", jobId).is("device_received_at", null);
  return json({ ok: true });
});

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
async function renew(b: any) {
  const oldEndpoint = clean(b.old_endpoint, 1000), oldAuth = clean(b.old_auth, 200);
  const endpoint = clean(b.endpoint, 1000), p256dh = clean(b.p256dh, 200), auth = clean(b.auth, 200);
  if (!/^https:\/\//.test(oldEndpoint) || !/^https:\/\//.test(endpoint) || !oldAuth || !p256dh || !auth) return json({ ok: false }, 400);
  const db = adminClient();
  const { data: row } = await db.from("push_subscriptions").select("id,user_id").eq("endpoint", oldEndpoint).eq("auth", oldAuth).maybeSingle();
  if (!row) return json({ ok: false }, 404);
  if (endpoint !== oldEndpoint) await db.from("push_subscriptions").delete().eq("endpoint", endpoint).neq("id", row.id);
  const { error } = await db.from("push_subscriptions").update({
    endpoint, p256dh, auth, is_active: true, failure_count: 0, updated_at: new Date().toISOString(),
  }).eq("id", row.id);
  if (error) return json({ ok: false }, 500);
  await db.from("system_health_logs").insert({ component: "push", status: "ok", message: "subscription renewed by service worker", details: {} });
  return json({ ok: true });
}
