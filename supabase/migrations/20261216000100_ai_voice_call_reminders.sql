-- =====================================================================
-- HAFIZUL WAQT: Messenger copy for every reminder + per-reminder AI interactive voice call.
--
-- Builds on the existing routine engine (hw_activities / hw_occurrences / hw_plan, the shared
-- notification_jobs queue, the dispatcher) and the official Messenger account 09000000000
-- (chat_system_conversation, chat_system_outbox). No new scheduler, cron job or queue:
--   * hw_plan() (same planner, same 5-minute cron) also plans the AI calls, one minute before
--     the start, as rows in hw_voice_calls plus one 'hw_call' job in notification_jobs, which the
--     existing dispatcher rings at the exact second.
--   * hw_activities.messenger_enabled (default on): the reminder is always planned on the in-app
--     channel too, so every reminder lands in the user's chat with HAFIZUL WAQT (09000000000),
--     even when the phone has no push device. Push / Gmail keep their own switches.
--   * hw_activities.voice_call (default OFF): only reminders the user switched on are called.
--   * Every call state change is written by server-only functions (service role); users can only
--     read their own call rows. Duplicate calls are impossible (one live call per activity day,
--     state transitions under row locks, unique notice keys in the chat).
--   * Native Android devices are linked with a one-time code and identified by a hashed secret.
-- Idempotent; existing data is kept.
-- =====================================================================

-- Pending since the previous release: the official account receives the engine's messages.
update public.platform_settings
   set value = value || jsonb_build_object('engine_delivery', 'mirror', 'official_messenger_delivery', true), updated_at = now()
 where key = 'messenger' and coalesce(value->>'engine_delivery', '') <> 'mirror';

-- ---------- 1. per-reminder switches ----------
alter table public.hw_activities
  add column if not exists messenger_enabled boolean not null default true,
  add column if not exists voice_call boolean not null default false;

-- ---------- 2. AI call records ----------
create table if not exists public.hw_voice_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id uuid references public.hw_activities(id) on delete set null,
  occurrence_id uuid references public.hw_occurrences(id) on delete set null,
  version int not null default 1,
  title text not null default '',
  planned_start timestamptz not null,
  scheduled_at timestamptz not null,
  timezone text not null default 'Asia/Dhaka',
  language text not null default 'bn' check (language in ('bn', 'en')),
  status text not null default 'scheduled'
    check (status in ('scheduled', 'ringing', 'answered', 'completed', 'declined', 'missed', 'cancelled', 'failed', 'expired')),
  ring_source text,
  ring_attempts int not null default 0,
  ring_started_at timestamptz,
  answered_at timestamptz,
  answered_device text,
  declined_at timestamptz,
  ended_at timestamptz,
  end_reason text check (end_reason is null or char_length(end_reason) <= 300),
  outcome jsonb not null default '{}'::jsonb,
  summary text check (summary is null or char_length(summary) <= 2000),
  transcript jsonb not null default '[]'::jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One live call per activity day: the planner, the dispatcher and the phone can never ring twice.
create unique index if not exists uq_hw_voice_live on public.hw_voice_calls (occurrence_id)
  where status in ('scheduled', 'ringing', 'answered');
create index if not exists idx_hw_voice_user on public.hw_voice_calls (user_id, scheduled_at desc);
create index if not exists idx_hw_voice_open on public.hw_voice_calls (status, scheduled_at) where status in ('scheduled', 'ringing', 'answered');

-- Linked native Android devices (secret stored only as SHA-256) and one-time link codes.
create table if not exists public.hw_call_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  secret_hash text not null,
  platform text not null default 'android',
  model text,
  app_version text,
  os_version text,
  can_exact_alarm boolean,
  can_full_screen boolean,
  can_notify boolean,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists idx_hw_call_devices_user on public.hw_call_devices (user_id) where revoked_at is null;

