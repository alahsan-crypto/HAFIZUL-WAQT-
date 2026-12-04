// Plans reminders for every opted-in user (timezone aware) and queues them.
// Invoked by Supabase Cron; safe to run repeatedly because every job has a
// deterministic idempotency key. The planning itself lives in _shared/scheduler.ts.
import { adminClient, corsHeaders, healthLog, isCronAuthorized, json } from "../_shared/server.ts";
import { runScheduler } from "../_shared/scheduler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (!isCronAuthorized(req)) return json({ error: "unauthorized" }, 401);
  const db = adminClient();
  try {
    return json(await runScheduler(db));
  } catch (e) {
    await healthLog(db, "scheduler", "error", String((e as Error).message || e));
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
