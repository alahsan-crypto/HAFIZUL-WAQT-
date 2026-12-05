-- =====================================================================
-- HAFIZUL WAQT (حَافِظُ الْوَقْتِ) — 24-hour personal schedule engine
-- Additive only: every prayer table, user and job stays as it is.
--
--   1. hw_preferences      wake/sleep, default reminder plan, daily summary
--   2. hw_activities       the user's activities (unlimited, repeating)
--   3. hw_occurrences      one row per activity per day: planned vs actual
--   4. hw_feedback         answers after the activity (custom questions)
--   5. hw_plan()           plans occurrences + reminder jobs into the
--                          shared notification_jobs queue (idempotent)
--   6. hw_respond(), hw_submit_feedback(), hw_reschedule_occurrence()
--   7. hw_mark_overdue()   missed / unreported, never "completed"
--   8. triggers            edits re-plan at once; pause/delete cancel jobs
--   9. pg_cron             planner every 5 minutes (SQL only, no function)
-- Jobs are delivered by the existing notification-dispatcher (Web Push,
-- in-app inbox, Gmail) with retries, duplicate guard and delivery logs.
-- =====================================================================

-- ---------- 1. preferences ----------
create table if not exists public.hw_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'Asia/Dhaka',
  wake_time time not null default '06:00',
  sleep_time time not null default '23:00',
  default_advance int[] not null default '{30,15,10,5}',
  default_repeat_every int not null default 5 check (default_repeat_every between 0 and 240),
  default_max_reminders int not null default 6 check (default_max_reminders between 1 and 50),
  default_channels text[] not null default '{push,in_app}',
  sound boolean not null default true,
  vibrate boolean not null default true,
  daily_summary boolean not null default true,
  summary_time time not null default '22:00',
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 2. activities ----------
create table if not exists public.hw_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (description is null or char_length(description) <= 4000),
  category text not null default 'personal'
    check (category in ('wake', 'study', 'work', 'exercise', 'reading', 'meal', 'prayer', 'rest', 'sleep', 'review', 'personal', 'other')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  start_date date not null,
  start_time time not null,
  duration_minutes int not null default 60 check (duration_minutes between 1 and 1440),
  timezone text not null default 'Asia/Dhaka',
  -- none | daily | weekdays (Sun–Thu or picked days) | weekly | interval (every N days)
  repeat_type text not null default 'none' check (repeat_type in ('none', 'daily', 'weekly', 'days', 'interval')),
  repeat_days smallint[] not null default '{}',           -- 0 = Sunday … 6 = Saturday
  repeat_interval int not null default 1 check (repeat_interval between 1 and 365),
  repeat_until date,
  advance_minutes int[] not null default '{15,5}',
  repeat_every_minutes int not null default 0 check (repeat_every_minutes between 0 and 240),
  max_reminders int not null default 6 check (max_reminders between 1 and 50),
  channels text[] not null default '{push,in_app}',
  ask_on_start boolean not null default true,
  ask_on_end boolean not null default true,
  followup_every_minutes int not null default 10 check (followup_every_minutes between 0 and 240),
  followup_max int not null default 2 check (followup_max between 0 and 10),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 20),
  sound boolean not null default true,
  vibrate boolean not null default true,
  status text not null default 'active' check (status in ('active', 'paused', 'archived')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (repeat_until is null or repeat_until >= start_date),
  check (cardinality(advance_minutes) <= 12),
  check (channels <@ array['push', 'in_app', 'email']::text[]),
  check (repeat_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[])
);
create index if not exists idx_hw_activities_user on public.hw_activities (user_id, status);
create index if not exists idx_hw_activities_active on public.hw_activities (status) where status = 'active';