create table if not exists public.hw_call_link_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['hw_voice_calls'] loop
    execute format('drop trigger if exists trg_%1$s_updated on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated before update on public.%1$I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

alter table public.hw_voice_calls enable row level security;
alter table public.hw_call_devices enable row level security;
alter table public.hw_call_link_codes enable row level security;
drop policy if exists hw_voice_calls_own on public.hw_voice_calls;
create policy hw_voice_calls_own on public.hw_voice_calls for select to authenticated using (user_id = auth.uid());
drop policy if exists hw_call_devices_own on public.hw_call_devices;
create policy hw_call_devices_own on public.hw_call_devices for select to authenticated using (user_id = auth.uid());
-- Link codes: no policy (server only).

do $$ begin
  revoke all on public.hw_voice_calls, public.hw_call_devices, public.hw_call_link_codes from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.hw_voice_calls, public.hw_call_devices, public.hw_call_link_codes from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.hw_voice_calls, public.hw_call_devices, public.hw_call_link_codes from authenticated;
    grant select on public.hw_voice_calls to authenticated;
    -- Devices: every column except the secret hash.
    grant select (id, user_id, platform, model, app_version, os_version, can_exact_alarm, can_full_screen, can_notify, created_at, last_seen_at, revoked_at)
      on public.hw_call_devices to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.hw_voice_calls, public.hw_call_devices, public.hw_call_link_codes to service_role;
  end if;
end $$;

-- Realtime: an open portal shows the incoming call screen the moment a call starts ringing.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'hw_voice_calls') then
    alter publication supabase_realtime add table public.hw_voice_calls;
  end if;
end $$;

-- ---------- 3. channels: Messenger copy always planned ----------
create or replace function public.hw_reminder_channels(_user uuid, _wanted text[], _messenger boolean)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct c order by c), '{}') from (
    select unnest(public.hw_user_channels(_user, _wanted)) as c
    union
    select 'in_app' where coalesce(_messenger, true)
       and exists (select 1 from public.notification_preferences p where p.user_id = _user and not p.admin_paused)
  ) x
$$;

-- Which activity days get an AI call (one minute before the start).
create or replace function public.hw_voice_wanted(_user uuid, _activity uuid, _now timestamptz, _until timestamptz)
returns table (occurrence_id uuid, user_id uuid, activity_id uuid, version int, title text, planned_start timestamptz,
               scheduled_at timestamptz, timezone text, language text)
language sql stable security definer set search_path = public as $$
  select o.id, o.user_id, o.activity_id, a.version, a.title, o.planned_start, o.planned_start - interval '1 minute',
         a.timezone, case when np.language = 'en' then 'en' else 'bn' end
    from public.hw_occurrences o
    join public.hw_activities a on a.id = o.activity_id and a.status = 'active' and a.voice_call
    join public.notification_preferences np on np.user_id = o.user_id and not np.admin_paused
   where o.status = 'scheduled' and o.start_response is null
     and o.planned_start - interval '1 minute' between _now - interval '30 seconds' and _until
     and (_user is null or o.user_id = _user)
     and (_activity is null or o.activity_id = _activity)
$$;

-- ---------- 4. activity guard (edits of the two new switches re-plan too) ----------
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
        new.ask_on_end, new.followup_every_minutes, new.followup_max, new.title, new.status, new.sound, new.vibrate, new.voice_call, new.messenger_enabled)
       is distinct from
       (old.start_date, old.start_time, old.duration_minutes, old.timezone, old.repeat_type, old.repeat_days, old.repeat_interval,
        old.repeat_until, old.advance_minutes, old.repeat_every_minutes, old.max_reminders, old.channels, old.ask_on_start,
        old.ask_on_end, old.followup_every_minutes, old.followup_max, old.title, old.status, old.sound, old.vibrate, old.voice_call, old.messenger_enabled) then
      new.version := old.version + 1;
    end if;
    new.user_id := old.user_id;   -- an activity never changes owner
  end if;
  return new;
end $$;

