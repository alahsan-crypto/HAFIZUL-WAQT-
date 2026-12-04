// Plans the queue: admin rules (when any rule is on) or the older per-user
// reminders, plus scheduled announcements. Used by the cron scheduler, the
// dispatcher (announcements, every minute) and the admin "re-plan now" action.
import * as adhan from "npm:adhan@4.4.3";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { enqueue, healthLog, platformSettings } from "./server.ts";
import { enabledChannels, planAnnouncementJobs, planUserJobs } from "./notifyCore.js";
import { jamaatPolicy, pickMosque } from "./jamaatCore.js";
import { LEGACY_REMINDER_KINDS, activeRulesFor, planRuleJobsForUser } from "./ruleCore.js";
import { planAttendanceJobsForUser } from "./attendanceCore.js";

const PAGE = 500;

/** Every user with preferences, with email-verified and push-device flags. */
export async function loadAudience(db: SupabaseClient) {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data: prefs, error } = await db.from("notification_preferences").select("*").eq("admin_paused", false)
      .order("user_id").range(from, from + PAGE - 1);
    if (error) throw error;
    if (!prefs?.length) break;
    const ids = prefs.map((p: any) => p.user_id);
    const [{ data: profiles }, { data: subs }] = await Promise.all([
      db.from("profiles").select("id,is_active").in("id", ids),
      db.from("push_subscriptions").select("user_id").in("user_id", ids).eq("is_active", true),
    ]);
    for (const p of prefs) {
      const profile = profiles?.find((x: any) => x.id === p.user_id);
      if (!profile || profile.is_active === false) continue;
      const { data: au } = await db.auth.admin.getUserById(p.user_id);
      out.push({ id: p.user_id, emailVerified: Boolean(au?.user?.email_confirmed_at), hasPush: Boolean(subs?.some((s: any) => s.user_id === p.user_id)), prefs: p });
    }
    if (prefs.length < PAGE) break;
  }
  return out;
}

/** Announcements whose send time has come: published, "notify users", not sent, not cancelled. */
export async function planDueAnnouncements(db: SupabaseClient, now = new Date(), audience: any[] | null = null) {
  const { data: anns, error } = await db.from("announcements").select("*").eq("is_published", true).eq("notify_users", true)
    .is("notified_at", null).is("cancelled_at", null).lte("starts_at", now.toISOString());
  if (error) throw error;
  if (!anns?.length) return 0;
  const settings = await platformSettings(db);
  const global = settings.notifications_global || {};
  if (global.paused) return 0;
  const users = audience || await loadAudience(db);
  let inserted = 0;
  for (const a of anns) {
    // Claim it first so two runs never send the same announcement twice.
    const { data: claimed } = await db.from("announcements").update({ notified_at: now.toISOString() })
      .eq("id", a.id).is("notified_at", null).select("id");
    if (!claimed?.length) continue;
    inserted += await enqueue(db, planAnnouncementJobs(a, users, global, now));
  }
  return inserted;
}

