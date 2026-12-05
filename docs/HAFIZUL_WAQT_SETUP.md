# HAFIZUL WAQT – حَافِظُ الْوَقْتِ : সেটআপ ও ডিপ্লয় গাইড

এই গাইডে কোড ছাড়া বাকি যা যা বাইরে থেকে চালু করতে হবে, ঠিক কোন ড্যাশবোর্ডের কোন ঘরে কী দিতে হবে — সব আছে।
ক্রম মেনে করুন। প্রতিটি ধাপ আবার করলেও ক্ষতি নেই।

> লাইভ সাইট: `https://hafizul-waqt.vercel.app` — ডোমেইন বদলালে নিচের সব জায়গায় সেটাই দিন।

---

## ০. সিস্টেম কীভাবে চলে (এক নজরে)

```
ব্যবহারকারী কাজ যোগ করে ──► hw_activities
                                │  (প্রতি ৫ মিনিটে pg_cron: hw-planner → hw_tick())
                                ▼
                hw_occurrences (প্রতিটি দিনের কাজ) + notification_jobs (রিমাইন্ডার কিউ)
                                │  (প্রতি মিনিটে pg_cron → Edge Function notification-dispatcher)
                                ▼
     Web Push (VAPID) → ডিভাইস নোটিফিকেশন (/sw.js)   +   অ্যাপ ইনবক্স   +   (ঐচ্ছিক) Gmail
                                │
     নোটিফিকেশনের বোতাম (শুরু করেছি / পরে মনে করান / হয়নি) → Edge Function activity-action (signed token)
                                ▼
          hw_respond / hw_submit_feedback → ইতিহাস, টাইমলাইন, বিশ্লেষণ
```

- **ডুপ্লিকেট রোধ:** প্রতিটি রিমাইন্ডারের `idempotency_key` ইউনিক; পাঠানোর মুহূর্তে আবার দেখা হয় উত্তর দেওয়া হয়েছে কি না, কাজ বদলেছে/থেমেছে/সরেছে কি না (`hwSkipReason`)।
- **রিট্রাই:** পাঠাতে ব্যর্থ হলে `retry` অবস্থায় যায়, পিছিয়ে আবার চেষ্টা; মৃত subscription নিজে থেকে বন্ধ হয়।
- **মিস হওয়া রিমাইন্ডার:** সার্ভার বন্ধ থাকলে পুরোনো রিমাইন্ডার দেরিতে না পাঠিয়ে বাদ দেওয়া হয় (`HW_STALE_MINUTES`), কিন্তু শুরুর/শেষের প্রশ্ন বেশিক্ষণ বৈধ থাকে।
- **লগ:** প্রতিটি পাঠানো/বাদ/ব্যর্থ বার্তা `notification_logs`-এ — অ্যাপের *নোটিফিকেশন* পেজে নিজের লগ দেখা যায়।
- **কখনো নিজে থেকে "সম্পন্ন" ধরা হয় না** — শুধু ব্যবহারকারীর উত্তরেই সম্পন্ন/অসম্পূর্ণ হয়; উত্তর না দিলে "রিপোর্ট দেওয়া হয়নি" বা "মিস"।

---

## ১. Supabase: ডাটাবেস, cron ও Edge Functions

### সহজ উপায় (GitHub Actions — ফোন থেকেও চলে)
1. GitHub রিপোজিটরি → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_ACCESS_TOKEN` = supabase.com → Account → **Access Tokens** → Generate new token
   - `SUPABASE_PROJECT_REF` = আপনার Supabase প্রজেক্ট URL-এর `https://<এই অংশ>.supabase.co`
2. **Actions → "Setup HAFIZUL WAQT backend" → Run workflow** (`site_url` = `https://hafizul-waqt.vercel.app`)।
   এটি সব মাইগ্রেশন চালায় (পুরোনো ব্যবহারকারী/নামাজের ডাটা মুছে না), `CRON_SECRET`, `JAMAAT_ACTION_SECRET`, `SITE_URL`, VAPID কী তৈরি করে, Vault-এ cron-এর URL/secret বসায়।
   শেষে **Summary**-তে `VAPID_PUBLIC_KEY` দেখাবে — এটা কপি করুন (ধাপ ৩-এ লাগবে)। VAPID আগে থেকে থাকলে Supabase → Edge Functions → Secrets-এ `VAPID_PUBLIC_KEY`-এর মান দেখুন।
3. **Actions → "Deploy Supabase functions" → Run workflow** — Edge Functions ডিপ্লয় হয়।

### হাতে করতে চাইলে
```bash
supabase link --project-ref <ref>
supabase db push                       # supabase/migrations/* চালায়
npx web-push generate-vapid-keys       # একবার
supabase secrets set CRON_SECRET=<random> JAMAAT_ACTION_SECRET=<random> \
  VAPID_PUBLIC_KEY=<pub> VAPID_PRIVATE_KEY=<priv> VAPID_SUBJECT=mailto:you@example.com \
  SITE_URL=https://hafizul-waqt.vercel.app
supabase functions deploy jamaat-respond rule-action activity-action --no-verify-jwt
supabase functions deploy notification-scheduler notification-dispatcher notification-test admin-notify
```
তারপর SQL Editor-এ (একই `CRON_SECRET`):
```sql
select vault.create_secret('https://<ref>.supabase.co', 'namaz_project_url');
select vault.create_secret('<CRON_SECRET-এর মান>', 'namaz_cron_secret');
```
Database → Extensions-এ `pg_cron` ও `pg_net` চালু থাকতে হবে।

