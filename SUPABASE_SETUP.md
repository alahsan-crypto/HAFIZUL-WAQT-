# Supabase সেটআপ চেকলিস্ট (আল-আহসান নামাজ পোর্টাল)

পূর্ণ গাইড: [README.md → Supabase সেটআপ](README.md#৪-supabase-ডাটাবেস-সেটআপ)। এখানে শুধু চেকলিস্ট।

- [ ] Supabase প্রজেক্ট তৈরি
- [ ] নতুন প্রজেক্ট হলে `supabase/schema.sql` একবার চালানো
- [ ] `supabase/migrations/` এর সব ফাইল নামের ক্রমে চালানো (অথবা GitHub Actions → “Setup Namaz backend”)
- [ ] বিশেষ করে নিরাপত্তা মাইগ্রেশন `20261205000300_lock_legacy_tables.sql` চালানো হয়েছে
- [ ] Authentication → URL Configuration
  - Site URL: `https://alahsanonation-nu.vercel.app`
  - Redirect URLs: `https://alahsanonation-nu.vercel.app/**` (লোকালে কাজ করলে `http://localhost:5173/**`)
- [ ] Authentication → Providers → Google চালু
- [ ] Edge Functions ডিপ্লয় (GitHub Actions → “Deploy Supabase functions”)
- [ ] Vercel-এ এনভায়রনমেন্ট ভেরিয়েবল: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (প্রস্তাবিত), `VITE_VAPID_PUBLIC_KEY`

> পুরোনো অনুদান সংক্রান্ত ভেরিয়েবল (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `ADMIN_PASSWORD`) আর লাগে না; Vercel থেকে মুছে দিতে পারেন।