-- ---------- 5. the planner (same function, plus Messenger copy and AI calls) ----------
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
           a.duration_minutes, public.hw_reminder_channels(o.user_id, a.channels, a.messenger_enabled) as chans, a.messenger_enabled,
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
             'sound', o.sound, 'vibrate', o.vibrate, 'messenger', (c = 'in_app' and o.messenger_enabled),
             'dedupe', format('hw:%s:%s:%s', o.id, w.kind, extract(epoch from w.at)::bigint)),
           3
      from win w join occ o on o.id = w.occ_id cross join lateral unnest(o.chans) c
    on conflict (idempotency_key) do nothing
    returning 1
  )
  select count(*) into _jobs from ins;

  -- d) AI interactive voice calls: one minute before the start of every reminder whose
  --    "AI Interactive Voice Call" switch is on. Calls that no longer match (moved, edited,
  --    answered, switched off) stop first; then the missing ones are added with one
  --    dispatcher job each (kind hw_call), so the same queue rings them on time.
  with stale as (
    update public.hw_voice_calls c set status = 'cancelled', end_reason = 'reminder changed', ended_at = _now
     where c.status = 'scheduled'
       and (_user is null or c.user_id = _user) and (_activity is null or c.activity_id = _activity)
       and c.scheduled_at > _now - interval '30 seconds' and c.scheduled_at <= _until
       and not exists (select 1 from public.hw_voice_wanted(_user, _activity, _now, _until) w
                        where w.occurrence_id = c.occurrence_id and w.scheduled_at = c.scheduled_at and w.version = c.version)
    returning c.id
  )
  update public.notification_jobs j set status = 'cancelled', last_error = 'AI call no longer needed'
    from stale where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = stale.id::text;

  with ins as (
    insert into public.hw_voice_calls (user_id, activity_id, occurrence_id, version, title, planned_start, scheduled_at, timezone, language)
    select w.user_id, w.activity_id, w.occurrence_id, w.version, w.title, w.planned_start, w.scheduled_at, w.timezone, w.language
      from public.hw_voice_wanted(_user, _activity, _now, _until) w
    on conflict (occurrence_id) where status in ('scheduled', 'ringing', 'answered') do nothing
    returning *
  )
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
  select i.user_id, 'in_app'::public.notification_channel, 'hw_call', 'hw_call', i.scheduled_at,
         format('%s:in_app:hw:call:%s', i.user_id, i.id),
         jsonb_build_object('call_id', i.id, 'occurrence_id', i.occurrence_id, 'activity_id', i.activity_id, 'version', i.version,
                            'title', i.title, 'planned_start', i.planned_start, 'timezone', i.timezone, 'language', i.language,
                            'dedupe', format('hw:call:%s', i.id)),
         2
    from ins i
  on conflict (idempotency_key) do nothing;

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

-- ---------- 6. answers / pauses stop a waiting call ----------
create or replace function public.hw_cancel_jobs(_occurrence uuid, _kinds text[], _reason text)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  update public.notification_jobs set status = 'cancelled', last_error = left(_reason, 300)
   where (payload->>'occurrence_id') = _occurrence::text
     and kind like 'hw\_%' and status in ('pending', 'retry')
     and (_kinds is null or kind = any(_kinds) or (kind = 'hw_call' and 'hw_start' = any(_kinds)));
  get diagnostics _n = row_count;
  -- The user already answered (started / not started / later / skip / report / moved): no call.
  if _kinds is null or 'hw_start' = any(_kinds) then
    update public.hw_voice_calls set status = 'cancelled', end_reason = left(_reason, 300), ended_at = now()
     where occurrence_id = _occurrence and status = 'scheduled';
  end if;
  return _n;
end $$;
revoke all on function public.hw_cancel_jobs(uuid, text[], text) from public;
do $$ begin
  revoke all on function public.hw_cancel_jobs(uuid, text[], text) from anon, authenticated;
exception when undefined_object then null; end $$;

