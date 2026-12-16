# HAFIZUL WAQT — setup, deployment and test report

The whole site is now the HAFIZUL WAQT (the old donation system was removed in
Dec 2026; old donation addresses redirect to the portal). The portal pages live under
**`/namaz`**, the public site (`/`, `/about`, `/contact`) and the content admin (`/admin`)
sit around it. Two colours only: brand blue and white (light/dark).
For setup and deployment start with the repository [README](../README.md).

| Route | What it is |
|---|---|
| `/namaz` | Today: five prayers + sunrise/sunset, next-prayer countdown, Hijri date, method/source shown |
| `/namaz/calendar` | Monthly schedule (print-friendly) |
| `/namaz/tracker` | Personal prayer tracker (signed in) |
| `/namaz/report` | Weekly (Sat–Fri) and monthly report: prayed / missed / not marked, jamaat count, consistency %, change vs previous period, by-prayer bars, day-by-day grid, gentle "how attentive" message |
| `/namaz/jamaat` | Month view of a mosque's jamaat times, with the admin's date-wise changes highlighted |
| `/namaz/notifications` | Channels (in-app / email / push), consent, per-prayer timings (60/30/15/5/at time), Jumu'ah, Sehri/Iftar, announcements, devices, test button |
| `/namaz/inbox` | In-app notifications |
| `/namaz/login`, `/namaz/register`, `/namaz/forgot-password` | Google sign-in, email sign-up with verification, password reset |
| `/namaz/admin/*` | Super Admin panel: side menu, one page per waqt with নোটিফিকেশন/জিমেইল tabs (see `docs/namaz-admin-waqt-bn.md`) |

Languages: Bengali (default), English, Arabic (RTL).

## 0a. Adhan time, 5-minute alerts and mosque managers (Dec 2026, migration 008)

- **Reminders page is the only user setting.** One "Allow" tap turns on push; the user picks
  division, district and mosque. Calculation method, offsets and repeat interval are admin-only.
  The old Settings page and per-user jamaat settings were removed; `/namaz/settings` redirects.
- **Alert stream per prayer** (`prayerStream` in `_shared/jamaatCore.js`):
  - from the waqt start, a gentle "prepare for prayer" notification every 5 minutes;
  - at the **adhan time** the adhan plays (pop-up + sound + vibration);
  - after the adhan, "jamaat soon" every 5 minutes until the jamaat.
  - Maghrib: the stream starts 30 minutes **before** the waqt; the adhan plays at the waqt.
- **Adhan time** per mosque: `mosques.adhan_times` (`"12:45"` or `"+N"` minutes after the waqt),
  with date-specific overrides in `mosque_jamaat_calendar.adhan_times`. When empty: 15 minutes
  before the jamaat (Maghrib: at the waqt). Both defaults live in the `jamaat_policy` setting.
- **Mosque managers** (`mosque_managers`, assigned by a super admin from the Mosques tab) can
  edit only their mosque's adhan/jamaat times and calendar; they cannot rename, pause or delete it.
- **Progress report → PDF:** "Download PDF" prints a plain black-and-white A4 report
  (summary, per prayer, day by day / month by month) with no colours or emojis.

## 0. One-tap reminders, adhan and jamaat calendar (Dec 2026)

* **Users only give permission.** The Today page shows one card, "নামাজের রিমাইন্ডার পেতে চাই" with a single **অনুমতি দিন** button. It turns on push for this device (falls back to in-app if the browser blocks it), in-app notifications, an at-time reminder for all five prayers and jamaat reminders. Signed-out visitors are sent to sign in first.
* **Everything else is in the admin panel:**
  * *Waqt calendar* (Admin → ওয়াক্ত ক্যালেন্ডার): per area (all, or any of the 64 districts) and date, set when each waqt begins: a fixed time (`05:10`) or a shift of the calculated time (`+2` / `-1`). Stored as `prayer_time_overrides` rows with `from_calendar = true`, so the app, the adhan and the scheduler pick them up with no other change.
  * *Jamaat calendar* (Admin → জামাত ক্যালেন্ডার): date-wise jamaat times per mosque.
  * *Jamaat reminder rule* (Admin → মসজিদ ও জামাত): platform setting `jamaat_reminders` `{admin_controlled, start_from_waqt, repeat_minutes, max_window_minutes}`. With `admin_controlled` (default) every user gets this rule, old per-user "N minutes before" values and personal jamaat times are ignored, and the user's settings page only shows the mosque picker and on/off.