-- ---------- 3. occurrences ----------
create table if not exists public.hw_occurrences (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.hw_activities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  occurrence_date date not null,
  planned_start timestamptz not null,
  planned_end timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'started', 'delayed', 'completed', 'incomplete', 'missed', 'unreported', 'skipped')),
  start_response text check (start_response in ('started', 'not_started', 'later')),
  start_responded_at timestamptz,
  actual_start timestamptz,
  actual_end timestamptz,
  actual_minutes int check (actual_minutes is null or actual_minutes between 0 and 1440),
  snooze_until timestamptz,
  rescheduled boolean not null default false,
  original_start timestamptz,
  note text check (note is null or char_length(note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (activity_id, occurrence_date)
);
create index if not exists idx_hw_occ_user_start on public.hw_occurrences (user_id, planned_start);
create index if not exists idx_hw_occ_open on public.hw_occurrences (planned_end) where status in ('scheduled', 'started', 'delayed');

-- ---------- 4. feedback ----------
create table if not exists public.hw_feedback (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null unique references public.hw_occurrences(id) on delete cascade,
  activity_id uuid not null references public.hw_activities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  completed text not null check (completed in ('yes', 'partial', 'no')),
  actual_minutes int check (actual_minutes is null or actual_minutes between 0 and 1440),
  understanding smallint check (understanding is null or understanding between 1 and 5),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  learned text check (learned is null or char_length(learned) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_hw_feedback_user on public.hw_feedback (user_id, created_at desc);

-- Jobs of one occurrence are found quickly (cancel on answer / edit).
create index if not exists idx_jobs_hw_occurrence on public.notification_jobs ((payload->>'occurrence_id'))
  where kind like 'hw\_%' and status in ('pending', 'retry');

-- updated_at
do $$
declare t text;
begin
  foreach t in array array['hw_preferences', 'hw_activities', 'hw_occurrences', 'hw_feedback'] loop
    execute format('drop trigger if exists trg_%1$s_updated on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated before update on public.%1$I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ---------- RLS: every user sees and changes only their own rows ----------
alter table public.hw_preferences enable row level security;
alter table public.hw_activities enable row level security;
alter table public.hw_occurrences enable row level security;
alter table public.hw_feedback enable row level security;

drop policy if exists hw_prefs_own on public.hw_preferences;
create policy hw_prefs_own on public.hw_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists hw_activities_own on public.hw_activities;
create policy hw_activities_own on public.hw_activities for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists hw_occ_select on public.hw_occurrences;
create policy hw_occ_select on public.hw_occurrences for select to authenticated using (user_id = auth.uid());
drop policy if exists hw_feedback_select on public.hw_feedback;
create policy hw_feedback_select on public.hw_feedback for select to authenticated using (user_id = auth.uid());
-- Super admin may read (support), never write.
drop policy if exists hw_activities_admin on public.hw_activities;
create policy hw_activities_admin on public.hw_activities for select to authenticated using (public.is_super_admin(auth.uid()));
drop policy if exists hw_occ_admin on public.hw_occurrences;
create policy hw_occ_admin on public.hw_occurrences for select to authenticated using (public.is_super_admin(auth.uid()));

revoke all on public.hw_preferences, public.hw_activities, public.hw_occurrences, public.hw_feedback from anon;
grant select, insert, update, delete on public.hw_preferences, public.hw_activities to authenticated;
-- Occurrences and feedback change only through the functions below (checked, logged in the queue).
grant select on public.hw_occurrences, public.hw_feedback to authenticated;
revoke insert, update, delete on public.hw_occurrences, public.hw_feedback from authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.hw_preferences, public.hw_activities, public.hw_occurrences, public.hw_feedback to service_role;
  end if;
end $$;

-- Realtime: the dashboard updates the moment an answer or plan changes.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['hw_occurrences', 'hw_activities'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------- validation of activity input ----------
create or replace function public.hw_activity_guard()
returns trigger language plpgsql set search_path = public as $$
declare _m int;
begin
  new.title := btrim(new.title);
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'unknown timezone %', new.timezone using errcode = '22023';
  end if;
  foreach _m in array coalesce(new.advance_minutes, '{}') loop
    if _m < 1 or _m > 1440 then raise exception 'advance reminder minutes must be 1–1440' using errcode = '22023'; end if;
  end loop;
  -- Sorted, without duplicates: 30,15,10,5.
  new.advance_minutes := coalesce((select array_agg(distinct m order by m desc) from unnest(new.advance_minutes) m), '{}');
  new.repeat_days := coalesce((select array_agg(distinct d order by d) from unnest(new.repeat_days) d), '{}');
  if new.repeat_type = 'days' and cardinality(new.repeat_days) = 0 then
    raise exception 'pick at least one day for a custom-days repetition' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    if (new.start_date, new.start_time, new.duration_minutes, new.timezone, new.repeat_type, new.repeat_days, new.repeat_interval,
        new.repeat_until, new.advance_minutes, new.repeat_every_minutes, new.max_reminders, new.channels, new.ask_on_start,
        new.ask_on_end, new.followup_every_minutes, new.followup_max, new.title, new.status, new.sound, new.vibrate)
       is distinct from
       (old.start_date, old.start_time, old.duration_minutes, old.timezone, old.repeat_type, old.repeat_days, old.repeat_interval,
        old.repeat_until, old.advance_minutes, old.repeat_every_minutes, old.max_reminders, old.channels, old.ask_on_start,
        old.ask_on_end, old.followup_every_minutes, old.followup_max, old.title, old.status, old.sound, old.vibrate) then
      new.version := old.version + 1;
    end if;
    new.user_id := old.user_id;   -- an activity never changes owner
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_activity_guard on public.hw_activities;
create trigger trg_hw_activity_guard before insert or update on public.hw_activities
  for each row execute function public.hw_activity_guard();

-- Does the activity happen on this local date?
create or replace function public.hw_repeats_on(_a public.hw_activities, _d date)
returns boolean language sql immutable as $$
  select _d >= _a.start_date
     and (_a.repeat_until is null or _d <= _a.repeat_until)
     and case _a.repeat_type
           when 'none' then _d = _a.start_date
           when 'daily' then true
           when 'weekly' then extract(dow from _d)::smallint = any(
             case when cardinality(_a.repeat_days) > 0 then _a.repeat_days else array[extract(dow from _a.start_date)::smallint] end)
           when 'days' then extract(dow from _d)::smallint = any(_a.repeat_days)
           when 'interval' then ((_d - _a.start_date) % greatest(_a.repeat_interval, 1)) = 0
           else false
         end
$$;

-- Reminder moments before the start, as minutes before it (largest first):
-- every advance reminder the user set, then "every N minutes" repeats filling
-- the gaps, at most max_reminders in total (the user's own picks always stay).
create or replace function public.hw_before_offsets(_advance int[], _repeat_every int, _max int)
returns int[] language plpgsql immutable as $$
declare
  _explicit int[] := coalesce((select array_agg(distinct m order by m desc) from unnest(_advance) m where m between 1 and 1440), '{}');
  _first int := coalesce((select max(m) from unnest(_explicit) m), least(coalesce(_repeat_every, 0) * coalesce(_max, 6), 1440));
  _fill int[] := '{}';
  _room int;
  _m int;
begin
  if coalesce(_repeat_every, 0) > 0 then
    -- Repeats run from the first reminder (or, with none, repeat × max before the start) down to the start.
    _m := greatest(_first, _repeat_every);
    while _m >= _repeat_every loop
      if not (_m = any(_explicit)) then _fill := _fill || _m; end if;
      _m := _m - _repeat_every;
    end loop;
  end if;
  _room := greatest(coalesce(_max, 6) - cardinality(_explicit), 0);
  -- Keep the repeats closest to the start when there is not room for all of them.
  _fill := coalesce((select array_agg(m order by m desc) from (select m from unnest(_fill) m order by m asc limit _room) s), '{}');
  return coalesce((select array_agg(distinct m order by m desc) from unnest(_explicit || _fill) m), '{}');
end $$;

-- Channels this user can receive on right now (switch on + consent + device).
create or replace function public.hw_user_channels(_user uuid, _wanted text[])
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(c order by c), '{}')
    from unnest(_wanted) c
    join public.notification_preferences p on p.user_id = _user and not p.admin_paused
   where (c = 'in_app' and p.in_app_enabled)
      or (c = 'push' and p.push_enabled and p.push_consent_at is not null
          and exists (select 1 from public.push_subscriptions s where s.user_id = _user and s.is_active))
      or (c = 'email' and p.email_enabled and p.email_consent_at is not null)
$$;

-- ---------- 5. the planner ----------
-- Plans occurrences and their reminder jobs for the next _hours hours.
-- Safe to run any number of times: occurrences are unique per day and every
-- job has a deterministic idempotency key. _user / _activity narrow the run.
create or replace function public.hw_plan(_user uuid default null, _activity uuid default null, _hours int default 36)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _now timestamptz := now();
  _until timestamptz := now() + make_interval(hours => least(greatest(coalesce(_hours, 36), 1), 96));
  _occ int := 0;
  _jobs int := 0;
  _summary int := 0;
begin
  if auth.uid() is not null and (_user is distinct from auth.uid()) and not public.is_super_admin(auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- a) occurrences (the user's moved ones keep their new time)
  with acts as (
    select a.* from public.hw_activities a
     where a.status = 'active'
       and (_user is null or a.user_id = _user)
       and (_activity is null or a.id = _activity)
  ), days as (
    select a.id as activity_id, a.user_id, d::date as occurrence_date,
           ((d::date + a.start_time) at time zone a.timezone) as planned_start,
           ((d::date + a.start_time) at time zone a.timezone) + make_interval(mins => a.duration_minutes) as planned_end
      from acts a
      cross join lateral generate_series(((_now - interval '1 day') at time zone a.timezone)::date,
                                         (_until at time zone a.timezone)::date, interval '1 day') d
     where public.hw_repeats_on(a, d::date)
  ), ins as (
    insert into public.hw_occurrences (activity_id, user_id, occurrence_date, planned_start, planned_end)
    select activity_id, user_id, occurrence_date, planned_start, planned_end from days
     where planned_end > _now - interval '1 day'
    on conflict (activity_id, occurrence_date) do update
       set planned_start = excluded.planned_start, planned_end = excluded.planned_end
     where public.hw_occurrences.status = 'scheduled' and not public.hw_occurrences.rescheduled
       and public.hw_occurrences.start_response is null
       and (public.hw_occurrences.planned_start, public.hw_occurrences.planned_end) is distinct from (excluded.planned_start, excluded.planned_end)
    returning 1
  )
  select count(*) into _occ from ins;

  -- b) reminder jobs for every open occurrence starting or ending in the window
  with occ as (
    select o.*, a.title, a.category, a.priority, a.version, a.advance_minutes, a.repeat_every_minutes, a.max_reminders,
           a.ask_on_start, a.ask_on_end, a.followup_every_minutes, a.followup_max, a.sound, a.vibrate, a.timezone,
           a.duration_minutes, public.hw_user_channels(o.user_id, a.channels) as chans,
           coalesce(np.language, 'bn') as lang
      from public.hw_occurrences o
      join public.hw_activities a on a.id = o.activity_id and a.status = 'active'
      left join public.notification_preferences np on np.user_id = o.user_id
     where o.status in ('scheduled', 'started', 'delayed')
       and o.planned_end > _now - interval '1 hour'
       and o.planned_start < _until
       and (_user is null or o.user_id = _user)
       and (_activity is null or o.activity_id = _activity)
  ), points as (
    -- before the start
    select o.id as occ_id, 'hw_before'::text as kind, o.planned_start - make_interval(mins => m) as at, m as minutes,
           row_number() over (partition by o.id order by m desc) as step, count(*) over (partition by o.id) as total
      from occ o cross join lateral unnest(public.hw_before_offsets(o.advance_minutes, o.repeat_every_minutes, o.max_reminders)) m
     where o.start_response is null and o.status = 'scheduled'
    union all
    -- at the start: "has it started?"
    select o.id, 'hw_start', o.planned_start, 0, 1, 1 from occ o where o.start_response is null and o.status = 'scheduled'
    union all
    -- follow-ups while there is no answer yet
    select o.id, 'hw_start_followup', o.planned_start + make_interval(mins => o.followup_every_minutes * k), o.followup_every_minutes * k, k, o.followup_max
      from occ o cross join lateral generate_series(1, o.followup_max) k
     where o.ask_on_start and o.followup_every_minutes > 0 and o.start_response is null and o.status = 'scheduled'
       and o.planned_start + make_interval(mins => o.followup_every_minutes * k) < o.planned_end
    union all
    -- at the end: "did you complete it?" and one reminder 30 minutes later
    select o.id, 'hw_end', o.planned_end, 0, 1, 1 from occ o where o.ask_on_end
    union all
    select o.id, 'hw_end_followup', o.planned_end + interval '30 minutes', 30, 1, 1 from occ o where o.ask_on_end
  ), win as (
    select p.* from points p
     where p.at <= _until
       and p.at >= _now - case p.kind when 'hw_before' then interval '1 minute' when 'hw_start' then interval '15 minutes'
                                      when 'hw_start_followup' then interval '10 minutes' else interval '60 minutes' end
  ), ins as (
    insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
    select o.user_id, c::public.notification_channel, w.kind, w.kind, w.at,
           format('%s:%s:hw:%s:%s:%s:v%s', o.user_id, c, o.id, w.kind, extract(epoch from w.at)::bigint, o.version),
           jsonb_build_object(
             'occurrence_id', o.id, 'activity_id', o.activity_id, 'version', o.version, 'title', o.title,
             'category', o.category, 'priority', o.priority, 'minutes', w.minutes, 'step', w.step, 'total', w.total,
             'planned_start', o.planned_start, 'planned_end', o.planned_end, 'duration', o.duration_minutes,
             'timezone', o.timezone, 'language', o.lang, 'date', o.occurrence_date,
             'sound', o.sound, 'vibrate', o.vibrate,
             'dedupe', format('hw:%s:%s:%s', o.id, w.kind, extract(epoch from w.at)::bigint)),
           3
      from win w join occ o on o.id = w.occ_id cross join lateral unnest(o.chans) c
    on conflict (idempotency_key) do nothing
    returning 1
  )
  select count(*) into _jobs from ins;

  -- c) daily progress summary at the user's summary time (only on days with activities)
  if _activity is null then
    with ins as (
      insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
      select p.user_id, c::public.notification_channel, 'hw_summary', 'hw_summary', s.at,
             format('%s:%s:hw:summary:%s', p.user_id, c, s.d),
             jsonb_build_object('date', s.d, 'timezone', p.timezone, 'language', coalesce(np.language, 'bn'),
                                'dedupe', format('hw:summary:%s', s.d)),
             2
        from public.hw_preferences p
        left join public.notification_preferences np on np.user_id = p.user_id
        cross join lateral (
          select d::date as d, ((d::date + p.summary_time) at time zone p.timezone) as at
            from generate_series((_now at time zone p.timezone)::date, (_until at time zone p.timezone)::date, interval '1 day') d
        ) s
        cross join lateral unnest(public.hw_user_channels(p.user_id, array['push', 'in_app'])) c
       where p.daily_summary
         and (_user is null or p.user_id = _user)
         and s.at between _now - interval '5 minutes' and _until
         and exists (select 1 from public.hw_occurrences o where o.user_id = p.user_id and o.occurrence_date = s.d)
      on conflict (idempotency_key) do nothing
      returning 1
    )
    select count(*) into _summary from ins;
  end if;

  return jsonb_build_object('occurrences', _occ, 'jobs', _jobs, 'summaries', _summary);
end $$;
revoke all on function public.hw_plan(uuid, uuid, int) from public;
do $$ begin
  revoke all on function public.hw_plan(uuid, uuid, int) from anon;
exception when undefined_object then null; end $$;
grant execute on function public.hw_plan(uuid, uuid, int) to authenticated;

-- Cancel waiting jobs of one occurrence (optionally only some kinds).
create or replace function public.hw_cancel_jobs(_occurrence uuid, _kinds text[], _reason text)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  update public.notification_jobs set status = 'cancelled', last_error = left(_reason, 300)
   where (payload->>'occurrence_id') = _occurrence::text
     and kind like 'hw\_%' and status in ('pending', 'retry')
     and (_kinds is null or kind = any(_kinds));
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke all on function public.hw_cancel_jobs(uuid, text[], text) from public;
do $$ begin
  revoke all on function public.hw_cancel_jobs(uuid, text[], text) from anon, authenticated;
exception when undefined_object then null; end $$;

-- Who may act on this occurrence: its owner (signed in) or the service role
-- (signed links from a notification) passing the owner's id.
create or replace function public.hw_occurrence_for(_occurrence uuid, _user uuid)
returns public.hw_occurrences language plpgsql stable security definer set search_path = public as $$
declare _o public.hw_occurrences;
begin
  select * into _o from public.hw_occurrences where id = _occurrence;
  if not found then raise exception 'activity not found' using errcode = 'P0002'; end if;
  if auth.uid() is not null then
    if _o.user_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  elsif coalesce(auth.role(), '') <> 'service_role' or _user is distinct from _o.user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return _o;
end $$;
revoke all on function public.hw_occurrence_for(uuid, uuid) from public;
do $$ begin
  revoke all on function public.hw_occurrence_for(uuid, uuid) from anon, authenticated;
exception when undefined_object then null; end $$;

-- ---------- 6. answers ----------
-- started | not_started | later (snooze N minutes) | skip | finish (ended now)
create or replace function public.hw_respond(_occurrence uuid, _action text, _minutes int default null, _user uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _o public.hw_occurrences := public.hw_occurrence_for(_occurrence, _user);
  _a public.hw_activities;
  _now timestamptz := now();
  _snooze int := least(greatest(coalesce(_minutes, 10), 1), 240);
  _at timestamptz;
  _chans text[];
  _lang text;
begin
  select * into _a from public.hw_activities where id = _o.activity_id;
  if _action not in ('started', 'not_started', 'later', 'skip', 'finish') then
    raise exception 'unknown action %', _action using errcode = '22023';
  end if;
  if _o.status in ('completed', 'incomplete', 'skipped') and _action <> 'finish' then
    return jsonb_build_object('ok', true, 'status', _o.status, 'unchanged', true);
  end if;

  if _action = 'started' then
    update public.hw_occurrences
       set status = 'started', start_response = 'started', start_responded_at = _now,
           actual_start = coalesce(actual_start, _now), snooze_until = null
     where id = _o.id;
    perform public.hw_cancel_jobs(_o.id, array['hw_before', 'hw_start', 'hw_start_followup', 'hw_snooze'], 'user started the activity');
  elsif _action = 'not_started' then
    update public.hw_occurrences
       set status = 'delayed', start_response = 'not_started', start_responded_at = _now
     where id = _o.id;
    perform public.hw_cancel_jobs(_o.id, array['hw_before', 'hw_start'], 'user answered: not started');
  elsif _action = 'later' then
    _at := _now + make_interval(mins => _snooze);
    update public.hw_occurrences
       set status = case when status = 'scheduled' then 'delayed' else status end,
           start_response = 'later', start_responded_at = _now, snooze_until = _at
     where id = _o.id;
    perform public.hw_cancel_jobs(_o.id, array['hw_before', 'hw_start', 'hw_start_followup', 'hw_snooze'], 'user asked to be reminded later');
    _chans := public.hw_user_channels(_o.user_id, _a.channels);
    select coalesce(language, 'bn') into _lang from public.notification_preferences where user_id = _o.user_id;
    insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
    select _o.user_id, c::public.notification_channel, 'hw_snooze', 'hw_snooze', _at,
           format('%s:%s:hw:%s:hw_snooze:%s', _o.user_id, c, _o.id, extract(epoch from _at)::bigint),
           jsonb_build_object('occurrence_id', _o.id, 'activity_id', _a.id, 'version', _a.version, 'title', _a.title,
             'category', _a.category, 'priority', _a.priority, 'minutes', _snooze, 'planned_start', _o.planned_start,
             'planned_end', _o.planned_end, 'duration', _a.duration_minutes, 'timezone', _a.timezone,
             'language', coalesce(_lang, 'bn'), 'date', _o.occurrence_date, 'sound', _a.sound, 'vibrate', _a.vibrate,
             'dedupe', format('hw:%s:hw_snooze:%s', _o.id, extract(epoch from _at)::bigint)),
           3
      from unnest(_chans) c
    on conflict (idempotency_key) do nothing;
  elsif _action = 'skip' then
    update public.hw_occurrences set status = 'skipped', start_response = coalesce(start_response, 'not_started'),
           start_responded_at = coalesce(start_responded_at, _now)
     where id = _o.id;
    perform public.hw_cancel_jobs(_o.id, null, 'user skipped this activity');
  elsif _action = 'finish' then
    update public.hw_occurrences set actual_end = coalesce(actual_end, _now),
           actual_start = coalesce(actual_start, start_responded_at, planned_start)
     where id = _o.id;
  end if;

  select * into _o from public.hw_occurrences where id = _occurrence;
  return jsonb_build_object('ok', true, 'status', _o.status, 'start_response', _o.start_response,
                            'snooze_until', _o.snooze_until, 'title', _a.title, 'occurrence_id', _o.id);
end $$;

-- Answers after the activity. The status follows only what the user says.
create or replace function public.hw_submit_feedback(
  _occurrence uuid, _completed text, _actual_minutes int default null, _understanding int default null,
  _answers jsonb default '{}'::jsonb, _learned text default null, _actual_start timestamptz default null,
  _actual_end timestamptz default null, _user uuid default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _o public.hw_occurrences := public.hw_occurrence_for(_occurrence, _user);
  _status text;
  _start timestamptz;
  _end timestamptz;
  _mins int;
begin
  if _completed not in ('yes', 'partial', 'no') then raise exception 'completed must be yes, partial or no' using errcode = '22023'; end if;
  if _answers is null or jsonb_typeof(_answers) <> 'object' then _answers := '{}'::jsonb; end if;
  if length(_answers::text) > 20000 then raise exception 'answers too long' using errcode = '22023'; end if;
  _status := case _completed when 'yes' then 'completed' else 'incomplete' end;
  _start := coalesce(_actual_start, _o.actual_start, _o.start_responded_at, case when _completed <> 'no' then _o.planned_start end);
  _end := coalesce(_actual_end, _o.actual_end, case when _completed <> 'no' then least(now(), greatest(_o.planned_end, coalesce(_start, _o.planned_start))) end);
  _mins := case when _completed = 'no' then coalesce(_actual_minutes, 0)
                else coalesce(_actual_minutes, greatest(0, round(extract(epoch from (_end - _start)) / 60)::int)) end;
  _mins := least(greatest(coalesce(_mins, 0), 0), 1440);

  insert into public.hw_feedback (occurrence_id, activity_id, user_id, completed, actual_minutes, understanding, answers, learned)
  values (_o.id, _o.activity_id, _o.user_id, _completed, _mins,
          case when _understanding between 1 and 5 then _understanding end, _answers, nullif(left(btrim(coalesce(_learned, '')), 4000), ''))
  on conflict (occurrence_id) do update
     set completed = excluded.completed, actual_minutes = excluded.actual_minutes, understanding = excluded.understanding,
         answers = excluded.answers, learned = excluded.learned;

  update public.hw_occurrences
     set status = _status, actual_start = _start, actual_end = _end, actual_minutes = _mins,
         start_response = coalesce(start_response, case when _completed <> 'no' then 'started' else 'not_started' end),
         start_responded_at = coalesce(start_responded_at, now())
   where id = _o.id;
  perform public.hw_cancel_jobs(_o.id, null, 'user submitted the activity report');
  return jsonb_build_object('ok', true, 'status', _status, 'actual_minutes', _mins);
end $$;

-- Move one day's activity to a new time (the series stays as it is).
create or replace function public.hw_reschedule_occurrence(_occurrence uuid, _new_start timestamptz, _user uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _o public.hw_occurrences := public.hw_occurrence_for(_occurrence, _user);
  _len interval;
begin
  if _new_start is null or _new_start < now() - interval '5 minutes' or _new_start > now() + interval '60 days' then
    raise exception 'pick a new start time between now and 60 days ahead' using errcode = '22023';
  end if;
  if _o.status in ('completed', 'incomplete', 'skipped') then raise exception 'this activity is already closed' using errcode = '22023'; end if;
  _len := _o.planned_end - _o.planned_start;
  perform public.hw_cancel_jobs(_o.id, null, 'user rescheduled the activity');
  update public.hw_occurrences
     set original_start = coalesce(original_start, planned_start), planned_start = _new_start, planned_end = _new_start + _len,
         rescheduled = true, status = 'scheduled', start_response = null, start_responded_at = null, snooze_until = null
   where id = _o.id;
  perform public.hw_plan(_o.user_id, _o.activity_id, greatest(36, ceil(extract(epoch from (_new_start - now())) / 3600)::int + 2));
  return jsonb_build_object('ok', true, 'planned_start', _new_start, 'planned_end', _new_start + _len);
end $$;

-- Plan / re-plan now (the signed-in user's own schedule).
create or replace function public.hw_plan_mine()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  insert into public.hw_preferences (user_id) values (auth.uid()) on conflict do nothing;
  return public.hw_plan(auth.uid(), null, 36);
end $$;

do $$
declare f text;
begin
  foreach f in array array['hw_respond(uuid, text, int, uuid)',
    'hw_submit_feedback(uuid, text, int, int, jsonb, text, timestamptz, timestamptz, uuid)',
    'hw_reschedule_occurrence(uuid, timestamptz, uuid)', 'hw_plan_mine()'] loop
    execute format('revoke all on function public.%s from public', f);
    begin execute format('revoke all on function public.%s from anon', f); exception when undefined_object then null; end;
    execute format('grant execute on function public.%s to authenticated', f);
    begin execute format('grant execute on function public.%s to service_role', f); exception when undefined_object then null; end;
  end loop;
end $$;

-- ---------- 7. overdue: missed / unreported (never "completed") ----------
create or replace function public.hw_mark_overdue()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _missed int; _unreported int;
begin
  -- No answer at all, two hours after the planned end: missed.
  update public.hw_occurrences set status = 'missed'
   where status in ('scheduled', 'delayed') and start_response is distinct from 'started'
     and planned_end < now() - interval '2 hours';
  get diagnostics _missed = row_count;
  -- Started but no report twelve hours after the end: unreported (the user can still report).
  update public.hw_occurrences set status = 'unreported'
   where status = 'started' and planned_end < now() - interval '12 hours'
     and not exists (select 1 from public.hw_feedback f where f.occurrence_id = hw_occurrences.id);
  get diagnostics _unreported = row_count;
  return jsonb_build_object('missed', _missed, 'unreported', _unreported);
end $$;
revoke all on function public.hw_mark_overdue() from public;
do $$ begin
  revoke all on function public.hw_mark_overdue() from anon, authenticated;
exception when undefined_object then null; end $$;

-- Late reports are still accepted for missed / unreported days.
-- (hw_submit_feedback works on any status; hw_respond refuses only closed ones.)

-- ---------- 8. triggers: edits re-plan at once ----------
create or replace function public.hw_activity_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.notification_jobs set status = 'cancelled', last_error = 'activity deleted'
     where kind like 'hw\_%' and status in ('pending', 'retry') and payload->>'activity_id' = old.id::text;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.version <> old.version then
    -- Waiting reminders of the old version stop; future untouched days follow the new plan.
    update public.notification_jobs set status = 'cancelled', last_error = 'activity changed'
     where kind like 'hw\_%' and status in ('pending', 'retry') and payload->>'activity_id' = new.id::text
       and coalesce((payload->>'version')::int, 0) < new.version;
    if new.status <> 'active' then
      return new;
    end if;
    -- Days not yet answered move to the new time; past or answered days stay as history.
    delete from public.hw_occurrences
     where activity_id = new.id and status = 'scheduled' and start_response is null and not rescheduled
       and planned_start > now()
       and not public.hw_repeats_on(new, occurrence_date);
  end if;
  if new.status = 'active' then
    insert into public.hw_preferences (user_id) values (new.user_id) on conflict do nothing;
    perform public.hw_plan(new.user_id, new.id, 36);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_activity_changed on public.hw_activities;
create trigger trg_hw_activity_changed after insert or update or delete on public.hw_activities
  for each row execute function public.hw_activity_changed();

-- New users get preferences right away.
create or replace function public.hw_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.hw_preferences (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_hw on auth.users;
create trigger on_auth_user_created_hw after insert on auth.users
  for each row execute function public.hw_new_user();
insert into public.hw_preferences (user_id) select id from auth.users on conflict do nothing;

-- One sweep: plan everyone, then close overdue days. Used by cron.
create or replace function public.hw_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _plan jsonb; _over jsonb; _cfg jsonb;
begin
  -- The admin switch (platform_settings.hafizul_waqt): off = no new routine reminders.
  select value into _cfg from public.platform_settings where key = 'hafizul_waqt';
  if coalesce((_cfg->>'enabled')::boolean, true) = false then
    return jsonb_build_object('ok', true, 'paused', true);
  end if;
  _plan := public.hw_plan(null, null, coalesce(nullif(_cfg->>'lookahead_hours', '')::int, 36));
  _over := public.hw_mark_overdue();
  insert into public.system_health_logs (component, status, message, details)
  select 'hw-planner', 'ok', format('occurrences %s, jobs %s, summaries %s, missed %s',
         _plan->>'occurrences', _plan->>'jobs', _plan->>'summaries', _over->>'missed'), _plan || _over
   where (_plan->>'jobs')::int > 0 or (_over->>'missed')::int > 0 or (_plan->>'occurrences')::int > 0;
  return _plan || _over;
exception when others then
  insert into public.system_health_logs (component, status, message) values ('hw-planner', 'error', left(sqlerrm, 500));
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;
revoke all on function public.hw_tick() from public;
do $$ begin
  revoke all on function public.hw_tick() from anon, authenticated;
exception when undefined_object then null; end $$;

-- ---------- 9. cron ----------
do $outer$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron not available, skipping HAFIZUL WAQT planner schedule: %', sqlerrm;
    return;
  end;
  begin
    perform cron.unschedule(jobname) from cron.job where jobname = 'hw-planner';
    perform cron.schedule('hw-planner', '*/5 * * * *', 'select public.hw_tick()');
  exception when others then
    raise notice 'hw-planner schedule skipped: %', sqlerrm;
  end;
end
$outer$;

-- Platform switch and branding (public read, super admin edits).
insert into public.platform_settings (key, value, is_public)
values ('hafizul_waqt', jsonb_build_object('enabled', true, 'name', 'HAFIZUL WAQT', 'name_ar', 'حَافِظُ الْوَقْتِ', 'lookahead_hours', 36), true)
on conflict (key) do nothing;

-- Changing the summary time, timezone or switching the summary off replaces the
-- day summary that is already queued (its key is per day, so the old one is removed).
create or replace function public.hw_prefs_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.summary_time, new.daily_summary, new.timezone) is distinct from (old.summary_time, old.daily_summary, old.timezone) then
    delete from public.notification_jobs
     where user_id = new.user_id and kind = 'hw_summary' and status in ('pending', 'retry');
    begin
      perform public.hw_plan(new.user_id, null, 36);
    exception when others then null; -- the 5-minute planner catches up
    end;
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_prefs_changed on public.hw_preferences;
create trigger trg_hw_prefs_changed after update on public.hw_preferences
  for each row execute function public.hw_prefs_changed();

-- ---------- 10. super admin: overview and "run planner now" ----------
create or replace function public.hw_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _r jsonb;
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select jsonb_build_object(
    'settings', (select value from public.platform_settings where key = 'hafizul_waqt'),
    'users', (select count(distinct user_id) from public.hw_activities where status <> 'archived'),
    'activities', (select count(*) from public.hw_activities where status = 'active'),
    'paused_activities', (select count(*) from public.hw_activities where status = 'paused'),
    'occ_24h', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select status, count(*) n from public.hw_occurrences
         where planned_start between now() - interval '24 hours' and now() + interval '24 hours' group by status) x),
    'jobs_24h', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select status::text, count(*) n from public.notification_jobs
         where kind like 'hw\_%' and scheduled_at between now() - interval '24 hours' and now() + interval '24 hours' group by status) x),
    'next_jobs', (select coalesce(jsonb_agg(j order by j->>'scheduled_at'), '[]'::jsonb) from (
        select jsonb_build_object('kind', kind, 'channel', channel, 'scheduled_at', scheduled_at, 'title', payload->>'title') j
          from public.notification_jobs
         where kind like 'hw\_%' and status in ('pending', 'retry') order by scheduled_at limit 10) x),
    'failed', (select coalesce(jsonb_agg(j), '[]'::jsonb) from (
        select jsonb_build_object('kind', kind, 'channel', channel, 'scheduled_at', scheduled_at, 'attempts', attempts, 'error', left(last_error, 300)) j
          from public.notification_jobs
         where kind like 'hw\_%' and status in ('failed', 'retry') and scheduled_at > now() - interval '7 days'
         order by scheduled_at desc limit 20) x),
    'planner', (select coalesce(jsonb_agg(j), '[]'::jsonb) from (
        select jsonb_build_object('at', created_at, 'status', status, 'message', message) j
          from public.system_health_logs where component = 'hw-planner' order by created_at desc limit 10) x)
  ) into _r;
  return _r;
end $$;

create or replace function public.hw_admin_run_planner()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return public.hw_tick();
end $$;

revoke all on function public.hw_admin_overview() from public;
revoke all on function public.hw_admin_run_planner() from public;
do $$ begin
  revoke all on function public.hw_admin_overview() from anon;
  revoke all on function public.hw_admin_run_planner() from anon;
exception when undefined_object then null; end $$;
grant execute on function public.hw_admin_overview() to authenticated;
grant execute on function public.hw_admin_run_planner() to authenticated;