create or replace function public.hw_voice_activity_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'active' or not new.voice_call then
    update public.hw_voice_calls set status = 'cancelled', ended_at = now(),
           end_reason = case when new.voice_call then 'reminder paused' else 'AI call switched off' end
     where activity_id = new.id and status = 'scheduled';
    update public.notification_jobs set status = 'cancelled', last_error = 'AI call switched off or reminder paused'
     where kind = 'hw_call' and status in ('pending', 'retry') and payload->>'activity_id' = new.id::text;
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_activity on public.hw_activities;
create trigger trg_hw_voice_activity after update on public.hw_activities
  for each row execute function public.hw_voice_activity_changed();

-- ---------- 7. call notices in the official chat (09000000000) ----------
create or replace function public.hw_voice_clock(_c public.hw_voice_calls)
returns text language sql stable set search_path = public as $$
  select case when _c.language = 'en' then to_char(_c.planned_start at time zone _c.timezone, 'FMHH12:MI AM')
              else translate(to_char(_c.planned_start at time zone _c.timezone, 'FMHH12:MI'), '0123456789', '০১২৩৪৫৬৭৮৯')
                   || case when extract(hour from _c.planned_start at time zone _c.timezone) < 12 then ' (AM)' else ' (PM)' end end
$$;

create or replace function public.hw_voice_notice(_c public.hw_voice_calls, _event text, _text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _cid uuid; _m public.chat_messages;
begin
  begin
    _cid := public.chat_system_conversation(_c.user_id);
    insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, notify_key, meta)
    values (_cid, null, 'system', 'system', left(_text, 4000), 'aicall:' || _c.id::text || ':' || _event,
            jsonb_build_object('title', 'HAFIZUL WAQT', 'source_kind', 'hw_call', 'call_id', _c.id, 'event', _event,
                               'link', '/call/ai/' || _c.id::text, 'module', 'waqt'))
    on conflict (notify_key) where notify_key is not null do nothing
    returning * into _m;
    if _m.id is null then return null; end if;
    update public.chat_conversations set last_message_at = _m.created_at, last_message_preview = left(regexp_replace(_text, '\s+', ' ', 'g'), 140),
           last_sender_id = null, updated_at = now() where id = _cid and coalesce(last_message_at, '-infinity') <= _m.created_at;
    return _m.id;
  exception when others then
    raise warning 'AI call notice not saved: %', sqlerrm;   -- the call itself never fails because of the chat
    return null;
  end;
end $$;

create or replace function public.hw_voice_json(_c public.hw_voice_calls)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', _c.id, 'status', _c.status, 'title', _c.title, 'planned_start', _c.planned_start,
    'scheduled_at', _c.scheduled_at, 'timezone', _c.timezone, 'language', _c.language,
    'ring_started_at', _c.ring_started_at, 'ring_expires_at', _c.ring_started_at + interval '60 seconds',
    'answered_at', _c.answered_at, 'ended_at', _c.ended_at,
    'caller_name', 'HAFIZUL WAQT', 'caller_id', '09000000000')
$$;