* **Reports** (`/namaz/report`): weekly, monthly and yearly (month-by-month, tap a month to drill in). Days before the account was created don't count as missed.
* **Adhan**: the first reminder of each waqt uses the new `jamaat_adhan` template ("হাইয়া আলাস সালাহ …") and opens `/namaz?adhan=<prayer>`. When the portal is open, a pop-up appears at the waqt and plays the adhan (`public/namaz-adhan.mp3`, or the URL the super admin sets under Admin → Mosques & jamaat → Adhan sound). Browsers don't allow custom sounds in push notifications, so on a closed app the device's notification sound plays and tapping it opens the adhan.
* **Every 5 minutes until the jamaat**: push repeats (each replaces the previous on the device) and the in-app pop-up returns with **🧎 প্রস্তুত হচ্ছি** (getting ready), **🤲 পড়ে ফেলেছি** and **⏰ পরে পড়ব**. "Getting ready" stops the repeats but still sends the "jamaat is starting" call; "prayed" writes the tracker. The regular "prayer time" message is not sent on top of the adhan message.
* **Date-wise jamaat calendar** (Admin → Jamaat calendar): override any mosque's jamaat time for specific dates (with a "fill range" helper and a note per day). The scheduler and the app use it automatically.
* Migration `20261203000600_namaz_one_tap_adhan_calendar.sql`: `jamaat_preferences.start_from_waqt`, `mosques.is_default` (one at most), `mosque_jamaat_calendar` (public read, admin write, audited), `preparing` answer, `adhan` platform setting, `jamaat_adhan` templates. Existing users keep their current "N minutes before" setting until they tap the button or switch "Start at the waqt" on.
* Deploy: apply the migration, then redeploy `notification-scheduler`, `notification-dispatcher` and `jamaat-respond`.
* Adhan recording: "The Adhan - Muslim Call to Prayer" by Aaqib Azeez, via Wikimedia Commons (uploader Atcovi), CC BY-SA 4.0 — https://commons.wikimedia.org/wiki/File:The_Adhan_-_Muslim_Call_to_Prayer_-_Aaqib_Azeez.mp3

## 1. Architecture

* **Frontend**: existing React + Vite app (Vercel). Uses the existing `@supabase/supabase-js` client in `src/supabase.js` (publishable/anon key only).
* **Prayer engine**: `supabase/functions/_shared/prayerCore.js` (adhan library). The browser and the backend scheduler use the *same* file, so reminders fire at the time shown on screen.
* **Database**: additive migrations in `supabase/migrations/2026120300*`. Legacy tables (`site_settings`, `donations`, `expenses`) are not touched.
* **Scheduler** (no frontend timers): Supabase Cron →
  * `notification-scheduler` every 10 min — plans each user's reminders in the user's timezone for the next `lookahead_hours` (default 6) and inserts one job per channel. Each job has a deterministic `idempotency_key` (`user:channel:date:prayer:offset`) with a unique index, so re-runs never duplicate.
  * `notification-dispatcher` every minute — claims due jobs with `FOR UPDATE SKIP LOCKED`, re-checks consent and pauses at send time, delivers, logs the provider response, retries with backoff (1, 5, 15, 60 min), marks permanent errors failed, and skips reminders that would arrive too late (e.g. > 20 min after a prayer reminder was due).
  * daily cleanup job for old sent/skipped jobs.
* **Channels**: in-app (`in_app_notifications`), email (Resend), Web Push (VAPID; one subscription per device, dead subscriptions deactivated on 404/410). Bilingual templates in `notification_templates` / `email_templates`.

## 2. Database

Migrations (apply in order):

