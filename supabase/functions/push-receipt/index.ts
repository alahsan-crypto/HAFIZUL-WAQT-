// Push delivery receipt: the service worker posts { j, s } when the phone shows a notification.
// Public (no JWT): the HMAC signature proves the receipt belongs to that job.
import { adminClient, corsHeaders, json } from "../_shared/server.ts";
import { verifyReceipt } from "../_shared/receipt.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const b = await req.json().catch(() => ({}));
  const secret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
  const jobId = String(b?.j || "");
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !(await verifyReceipt(jobId, b?.s, secret))) return json({ ok: false }, 403);
  const db = adminClient();
  // First receipt wins; repeated receipts (several devices) keep the first time.
  await db.from("notification_jobs").update({ device_received_at: new Date().toISOString() }).eq("id", jobId).is("device_received_at", null);
  return json({ ok: true });
});