-- ---------- 8. call state machine (service role only) ----------
-- scheduled -> ringing (dispatcher or the linked phone at T-1 min; whichever is first, once)
create or replace function public.hw_voice_ring(_call uuid, _source text default 'server')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _a public.hw_activities; _o public.hw_occurrences; _now timestamptz := now(); _why text;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found then return jsonb_build_object('ring', false, 'reason', 'not found'); end if;
  if _c.status = 'ringing' then
    if _c.ring_started_at > _now - interval '60 seconds' then
      return jsonb_build_object('ring', true, 'already', true, 'call', public.hw_voice_json(_c));
    end if;
    return jsonb_build_object('ring', false, 'reason', 'ring timed out', 'call', public.hw_voice_json(_c));
  end if;
  if _c.status <> 'scheduled' then return jsonb_build_object('ring', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  select * into _a from public.hw_activities where id = _c.activity_id;
  select * into _o from public.hw_occurrences where id = _c.occurrence_id;
  _why := case
    when _a.id is null then 'reminder deleted'
    when _a.user_id <> _c.user_id then 'reminder belongs to another user'
    when _a.status <> 'active' then 'reminder paused'
    when not _a.voice_call then 'AI call switched off'
    when _a.version <> _c.version then 'reminder changed'
    when _o.id is null then 'activity day removed'
    when _o.start_response is not null or _o.status <> 'scheduled' then 'user already answered'
    when abs(extract(epoch from (_o.planned_start - _c.planned_start))) > 60 then 'activity moved'
    when exists (select 1 from public.notification_preferences p where p.user_id = _c.user_id and p.admin_paused) then 'user paused by administrator'
    when _now < _c.scheduled_at - interval '2 minutes' then 'too early'
    when _now > _c.planned_start + interval '2 minutes' then 'too late'
  end;
  if _why = 'too early' then return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c)); end if;
  if _why is not null then
    update public.hw_voice_calls set status = case when _why = 'too late' then 'expired' else 'cancelled' end,
           end_reason = _why, ended_at = _now where id = _c.id returning * into _c;
    return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c));
  end if;
  update public.hw_voice_calls set status = 'ringing', ring_started_at = _now, ring_source = left(coalesce(_source, 'server'), 60),
         ring_attempts = ring_attempts + 1 where id = _c.id returning * into _c;
  perform public.hw_voice_notice(_c, 'ring', case when _c.language = 'en'
    then format('📞 HAFIZUL WAQT is calling you — "%s" starts in one minute (%s).', _c.title, public.hw_voice_clock(_c))
    else format('📞 HAFIZUL WAQT আপনাকে কল করছে — "%s" এক মিনিট পর শুরু (%s)।', _c.title, public.hw_voice_clock(_c)) end);
  return jsonb_build_object('ring', true, 'call', public.hw_voice_json(_c));
end $$;

-- ringing -> answered (one device only); returns what the AI needs to know about the task.
create or replace function public.hw_voice_answer(_call uuid, _user uuid, _device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _a public.hw_activities; _now timestamptz := now(); _dev text := left(coalesce(_device, 'web'), 120);
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.status = 'answered' and _c.answered_device = _dev and _c.answered_at > _now - interval '2 minutes' then
    null;  -- the same phone retrying (lost network): same call
  elsif _c.status <> 'ringing' then
    return jsonb_build_object('ok', false, 'reason', case when _c.status = 'answered' then 'answered on another device' else _c.status end, 'call', public.hw_voice_json(_c));
  elsif _c.ring_started_at < _now - interval '75 seconds' then
    update public.hw_voice_calls set status = 'missed', ended_at = _now, end_reason = 'answered too late' where id = _c.id returning * into _c;
    return jsonb_build_object('ok', false, 'reason', 'missed', 'call', public.hw_voice_json(_c));
  else
    update public.hw_voice_calls set status = 'answered', answered_at = _now, answered_device = _dev where id = _c.id returning * into _c;
  end if;
  select * into _a from public.hw_activities where id = _c.activity_id;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c), 'task', jsonb_build_object(
    'title', _c.title, 'description', _a.description, 'category', _a.category, 'priority', _a.priority,
    'duration_minutes', _a.duration_minutes, 'planned_start', _c.planned_start, 'timezone', _c.timezone,
    'clock', public.hw_voice_clock(_c), 'language', _c.language,
    'user_name', (select full_name from public.profiles where id = _c.user_id)));
end $$;

create or replace function public.hw_voice_decline(_call uuid, _user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.status <> 'ringing' then return jsonb_build_object('ok', true, 'unchanged', true, 'call', public.hw_voice_json(_c)); end if;
  update public.hw_voice_calls set status = 'declined', declined_at = now(), ended_at = now(), end_reason = 'declined by user'
   where id = _c.id returning * into _c;
  perform public.hw_voice_notice(_c, 'declined', case when _c.language = 'en'
    then format('☎️ You declined the HAFIZUL WAQT call for "%s". Your other reminders continue as planned.', _c.title)
    else format('☎️ "%s"-এর HAFIZUL WAQT কলটি আপনি কেটে দিয়েছেন। অন্যান্য রিমাইন্ডার যথারীতি আসবে।', _c.title) end);
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c));
end $$;

