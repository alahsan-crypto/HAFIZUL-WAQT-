-- =====================================================================
-- Al Ahsan Namaz Portal — নামাজের হাজিরা (attendance) + engine status.
-- Additive only and safe to re-run: no row is deleted, no column dropped.
--  * attendance_schedules: the super admin decides when attendance messages
--    go (a fixed clock time, or minutes from the jamaat / waqt), on which
--    days, how many times, by push and/or Gmail, and the text.
--  * attendance_responses: one answer per user, date and prayer:
--    'prayed' (নামাজ পড়েছি), 'not_prayed' (পড়িনি), 'qada' (কাজা আদায় করেছি).
--  * attendance_record(): saves the answer, writes the tracker, stops that
--    prayer's waiting attendance messages and queues the reply message
--    (শুকরিয়া / নসিহত) that the admin wrote in "attendance_replies".
--  * admin_attendance_report(), admin_engine_status() for the admin pages.
-- =====================================================================

-- ---------- 1. Schedules ----------
create table if not exists public.attendance_schedules (
  id uuid primary key default gen_random_uuid(),
  prayer text not null check (prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah')),
  timing text not null default 'jamaat' check (timing in ('fixed', 'jamaat', 'waqt')),
  fixed_time text check (fixed_time is null or fixed_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  offset_minutes integer not null default 0 check (offset_minutes between -240 and 600),
  repeat_count integer not null default 1 check (repeat_count between 1 and 12),
  repeat_interval_minutes integer not null default 15 check (repeat_interval_minutes between 1 and 240),
  weekdays integer[] not null default array[0, 1, 2, 3, 4, 5, 6]
    check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]),
  channels text[] not null default array['push', 'email']::text[]
    check (cardinality(channels) between 1 and 2 and channels <@ array['push', 'email']::text[]),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 1000),
  email_subject text check (email_subject is null or char_length(email_subject) <= 160),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (timing <> 'fixed' or fixed_time is not null)
);
create index if not exists idx_attendance_schedules_prayer on public.attendance_schedules (prayer, sort_order);
alter table public.attendance_schedules enable row level security;
revoke all on public.attendance_schedules from anon;
grant select, insert, update, delete on public.attendance_schedules to authenticated;
grant all on public.attendance_schedules to service_role;
drop policy if exists att_sched_super_admin on public.attendance_schedules;
create policy att_sched_super_admin on public.attendance_schedules for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create or replace function public.attendance_schedules_bump()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if (new.prayer, new.timing, new.fixed_time, new.offset_minutes, new.repeat_count, new.repeat_interval_minutes,
      new.weekdays, new.channels, new.title, new.body, new.email_subject, new.is_active)
     is distinct from
     (old.prayer, old.timing, old.fixed_time, old.offset_minutes, old.repeat_count, old.repeat_interval_minutes,
      old.weekdays, old.channels, old.title, old.body, old.email_subject, old.is_active) then
    new.version := old.version + 1;
  end if;
  return new;
end $$;
drop trigger if exists trg_attendance_schedules_bump on public.attendance_schedules;
create trigger trg_attendance_schedules_bump before update on public.attendance_schedules
  for each row execute function public.attendance_schedules_bump();

-- Edited, switched off or deleted → its waiting messages stop (the scheduler plans the new version).
create or replace function public.attendance_schedules_cancel_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or new.version <> old.version then
    update public.notification_jobs
       set status = 'cancelled', locked_at = null,
           last_error = case when tg_op = 'DELETE' then 'হাজিরার সময়সূচি মুছে ফেলা হয়েছে' else 'হাজিরার সময়সূচি বদলানো হয়েছে' end
     where status in ('pending', 'retry') and kind = 'attendance' and payload->>'schedule_id' = old.id::text;
  end if;
  return null;
end $$;
drop trigger if exists trg_attendance_schedules_cancel on public.attendance_schedules;
create trigger trg_attendance_schedules_cancel after update or delete on public.attendance_schedules
  for each row execute function public.attendance_schedules_cancel_jobs();

-- ---------- 2. Answers ----------
create table if not exists public.attendance_responses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  prayer_date date not null,
  prayer text not null check (prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah')),
  response text not null check (response in ('prayed', 'not_prayed', 'qada')),
  source text not null default 'web' check (source in ('push', 'email', 'web', 'popup')),
  schedule_id uuid references public.attendance_schedules(id) on delete set null,
  responded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, prayer_date, prayer)
);
create index if not exists idx_attendance_responses_date on public.attendance_responses (prayer_date desc, prayer);
alter table public.attendance_responses enable row level security;
revoke all on public.attendance_responses from anon;
revoke insert, update, delete on public.attendance_responses from authenticated;
grant select on public.attendance_responses to authenticated;
grant all on public.attendance_responses to service_role;
drop policy if exists att_resp_read on public.attendance_responses;
create policy att_resp_read on public.attendance_responses for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin());

