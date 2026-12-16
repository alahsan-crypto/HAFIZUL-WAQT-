// Admin controls of the AL AHSAN NAMAZ Telegram bot (Admin → Telegram).
//   status    → bot identity (getMe), webhook health (getWebhookInfo), which secrets exist (names only)
//   register  → setWebhook (with the secret header) + bot commands; saves the bot username
//   test_me   → one test message to the admin's own linked Telegram chat, through the normal queue
//   replan    → plans Telegram rows for everyone now (same planner the scheduler runs)
// Callers: a signed-in admin, or the setup workflow with the cron secret (register/status only).
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { adminClient, corsHeaders, enqueue, env, isCronAuthorized, json } from "../_shared/server.ts";
import { tgRequest } from "../_shared/telegramApi.ts";
import { planTelegram } from "../_shared/telegramPlan.ts";
import { deliverDueJobs } from "../_shared/delivery.ts";

const COMMANDS = {
  bn: [["namaz", "আজকের নামাজের সময়"], ["today", "আজকের পূর্ণ সময়সূচি"], ["fajr", "ফজর ও সাহরির সময়"], ["settings", "নোটিফিকেশন সেটিংস"], ["location", "জেলা বদলান"], ["connect", "ওয়েবসাইট অ্যাকাউন্ট যুক্ত করুন"], ["language", "ভাষা"], ["stop", "সব নোটিফিকেশন বন্ধ"], ["help", "সাহায্য"], ["about", "বট সম্পর্কে"]],
  en: [["namaz", "Today's prayer times"], ["today", "Full timetable"], ["fajr", "Fajr and Sehri"], ["settings", "Notification settings"], ["location", "Change district"], ["connect", "Link website account"], ["language", "Language"], ["stop", "Turn notifications off"], ["help", "Help"], ["about", "About"]],
};

