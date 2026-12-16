// AL AHSAN NAMAZ Telegram bot webhook (Telegram → this function). Public endpoint, so every
// request must carry the secret set with setWebhook (X-Telegram-Bot-Api-Secret-Token); anything
// else gets 401. Updates are de-duplicated by update_id (telegram_updates), flood-limited per
// user, and always answered 200 quickly so Telegram does not re-send them.
import { adminClient, json, platformSettings } from "../_shared/server.ts";
import { safeEqual, sha256Hex, tgCall } from "../_shared/telegramApi.ts";
import { handleUpdate } from "../_shared/telegramBot.js";
import { makeTimes, planTelegram } from "../_shared/telegramPlan.ts";

// Same fallback as the website (NamazContext FALLBACK_LOCATION) when the admin set no default.
const FALLBACK_LOCATION = { label: "ঢাকা", city: "Dhaka", district: "Dhaka", division: "Dhaka", country: "Bangladesh", country_code: "BD", latitude: 23.8103, longitude: 90.4125, timezone: "Asia/Dhaka" };

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") || "";
  if (!secret || !safeEqual(req.headers.get("X-Telegram-Bot-Api-Secret-Token") || "", secret)) return json({ ok: false }, 401);
  if (!Deno.env.get("TELEGRAM_BOT_TOKEN")) return json({ ok: false, error: "bot not configured" }, 503);
  const update = await req.json().catch(() => null);
  if (!update || typeof update.update_id !== "number") return json({ ok: true, ignored: true });

  const db = adminClient();
  const settings = await platformSettings(db);
  const { data: overrides } = await db.from("prayer_time_overrides").select("*").eq("is_active", true);
  const times = makeTimes(settings, overrides || []);
  const siteUrl = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");

  const store = {
    registerUpdate: async (id: number, tgUser: number | null, kind: string, command: string | null) => {
      const { data, error } = await db.rpc("tg_register_update", { _update_id: id, _tg_user: tgUser, _kind: kind, _command: command });
      if (error) throw error;
      return data;
    },
    finishUpdate: async (id: number, status: string, error: string | null, ms: number) => {
      await db.from("telegram_updates").update({ status, error, ms }).eq("update_id", id);
    },
    consumeLink: async (hash: string, tgUser: number, chat: number, username: string | null, first: string | null, lang: string) => {
      const { data, error } = await db.rpc("tg_consume_link_token", { _token_hash: hash, _tg_user: tgUser, _chat: chat, _username: username, _first_name: first, _lang: lang });
      if (error) throw error;
      if (data?.ok && data.user_id) await planTelegram(db, new Date(), data.user_id, settings).catch((e) => console.warn("plan after connect", e?.message));
      return data;
    },
    accountByTg: async (tgUser: number) => {
      const { data: account } = await db.from("telegram_accounts").select("*").eq("telegram_user_id", tgUser).eq("is_active", true).maybeSingle();
      if (!account) return null;
      const [{ data: prefs }, { data: loc }, { data: calc }] = await Promise.all([
        db.from("telegram_preferences").select("*").eq("user_id", account.user_id).maybeSingle(),
        db.from("user_locations").select("*").eq("user_id", account.user_id).eq("is_default", true).maybeSingle(),
        db.from("prayer_settings").select("*").eq("user_id", account.user_id).maybeSingle(),
      ]);
      return { account, prefs, location: loc || null, calc: calc || {} };
    },
    updatePrefs: async (userId: string, patch: Record<string, unknown>) => {
      const { data, error } = await db.from("telegram_preferences").upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: "user_id" }).select().single();
      if (error) throw error;
      // Turning a prayer back on plans its next message now, not at the next scheduler run.
      await planTelegram(db, new Date(), userId, settings).catch((e) => console.warn("plan after prefs", e?.message));
      return data;
    },
    setLocation: async (userId: string, loc: Record<string, unknown>) => {
      await db.from("user_locations").update({ is_default: false }).eq("user_id", userId).eq("is_default", true);
      const { error } = await db.from("user_locations").insert({ ...loc, user_id: userId, is_default: true });
      if (error) throw error;
      // Old-area prayer messages stop; new ones are planned for the new district at once.
      await db.from("notification_jobs").update({ status: "cancelled", last_error: "এলাকা বদলানো হয়েছে" })
        .eq("user_id", userId).eq("channel", "telegram").eq("kind", "tg_prayer").in("status", ["pending", "retry"]);
      await planTelegram(db, new Date(), userId, settings).catch((e) => console.warn("plan after location", e?.message));
    },
    setBlocked: async (tgUser: number, blocked: boolean) => {
      const { error } = await db.rpc("tg_set_blocked", { _tg_user: tgUser, _blocked: blocked });
      if (error) throw error;
    },
  };

  const result = await handleUpdate(update, {
    api: tgCall, store, hash: (t: string) => sha256Hex(t), times, settings: settings.telegram, siteUrl,
    botUsername: settings.telegram?.bot_username || "", defaultLocation: { ...FALLBACK_LOCATION, ...(settings.default_location || {}) },
    now: () => new Date(),
  });
  if (result.status === "error") console.warn("telegram update failed", result.command, result.error);
  return json({ ok: true });
});