1. `20261203000100_namaz_portal_core.sql` — enums, tables, indexes, constraints, timestamps, new-user trigger, backfill for existing users.
2. `20261203000200_namaz_portal_rls.sql` — RLS on every portal table, role helpers, admin RPCs, queue claim RPC.
3. `20261203000300_namaz_portal_seed.sql` — calculation methods, Bangladesh divisions/districts + international cities, templates, platform settings.
4. `20261203000400_namaz_portal_cron.sql` — Cron jobs (skips safely when `pg_cron`/`pg_net` are missing).

Tables: `profiles`, `user_roles`, `locations`, `user_locations`, `prayer_calculation_methods`, `prayer_settings`, `prayer_times`, `prayer_time_overrides`, `prayer_tracking`, `prayer_history`, `notification_preferences`, `push_subscriptions`, `notification_templates`, `email_templates`, `notification_jobs`, `notification_logs`, `in_app_notifications`, `platform_settings`, `announcements`, `admin_audit_logs`, `system_health_logs`.

Security model:

* Roles are stored in `user_roles` (never on the profile). Exactly one `super_admin` is allowed (unique partial index).
* Only the super admin can grant/revoke the subordinate `admin` role (`admin_set_role`). `super_admin` cannot be granted through the API; nobody can change their own roles.
* Users read/write only their own rows; admins can read users for support; platform settings are writable by the super admin only; audit logs are visible to the super admin only. Admin actions are written to `admin_audit_logs`.
* Queue tables are written only by the Edge Functions (service role).

Optional, manual: `supabase/optional/harden_legacy_tables.sql` replaces the permissive policies on the **legacy donation tables**. Run it only after `SUPABASE_SERVICE_ROLE_KEY` is configured in Vercel, otherwise the donation admin can no longer write.

## 3. Setup

### 3.1 Supabase

1. Apply the migrations (SQL editor, in order) or `supabase link --project-ref <ref> && supabase db push`.
2. Set `project_id` in `supabase/config.toml` to your project ref.
3. **Make yourself the super admin** (once, in the SQL editor, after you have signed in to the portal at least once):
   ```sql
   insert into public.user_roles (user_id, role)
   select id, 'super_admin' from auth.users where email = 'owner@example.com';
   ```
4. **Auth → Providers**
   * Email: enable, turn on "Confirm email".
   * Google: create an OAuth client in Google Cloud, add the Supabase callback `https://<ref>.supabase.co/auth/v1/callback`, paste client ID/secret.
   * Auth → URL configuration: Site URL = your Vercel URL; add `https://<your-domain>/namaz/**` to redirect URLs.
   * Auth → SMTP: point to Resend (or another SMTP) so verification/reset emails come from your domain.
5. **Edge Functions**
   ```bash
   supabase functions deploy notification-scheduler notification-dispatcher notification-test
   supabase secrets set CRON_SECRET=<long random> RESEND_API_KEY=<key> NOTIFY_FROM_EMAIL="Al Ahsan <namaz@yourdomain>" \
     VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:owner@yourdomain SITE_URL=https://<your-domain>
   ```
   Generate VAPID keys with `npx web-push generate-vapid-keys`. `SUPABASE_URL`, `SUPABASE_ANON_KEY` and the service key are provided by Supabase automatically.
6. **Cron**: enable the `pg_cron` and `pg_net` extensions, then store the two Vault secrets (same `CRON_SECRET` value):
   ```sql
   select vault.create_secret('https://<ref>.supabase.co', 'namaz_project_url');
   select vault.create_secret('<same value as CRON_SECRET>', 'namaz_cron_secret');
   ```
   Re-run `20261203000400_namaz_portal_cron.sql` if the extensions were enabled after the first run. The admin Overview shows the last scheduler/dispatcher run.

### 3.2 Vercel (frontend + legacy API)

| Variable | Where | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Vercel | public |
| `VITE_SUPABASE_ANON_KEY` | Vercel | publishable/anon key, public |
| `VITE_VAPID_PUBLIC_KEY` | Vercel | public half of the VAPID pair |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Vercel | `/api` (site content) |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel | **server only**, never `VITE_` |
| `SUPER_ADMIN_EMAIL` | Vercel | optional; this Gmail may save site content even before its DB role is set |
| `ADMIN_SECRET_KEY` | Vercel | optional; only for scripts/CI calling `/api` |