-- ---------- 3. Reply messages (admin writes them) ----------
insert into public.platform_settings (key, value, is_public) values ('attendance_replies', jsonb_build_object(
  'prayed', jsonb_build_object('enabled', true, 'channels', jsonb_build_array('email', 'push'),
    'title', 'আলহামদুলিল্লাহ! {{prayer}} আদায় করেছেন',
    'body', 'আসসালামু আলাইকুম। আজকের {{prayer}} নামাজ আদায় করার জন্য আল্লাহর শুকরিয়া। আল্লাহ আপনার নামাজ কবুল করুন এবং প্রতিটি ওয়াক্তে এভাবে অটল রাখুন।',
    'nasihat', 'রাসূলুল্লাহ ﷺ বলেছেন: "আল্লাহর কাছে সবচেয়ে প্রিয় আমল হলো সময়মতো নামাজ আদায় করা।" (বুখারি ও মুসলিম)',
    'email_subject', 'জাযাকাল্লাহু খাইরান — {{prayer}} আদায় করেছেন'),
  'not_prayed', jsonb_build_object('enabled', true, 'channels', jsonb_build_array('email', 'push'),
    'title', '{{prayer}} এখনো বাকি — সময় থাকতে আদায় করে নিন',
    'body', 'আসসালামু আলাইকুম। আজকের {{prayer}} নামাজ এখনো পড়া হয়নি। ওয়াক্ত থাকতে থাকতে আদায় করে নিন; ওয়াক্ত চলে গেলে দ্রুত কাজা আদায় করুন।',
    'nasihat', 'আল্লাহ তাআলা বলেন: "নিশ্চয়ই নামাজ মুমিনদের উপর নির্ধারিত সময়ে ফরজ।" (সূরা নিসা ৪:১০৩)। কিয়ামতের দিন সর্বপ্রথম নামাজের হিসাব নেওয়া হবে।',
    'email_subject', 'নসিহত: {{prayer}} নামাজ যেন ছুটে না যায়'),
  'qada', jsonb_build_object('enabled', true, 'channels', jsonb_build_array('email', 'push'),
    'title', 'কাজা আদায় করেছেন — আল্লাহ কবুল করুন',
    'body', 'আসসালামু আলাইকুম। {{prayer}} কাজা আদায় করেছেন, আলহামদুলিল্লাহ। পরের ওয়াক্তগুলো যেন সময়মতো আদায় হয়, সেই নিয়ত করুন।',
    'nasihat', 'রাসূলুল্লাহ ﷺ বলেছেন: "কেউ নামাজ ভুলে গেলে বা ঘুমিয়ে পড়লে, মনে পড়ামাত্র যেন তা আদায় করে নেয়।" (মুসলিম)। তবে ইচ্ছাকৃত দেরি থেকে বেঁচে থাকুন।',
    'email_subject', 'নসিহত: কাজা আদায় করেছেন, এবার সময়মতো')
), false)
on conflict (key) do nothing;

