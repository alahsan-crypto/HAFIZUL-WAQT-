// Records a user's answer to a jamaat reminder ("going" / "later" / "prayed" / "preparing"),
// records the answer and updates the prayer tracker. Reminders are not cancelled.
// Two ways in:
//   - a signed one-tap token from a push action, email button or inbox link
//     (no login needed; the token is bound to one user, date and prayer), or
//   - the signed-in user's own session (Authorization header) from the app.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { adminClient, corsHeaders, env, json } from "../_shared/server.ts";
import { JAMAAT_RESPONSES, RESPONSE_TRACKER_STATUS, verifyJamaatToken } from "../_shared/jamaatCore.js";
import { PRAYERS } from "../_shared/prayerCore.js";
import { recordOfficialAnswer } from "../_shared/officialChat.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const body = await req.json().catch(() => ({}));
  const response = String(body.r || body.response || "");
  if (!JAMAAT_RESPONSES.includes(response)) return json({ error: "invalid response" }, 400);

  let userId = "", date = "", prayer = "";
  if (body.s) {
    const secret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
    const fields = { u: String(body.u || ""), d: String(body.d || ""), p: String(body.p || ""), e: String(body.e || ""), s: String(body.s || "") };
    if (!(await verifyJamaatToken(fields, secret))) return json({ error: "link expired or invalid" }, 401);
    userId = fields.u; date = fields.d; prayer = fields.p;
  } else {
    const authHeader = req.headers.get("Authorization") || "";
    const userClient = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "unauthorized" }, 401);
    userId = user.id; date = String(body.date || ""); prayer = String(body.prayer || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !PRAYERS.includes(prayer)) return json({ error: "invalid prayer" }, 400);
  }

  const db = adminClient();
  const { error } = await db.from("jamaat_responses").upsert(
    { user_id: userId, prayer_date: date, prayer, response, responded_at: new Date().toISOString() },
    { onConflict: "user_id,prayer_date,prayer" },
  );
  if (error) return json({ error: error.message }, 500);

  // Scheduled reminders are never dropped by an answer. Only the nasihat email
  // stops, because the prayer is now marked done (checked at send time).

  const status = (RESPONSE_TRACKER_STATUS as Record<string, string | null>)[response];
  if (status) {
    await db.from("prayer_tracking").upsert(
      { user_id: userId, prayer_date: date, prayer, status },
      { onConflict: "user_id,prayer_date,prayer" },
    );
  }
  await recordOfficialAnswer(db, userId, response, `jamaat:${date}:${prayer}:${response}`, "bn", { date, prayer });
  return json({ ok: true, date, prayer, response, tracked: status });
});
