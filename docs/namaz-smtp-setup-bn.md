# Supabase Auth-এ নিজস্ব SMTP (Gmail) বসানোর ধাপ

সাইন-আপ যাচাই, পাসওয়ার্ড রিসেট ও ম্যাজিক লিংকের ইমেইল এখন Supabase-এর ডিফল্ট সার্ভার থেকে যায় (ঘণ্টায় মাত্র ২টি)। নিজের Gmail দিয়ে পাঠাতে:

1. Google অ্যাকাউন্টে **২-ধাপ যাচাই (2-Step Verification)** চালু করুন: https://myaccount.google.com/security
2. **App password** বানান: https://myaccount.google.com/apppasswords → নাম দিন "Supabase" → ১৬ অক্ষরের পাসওয়ার্ড কপি করুন। এটি কাউকে বা চ্যাটে দেবেন না।
3. Supabase Dashboard → আপনার প্রজেক্ট → **Authentication → Emails → SMTP Settings** → **Enable Custom SMTP** চালু করুন।
4. পূরণ করুন:
   - Sender email: আপনার Gmail ঠিকানা (যেমন GMAIL_SENDER-এ যেটা আছে)
   - Sender name: `আল আহসান নামাজ পোর্টাল`
   - Host: `smtp.gmail.com`
   - Port: `465`
   - Username: একই Gmail ঠিকানা
   - Password: ধাপ ২-এর App password
   - Minimum interval: `60` সেকেন্ড
5. **Save** চাপুন।
6. **Authentication → Rate Limits** → "Rate limit for sending emails" অন্তত `30` প্রতি ঘণ্টা করুন।
7. **Authentication → URL Configuration**:
   - Site URL: `https://alahsanonation-nu.vercel.app`
   - Redirect URLs-এ যোগ করুন: `https://alahsanonation-nu.vercel.app/**`
8. (ঐচ্ছিক) **Authentication → Emails → Templates**-এ "Confirm signup" ও "Reset password" টেমপ্লেটের লেখা বাংলায় করুন।
9. পরীক্ষা: নতুন একটি ইমেইল দিয়ে রেজিস্টার করুন অথবা "পাসওয়ার্ড ভুলে গেছি" চাপুন। Inbox ও Spam দুটোই দেখুন।

মনে রাখবেন: সাধারণ Gmail-এ দিনে মোট প্রায় ৫০০টি ইমেইল পাঠানো যায়। Auth ইমেইল আর রিমাইন্ডার ইমেইল একই সীমা থেকে খরচ হয়। অ্যাডমিনের "নোটিফিকেশন ও ইমেইল" পেজে রিমাইন্ডার ইমেইলের আজকের হিসাব দেখা যায়।