-- ---------- 4. Save an answer (engine core) ----------
create or replace function public.attendance_record(_user uuid, _date date, _prayer text, _response text,
  _source text default 'web', _schedule uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _prev text;
  _track_prayer public.prayer_name;
  _status text;
  _cur text;
  _replies jsonb;
  _cfg jsonb;
  _lang text;
  _ch text;
  _queued int := 0;
  _stopped int := 0;
begin
  if _user is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _prayer not in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah') then raise exception 'bad prayer' using errcode = '22023'; end if;
  if _response not in ('prayed', 'not_prayed', 'qada') then raise exception 'bad response' using errcode = '22023'; end if;
  if _date is null or _date > (now() at time zone 'Asia/Dhaka')::date + 1 or _date < (now() at time zone 'Asia/Dhaka')::date - 7 then
    raise exception 'date out of range' using errcode = '22023';
  end if;
  if _source not in ('push', 'email', 'web', 'popup') then _source := 'web'; end if;

  select response into _prev from public.attendance_responses where user_id = _user and prayer_date = _date and prayer = _prayer;
  insert into public.attendance_responses (user_id, prayer_date, prayer, response, source, schedule_id, responded_at, updated_at)
  values (_user, _date, _prayer, _response, _source, (select id from public.attendance_schedules where id = _schedule), now(), now())
  on conflict (user_id, prayer_date, prayer) do update
    set response = excluded.response, source = excluded.source,
        schedule_id = coalesce(excluded.schedule_id, public.attendance_responses.schedule_id), updated_at = now();

  -- Tracker: পড়েছি → on time (a jamaat mark stays), পড়িনি → missed, কাজা → qada. Jumu'ah is the Dhuhr slot.
  _track_prayer := (case when _prayer = 'jumuah' then 'dhuhr' else _prayer end)::public.prayer_name;
  select status into _cur from public.prayer_tracking where user_id = _user and prayer_date = _date and prayer = _track_prayer;
  _status := case _response when 'prayed' then (case when _cur in ('jamaat', 'on_time', 'late') then _cur else 'on_time' end)
                            when 'qada' then 'qada' else 'missed' end;
  insert into public.prayer_tracking (user_id, prayer_date, prayer, status)
  values (_user, _date, _track_prayer, _status)
  on conflict (user_id, prayer_date, prayer) do update set status = excluded.status, updated_at = now();

  -- Answered: the remaining attendance messages of this prayer and day stop.
  with s as (
    update public.notification_jobs set status = 'cancelled', locked_at = null, last_error = 'ব্যবহারকারী হাজিরা দিয়েছেন'
     where user_id = _user and status in ('pending', 'retry') and kind = 'attendance'
       and payload->>'date' = _date::text and payload->>'prayer' = _prayer
    returning 1)
  select count(*) into _stopped from s;

  -- Reply (শুকরিয়া / নসিহত) once per answer; changing the answer sends the new one.
  if _prev is distinct from _response then
    select value into _replies from public.platform_settings where key = 'attendance_replies';
    _cfg := coalesce(_replies -> _response, '{}'::jsonb);
    select coalesce(language, 'bn') into _lang from public.notification_preferences where user_id = _user;
    if coalesce((_cfg->>'enabled')::boolean, true) then
      for _ch in select jsonb_array_elements_text(coalesce(_cfg->'channels', '["email","push"]'::jsonb)) loop
        if _ch not in ('email', 'push') then continue; end if;
        insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
        values (_user, _ch::public.notification_channel, 'attendance_reply', 'attendance_reply',
          jsonb_build_object('response', _response, 'prayer', _prayer, 'date', _date::text, 'language', coalesce(_lang, 'bn'),
            'source', _source, 'timezone', 'Asia/Dhaka', 'tag', 'att-reply:' || _date::text || ':' || _prayer),
          now(), _user::text || ':' || _ch || ':attreply:' || _date::text || ':' || _prayer || ':' || _response, 4)
        on conflict (idempotency_key) do nothing;
        if found then _queued := _queued + 1; end if;
      end loop;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'response', _response, 'tracked', _status, 'replies_queued', _queued, 'stopped', _stopped, 'changed', _prev is distinct from _response);
end $$;
revoke all on function public.attendance_record(uuid, date, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.attendance_record(uuid, date, text, text, text, uuid) to service_role;

-- Signed-in user answering from the portal (dashboard / pop-up).
create or replace function public.my_attendance(_date date, _prayer text, _response text, _source text default 'web')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.attendance_record(auth.uid(), _date, _prayer, _response, case when _source = 'popup' then 'popup' else 'web' end, null);
end $$;
revoke all on function public.my_attendance(date, text, text, text) from public, anon;
grant execute on function public.my_attendance(date, text, text, text) to authenticated;

-- ---------- 5. Admin report ----------
create or replace function public.admin_attendance_report(_from date, _to date)
returns table (prayer_date date, prayer text, response text, source text, responded_at timestamptz, user_id uuid, full_name text, email text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'only the super admin' using errcode = '42501'; end if;
  return query
    select r.prayer_date, r.prayer, r.response, r.source, r.updated_at, r.user_id, p.full_name, p.email
      from public.attendance_responses r left join public.profiles p on p.id = r.user_id
     where r.prayer_date between _from and _to
     order by r.prayer_date desc, r.updated_at desc
     limit 5000;
end $$;
revoke all on function public.admin_attendance_report(date, date) from public, anon;
grant execute on function public.admin_attendance_report(date, date) to authenticated;

-- ---------- 6. Engine status (is the engine really running?) ----------
create or replace function public.admin_engine_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb; _cron jsonb := '[]'::jsonb; _runs jsonb := '[]'::jsonb;
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'only the super admin' using errcode = '42501'; end if;
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule, 'active', active) order by jobname), '[]'::jsonb)
                 from cron.job where jobname like 'namaz-%'$q$ into _cron;
    execute $q$select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
                 select jsonb_build_object('name', j.jobname, 'last_start', max(d.start_time),
                   'last_status', (array_agg(d.status order by d.start_time desc))[1],
                   'runs_1h', count(*) filter (where d.start_time > now() - interval '1 hour'),
                   'failed_1h', count(*) filter (where d.start_time > now() - interval '1 hour' and d.status <> 'succeeded')) x
                   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '1 day'
                  where j.jobname like 'namaz-%' group by j.jobname) s$q$ into _runs;
  exception when others then
    _cron := jsonb_build_array(jsonb_build_object('error', sqlerrm));
  end;
  select jsonb_build_object(
    'now', now(),
    'cron', _cron,
    'cron_runs', _runs,
    'last_scheduler', (select jsonb_build_object('at', created_at, 'status', status, 'message', message)
                         from public.system_health_logs where component = 'scheduler' order by created_at desc limit 1),
    'sent_24h', (select coalesce(jsonb_object_agg(channel, n), '{}'::jsonb) from (
                   select channel::text, count(*) n from public.notification_logs
                    where status = 'sent' and created_at > now() - interval '24 hours' group by 1) s),
    'failed_24h', (select coalesce(jsonb_object_agg(channel, n), '{}'::jsonb) from (
                   select channel::text, count(*) n from public.notification_logs
                    where status = 'failed' and created_at > now() - interval '24 hours' group by 1) s),
    'last_sent', (select coalesce(jsonb_object_agg(channel, at), '{}'::jsonb) from (
                   select channel::text, max(created_at) at from public.notification_logs where status = 'sent' group by 1) s),
    'overdue', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at < now() - interval '3 minutes'),
    'pending', (select count(*) from public.notification_jobs where status in ('pending', 'retry')),
    'next_jobs', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                   select jsonb_build_object('kind', kind, 'channel', channel, 'at', scheduled_at, 'prayer', payload->>'prayer') x
                     from public.notification_jobs where status = 'pending' order by scheduled_at limit 8) s),
    'recent', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                   select jsonb_build_object('kind', j.kind, 'channel', l.channel, 'status', l.status, 'provider', l.provider,
                     'code', l.provider_status, 'error', left(l.error, 160), 'at', l.created_at) x
                     from public.notification_logs l left join public.notification_jobs j on j.id = l.job_id
                    order by l.created_at desc limit 25) s),
    'devices', (select count(*) from public.push_subscriptions where is_active),
    'attendance_today', (select coalesce(jsonb_object_agg(response, n), '{}'::jsonb) from (
                   select response, count(*) n from public.attendance_responses
                    where prayer_date = (now() at time zone 'Asia/Dhaka')::date group by 1) s)
  ) into _out;
  return _out;
