-- =====================================================================
-- Al Ahsan Namaz Portal — only the super admin is an admin; automatic
-- emails through Gmail: prayed thanks, welcome, nasihat setting.
-- Additive and safe to re-run.
--  * is_admin() and can_manage_mosque() now mean the super admin only.
--    Every RLS policy and admin RPC that calls them is narrowed by this,
--    so the sub-admin and mosque-manager roles no longer grant access.
--  * admin_set_role() can no longer grant the sub-admin role.
--  * Thanks email is queued by the database when a prayer is marked done.
--  * Welcome email is queued once, on the first sign-in.
-- =====================================================================

-- ---------- 1. Only the super admin has admin access ----------
create or replace function public.is_admin(_user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin(_user_id)
$$;

create or replace function public.can_manage_mosque(_mosque_id uuid, _user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin(_user_id)
$$;

create or replace function public.admin_set_role(_target uuid, _role public.app_role, _grant boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  raise exception 'sub-admin roles are disabled: only the super admin can use the admin panel'
    using errcode = '42501';
end $$;

-- ---------- 2. Prayed thanks (Gmail), queued by the database ----------
-- Fires when a prayer is marked done: a jamaat answer "prayed", or a tracker
-- entry on_time / late / qada. "Going" is not yet prayed and sends nothing.
create or replace function public.enqueue_prayed_thanks()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _prayed boolean;
  _pref public.notification_preferences%rowtype;
begin
  if tg_table_name = 'jamaat_responses' then
    _prayed := new.response = 'prayed';
  else
    _prayed := new.status in ('on_time', 'late', 'qada');
  end if;
  if not _prayed then return new; end if;

  select * into _pref from public.notification_preferences where user_id = new.user_id;
  if not found or not _pref.email_enabled or _pref.email_consent_at is null or _pref.admin_paused then
    return new;
  end if;

  insert into public.notification_jobs
    (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
  values (
    new.user_id, 'email', 'prayed_thanks', 'prayed_thanks',
    jsonb_build_object('prayer', new.prayer::text, 'date', new.prayer_date::text, 'language', _pref.language),
    now(), 'thanks:' || new.user_id || ':' || new.prayer_date || ':' || new.prayer::text, 1
  )
  on conflict (idempotency_key) do nothing;
  return new;
end $$;

drop trigger if exists trg_jamaat_responses_thanks on public.jamaat_responses;
create trigger trg_jamaat_responses_thanks after insert or update on public.jamaat_responses
  for each row execute function public.enqueue_prayed_thanks();

drop trigger if exists trg_prayer_tracking_thanks on public.prayer_tracking;
create trigger trg_prayer_tracking_thanks after insert or update on public.prayer_tracking
  for each row execute function public.enqueue_prayed_thanks();

-- ---------- 3. Welcome email on the first sign-in ----------
alter table public.profiles add column if not exists welcome_sent_at timestamptz;

-- Called by the app right after a signed-in session starts. Idempotent: the
-- first call claims the welcome, later calls return false.
create or replace function public.claim_welcome_email()
returns boolean language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid();
  _lang text;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  update public.profiles set welcome_sent_at = now()
   where id = _uid and welcome_sent_at is null and email is not null;
  if not found then return false; end if;

  select language into _lang from public.notification_preferences where user_id = _uid;
  insert into public.notification_jobs
    (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
  values (_uid, 'email', 'welcome', 'welcome', jsonb_build_object('language', coalesce(_lang, 'bn')), now(),
          'welcome:' || _uid, 3)
  on conflict (idempotency_key) do nothing;
  return true;
end $$;

revoke execute on function public.claim_welcome_email() from public, anon;
grant execute on function public.claim_welcome_email() to authenticated;

-- ---------- 4. Nasihat interval (minutes) in the admin's reminder rule ----------
update public.platform_settings
   set value = jsonb_build_object('nasihat_interval_minutes', 15) || value
 where key = 'jamaat_reminders' and not (value ? 'nasihat_interval_minutes');

-- ---------- 5. Templates: adhan call, nasihat, thanks, welcome ----------
insert into public.notification_templates (template_key, language, title, body) values
  ('jamaat_adhan', 'bn', '🕌 আযান হচ্ছে — {{prayer}}-এর জামাত {{minutes}} মিনিট পর',
   'আসসালামু আলাইকুম। {{location}}-এ {{prayer}}-এর আযান হচ্ছে, জামাত {{time}}-এ। আযান শুনুন, অজু করে নামাজের প্রস্তুতি নিন।'),
  ('jamaat_adhan', 'en', '🕌 Adhan — {{prayer}} jamaat in {{minutes}} minutes',
   'Assalamu alaikum. The adhan for {{prayer}} is being called at {{location}}. Jamaat is at {{time}}. Listen to the adhan, make wudu and get ready.')
on conflict (template_key, language) do nothing;

insert into public.email_templates (template_key, language, subject, html_body, text_body) values
  ('jamaat_adhan', 'bn', '🕌 আযান: {{prayer}}-এর জামাত {{minutes}} মিনিট পর',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">আযান ও নামাজের প্রস্তুতি</h2><p style="font-size:16px;color:#333">আসসালামু আলাইকুম। {{location}}-এ {{prayer}}-এর আযান হচ্ছে, জামাত {{time}}-এ। অজু করে নামাজের প্রস্তুতি নিন।</p><p style="font-size:12px;color:#6b7280;margin-top:24px">আল আহসান নামাজ পোর্টাল · <a href="{{manage_url}}">নোটিফিকেশন সেটিংস</a></p></div>',
   'আসসালামু আলাইকুম। {{location}}-এ {{prayer}}-এর আযান হচ্ছে, জামাত {{time}}-এ। অজু করে নামাজের প্রস্তুতি নিন।' || chr(10) || chr(10) || '{{manage_url}}'),
  ('jamaat_adhan', 'en', '🕌 Adhan: {{prayer}} jamaat in {{minutes}} minutes',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">Adhan and prayer preparation</h2><p style="font-size:16px;color:#333">Assalamu alaikum. The adhan for {{prayer}} is being called at {{location}}. Jamaat is at {{time}}. Make wudu and get ready.</p><p style="font-size:12px;color:#6b7280;margin-top:24px">Al Ahsan Namaz Portal · <a href="{{manage_url}}">Notification settings</a></p></div>',
   'Assalamu alaikum. The adhan for {{prayer}} is being called at {{location}}. Jamaat is at {{time}}. Make wudu and get ready.' || chr(10) || chr(10) || '{{manage_url}}'),
  ('nasihat', 'bn', 'নসিহত: {{prayer}} নামাজ আদায় করেছেন কি?',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">নামাজের প্রতি একটু মনোযোগ</h2><p style="font-size:16px;color:#333">আসসালামু আলাইকুম। {{prayer}}-এর জামাতের সময় পার হয়ে গেছে। নামাজ আল্লাহর কাছে সবচেয়ে প্রিয় আমলগুলোর একটি এবং এর হিসাব সবার আগে দিতে হবে। যদি নামাজ আদায় করে থাকেন, পোর্টালে নামাজ পড়েছি বলে চিহ্নিত করুন। না পড়ে থাকলে এখনই আদায় করে নিন।</p><p style="font-size:12px;color:#6b7280;margin-top:24px">আল আহসান নামাজ পোর্টাল · <a href="{{manage_url}}">নোটিফিকেশন সেটিংস</a></p></div>',
   'আসসালামু আলাইকুম। {{prayer}}-এর জামাতের সময় পার হয়ে গেছে। যদি নামাজ আদায় করে থাকেন, পোর্টালে নামাজ পড়েছি বলে চিহ্নিত করুন। না পড়ে থাকলে এখনই আদায় করে নিন।' || chr(10) || chr(10) || '{{manage_url}}'),
  ('nasihat', 'en', 'Reminder: did you pray {{prayer}}?',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">A gentle reminder about prayer</h2><p style="font-size:16px;color:#333">Assalamu alaikum. The jamaat time for {{prayer}} has passed. Prayer is among the most beloved acts to Allah and will be the first thing we are accountable for. If you have prayed, mark it as prayed in the portal. If not, pray now.</p><p style="font-size:12px;color:#6b7280;margin-top:24px">Al Ahsan Namaz Portal · <a href="{{manage_url}}">Notification settings</a></p></div>',
   'Assalamu alaikum. The jamaat time for {{prayer}} has passed. If you have prayed, mark it as prayed in the portal. If not, pray now.' || chr(10) || chr(10) || '{{manage_url}}'),
  ('prayed_thanks', 'bn', 'মাশাআল্লাহ! {{prayer}} নামাজ আদায়ের জন্য অভিনন্দন',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#16a34a;margin:0 0 12px">মাশাআল্লাহ! 🤲</h2><p style="font-size:16px;color:#333">আপনি {{prayer}} নামাজ আদায় করেছেন, আলহামদুলিল্লাহ। নামাজ দ্বীনের স্তম্ভ। নিয়মিত জামাতে নামাজ আদায়ের অভ্যাস আপনার ঈমান ও জীবনে বরকত আনুক। আল্লাহ আপনার ইবাদত কবুল করুন।</p><p style="font-size:12px;color:#6b7280;margin-top:24px">আল আহসান নামাজ পোর্টাল · <a href="{{manage_url}}">নোটিফিকেশন সেটিংস</a></p></div>',
   'মাশাআল্লাহ! আপনি {{prayer}} নামাজ আদায় করেছেন, আলহামদুলিল্লাহ। আল্লাহ আপনার ইবাদত কবুল করুন।' || chr(10) || chr(10) || '{{manage_url}}'),
  ('prayed_thanks', 'en', 'MashaAllah! Well done on praying {{prayer}}',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#16a34a;margin:0 0 12px">MashaAllah! 🤲</h2><p style="font-size:16px;color:#333">Alhamdulillah, you have prayed {{prayer}}. Prayer is the pillar of the religion. May regular prayer in jamaat bring barakah to your faith and your life. May Allah accept your worship.</p><p style="font-size:12px;color:#6b7280;margin-top:24px">Al Ahsan Namaz Portal · <a href="{{manage_url}}">Notification settings</a></p></div>',
   'MashaAllah! Alhamdulillah, you have prayed {{prayer}}. May Allah accept your worship.' || chr(10) || chr(10) || '{{manage_url}}'),
  ('welcome', 'bn', 'আল আহসান নামাজ পোর্টালে স্বাগতম',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">আসসালামু আলাইকুম, স্বাগতম! 🕌</h2><p style="font-size:16px;color:#333">আল আহসান নামাজ পোর্টালে আপনার অ্যাকাউন্ট তৈরি হয়েছে। নামাজের ওয়াক্ত, জামাত ও আযানের সময়সূচি দেখতে এবং নামাজের হিসাব রাখতে পোর্টালে লগইন করে থাকুন। আল্লাহ আমাদের সবাইকে নামাজে অটল রাখুন।</p><p style="font-size:12px;color:#6b7280;margin-top:24px">আল আহসান নামাজ পোর্টাল · <a href="{{manage_url}}">নোটিফিকেশন সেটিংস</a></p></div>',
   'আসসালামু আলাইকুম, আল আহসান নামাজ পোর্টালে স্বাগতম। আল্লাহ আমাদের সবাইকে নামাজে অটল রাখুন।' || chr(10) || chr(10) || '{{manage_url}}'),
  ('welcome', 'en', 'Welcome to Al Ahsan Namaz Portal',
   '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#4A90E2;margin:0 0 12px">Assalamu alaikum, welcome! 🕌</h2><p style="font-size:16px;color:#333">Your Al Ahsan Namaz Portal account is ready. Sign in to see prayer times, jamaat and adhan schedules and to keep your prayer record. May Allah keep us all steadfast in prayer.</p><p style="font-size:12px;color:#6b7280;margin-top:24px">Al Ahsan Namaz Portal · <a href="{{manage_url}}">Notification settings</a></p></div>',
   'Assalamu alaikum, welcome to Al Ahsan Namaz Portal. May Allah keep us all steadfast in prayer.' || chr(10) || chr(10) || '{{manage_url}}')
on conflict (template_key, language) do nothing;