See `.env.example`. No real secret is committed.

## 4. Tests

| Check | Command | Result on this branch |
|---|---|---|
| Unit tests (prayer engine + notification queue) | `npm run test` | 62 passed |
| Prayer times vs Aladhan reference (Dhaka, Chattogram, Sylhet, Rajshahi, Makkah, London, New York, Cairo; 32 days) | part of `npm run test` | Bangladesh within 1 min |
| Lint | `npx eslint .` | 0 errors (5 pre-existing warnings) |
| Build | `npm run build` | passes |
| DB migrations, idempotent re-run, RLS (own-data isolation, no self-promotion, only super admin grants admin, duplicate queue keys) | `PGHOST=… PGPORT=… PGUSER=postgres supabase/tests/run_db_tests.sh` | ALL RLS TESTS PASSED (PostgreSQL 17 with Supabase auth stubs) |
| Edge Functions type check | `cd supabase/functions && deno check */index.ts` | passes |
| Legacy security fix (forged admin token rejected) | manual handler test | passes |
| UI pages, desktop + mobile, light/dark, RTL | headless Chromium against `vite preview` | no page errors; screenshots in PR |

## 5. Not verified / needs the owner

These are implemented but **could not be tested end to end** because no production credentials were available:

* Google OAuth and real verification/reset emails (needs provider setup above).
* Real email delivery through Resend and real Web Push delivery to devices.
* Supabase Cron + Vault in production (locally `pg_cron`/`pg_net` were not available; the migration skips).
* The admin panel against a live Supabase project (RPCs and policies are covered by the DB tests; the screens were built but not exercised with live data).
* Prayer times should be compared with the Islamic Foundation Bangladesh schedule for the coming month before launch; use admin overrides for any local adjustment.
* Scheduler scale: it pages through users (500 per page) and looks up email verification per user; fine for thousands of users, revisit beyond that.

## Bell inbox (ইমেইলের মতো মেসেজ ইনবক্স)

- উপরে ডান কোণে 🔔 bell: না-পড়া বার্তার সংখ্যা দেখায়; tap করলে `/namaz/inbox` খোলে।
- প্রতিটি বার্তা (রিমাইন্ডার, জামাত, ১৫ মিনিটের alert, নসিহত, হাজিরা, অভিনন্দন, অ্যাডমিনের ঘোষণা) push, Gmail বা in-app যেভাবেই যাক, ইনবক্সে **একবার** জমা হয় (`inbox_record`, key = reminder)। কোন মাধ্যমে পৌঁছেছে তা বার্তার নিচে দেখায় (📱 ফোনে / ✉️ Gmail / 🔔 অ্যাপে)। push বা Gmail ব্যর্থ হলেও বার্তা ইনবক্সে থাকে।
- ইনবক্স read-only: ইউজার বার্তা পাঠাতে পারে না; শুধু পড়া, বাটন (পড়েছি / আজান শুনুন / লিংক) এবং "নামাজ পড়েছি (হাজিরা)"।
- অ্যাপ খোলা থাকলে নতুন বার্তা Supabase Realtime-এ সঙ্গে সঙ্গে আসে, উপরে ভেসে ওঠে, শব্দ হয় (আজানের বার্তায় সংক্ষিপ্ত আজান, ~২৫ সেকেন্ড) ও ভাইব্রেট করে। অ্যাপ বন্ধ থাকলে Web Push ফোনের নিজস্ব নোটিফিকেশন শব্দে বাজে (ব্রাউজার বন্ধ অবস্থায় mp3 আজান বাজাতে দেয় না)।
- অ্যাডমিন "ঘোষণা" পাঠালে তা সবার ইনবক্সে যায়।
- Migration: `20261206000100_namaz_bell_inbox.sql` (`in_app_notifications`-এ `mirror_key`, `via`, `meta`, `actions`; realtime publication)।


## Telegram bot

The portal has an official Telegram bot (five prayer messages, commands, account linking, optional Login with Telegram, admin page). It uses the same queue and scheduler. See [TELEGRAM_BOT.md](TELEGRAM_BOT.md).