-- answered -> completed: outcome, summary and transcript; the answer also updates the routine.
create or replace function public.hw_voice_finish(_call uuid, _user uuid, _outcome jsonb, _summary text, _transcript jsonb, _reason text default 'ended')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _out jsonb := case when jsonb_typeof(_outcome) = 'object' then _outcome else '{}'::jsonb end;
        _tr jsonb := case when jsonb_typeof(_transcript) = 'array' then _transcript else '[]'::jsonb end; _secs int; _later int;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.status = 'completed' then return jsonb_build_object('ok', true, 'unchanged', true, 'call', public.hw_voice_json(_c)); end if;
  if _c.status <> 'answered' then return jsonb_build_object('ok', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  if length(_tr::text) > 60000 then _tr := '[]'::jsonb; end if;
  if length(_out::text) > 4000 then _out := '{}'::jsonb; end if;
  update public.hw_voice_calls set status = 'completed', ended_at = now(), end_reason = left(coalesce(_reason, 'ended'), 300),
         outcome = _out, summary = nullif(left(btrim(coalesce(_summary, '')), 2000), ''), transcript = _tr
   where id = _c.id returning * into _c;
  _secs := greatest(0, extract(epoch from (_c.ended_at - _c.answered_at))::int);
  perform public.hw_voice_notice(_c, 'completed', case when _c.language = 'en'
    then format('✅ AI call about "%s" finished (%s min %s s).%s', _c.title, _secs / 60, _secs % 60,
                coalesce(E'\nSummary: ' || _c.summary, ''))
    else format('✅ "%s" নিয়ে AI কল শেষ হয়েছে (%s মিনিট %s সেকেন্ড)।%s', _c.title,
                translate((_secs / 60)::text, '0123456789', '০১২৩৪৫৬৭৮৯'), translate((_secs % 60)::text, '0123456789', '০১২৩৪৫৬৭৮৯'),
                coalesce(E'\nসারসংক্ষেপ: ' || _c.summary, '')) end);
  -- What the user said goes into the routine like a tap on the reminder would.
  begin
    if _c.occurrence_id is not null then
      if (_out->>'started') = 'true' then
        perform public.hw_respond(_c.occurrence_id, 'started', null, _c.user_id);
      elsif (_out->>'later_minutes') ~ '^[0-9]{1,3}$' and (_out->>'later_minutes')::int > 0 then
        _later := least((_out->>'later_minutes')::int, 240);
        perform public.hw_respond(_c.occurrence_id, 'later', _later, _c.user_id);
      elsif (_out->>'started') = 'false' then
        perform public.hw_respond(_c.occurrence_id, 'not_started', null, _c.user_id);
      end if;
    end if;
  exception when others then
    update public.hw_voice_calls set last_error = left('routine update: ' || sqlerrm, 500) where id = _c.id;
  end;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c));
end $$;

create or replace function public.hw_voice_fail(_call uuid, _user uuid, _error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _was text;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.status not in ('ringing', 'answered') then return jsonb_build_object('ok', true, 'unchanged', true); end if;
  _was := _c.status;
  update public.hw_voice_calls set status = 'failed', ended_at = now(), end_reason = 'connection failed', last_error = left(coalesce(_error, ''), 500)
   where id = _c.id returning * into _c;
  if _was = 'answered' then
    perform public.hw_voice_notice(_c, 'failed', case when _c.language = 'en'
      then format('⚠️ The AI call about "%s" could not continue (network or service problem). Your reminders continue as planned.', _c.title)
      else format('⚠️ "%s"-এর AI কলটি চালানো যায়নি (নেটওয়ার্ক বা সার্ভিসের সমস্যা)। রিমাইন্ডারগুলো যথারীতি আসবে।', _c.title) end);
  end if;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c));
end $$;

