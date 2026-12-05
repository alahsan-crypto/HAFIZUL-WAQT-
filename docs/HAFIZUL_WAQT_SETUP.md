# HAFIZUL WAQT — setup after merging

The prayer module keeps working as before. These steps switch on the 24-hour routine reminders and GitHub sign-in.

## 1. Database (Supabase)
Run the GitHub Action **Setup HAFIZUL WAQT backend** (Actions → Run workflow), or `supabase db push`.
It applies two new, additive migrations:
- `20261210000100_hafizul_waqt_routine_engine.sql` — routine tables, RLS, planner, the `hw-planner` cron (every 5 minutes), admin overview.
- `20261210000200_hafizul_waqt_branding.sql` — renames the stored portal name only where it still equals the old default.

Check: the workflow's last step shows `hw_planner_cron = 1` and `hw_activities_table = t`.

## 2. Edge Functions
Run **Deploy Supabase functions** (or `supabase functions deploy activity-action --no-verify-jwt` plus the notification functions).
New function: `activity-action` (one-tap answers inside notifications, signed links).

## 3. Secrets
Supabase → Edge Functions → Secrets (already present if prayer push works):
`CRON_SECRET`, `JAMAAT_ACTION_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `SITE_URL` (set to the live address, e.g. https://hafizul-waqt.vercel.app).

Vercel → Settings → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY` (unchanged).

## 4. GitHub sign-in
1. GitHub → Settings → Developer settings → OAuth Apps → New.
   Callback URL: `https://<project-ref>.supabase.co/auth/v1/callback`
2. Supabase → Authentication → Sign In / Providers → GitHub: paste Client ID and Client Secret, enable.
3. Supabase → Authentication → URL Configuration: add the live site to Redirect URLs (`https://hafizul-waqt.vercel.app/**`).

Check: sign out, open `/namaz/login`, press "GitHub দিয়ে চালিয়ে যান".

## 5. Verify the routine engine
1. Sign in, open **আমার ২৪ ঘণ্টা → রিমাইন্ডার**, allow notifications, send a test.
2. Add an activity 20 minutes from now with reminders 15, 10, 5 minutes before.
3. Admin → **আমার ২৪ ঘণ্টা** shows the queued reminders; "এখনই পরিকল্পনা চালান" plans immediately.
4. Close the app: the reminders still arrive (server push).
