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

## Notification Center (সব পোর্টাল-নোটিফিকেশন Message-এ)

- পুরোনো Bell আইকন সরানো হয়েছে। সব নোটিফিকেশন (নামাজ, সময়সূচি, রুটিন, টাস্ক, রিমাইন্ডার, অগ্রগতি, সিস্টেম আপডেট, অ্যাডমিন ঘোষণা) এখন **Message → নোটিফিকেশন** (`/messages/notifications`)-এ।
- পুরোনো লিংক `/namaz/inbox` ও `/namaz/inbox/:id` স্বয়ংক্রিয়ভাবে নতুন পেজে যায়, তাই ইমেইলের পুরোনো লিংকও কাজ করে।
- নোটিফিকেশন তৈরি, নামাজের হিসাব, রিমাইন্ডার শিডিউলিং, কিউ ও ডিসপ্যাচার আগের মতোই (নতুন cron নেই)। প্রতি নোটিফিকেশন একবারই সংরক্ষিত হয় (dedupe key), push/Gmail/in-app মিলিয়ে।
- প্রতিটি নোটিফিকেশনের ভেতরে **Delivery status**: push / Gmail / in-app কোনটি পাঠানো, ব্যর্থ বা অপেক্ষমাণ, আর push ফোনে পৌঁছেছে কি না (signed receipt, `push-receipt` function)।
- অফিশিয়াল চ্যাটে নোটিফিকেশনের কপি (`engine_delivery = mirror`) ডিফল্টে বন্ধ, যাতে একই নোটিফিকেশন দুইবার না দেখায়। অ্যাডমিন চাইলে Support Inbox → সেটিং থেকে চালু করতে পারেন।

## Secure Notification API (server-to-server)

```
POST https://<project>.supabase.co/functions/v1/notify-api
x-notify-key: <NOTIFY_API_SECRET>
{ "to": ["09000000001"] | "all", "title": "...", "body": "...", "link": "/routine",
  "kind": "system", "channels": ["push","in_app","email"], "key": "unique-id-123" }
```

- `key` প্রতিটি নোটিফিকেশনের জন্য ইউনিক; একই key আবার পাঠালে কিছুই দ্বিতীয়বার যায় না।
- Customer ID যেমন সংরক্ষিত তেমনই মেলানো হয় (বাংলা অঙ্ক ও স্পেস গ্রহণযোগ্য)। অচেনা ID `unknown`-এ ফেরত আসে।
- স্ট্যাটাস: `{ "action": "status", "key": "unique-id-123" }` → চ্যানেলভিত্তিক sent / failed / pending / ফোনে পৌঁছেছে।
- `NOTIFY_API_SECRET` "Setup HAFIZUL WAQT backend" workflow একবার তৈরি করে (প্রিন্ট হয় না)। শুধু সার্ভারে রাখুন, ব্রাউজারে কখনো নয়।

## Android অ্যাপ (APK)

- `android/` — Trusted Web Activity: পুরো পোর্টাল (নামাজ, রুটিন, Message, কল) অ্যাপের ভেতরে। Web Push Android নোটিফিকেশন হিসেবে আসে, অ্যাপ background বা বন্ধ থাকলেও (Chrome-এর notification delegation)।
- GitHub Actions → **Android APK**: main-এ `android/` বদলালে Artifact; `v1.2.0` ট্যাগ বা "Run workflow" দিলে GitHub Releases-এ ভার্সনসহ APK।
- সাইনিং কী রিপোজিটরি সিক্রেটে (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`)। এই কী বদলালে পুরোনো অ্যাপের ওপর আপডেট ইনস্টল হবে না।
- `/.well-known/assetlinks.json` (api/lib/handler.js) কী-এর SHA-256 দেয়; মিললে অ্যাপ ফুল-স্ক্রিন, না মিললে উপরে ছোট address bar দেখায়।
- শর্ত: ফোনে Chrome (বা TWA-সমর্থিত ব্রাউজার) থাকতে হবে; Android 13+-এ প্রথমবার নোটিফিকেশনের অনুমতি দিতে হবে। কিছু ফোন (Xiaomi/Oppo/Vivo) ব্যাটারি সেভারে Chrome-এর নোটিফিকেশন আটকায়: Settings → Apps → Chrome → Battery → No restrictions।

## TURN (কার্ড ছাড়া বিকল্প)

`messenger` function এই ক্রমে TURN খোঁজে: Cloudflare → Metered → নিজস্ব coturn (`TURN_SECRET` + `TURN_URLS`) → স্থির TURN (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`) → শুধু STUN (এটি relay নয়, Settings-এ "TURN নেই" দেখায়)।

- **নিজস্ব coturn (প্রস্তাবিত, কোনো তৃতীয় পক্ষের কার্ড লাগে না):** `infra/coturn/` — যেকোনো public IP-ওয়ালা VPS-এ `docker compose up -d`। একই র‍্যান্ডম secret `turnserver.conf`-এর `static-auth-secret` ও Supabase secret `TURN_SECRET`-এ; `TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:443?transport=tcp`। খরচ: VPS ভাড়া (সাধারণত মাসে প্রায় ৪–৬ ডলার) ও bandwidth; ভিডিও কল relay হলে প্রতি ঘণ্টায় প্রায় ০.৫–১ GB।
- **Metered Open Relay:** `METERED_DOMAIN`, `METERED_API_KEY` (GitHub secret দিলে setup workflow Supabase-এ কপি করে)। ফ্রি সীমা ও কার্ডের শর্ত সাইন-আপের সময় যাচাই করুন; বিভিন্ন সূত্রে তথ্য পরস্পরবিরোধী।
- যাচাই: Message → Settings → **TURN relay পরীক্ষা** শুধু relay দিয়ে দুইটি সংযোগ বানিয়ে ডেটা পাঠায়; সফল হলেই TURN সত্যিই কাজ করছে।
