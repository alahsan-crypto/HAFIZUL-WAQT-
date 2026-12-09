# Al Ahsan Messenger — কীভাবে কাজ করে ও কীভাবে চালু করবেন

ঠিকানা: `https://hafizul-waqt.vercel.app/messages`

## ১. লগইন ও আইডি
- মেসেঞ্জারের নিজস্ব লগইন নেই। HAFIZUL WAQT-এর Supabase সেশনই ব্যবহার হয় (`RequireUser`)। লগআউট করলে মেসেঞ্জারও বন্ধ।
- প্রতিটি প্রোফাইলের `member_id` স্থায়ী: `09` + ৯ অঙ্ক। ডাটাবেস sequence (`member_id_seq`) দিয়ে তৈরি হয়, তাই একসাথে অনেকে সাইন আপ করলেও একই আইডি দুজন পায় না। ট্রিগার আইডি বদলাতে দেয় না (সার্ভিস রোলও না)।
- `09000000000` অফিসিয়াল সিস্টেম অ্যাকাউন্ট; এর কোনো লগইন নেই।
- **পুরোনো ব্যবহারকারী:** তাদের পুরোনো নম্বর ঠিক রাখা হয়েছে (`HW-001001` → `09000001001`)। তাই নতুন sequence ১০০১-এর পর থেকে চলে, `09000000001` থেকে নয়। কারো নম্বর বদলায়নি, শেয়ার করা পুরোনো লিংকও কাজ করে।

## ২. ডাটাবেস (মাইগ্রেশন `20261213000100_al_ahsan_messenger.sql`)
- টেবিল: `chat_conversations` (system/direct/group), `chat_members`, `chat_messages`, `chat_reactions`, `chat_hidden_messages`, `chat_contacts`, `chat_blocks`, `chat_reports`, `chat_settings`, `chat_admin_replies`, `chat_calls`, `chat_call_participants`, `chat_call_signals`, `chat_system_outbox`।
- সব টেবিলে RLS: শুধু চ্যাটের সদস্যরা পড়তে পারে; লেখা হয় শুধু `chat_*` ফাংশন দিয়ে (রেট লিমিট: মিনিটে ৪০ মেসেজ, ঘণ্টায় ২০০ ফাইল)।
- ফাইল: প্রাইভেট bucket `chat-media`, পথ `<chat>/<uploader>/<file>`, সর্বোচ্চ ২৫ MB, SVG/HTML/প্রোগ্রাম ফাইল বন্ধ। লিংক signed ও স্বল্পমেয়াদি।
- রিমাইন্ডার মিরর: HAFIZUL WAQT ইঞ্জিন যে নোটিফিকেশন `in_app_notifications`-এ লেখে, তা একটি outbox দিয়ে অফিসিয়াল চ্যাটে আসে (`messenger-flush` ক্রন, প্রতি মিনিটে)। নামাজ/রুটিন ইঞ্জিনে কোনো পরিবর্তন হয়নি।

## ৩. নোটিফিকেশন ও কল
- নতুন মেসেজ/কল `notification_jobs`-এ যায়, আগের dispatcher Web Push পাঠায়; একই service worker (`/namaz-sw.js`) ব্যবহার হয়।
- কল: WebRTC; সিগন্যাল যায় ডাটাবেস + Realtime দিয়ে। Edge Function `messenger` STUN/TURN সার্ভার দেয়।
- **TURN ছাড়া** অনেক মোবাইল নেটওয়ার্কে কল কানেক্ট হয় না। তাই নিচের ধাপ ৪-এর TURN সেটআপ জরুরি।

## ৪. লাইভ চালু করার ধাপ (একবার)
1. PR merge করুন।
2. GitHub → **Actions → “Setup HAFIZUL WAQT backend” → Run workflow** (`site_url`: `https://hafizul-waqt.vercel.app`) — নতুন মাইগ্রেশন লাইভ ডাটাবেসে যাবে। তারপর **Actions → “Deploy Supabase functions”** — `messenger` ফাংশন ডিপ্লয় হবে।
3. TURN (যেকোনো একটি) — Supabase Dashboard → Edge Functions → Secrets:
   - Cloudflare: dash.cloudflare.com → Realtime → TURN Server → Create → `CLOUDFLARE_TURN_KEY_ID` ও `CLOUDFLARE_TURN_API_TOKEN`।
   - অথবা নিজের TURN: `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`।
4. VAPID, `CRON_SECRET`, `SITE_URL` আগের মতোই থাকবে — নতুন কিছু লাগবে না।
5. Supabase Dashboard → Database → Publications → `supabase_realtime`-এ মাইগ্রেশন নিজেই চ্যাট টেবিল যোগ করে; চাইলে মিলিয়ে দেখুন।
6. যাচাই: দুই ডিভাইসে দুই অ্যাকাউন্টে লগইন → একজন অন্যজনের আইডি লিখে মেসেজ, ছবি, ভয়েস, তারপর অডিও ও ভিডিও কল।

## ৫. টেস্ট
- `npm test` (Vitest), `npm run lint`, `npm run build`
- `npm run test:db` — লোকাল PostgreSQL-এ সব মাইগ্রেশন দুবার চালিয়ে RLS, আইডি, গ্রুপ, মিডিয়া, কল, সাপোর্ট ও ডেলিভারি পরীক্ষা করে।