-- No answer within 60 s: missed. Never rung by 3 minutes after its time: expired. Open call: closed after 20 min.
create or replace function public.hw_voice_expire()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.hw_voice_calls; _missed int := 0; _expired int; _closed int;
begin
  for r in update public.hw_voice_calls set status = 'missed', ended_at = now(), end_reason = 'no answer'
            where status = 'ringing' and ring_started_at < now() - interval '60 seconds' returning * loop
    _missed := _missed + 1;
    perform public.hw_voice_notice(r, 'missed', case when r.language = 'en'
      then format('📵 Missed call from HAFIZUL WAQT: "%s" starts at %s.', r.title, public.hw_voice_clock(r))
      else format('📵 HAFIZUL WAQT-এর মিসড কল: "%s" শুরু %s-এ।', r.title, public.hw_voice_clock(r)) end);
  end loop;
  update public.hw_voice_calls set status = 'expired', ended_at = now(), end_reason = 'not rung in time'
   where status = 'scheduled' and scheduled_at < now() - interval '3 minutes';
  get diagnostics _expired = row_count;
  update public.hw_voice_calls set status = 'completed', ended_at = now(), end_reason = 'closed after 20 minutes'
   where status = 'answered' and answered_at < now() - interval '20 minutes';
  get diagnostics _closed = row_count;
  return jsonb_build_object('missed', _missed, 'expired', _expired, 'closed', _closed);
end $$;

create or replace function public.hw_voice_upcoming(_user uuid, _hours int default 36)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.hw_voice_json(c) order by c.scheduled_at), '[]'::jsonb)
    from public.hw_voice_calls c
   where c.user_id = _user and c.status in ('scheduled', 'ringing')
     and c.scheduled_at between now() - interval '2 minutes' and now() + make_interval(hours => least(greatest(coalesce(_hours, 36), 1), 96))
$$;

-- The user removes a linked phone (Settings).
create or replace function public.hw_call_device_revoke(_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  update public.hw_call_devices set revoked_at = now() where id = _id and user_id = auth.uid() and revoked_at is null;
  return found;
end $$;

-- The every-minute Messenger sweep (existing cron 'messenger-flush') also closes unanswered calls.
create or replace function public.chat_system_flush(_limit int default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; _ok int := 0; _bad int := 0; _calls jsonb := '{}'::jsonb;
begin
  if auth.uid() is not null and not public.is_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select id from public.chat_system_outbox where status = 'pending' and next_attempt_at <= now()
            order by created_at limit least(greatest(coalesce(_limit, 500), 1), 5000) loop
    if public.chat_system_deliver(r.id) is not null then _ok := _ok + 1; else _bad := _bad + 1; end if;
  end loop;
  perform public.chat_call_expire();
  begin
    _calls := public.hw_voice_expire();
  exception when others then
    raise warning 'hw_voice_expire failed: %', sqlerrm;
  end;
  return jsonb_build_object('delivered', _ok, 'failed', _bad, 'ai_calls', _calls);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.hw_reminder_channels(uuid, text[], boolean)', 'public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz)',
    'public.hw_voice_activity_changed()', 'public.hw_voice_clock(public.hw_voice_calls)', 'public.hw_voice_notice(public.hw_voice_calls, text, text)',
    'public.hw_voice_json(public.hw_voice_calls)', 'public.hw_voice_ring(uuid, text)', 'public.hw_voice_answer(uuid, uuid, text)',
    'public.hw_voice_decline(uuid, uuid)', 'public.hw_voice_finish(uuid, uuid, jsonb, text, jsonb, text)', 'public.hw_voice_fail(uuid, uuid, text)',
    'public.hw_voice_expire()', 'public.hw_voice_upcoming(uuid, int)', 'public.chat_system_flush(int)'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  execute 'revoke all on function public.hw_call_device_revoke(uuid) from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on function public.hw_call_device_revoke(uuid) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function public.hw_call_device_revoke(uuid) to authenticated'; end if;
end $$;
-- chat_system_flush stays callable by admins (it checks is_admin itself), as before.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.chat_system_flush(int) to authenticated';
  end if;
end $$;
