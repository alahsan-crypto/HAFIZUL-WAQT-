// Delivery: claims due jobs and sends them through in-app / email (Resend) / Web Push.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";
import { processJob } from "./notifyCore.js";
import { signJamaatToken } from "./jamaatCore.js";
import { healthLog, platformSettings } from "./server.ts";

type Job = Record<string, any>;

function configurePush(): boolean {
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return false;
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", pub, priv);
  return true;
}

export async function deliverDueJobs(db: SupabaseClient, { batch = 200 }: { batch?: number } = {}) {
  const settings = await platformSettings(db);
  const global = settings.notifications_global || {};
  const siteUrl = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
  const manageUrl = `${siteUrl}/namaz/notifications`;
  const pushReady = configurePush();
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  const fromEmail = Deno.env.get("NOTIFY_FROM_EMAIL") || Deno.env.get("RESEND_FROM_EMAIL") || "";

  const { data: claimed, error } = await db.rpc("claim_notification_jobs", { _batch: batch });
  if (error) throw error;
  const jobs: Job[] = claimed || [];
  if (!jobs.length) return { processed: 0, sent: 0, failed: 0, skipped: 0, retry: 0 };

  const [{ data: templates }, { data: emailTemplates }] = await Promise.all([
    db.from("notification_templates").select("*"), db.from("email_templates").select("*"),
  ]);
  const userIds = [...new Set(jobs.map((j) => j.user_id).filter(Boolean))];
  const [{ data: prefsRows }, { data: profiles }, { data: subs }] = await Promise.all([
    db.from("notification_preferences").select("*").in("user_id", userIds),
    db.from("profiles").select("id,email,is_active").in("id", userIds),
    db.from("push_subscriptions").select("*").in("user_id", userIds).eq("is_active", true),
  ]);
  // Jamaat reminders: the user's switch and whether they already answered.
  const jamaatJobs = jobs.filter((j) => j.kind === "jamaat_reminder");
  const jamaatUsers = [...new Set(jamaatJobs.map((j) => j.user_id))];
  const jamaatDates = [...new Set(jamaatJobs.map((j) => j.payload?.date).filter(Boolean))];
  const [{ data: jamaatPrefs }, { data: answers }] = jamaatUsers.length
    ? await Promise.all([
      db.from("jamaat_preferences").select("user_id,enabled").in("user_id", jamaatUsers),
      db.from("jamaat_responses").select("user_id,prayer_date,prayer,response").in("user_id", jamaatUsers).in("prayer_date", jamaatDates),
    ])
    : [{ data: [] }, { data: [] }];
  const answered = new Map((answers || []).map((a: any) => [`${a.user_id}|${a.prayer_date}|${a.prayer}`, a.response || "answered"]));
  const actionSecret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
  const respondFn = `${(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "")}/functions/v1/jamaat-respond`;

  /** Signed one-tap answer links for a jamaat reminder (valid until 6h after the jamaat). */
  const jamaatVars = async (job: Job) => {
    if (job.kind !== "jamaat_reminder" || !actionSecret) return {};
    const p = job.payload || {};
    const fields = { u: job.user_id, d: p.date, p: p.prayer, e: String(Math.floor(new Date(p.prayer_time).getTime() / 1000) + 6 * 3600) };
    const sig = await signJamaatToken(fields, actionSecret);
    const qs = new URLSearchParams({ ...fields, s: sig }).toString();
    const base = `${siteUrl}/namaz/respond?${qs}`;
    return { respond_url: base, going_url: `${base}&r=going`, later_url: `${base}&r=later`, prayed_url: `${base}&r=prayed`, preparing_url: `${base}&r=preparing`, _token: { ...fields, s: sig } };
  };

  const verified = new Map<string, boolean>();
  for (const id of userIds) {
    const { data } = await db.auth.admin.getUserById(id);
    verified.set(id, Boolean(data?.user?.email_confirmed_at));
  }

  const send = {
    in_app: async (job: Job, msg: any) => {
      const { error } = await db.from("in_app_notifications").insert({ user_id: job.user_id, job_id: job.id, kind: job.kind, title: msg.title, body: msg.body, link: msg.link });
      return error ? { ok: false, error: error.message, provider: "in_app" } : { ok: true, provider: "in_app" };
    },
    email: async (job: Job, msg: any, ctx: any) => {
      if (!resendKey || !fromEmail) return { ok: false, permanent: true, provider: "resend", error: "RESEND_API_KEY / NOTIFY_FROM_EMAIL not configured" };
      if (!ctx.email) return { ok: false, permanent: true, provider: "resend", error: "user has no email" };
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": job.idempotency_key.slice(0, 256) },
        body: JSON.stringify({ from: fromEmail, to: [ctx.email], subject: msg.subject, html: msg.html, text: msg.text,
          headers: { "List-Unsubscribe": `<${manageUrl}>` } }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) return { ok: true, provider: "resend", id: body.id, status: res.status };
      return { ok: false, provider: "resend", status: res.status, error: body.message || `HTTP ${res.status}`, permanent: res.status >= 400 && res.status < 500 && res.status !== 429 };
    },
    push: async (job: Job, msg: any, ctx: any) => {
      if (!pushReady) return { ok: false, permanent: true, provider: "webpush", error: "VAPID keys not configured" };
      const devices = ctx.pushSubs || [];
      if (!devices.length) return { ok: false, permanent: true, provider: "webpush", error: "no active push devices" };
      const en = job.payload?.language === "en";
      const isNow = Number(job.payload?.minutes) === 0;
      // Before the jamaat: "Preparing" / "Later". When it starts: "Going" / "Later".
      const actions = isNow
        ? (en ? [{ action: "going", title: "✅ Going to pray" }, { action: "later", title: "⏰ I'll pray later" }]
          : [{ action: "going", title: "✅ নামাজে যাচ্ছি" }, { action: "later", title: "⏰ পরে পড়ব" }])
        : (en ? [{ action: "preparing", title: "🧎 Getting ready" }, { action: "later", title: "⏰ I'll pray later" }]
          : [{ action: "preparing", title: "🧎 প্রস্তুত হচ্ছি" }, { action: "later", title: "⏰ পরে পড়ব" }]);
      // The adhan message opens the pop-up that plays the adhan; the "get ready"
      // reminders before it and the ones after it open the pop-up without the sound.
      const isAdhan = Boolean(job.payload?.adhan);
      const openUrl = job.payload?.prayer ? `/namaz?${isAdhan ? "adhan" : "prayer"}=${job.payload.prayer}` : msg.link;
      const payload = JSON.stringify(job.kind === "jamaat_reminder" && msg.token
        ? {
          title: msg.title, body: msg.body, url: openUrl, tag: job.payload?.tag || job.idempotency_key, requireInteraction: true,
          adhan: isAdhan, step: job.payload?.step || null,
          // Alarm-like vibration for the adhan, a shorter one for the reminders.
          vibrate: isAdhan ? [800, 300, 800, 300, 800, 300, 1200] : [300, 150, 300, 150, 600], actions,
          respond: { url: respondFn, body: msg.token },
        }
        : job.kind === "prayer_reminder" && Number(job.payload?.minutes) === 0
          // No mosque chosen: the adhan is called when the waqt begins.
          ? { title: msg.title, body: msg.body, url: `/namaz?adhan=${job.payload?.prayer}`, tag: job.idempotency_key, adhan: true, requireInteraction: true, vibrate: [800, 300, 800, 300, 800, 300, 1200] }
          : { title: msg.title, body: msg.body, url: msg.link, tag: job.idempotency_key });
      const logs: any[] = [];
      let anyOk = false, allGone = true;
      for (const s of devices) {
        try {
          const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 1800, urgency: "high" });
          anyOk = true; allGone = false;
          logs.push({ status: "sent", provider: "webpush", provider_status: r.statusCode, provider_response: { device: s.device_label } });
          await db.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq("id", s.id);
        } catch (e: any) {
          const code = e?.statusCode;
          const gone = code === 404 || code === 410;
          if (!gone) allGone = false;
          logs.push({ status: "failed", provider: "webpush", provider_status: code || null, error: String(e?.body || e?.message || e).slice(0, 500), provider_response: { device: s.device_label } });
          await db.from("push_subscriptions").update({ failure_count: (s.failure_count || 0) + 1, is_active: gone ? false : (s.failure_count || 0) + 1 < 10 }).eq("id", s.id);
        }
      }
      return anyOk ? { ok: true, provider: "webpush", logs } : { ok: false, provider: "webpush", permanent: allGone, error: allGone ? "all devices unsubscribed" : "push failed", logs };
    },
  };

  const counts: Record<string, number> = { processed: 0, sent: 0, failed: 0, skipped: 0, retry: 0 };
  for (const job of jobs) {
    const prefs = (prefsRows || []).find((p: any) => p.user_id === job.user_id);
    const profile = (profiles || []).find((p: any) => p.id === job.user_id);
    const outcome = await processJob(job, {
      templates: templates || [], emailTemplates: emailTemplates || [], manageUrl, send,
      extraVars: jamaatVars,
      getContext: async () => ({ prefs, profile, global, email: profile?.email, emailVerified: verified.get(job.user_id),
        pushSubs: (subs || []).filter((s: any) => s.user_id === job.user_id),
        jamaat: (jamaatPrefs || []).find((j: any) => j.user_id === job.user_id),
        jamaatAnswered: answered.get(`${job.user_id}|${job.payload?.date}|${job.payload?.prayer}`) || false }),
    });
    await db.from("notification_jobs").update(outcome.update).eq("id", job.id);
    if (outcome.logs.length) {
      await db.from("notification_logs").insert(outcome.logs.map((l: any) => ({
        job_id: job.id, user_id: job.user_id, channel: job.channel, attempt: job.attempts, ...l,
      })));
    }
    counts.processed++; counts[outcome.update.status] = (counts[outcome.update.status] || 0) + 1;
  }
  if (counts.failed > 0) await healthLog(db, "dispatcher", "warning", `${counts.failed} job(s) failed permanently`, counts);
  return counts;
}