async function mergeSettings(db: any, patch: Record<string, unknown>) {
  const { data } = await db.from("platform_settings").select("value").eq("key", "telegram").maybeSingle();
  const value = { ...((data as any)?.value || {}), ...patch };
  await db.from("platform_settings").upsert({ key: "telegram", value, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  const db = adminClient();
  const b = await req.json().catch(() => ({}));
  const cron = isCronAuthorized(req);
  let user: any = null;
  if (!cron) {
    const uc = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    user = (await uc.auth.getUser()).data?.user || null;
    if (!user) return json({ ok: false, error: "লগইন করুন।" }, 401);
    const { data: isAdmin } = await db.rpc("is_admin", { _user_id: user.id });
    if (!isAdmin) return json({ ok: false, error: "শুধু অ্যাডমিন।" }, 403);
  } else if (!["status", "register"].includes(b.action)) {
    return json({ ok: false, error: "not allowed" }, 403);
  }
  const secrets = {
    TELEGRAM_BOT_TOKEN: Boolean(Deno.env.get("TELEGRAM_BOT_TOKEN")),
    TELEGRAM_WEBHOOK_SECRET: Boolean(Deno.env.get("TELEGRAM_WEBHOOK_SECRET")),
    TELEGRAM_LOGIN_CLIENT_ID: Boolean(Deno.env.get("TELEGRAM_LOGIN_CLIENT_ID")),
    TELEGRAM_LOGIN_CLIENT_SECRET: Boolean(Deno.env.get("TELEGRAM_LOGIN_CLIENT_SECRET")),
    SITE_URL: Boolean(Deno.env.get("SITE_URL")),
  };
  const webhookUrl = `${env("SUPABASE_URL").replace(/\/$/, "")}/functions/v1/telegram-bot`;
  const audit = (action: string, details: unknown) => user
    ? db.from("admin_audit_logs").insert({ actor_id: user.id, actor_email: user.email, action, target_table: "telegram", details })
    : Promise.resolve();

  try {
    switch (b.action) {
      case "status": {
        if (!secrets.TELEGRAM_BOT_TOKEN) return json({ ok: true, configured: false, secrets, webhook_url: webhookUrl });
        const t0 = performance.now();
        const me = await tgRequest("getMe");
        const apiMs = Math.round(performance.now() - t0);
        const wh = await tgRequest("getWebhookInfo");
        const info = wh.body?.result || {};
        return json({
          ok: true, configured: true, secrets, api_ms: apiMs, webhook_url: webhookUrl,
          bot: me.ok ? { id: me.body.result.id, username: me.body.result.username, name: me.body.result.first_name } : null,
          bot_error: me.ok ? null : String(me.body?.description || `HTTP ${me.status}`).slice(0, 200),
          webhook: wh.ok ? {
            url_matches: info.url === webhookUrl, has_url: Boolean(info.url), pending_update_count: info.pending_update_count ?? null,
            last_error_date: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
            last_error_message: info.last_error_message || null, max_connections: info.max_connections ?? null,
          } : null,
        });
      }
      case "register": {
        if (!secrets.TELEGRAM_BOT_TOKEN || !secrets.TELEGRAM_WEBHOOK_SECRET) return json({ ok: false, error: "TELEGRAM_BOT_TOKEN / TELEGRAM_WEBHOOK_SECRET missing", secrets }, 400);
        const me = await tgRequest("getMe");
        if (!me.ok) return json({ ok: false, error: `getMe: ${String(me.body?.description || me.status)}` }, 400);
        const set = await tgRequest("setWebhook", {
          url: webhookUrl, secret_token: Deno.env.get("TELEGRAM_WEBHOOK_SECRET"), allowed_updates: ["message", "edited_message", "callback_query", "my_chat_member"], max_connections: 40,
        });
        if (!set.ok) return json({ ok: false, error: `setWebhook: ${String(set.body?.description || set.status)}` }, 400);
        const cmds = await Promise.all([
          tgRequest("setMyCommands", { commands: COMMANDS.bn.map(([command, description]) => ({ command, description })) }),
          tgRequest("setMyCommands", { commands: COMMANDS.en.map(([command, description]) => ({ command, description })), language_code: "en" }),
        ]);
        await mergeSettings(db, {
          bot_username: me.body.result.username, login_configured: secrets.TELEGRAM_LOGIN_CLIENT_ID && secrets.TELEGRAM_LOGIN_CLIENT_SECRET,
          webhook_registered_at: new Date().toISOString(),
        });
        await audit("telegram_register_webhook", { bot: me.body.result.username });
        return json({ ok: true, bot: me.body.result.username, webhook_url: webhookUrl, commands_ok: cmds.every((c) => c.ok) });
      }
      case "test_me": {
        const { data: acc } = await db.from("telegram_accounts").select("id").eq("user_id", user.id).eq("is_active", true).maybeSingle();
        if (!acc) return json({ ok: false, error: "আপনার নিজের Telegram আগে যুক্ত করুন (রিমাইন্ডার পেজ)।" }, 400);
        const key = `${user.id}:telegram:test:${Date.now()}`;
        await enqueue(db, [{ user_id: user.id, channel: "telegram", kind: "tg_test", template_key: "tg_test", scheduled_at: new Date().toISOString(), idempotency_key: key, max_attempts: 2, payload: { language: b.language === "en" ? "en" : "bn" } }]);
        await deliverDueJobs(db, { batch: 50, ahead: 2 });
        const { data: job } = await db.from("notification_jobs").select("status,last_error,sent_at").eq("idempotency_key", key).maybeSingle();
        await audit("telegram_test", { status: job?.status });
        return json({ ok: job?.status === "sent", status: job?.status || "pending", error: job?.last_error || null });
      }
      case "replan": {
        const r = await planTelegram(db, new Date());
        await audit("telegram_replan", r);
        return json({ ok: true, ...r });
      }
      default:
        return json({ ok: false, error: "unknown action" }, 400);
    }
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