end $$;
revoke all on function public.admin_engine_status() from public, anon;
grant execute on function public.admin_engine_status() to authenticated;

-- ---------- 6b. "Send me a test now": real attendance jobs for the admin, through the same dispatcher ----------
create or replace function public.admin_attendance_test(_schedule uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _s public.attendance_schedules; _ch text; _n int := 0; _today date := (now() at time zone 'Asia/Dhaka')::date; _lang text;
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'only the super admin' using errcode = '42501'; end if;
  select * into _s from public.attendance_schedules where id = _schedule;
  if not found then raise exception 'schedule not found' using errcode = '22023'; end if;
  if not _s.is_active then raise exception 'turn the schedule on first' using errcode = '22023'; end if;
  select coalesce(language, 'bn') into _lang from public.notification_preferences where user_id = auth.uid();
  foreach _ch in array _s.channels loop
    insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
    values (auth.uid(), _ch::public.notification_channel, 'attendance', 'attendance',
      jsonb_build_object('schedule_id', _s.id, 'version', _s.version, 'prayer', _s.prayer, 'date', _today::text, 'timezone', 'Asia/Dhaka',
        'timing', _s.timing, 'prayer_time', now(), 'minutes', 0, 'step', 1, 'total', 1, 'language', coalesce(_lang, 'bn'),
        'location', 'পরীক্ষা', 'tag', 'att-test:' || _s.id::text, 'test', true),
      now(), auth.uid()::text || ':' || _ch || ':atttest:' || _s.id::text || ':' || extract(epoch from now())::bigint::text, 3);
    _n := _n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'queued', _n);
end $$;
revoke all on function public.admin_attendance_test(uuid) from public, anon;
grant execute on function public.admin_attendance_test(uuid) to authenticated;

-- ---------- 7. Example schedules (OFF until the admin turns them on) ----------
insert into public.attendance_schedules (prayer, timing, offset_minutes, repeat_count, repeat_interval_minutes, channels, title, body, email_subject, is_active, sort_order)
select v.prayer, 'jamaat', v.off, 1, 15, array['push', 'email']::text[],
       'হাজিরা: {{prayer}} নামাজ', 'আসসালামু আলাইকুম, আমি নামাজ পোর্টাল থেকে বলছি। আজকের {{prayer}} জামাত ({{time}}) হয়ে গেছে। আপনি কি নামাজ পড়েছেন? নিচে উত্তর দিন।',
       'হাজিরা: আজকের {{prayer}} নামাজ পড়েছেন?', false, v.ord
  from (values ('fajr', 20, 1), ('dhuhr', 20, 2), ('asr', 20, 3), ('maghrib', 15, 4), ('isha', 20, 5)) as v(prayer, off, ord)
 where not exists (select 1 from public.attendance_schedules);