### যাচাই
SQL Editor-এ:
```sql
select jobname, schedule from cron.job order by 1;   -- hw-planner, namaz-dispatcher… থাকবে
select to_regclass('public.hw_activities');          -- null নয়
```

---

## ২. লগইন: Google ও GitHub

### Supabase URL Configuration
Supabase → **Authentication → URL Configuration**
- **Site URL:** `https://hafizul-waqt.vercel.app`
- **Redirect URLs:** `https://hafizul-waqt.vercel.app/**` এবং (লোকালে) `http://localhost:5173/**`

### Google (আগে থেকে চালু থাকলে শুধু যাচাই করুন)
1. Google Cloud Console → **APIs & Services → Credentials → Create credentials → OAuth client ID** → Web application
2. **Authorized redirect URI:** `https://<ref>.supabase.co/auth/v1/callback`
3. Supabase → **Authentication → Sign In / Providers → Google** → Enable → Client ID ও Client Secret বসান → Save

### GitHub (নতুন)
1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**
   - Application name: `HAFIZUL WAQT`
   - Homepage URL: `https://hafizul-waqt.vercel.app`
   - **Authorization callback URL:** `https://<ref>.supabase.co/auth/v1/callback`
2. Register → **Client ID** কপি করুন → **Generate a new client secret** → কপি করুন
3. Supabase → **Authentication → Sign In / Providers → GitHub** → Enable → Client ID ও Client Secret বসান → Save

একই ইমেইলের Google ও GitHub অ্যাকাউন্ট Supabase নিজে একই ব্যবহারকারীর সাথে যুক্ত করে (verified email হলে)।

---

## ৩. Vercel

Vercel → প্রজেক্ট → **Settings → Environment Variables** (Production + Preview):

| নাম | মান কোথা থেকে |
|---|---|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys → publishable / anon |
| `VITE_VAPID_PUBLIC_KEY` | ধাপ ১-এর `VAPID_PUBLIC_KEY` (Supabase-এর মানের সাথে **হুবহু এক** হতে হবে) |
| `SUPABASE_URL` | উপরের Project URL |
| `SUPABASE_ANON_KEY` | উপরের publishable / anon কী |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → API Keys → secret / service_role (**গোপন**) |
| `SUPER_ADMIN_EMAIL` | ঐচ্ছিক |

ভেরিয়েবল বদলানোর পর **Deployments → Redeploy** করুন (VITE_ মানগুলো বিল্ডের সময় ঢোকে)।
`vercel.json` `/sw.js`-কে ক্যাশ ছাড়া ও পুরো সাইটের scope-এ পরিবেশন করে — এটাই অ্যাপ বন্ধ থাকলেও নোটিফিকেশন আসার মূল চাবি।

---

## ৪. আসল নোটিফিকেশন যাচাই

1. সাইটে লগইন → **নোটিফিকেশন** পেজ → **নোটিফিকেশন চালু করুন** → ব্রাউজারের অনুমতি **Allow**।
2. **টেস্ট পাঠান** চাপুন — সার্ভার থেকে আসল push যায়; ফলাফলে কয়টি ডিভাইসে পৌঁছেছে দেখাবে।
3. ট্যাব বন্ধ করে ৫–১০ মিনিট পরের একটা কাজ যোগ করুন (অগ্রিম ৫ মিনিট) — নির্ধারিত সময়ে ডিভাইসে নোটিফিকেশন আসবে।

ডিভাইসের সীমাবদ্ধতা (কোডে নয়, প্ল্যাটফর্মে):
- **Android Chrome:** সবচেয়ে ভালো কাজ করে। ব্যাটারি সেভার/“Optimize” থেকে Chrome বাদ দিন; সাইট সেটিংসে Notifications → Allow।
- **iPhone/iPad (iOS 16.4+):** Safari-তে **Share → Add to Home Screen** করে হোম স্ক্রিনের আইকন থেকে খুলে তারপর অনুমতি দিন — নইলে iOS push দেয় না।
- **ডেস্কটপ:** ব্রাউজার সম্পূর্ণ বন্ধ থাকলে অনেক OS-এ push আসে না; ব্রাউজার ব্যাকগ্রাউন্ডে চালু রাখুন।
- শব্দ/ভাইব্রেশন ব্রাউজার ও OS-এর অনুমতির উপর নির্ভর করে।

---

## ৫. পরিবেশ ভেরিয়েবলের পূর্ণ তালিকা
দেখুন [`.env.example`](../.env.example) — প্রতিটির উদ্দেশ্য ও কোথায় বসবে লেখা আছে। গোপন মান কখনো `VITE_` দিয়ে শুরু করবেন না এবং GitHub-এ commit করবেন না।

## ৬. টেস্ট চালানো
```bash
npm ci
npm test          # Vitest: রিমাইন্ডার পরিকল্পনা, টাইমজোন, পুনরাবৃত্তি, ডুপ্লিকেট রোধ, টোকেন, নামাজ…
npm run lint
npm run build
# ডাটাবেস (RLS + রিমাইন্ডার ইঞ্জিন), লোকাল PostgreSQL লাগবে:
PGHOST=/tmp PGPORT=5432 PGUSER=postgres supabase/tests/run_db_tests.sh
```
