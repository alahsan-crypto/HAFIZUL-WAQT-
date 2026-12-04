-- =====================================================================
-- Al Ahsan Namaz Portal — admin "ওয়াক্ত" sections.
-- Additive only and safe to re-run: no row is deleted, no column dropped.
--  * notification_rules: Iftar joins Fajr … Isha and Jumu'ah; buttons may
--    use "later" (পড়ে নিব) and "done" (ইফতার করেছি).
--  * One message belongs to one tab: "নোটিফিকেশন" (push) or "জিমেইল"
--    (email). Older rules that used both are split into two rows (the
--    original keeps push, an identical copy takes email), so nothing is lost.
--  * notification_sections: per section + tab on/off switch and the
--    "পড়ে নিব" follow-up (text, nasihat, how many times, how often).
--  * Follow-ups stop when the prayer is marked done, like reminders.
--  * Old automatic reminders are brought into the sections as switched-OFF
--    messages, so the running behaviour does not change until the admin
--    turns them on.
--  * admin_announcement_history / admin_delivery_report for the admin pages.
-- =====================================================================

-- ---------- 1. Iftar + new button actions ----------
alter table public.notification_rules drop constraint if exists notification_rules_prayer_check;
alter table public.notification_rules add constraint notification_rules_prayer_check
  check (prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah', 'iftar'));

-- ---------- 2. One tab (channel) per message ----------
-- Copy the email half of two-channel rules (once: the copy points back to its source).
alter table public.notification_rules add column if not exists split_from uuid;
insert into public.notification_rules (prayer, rule_type, channels, offset_minutes, repeat_count, repeat_interval_minutes,
  title, body, nasihat, email_subject, buttons, adhan_audio_url, adhan_play, is_active, sort_order, created_by, split_from)
select r.prayer, r.rule_type, array['email']::text[], r.offset_minutes, r.repeat_count, r.repeat_interval_minutes,
       r.title, r.body, r.nasihat, r.email_subject, r.buttons, r.adhan_audio_url, r.adhan_play, r.is_active, r.sort_order, r.created_by, r.id
  from public.notification_rules r
 where cardinality(r.channels) > 1
   and not exists (select 1 from public.notification_rules c where c.split_from = r.id);
update public.notification_rules set channels = array['push']::text[] where cardinality(channels) > 1;

-- ---------- 3. Sections: tab switch + "পড়ে নিব" follow-up ----------
create table if not exists public.notification_sections (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah', 'iftar')),
  channel text not null check (channel in ('push', 'email')),
  is_enabled boolean not null default true,
  followup_enabled boolean not null default false,
  followup_title text check (followup_title is null or char_length(followup_title) <= 120),
  followup_body text check (followup_body is null or char_length(followup_body) <= 1000),
  followup_nasihat text check (followup_nasihat is null or char_length(followup_nasihat) <= 2000),
  followup_email_subject text check (followup_email_subject is null or char_length(followup_email_subject) <= 160),
  followup_count integer not null default 3 check (followup_count between 1 and 12),
  followup_interval_minutes integer not null default 20 check (followup_interval_minutes between 5 and 180),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (section, channel)
);
alter table public.notification_sections enable row level security;
revoke all on public.notification_sections from anon;
grant select, insert, update on public.notification_sections to authenticated;
grant all on public.notification_sections to service_role;
drop policy if exists sections_super_admin on public.notification_sections;
create policy sections_super_admin on public.notification_sections for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create or replace function public.notification_sections_touch()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_notification_sections_touch on public.notification_sections;
create trigger trg_notification_sections_touch before update on public.notification_sections
  for each row execute function public.notification_sections_touch();

-- Turning a tab off stops its waiting messages (the scheduler stops planning them).
create or replace function public.notification_sections_cancel_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.is_enabled and not new.is_enabled then
    update public.notification_jobs
       set status = 'cancelled', last_error = 'অ্যাডমিন এই বিভাগ বন্ধ করেছেন', locked_at = null
     where status in ('pending', 'retry')
       and kind in ('rule_reminder', 'rule_snooze', 'rule_followup')
       and channel::text = new.channel
       and payload->>'prayer_key' = new.section;
  end if;
  return null;
end $$;
drop trigger if exists trg_notification_sections_cancel on public.notification_sections;
create trigger trg_notification_sections_cancel after update of is_enabled on public.notification_sections
  for each row execute function public.notification_sections_cancel_jobs();

-- Rows for every section and tab. The email follow-up reuses the old nasihat interval.
insert into public.notification_sections (section, channel, followup_title, followup_body, followup_nasihat, followup_email_subject, followup_count, followup_interval_minutes)
select s.section, c.channel,
       case when s.section = 'iftar' then '🌙 ইফতারের কথা মনে আছে?' else '⏰ {{prayer}} পড়ে নিয়েছেন?' end,
       case when s.section = 'iftar' then 'ইফতারের সময় হয়ে গেছে ({{time}})। ইফতার করে নিন।' else '{{prayer}}-এর ওয়াক্ত এখনো আছে। সময় থাকতে পড়ে নিন।' end,
       case when s.section = 'iftar' then null else 'নামাজ দ্বীনের খুঁটি; ওয়াক্ত চলে যাওয়ার আগে আদায় করে নিন।' end,
       case when c.channel = 'email' then (case when s.section = 'iftar' then 'ইফতারের সময় হয়েছে' else '{{prayer}} এখনো পড়া হয়নি?' end) else null end,
       3,
       case when c.channel = 'email'
            then least(180, greatest(5, coalesce((select (value->>'nasihat_interval_minutes')::int from public.platform_settings where key = 'jamaat_reminders'), 20)))
            else 20 end
  from (values ('fajr'), ('dhuhr'), ('asr'), ('maghrib'), ('isha'), ('jumuah'), ('iftar')) as s(section)
  cross join (values ('push'), ('email')) as c(channel)
on conflict (section, channel) do nothing;

-- ---------- 4. Follow-ups stop like reminders ----------
create or replace function public.notification_rules_cancel_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or new.version <> old.version or new.is_active is distinct from old.is_active then
    update public.notification_jobs
       set status = 'cancelled',
           last_error = case when tg_op = 'DELETE' then 'নিয়ম মুছে ফেলা হয়েছে' else 'নিয়ম বদলানো হয়েছে' end,
           locked_at = null
     where status in ('pending', 'retry')
       and kind in ('rule_reminder', 'rule_snooze', 'rule_followup')
       and payload->>'rule_id' = old.id::text;
  end if;
  return null;
end $$;

create or replace function public.stop_rule_reminders_when_prayed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('on_time', 'late', 'qada', 'jamaat') then
    update public.notification_jobs
       set status = 'cancelled', last_error = 'নামাজ পড়া হয়েছে বলে চিহ্নিত', locked_at = null
     where user_id = new.user_id
       and status in ('pending', 'retry')
       and kind in ('rule_reminder', 'rule_snooze', 'rule_followup')
       and coalesce(payload->>'prayer_key', '') <> 'iftar'
       and payload->>'date' = new.prayer_date::text
       and payload->>'prayer' = new.prayer::text;
  end if;
  return null;
end $$;

-- Faster duplicate check at send time (same user, tab and moment already sent).
create index if not exists idx_jobs_rule_dedupe on public.notification_jobs (user_id, channel, (payload->>'dedupe'))
  where status = 'sent' and payload ? 'dedupe';

-- ---------- 5. Old automatic reminders → switched-OFF messages in the sections ----------
-- Only for a section + tab that has no message yet. Text comes from the old templates.
insert into public.notification_rules (prayer, rule_type, channels, offset_minutes, repeat_count, repeat_interval_minutes,
  title, body, nasihat, email_subject, buttons, adhan_play, is_active, sort_order)
select v.prayer, 'waqt', array[v.channel]::text[], v.offset_minutes, 1, 5,
       coalesce((select t.title from public.notification_templates t where t.template_key = v.tpl and t.language = 'bn'), v.title),
       coalesce((select t.body from public.notification_templates t where t.template_key = v.tpl and t.language = 'bn'), v.body),
       null,
       case when v.channel = 'email' then coalesce((select e.subject from public.email_templates e where e.template_key = v.tpl and e.language = 'bn'), v.title) else null end,
       v.buttons::jsonb, v.adhan_play, false, 90
  from (values
    ('fajr', 'push', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'at_time'),
    ('dhuhr', 'push', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'at_time'),
    ('asr', 'push', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'at_time'),
    ('maghrib', 'push', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'at_time'),
    ('isha', 'push', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'at_time'),
    ('fajr', 'email', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('dhuhr', 'email', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('asr', 'email', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('maghrib', 'email', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('isha', 'email', 0, 'prayer_now', '🕌 {{prayer}}-এর সময়', '{{prayer}}-এর সময় হয়েছে ({{time}})।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('jumuah', 'push', -60, 'jumuah', 'জুমার প্রস্তুতি', 'আজ জুমাবার। জুমার ওয়াক্ত শুরু {{time}}-এ।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('jumuah', 'email', -60, 'jumuah', 'জুমার প্রস্তুতি', 'আজ জুমাবার। জুমার ওয়াক্ত শুরু {{time}}-এ।', '[{"label":"পড়েছি","action":"prayed"},{"label":"পড়ে নিব","action":"later"}]', 'none'),
    ('iftar', 'push', -10, 'iftar', 'ইফতারের সময় হয়ে আসছে', 'ইফতার {{time}}-এ ({{minutes}} মিনিট বাকি)।', '[{"label":"ইফতার করেছি","action":"done"}]', 'none'),
    ('iftar', 'email', -10, 'iftar', 'ইফতারের সময় হয়ে আসছে', 'ইফতার {{time}}-এ ({{minutes}} মিনিট বাকি)।', '[{"label":"ইফতার করেছি","action":"done"}]', 'none')
  ) as v(prayer, channel, offset_minutes, tpl, title, body, buttons, adhan_play)
 where not exists (select 1 from public.notification_rules r where r.prayer = v.prayer and r.channels = array[v.channel]::text[]);

-- ---------- 6. Admin reports ----------
-- Sent/failed/skipped/waiting per announcement and channel.
create or replace function public.admin_announcement_history(_limit integer default 100)
returns table (announcement_id uuid, channel text, status text, n bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then
    raise exception 'only the super admin' using errcode = '42501';
  end if;
  return query
    select (j.payload->>'announcement_id')::uuid, j.channel::text, j.status::text, count(*)
      from public.notification_jobs j
     where j.kind = 'announcement'
       and j.payload->>'announcement_id' in (select a.id::text from public.announcements a order by a.starts_at desc limit greatest(1, least(_limit, 500)))
     group by 1, 2, 3;
end $$;
revoke all on function public.admin_announcement_history(integer) from public, anon;
grant execute on function public.admin_announcement_history(integer) to authenticated;

-- Delivery per Bangladesh day and channel for the last N days.
create or replace function public.admin_delivery_report(_days integer default 7)
returns table (day date, channel text, status text, n bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then
    raise exception 'only the super admin' using errcode = '42501';
  end if;
  return query
    select (l.created_at at time zone 'Asia/Dhaka')::date, l.channel::text, l.status::text, count(*)
      from public.notification_logs l
     where l.created_at >= now() - make_interval(days => greatest(1, least(_days, 60)))
     group by 1, 2, 3;
end $$;
revoke all on function public.admin_delivery_report(integer) from public, anon;
grant execute on function public.admin_delivery_report(integer) to authenticated;
