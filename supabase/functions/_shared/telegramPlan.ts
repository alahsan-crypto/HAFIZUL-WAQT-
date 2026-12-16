// Plans Telegram rows into the existing notification_jobs queue. Called by the one scheduler
// (runScheduler, every 10 minutes) for everyone, and right after a user connects or changes a
// setting in the bot (one user), so the next prayer is never missed. Not a second scheduler:
// it only adds rows; notification-dispatcher sends them like every other channel.
import * as adhan from "npm:adhan@4.4.3";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { enqueue, platformSettings } from "./server.ts";
import { dayTimes, normalizeTgSettings, planTelegramAnnouncement, planTelegramJobsForUser } from "./telegramCore.js";

const PAGE = 500;

export async function planTelegram(db: SupabaseClient, now = new Date(), onlyUser: string | null = null, preload: Record<string, any> | null = null) {
  const settings = preload || await platformSettings(db);
  const tg = normalizeTgSettings(settings.telegram);
  if (!tg.enabled || settings.notifications_global?.paused) return { users: 0, inserted: 0 };
  const lookahead = Number(settings.scheduler?.lookahead_hours ?? 6);
  const { data: overrides } = await db.from("prayer_time_overrides").select("*").eq("is_active", true);
  let users = 0, inserted = 0;
  for (let from = 0; ; from += PAGE) {
    let q = db.from("telegram_accounts").select("user_id").eq("is_active", true).is("blocked_at", null).order("user_id").range(from, from + PAGE - 1);
    if (onlyUser) q = q.eq("user_id", onlyUser);
    const { data: accounts, error } = await q;
    if (error) throw error;
    if (!accounts?.length) break;
    const ids = accounts.map((a: any) => a.user_id);
    const [{ data: prefs }, { data: locs }, { data: calc }, { data: profiles }, { data: np }] = await Promise.all([
      db.from("telegram_preferences").select("*").in("user_id", ids),
      db.from("user_locations").select("*").in("user_id", ids).eq("is_default", true),
      db.from("prayer_settings").select("*").in("user_id", ids),
      db.from("profiles").select("id,is_active").in("id", ids),
      db.from("notification_preferences").select("user_id,admin_paused").in("user_id", ids),
    ]);
    const rows: any[] = [];
    for (const uid of ids) {
      if ((profiles || []).find((p: any) => p.id === uid)?.is_active === false) continue;
      if ((np || []).find((p: any) => p.user_id === uid)?.admin_paused) continue;
      const p = (prefs || []).find((x: any) => x.user_id === uid);
      if (!p) continue;
      users++;
      const location = (locs || []).find((l: any) => l.user_id === uid) || settings.default_location || null;
      const cs = { ...(settings.default_calculation || {}), ...((calc || []).find((c: any) => c.user_id === uid) || {}) };
      rows.push(...planTelegramJobsForUser(adhan, { userId: uid, prefs: p, settings: tg, location, calc: cs, overrides: (overrides || []) as any, now, lookaheadHours: lookahead } as any));
    }
    inserted += await enqueue(db, rows);
    if (accounts.length < PAGE) break;
  }
  return { users, inserted };
}

/** Announcement → one Telegram row per connected user who allows announcements. */
export async function planTelegramAnnouncementRows(db: SupabaseClient, announcement: any, now = new Date()) {
  const { data: settingsRow } = await db.from("platform_settings").select("value").eq("key", "telegram").maybeSingle();
  if (!normalizeTgSettings((settingsRow as any)?.value).enabled) return 0;
  let inserted = 0;
  for (let from = 0; ; from += PAGE) {
    const { data: accounts } = await db.from("telegram_accounts").select("user_id").eq("is_active", true).is("blocked_at", null).order("user_id").range(from, from + PAGE - 1);
    if (!accounts?.length) break;
    const { data: prefs } = await db.from("telegram_preferences").select("*").in("user_id", accounts.map((a: any) => a.user_id));
    const recipients = accounts.map((a: any) => ({ user_id: a.user_id, prefs: (prefs || []).find((p: any) => p.user_id === a.user_id) || {} }));
    inserted += await enqueue(db, planTelegramAnnouncement(announcement, recipients, now));
    if (accounts.length < PAGE) break;
  }
  return inserted;
}

/** Prayer times for the bot's replies (same engine, settings and overrides as the website). */
export function makeTimes(settings: Record<string, any>, overrides: any[]) {
  return (location: any, date: string, calc: Record<string, any> = {}) => dayTimes(adhan, { location, settings: { ...(settings.default_calculation || {}), ...calc }, overrides: overrides as any, date } as any);
}