export async function runScheduler(db: SupabaseClient, now = new Date()) {
  const settings = await platformSettings(db);
  const global = settings.notifications_global || {};
  if (global.paused) {
    await healthLog(db, "scheduler", "warning", "skipped: notifications paused globally");
    return { ok: true, paused: true };
  }
  const lookahead = Number(settings.scheduler?.lookahead_hours ?? 6);
  const ramadan = settings.ramadan || {};
  const defaultLoc = settings.default_location || null;
  const defaultCalc = settings.default_calculation || {};
  const policy = jamaatPolicy(settings.jamaat_reminders);
  const [{ data: overrides }, { data: mosques }, { data: ruleRows }, { data: sections }, { data: attSchedules }] = await Promise.all([
    db.from("prayer_time_overrides").select("*").eq("is_active", true),
    db.from("mosques").select("id,name,jamaat_times,adhan_times,is_default").eq("is_active", true),
    db.from("notification_rules").select("*").eq("is_active", true),
    db.from("notification_sections").select("*"),
    db.from("attendance_schedules").select("*").eq("is_active", true),
  ]);
  // Only messages whose section tab is on count.
  const rules = activeRulesFor(ruleRows || [], sections || []);
  const prayerRules = rules.filter((r: any) => r.prayer !== "iftar");
  const iftarRules = rules.filter((r: any) => r.prayer === "iftar");
  const day = (n: number) => new Date(now.getTime() + n * 86400000).toISOString().slice(0, 10);
  const { data: calendar } = await db.from("mosque_jamaat_calendar").select("mosque_id,jamaat_date,jamaat_times,adhan_times,note")
    .gte("jamaat_date", day(-2)).lte("jamaat_date", day(2));

  // Admin rules replace the older per-user reminders as soon as one rule is on.
  // Iftar messages alone do not switch the prayer reminders over; they only replace the old Iftar reminder.
  const rulesMode = prayerRules.length > 0;
  const iftarMode = iftarRules.length > 0;
  const replaced = [...(rulesMode ? LEGACY_REMINDER_KINDS : []), ...(iftarMode ? ["iftar"] : [])];
  if (replaced.length) {
    await db.from("notification_jobs").update({ status: "cancelled", last_error: "অ্যাডমিনের নিয়ম চালু হওয়ায় পুরনো রিমাইন্ডার বাতিল" })
      .in("status", ["pending", "retry"]).in("kind", replaced);
  }

  let planned = 0, inserted = 0, users = 0;
  for (let from = 0; ; from += PAGE) {
    const { data: prefs, error } = await db.from("notification_preferences").select("*")
      .eq("admin_paused", false).or("in_app_enabled.eq.true,email_enabled.eq.true,push_enabled.eq.true")
      .order("user_id").range(from, from + PAGE - 1);
    if (error) throw error;
    if (!prefs?.length) break;
    const ids = prefs.map((p: any) => p.user_id);
    const [{ data: profiles }, { data: locs }, { data: calc }, { data: subs }, { data: jamaatRows }] = await Promise.all([
      db.from("profiles").select("id,is_active,email").in("id", ids),
      db.from("user_locations").select("*").in("user_id", ids).eq("is_default", true),
      db.from("prayer_settings").select("*").in("user_id", ids),
      db.from("push_subscriptions").select("user_id").in("user_id", ids).eq("is_active", true),
      db.from("jamaat_preferences").select("*").in("user_id", ids),
    ]);
    const rows: any[] = [];
    for (const p of prefs) {
      const profile = profiles?.find((x: any) => x.id === p.user_id);
      if (!profile || profile.is_active === false) continue;
      const { data: au } = await db.auth.admin.getUserById(p.user_id);
      const user = { id: p.user_id, emailVerified: Boolean(au?.user?.email_confirmed_at), hasPush: Boolean(subs?.some((s: any) => s.user_id === p.user_id)) };
      const loc = locs?.find((l: any) => l.user_id === p.user_id) || defaultLoc;
      const cs = { ...defaultCalc, ...(calc?.find((c: any) => c.user_id === p.user_id) || {}) };
      const channels = enabledChannels(p, global, user);
      const jpRow = jamaatRows?.find((j: any) => j.user_id === p.user_id) || null;
      if (rulesMode) {
        // Users who turned jamaat reminders off get only waqt rules; everyone else follows
        // their mosque, or the admin's default mosque.
        const mosque = pickMosque(jpRow, mosques || []);
        rows.push(...planRuleJobsForUser(adhan, {
          user, prefs: p, rules, sections: sections || [], ramadan, channels, location: loc, settings: cs, overrides: overrides || [],
          mosque, calendar: calendar || [], jamaatOptOut: jpRow ? jpRow.enabled === false : false, now, lookaheadHours: lookahead,
        }));
        // Sehri (and Iftar while no Iftar message is on) stay with the user's own switches.
        rows.push(...planUserJobs(adhan, {
          user, prefs: p, jamaat: null, policy, mosque: null, calendar: [], location: loc, settings: cs, overrides: overrides || [],
          global, ramadan, now, lookaheadHours: lookahead, channels,
        }).filter((r: any) => r.kind === "sehri" || (r.kind === "iftar" && !iftarMode)));
      } else {
        const jamaat = jpRow?.enabled ? jpRow : null;
        const mosque = jamaat ? pickMosque(jamaat, mosques || []) : null;
        rows.push(...planUserJobs(adhan, {
          user, prefs: p, jamaat, policy, mosque, calendar: calendar || [], location: loc, settings: cs, overrides: overrides || [],
          global, ramadan, now, lookaheadHours: lookahead, channels,
        }).filter((r: any) => !(iftarMode && r.kind === "iftar")));
        if (iftarMode) {
          rows.push(...planRuleJobsForUser(adhan, {
            user, prefs: p, rules: iftarRules, sections: sections || [], ramadan, channels, location: loc, settings: cs,
            overrides: overrides || [], now, lookaheadHours: lookahead,
          }));
        }
      }
      // হাজিরা messages run alongside whichever reminders are on.
      if (attSchedules?.length) {
        rows.push(...planAttendanceJobsForUser(adhan, {
          user, prefs: p, schedules: attSchedules, channels, location: loc, settings: cs, overrides: overrides || [],
          mosque: pickMosque(jpRow, mosques || []), calendar: calendar || [], now, lookaheadHours: lookahead,
        }));
      }
      users++;
    }
    planned += rows.length;
    inserted += await enqueue(db, rows);
    if (prefs.length < PAGE) break;
  }

  inserted += await planDueAnnouncements(db, now);
  const attendance = attSchedules?.length || 0;
  await healthLog(db, "scheduler", "ok", `users ${users}, planned ${planned}, new ${inserted}${rules.length ? `, rules ${rules.length}` : ""}${attendance ? `, attendance ${attendance}` : ""}`, { users, planned, inserted, lookahead, rules: rules.length, attendance });
  return { ok: true, users, planned, inserted, rulesMode, iftarMode, attendance };
}
