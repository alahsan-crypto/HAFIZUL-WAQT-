// One-tap answers from admin-rule messages (push action or email button):
//   prayed      → marks the prayer done in the user's tracker; that prayer's
//                 remaining reminders stop (also enforced by a DB trigger)
//   snooze      → one more reminder after N minutes (N from the rule's button)
//   unsubscribe → turns the user's reminder emails off
// The link carries a signed token bound to one user (and date/prayer), so no
// login is needed. Messages are in Bangla.
import { adminClient, corsHeaders, enqueue, json } from "../_shared/server.ts";
import { RESPONSE_TRACKER_STATUS } from "../_shared/jamaatCore.js";
import { BD_TZ, DEFAULT_SNOOZE_MINUTES, verifyRuleToken } from "../_shared/ruleCore.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const b = await req.json().catch(() => ({}));
  const fields = { u: String(b.u || ""), d: String(b.d || ""), p: String(b.p || ""), a: String(b.a || ""), r: String(b.r || "-"), e: String(b.e || ""), s: String(b.s || "") };
  const secret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
  if (!(await verifyRuleToken(fields, secret))) return json({ ok: false, error: "লিংকের মেয়াদ শেষ বা লিংকটি সঠিক নয়।" }, 401);
  const db = adminClient();
  const now = new Date();
  const { u: userId, d: date, p: prayer, a: action } = fields;

  if (action === "unsubscribe") {
    const { error } = await db.from("notification_preferences").update({ email_enabled: false }).eq("user_id", userId);
    if (error) return json({ ok: false, error: "ইমেইল বন্ধ করা যায়নি, পরে আবার চেষ্টা করুন।" }, 500);
    await db.from("notification_jobs").update({ status: "cancelled", last_error: "ব্যবহারকারী ইমেইল বন্ধ করেছেন" })
      .eq("user_id", userId).eq("channel", "email").in("status", ["pending", "retry"]);
    return json({ ok: true, action, message: "আপনার রিমাইন্ডার ইমেইল বন্ধ করা হয়েছে। চাইলে নোটিফিকেশন সেটিংস থেকে আবার চালু করতে পারবেন।" });
  }

  if (action === "prayed") {
    const status = (RESPONSE_TRACKER_STATUS as Record<string, string | null>).prayed || "on_time";
    const { error } = await db.from("prayer_tracking").upsert({ user_id: userId, prayer_date: date, prayer, status }, { onConflict: "user_id,prayer_date,prayer" });
    if (error) return json({ ok: false, error: "ট্র্যাকারে লেখা যায়নি, পরে আবার চেষ্টা করুন।" }, 500);
    await db.from("jamaat_responses").upsert({ user_id: userId, prayer_date: date, prayer, response: "prayed", responded_at: now.toISOString() }, { onConflict: "user_id,prayer_date,prayer" });
    const { data: stopped } = await db.from("notification_jobs").update({ status: "cancelled", last_error: "নামাজ পড়া হয়েছে বলে চিহ্নিত" })
      .eq("user_id", userId).in("status", ["pending", "retry"]).in("kind", ["rule_reminder", "rule_snooze", "nasihat"])
      .eq("payload->>date", date).eq("payload->>prayer", prayer).select("id");
    return json({ ok: true, action, date, prayer, tracked: status, stopped: stopped?.length || 0, message: "আলহামদুলিল্লাহ! আপনার প্রোফাইলের ট্র্যাকারে নামাজটি পড়া হয়েছে বলে লেখা হয়েছে। এই ওয়াক্তের বাকি রিমাইন্ডার আর যাবে না।" });
  }

  // snooze
  const { data: rule } = fields.r !== "-" ? await db.from("notification_rules").select("*").eq("id", fields.r).maybeSingle() : { data: null };
  if (!rule) return json({ ok: false, error: "এই রিমাইন্ডারের নিয়মটি আর নেই।" }, 404);
  const btn = (rule.buttons || []).find((x: any) => x?.action === "snooze");
  const minutes = Math.min(120, Math.max(1, Number(btn?.snooze_minutes) || DEFAULT_SNOOZE_MINUTES));
  const [{ data: last }, { data: subs }, { data: prefs }] = await Promise.all([
    db.from("notification_jobs").select("payload").eq("user_id", userId).eq("kind", "rule_reminder")
      .eq("payload->>date", date).eq("payload->>prayer", prayer).order("scheduled_at", { ascending: false }).limit(1),
    db.from("push_subscriptions").select("id").eq("user_id", userId).eq("is_active", true).limit(1),
    db.from("notification_preferences").select("push_enabled,email_enabled").eq("user_id", userId).maybeSingle(),
  ]);
  const channel = subs?.length && prefs?.push_enabled !== false ? "push" : "email";
  const base = last?.[0]?.payload || { prayer, prayer_key: rule.prayer, rule_type: rule.rule_type, date, timezone: BD_TZ, language: "bn" };
  const { adhan: _a, adhan_url: _u, ...rest } = base;
  const at = new Date(now.getTime() + minutes * 60000);
  await enqueue(db, [{
    user_id: userId, channel, kind: "rule_snooze", template_key: "rule", scheduled_at: at.toISOString(), max_attempts: 3,
    idempotency_key: `${userId}:${channel}:rule_snooze:${rule.id}:${date}:${prayer}:${Math.floor(now.getTime() / 60000)}`,
    payload: { ...rest, rule_id: rule.id, version: rule.version, snoozed: true, tag: `rule:${date}:${prayer}` },
  }]);
  const label = new Intl.NumberFormat("bn-BD").format(minutes);
  return json({ ok: true, action: "snooze", minutes, at: at.toISOString(), message: `ঠিক আছে, ${label} মিনিট পরে আবার মনে করিয়ে দেব ইনশাআল্লাহ।` });
});
