-- =====================================================================
-- Al Ahsan Namaz Portal — admin notification rules, scheduled announcements
-- with channels, Gmail daily limit, adhan audio uploads.
-- Additive only and safe to re-run: no data is deleted, no column dropped.
--  * notification_rules: per-prayer rules (waqt/jamaat, push/email, offset,
--    repeats, text, buttons, adhan). Only the super admin reads or writes.
--  * Editing, switching off or deleting a rule cancels its waiting messages.
--  * Marking a prayer done (tracker or "পড়েছি") stops that prayer's
--    remaining rule reminders.
--  * announcements: channels and cancelled_at (cancel a scheduled one).
--  * email_limits setting (Gmail daily limit, default 500).
--  * adhan-audio storage bucket (public read, super admin upload).
-- =====================================================================

-- ---------- 1. notification_rules ----------
create table if not exists public.notification_rules (
  id uuid primary key default gen_random_uuid(),
  prayer text not null check (prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah')),
  rule_type text not null default 'waqt' check (rule_type in ('waqt', 'jamaat')),
  channels text[] not null default array['push']::text[]
    check (cardinality(channels) between 1 and 2 and channels <@ array['push', 'email']::text[]),
  offset_minutes integer not null default 0 check (offset_minutes between -240 and 240),
  repeat_count integer not null default 1 check (repeat_count between 1 and 30),
  repeat_interval_minutes integer not null default 5 check (repeat_interval_minutes between 1 and 180),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 1000),
  nasihat text check (nasihat is null or char_length(nasihat) <= 2000),
  email_subject text check (email_subject is null or char_length(email_subject) <= 160),
  buttons jsonb not null default '[]'::jsonb check (jsonb_typeof(buttons) = 'array' and jsonb_array_length(buttons) <= 2),
  adhan_audio_url text,
  adhan_play text not null default 'none' check (adhan_play in ('none', 'first', 'at_time', 'all')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_notification_rules_prayer on public.notification_rules (prayer, sort_order);

alter table public.notification_rules enable row level security;
revoke all on public.notification_rules from anon;
grant select, insert, update, delete on public.notification_rules to authenticated;
grant all on public.notification_rules to service_role;
drop policy if exists rules_super_admin on public.notification_rules;
create policy rules_super_admin on public.notification_rules for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- A content change bumps the version (waiting messages of the old version stop).
create or replace function public.notification_rules_bump()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if (new.prayer, new.rule_type, new.channels, new.offset_minutes, new.repeat_count, new.repeat_interval_minutes,
      new.title, new.body, new.nasihat, new.email_subject, new.buttons, new.adhan_audio_url, new.adhan_play, new.is_active)
     is distinct from
     (old.prayer, old.rule_type, old.channels, old.offset_minutes, old.repeat_count, old.repeat_interval_minutes,
      old.title, old.body, old.nasihat, old.email_subject, old.buttons, old.adhan_audio_url, old.adhan_play, old.is_active) then
    new.version := old.version + 1;
  end if;
  return new;
end $$;
drop trigger if exists trg_notification_rules_bump on public.notification_rules;
create trigger trg_notification_rules_bump before update on public.notification_rules
  for each row execute function public.notification_rules_bump();

-- Edited, switched off or deleted → cancel that rule's waiting messages.
-- (The scheduler then plans the new version on its next run.)
create or replace function public.notification_rules_cancel_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or new.version <> old.version or new.is_active is distinct from old.is_active then
    update public.notification_jobs
       set status = 'cancelled',
           last_error = case when tg_op = 'DELETE' then 'নিয়ম মুছে ফেলা হয়েছে' else 'নিয়ম বদলানো হয়েছে' end,
           locked_at = null
     where status in ('pending', 'retry')
       and kind in ('rule_reminder', 'rule_snooze')
       and payload->>'rule_id' = old.id::text;
  end if;
  return null;
end $$;
drop trigger if exists trg_notification_rules_cancel on public.notification_rules;
create trigger trg_notification_rules_cancel after update or delete on public.notification_rules
  for each row execute function public.notification_rules_cancel_jobs();

-- ---------- 2. Prayer marked done → stop that prayer's rule reminders ----------
create or replace function public.stop_rule_reminders_when_prayed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('on_time', 'late', 'qada', 'jamaat') then
    update public.notification_jobs
       set status = 'cancelled', last_error = 'নামাজ পড়া হয়েছে বলে চিহ্নিত', locked_at = null
     where user_id = new.user_id
       and status in ('pending', 'retry')
       and kind in ('rule_reminder', 'rule_snooze')
       and payload->>'date' = new.prayer_date::text
       and payload->>'prayer' = new.prayer::text;
  end if;
  return null;
end $$;
drop trigger if exists trg_tracking_stop_rule_reminders on public.prayer_tracking;
create trigger trg_tracking_stop_rule_reminders after insert or update of status on public.prayer_tracking
  for each row execute function public.stop_rule_reminders_when_prayed();

-- Speeds up the "same user, date, prayer" cancellation above.
create index if not exists idx_jobs_rule_pending on public.notification_jobs (user_id, (payload->>'date'), (payload->>'prayer'))
  where status in ('pending', 'retry');

-- ---------- 3. Announcements: channels and cancel ----------
alter table public.announcements add column if not exists channels text[] not null default array['in_app', 'email', 'push']::text[];
alter table public.announcements add column if not exists cancelled_at timestamptz;
alter table public.announcements drop constraint if exists announcements_channels_check;
alter table public.announcements add constraint announcements_channels_check
  check (cardinality(channels) between 1 and 3 and channels <@ array['in_app', 'email', 'push']::text[]);

drop policy if exists ann_public_read on public.announcements;
create policy ann_public_read on public.announcements for select to anon, authenticated
  using ((is_published and cancelled_at is null and starts_at <= now() and (ends_at is null or ends_at > now())) or public.is_admin());

create or replace function public.announcements_cancel_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.cancelled_at is not null and old.cancelled_at is null then
    update public.notification_jobs
       set status = 'cancelled', last_error = 'অ্যাডমিন ঘোষণা বাতিল করেছেন', locked_at = null
     where status in ('pending', 'retry') and kind = 'announcement' and payload->>'announcement_id' = new.id::text;
  end if;
  return null;
end $$;
drop trigger if exists trg_announcements_cancel on public.announcements;
create trigger trg_announcements_cancel after update of cancelled_at on public.announcements
  for each row execute function public.announcements_cancel_jobs();

-- ---------- 4. Settings: Gmail daily limit ----------
insert into public.platform_settings (key, value, is_public) values
  ('email_limits', '{"daily_limit": 500}'::jsonb, false)
on conflict (key) do nothing;

-- ---------- 5. Example rules (switched OFF until the admin turns them on) ----------
-- While every rule is off, the existing reminders keep running unchanged.
insert into public.notification_rules (prayer, rule_type, channels, offset_minutes, repeat_count, repeat_interval_minutes,
  title, body, nasihat, email_subject, buttons, adhan_play, is_active, sort_order)
select v.prayer, v.rule_type, v.channels, v.offset_minutes, v.repeat_count, v.repeat_interval_minutes,
       v.title, v.body, v.nasihat, v.email_subject, v.buttons, v.adhan_play, false, v.sort_order
  from (values
    ('fajr', 'waqt', array['push']::text[], 0, 1, 5, '🕌 {{prayer}}-এর ওয়াক্ত শুরু', '{{prayer}}-এর সময় হয়েছে ({{time}})। ঘুমের চেয়ে নামাজ উত্তম।', null, null,
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":10}]'::jsonb, 'at_time', 1),
    ('dhuhr', 'waqt', array['push']::text[], 0, 1, 5, '🕌 {{prayer}}-এর ওয়াক্ত শুরু', '{{prayer}}-এর সময় হয়েছে ({{time}})। নামাজের প্রস্তুতি নিন।', null, null,
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":10}]'::jsonb, 'at_time', 2),
    ('asr', 'waqt', array['push']::text[], 0, 1, 5, '🕌 {{prayer}}-এর ওয়াক্ত শুরু', '{{prayer}}-এর সময় হয়েছে ({{time}})।', null, null,
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":10}]'::jsonb, 'at_time', 3),
    ('maghrib', 'waqt', array['push']::text[], 0, 1, 5, '🕌 {{prayer}}-এর ওয়াক্ত শুরু', '{{prayer}}-এর সময় হয়েছে ({{time}})। মাগরিবের সময় অল্প, দেরি করবেন না।', null, null,
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":5}]'::jsonb, 'at_time', 4),
    ('isha', 'waqt', array['push']::text[], 0, 1, 5, '🕌 {{prayer}}-এর ওয়াক্ত শুরু', '{{prayer}}-এর সময় হয়েছে ({{time}})।', null, null,
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":10}]'::jsonb, 'at_time', 5),
    ('jumuah', 'jamaat', array['push', 'email']::text[], -30, 3, 10, '🕌 জুমার জামাত {{time}}-এ', 'জুমার জামাতের আর {{minutes}} মিনিট বাকি। আগে আগে মসজিদে যান।',
      'জুমার দিনে আগে মসজিদে যাওয়া, গোসল করা ও সূরা কাহফ পড়ার অনেক ফজিলত রয়েছে।', 'জুমার জামাত {{time}}-এ — আল আহসান নামাজ পোর্টাল',
      '[{"label":"পড়েছি","action":"prayed"},{"label":"পরে মনে করান","action":"snooze","snooze_minutes":10}]'::jsonb, 'none', 6)
  ) as v(prayer, rule_type, channels, offset_minutes, repeat_count, repeat_interval_minutes, title, body, nasihat, email_subject, buttons, adhan_play, sort_order)
 where not exists (select 1 from public.notification_rules);

-- ---------- 6. Adhan audio uploads (Supabase Storage) ----------
-- Skipped where the storage schema does not exist (local test databases).
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('adhan-audio', 'adhan-audio', true, 10485760, array['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/mp4', 'audio/x-m4a', 'audio/webm'])
  on conflict (id) do nothing;
  execute 'drop policy if exists adhan_audio_public_read on storage.objects';
  execute $p$create policy adhan_audio_public_read on storage.objects for select to anon, authenticated using (bucket_id = 'adhan-audio')$p$;
  execute 'drop policy if exists adhan_audio_admin_insert on storage.objects';
  execute $p$create policy adhan_audio_admin_insert on storage.objects for insert to authenticated with check (bucket_id = 'adhan-audio' and public.is_super_admin())$p$;
  execute 'drop policy if exists adhan_audio_admin_update on storage.objects';
  execute $p$create policy adhan_audio_admin_update on storage.objects for update to authenticated using (bucket_id = 'adhan-audio' and public.is_super_admin())$p$;
  execute 'drop policy if exists adhan_audio_admin_delete on storage.objects';
  execute $p$create policy adhan_audio_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'adhan-audio' and public.is_super_admin())$p$;
end $$;

-- ---------- 7. Default mosque in one step (super admin) ----------
-- Clears the old default and sets the new one together; null clears it.
create or replace function public.admin_set_default_mosque(_mosque uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then
    raise exception 'only the super admin can set the default mosque' using errcode = '42501';
  end if;
  update public.mosques set is_default = false where is_default and (_mosque is null or id <> _mosque);
  if _mosque is not null then
    update public.mosques set is_default = true, is_active = true where id = _mosque;
    if not found then raise exception 'mosque not found' using errcode = 'P0002'; end if;
  end if;
end $$;
revoke all on function public.admin_set_default_mosque(uuid) from public, anon;
grant execute on function public.admin_set_default_mosque(uuid) to authenticated;
