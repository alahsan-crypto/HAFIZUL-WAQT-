-- HAFIZUL WAQT: automatic prayer calls, five-step reminders, separate sounds and the admin Gmail.
-- Additive only: no table, row or existing feature is removed. Safe to run more than once.
--
-- 1. Prayer call: every prayer (Fajr, Dhuhr/Jumu'ah, Asr, Maghrib, Isha) rings the user from the
--    official HAFIZUL WAQT account 15 minutes before the prayer time. On by default for everyone
--    (notification_preferences.prayer_voice_call); the user can switch it off. The scheduler Edge
--    Function computes the prayer times and calls hw_voice_plan_prayer(); calls ride the same
--    hw_voice_calls table, the same 'hw_call' dispatcher job and the same ring/answer/finish RPCs.
-- 2. Task reminders always get a "starts in one minute" message (hw_before at 1 minute) and a
--    progress check halfway through sessions of 20 minutes or more (hw_progress).
-- 3. The call ringtone gets its own on/off switch (message, reminder, prayer, official already have one).
-- 4. The admin Gmail alahsanfoundationbangladesh@gmail.com becomes the super admin on the server
--    when no super admin exists yet (role in user_roles; checked by is_super_admin() in RLS/RPCs).
--    Admins still cannot read anyone's private messages or call transcripts.

-- ---------- 1. settings ----------
-- Prayer call switch (on by default; the user can turn it off in Settings).
alter table public.notification_preferences
  add column if not exists prayer_voice_call boolean not null default true;
-- Separate sounds: messages ("sound"), reminders ("sound_routine"), prayer, official, and now the
-- call ringtone on its own switch (before, calls shared the message sound). All on by default.
-- The tone itself is chosen per Android notification channel (Settings > Choose ringtones).
alter table public.chat_sound_settings
  add column if not exists sound_call boolean not null default true;

create or replace function public.chat_get_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _s public.chat_settings;
begin
  _s := public.chat_setting(_me);
  return to_jsonb(_s)
    || coalesce((select jsonb_build_object('sound_prayer', x.sound_prayer, 'sound_routine', x.sound_routine, 'sound_system', x.sound_system, 'sound_call', x.sound_call)
                   from public.chat_sound_settings x where x.user_id = _me),
                jsonb_build_object('sound_prayer', true, 'sound_routine', true, 'sound_system', true, 'sound_call', true))
    || jsonb_build_object('member_id', (select member_id from public.profiles where id = _me),
    'full_name', (select full_name from public.profiles where id = _me), 'avatar_url', (select avatar_url from public.profiles where id = _me),
    'is_admin', public.is_admin(_me), 'official_member_id', public.chat_system_member_id());
end $$;

create or replace function public.chat_update_settings(_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _u text;
begin
  _patch := coalesce(_patch, '{}'::jsonb);
  insert into public.chat_settings (user_id) values (_me) on conflict do nothing;
  if _patch ? 'username' then
    _u := nullif(lower(btrim(_patch->>'username')), '');
    if _u is not null and (_u !~ '^[a-z0-9_.]{3,30}$') then raise exception 'ইউজারনেম ৩–৩০ অক্ষরের হবে: a-z, 0-9, _ বা .' using errcode = '22023'; end if;
    if _u is not null and (_u like 'hafizul%' or _u like '%admin%' or _u like '%waqt%' or _u in ('support', 'official', 'system', 'alahsan')) then
      raise exception 'এই ইউজারনেম সংরক্ষিত' using errcode = '22023';
    end if;
    if _u is not null and exists (select 1 from public.chat_settings where lower(username) = _u and user_id <> _me) then
      raise exception 'এই ইউজারনেম আগে থেকেই নেওয়া' using errcode = '23505';
    end if;
    update public.chat_settings set username = _u where user_id = _me;
  end if;
  update public.chat_settings set
    about = case when _patch ? 'about' then nullif(left(btrim(_patch->>'about'), 200), '') else about end,
    last_seen_visibility = coalesce(case when _patch->>'last_seen_visibility' in ('everyone', 'contacts', 'nobody') then _patch->>'last_seen_visibility' end, last_seen_visibility),
    group_add = coalesce(case when _patch->>'group_add' in ('everyone', 'contacts') then _patch->>'group_add' end, group_add),
    read_receipts = coalesce((_patch->>'read_receipts')::boolean, read_receipts),
    discoverable_by_name = coalesce((_patch->>'discoverable_by_name')::boolean, discoverable_by_name),
    notify_messages = coalesce((_patch->>'notify_messages')::boolean, notify_messages),
    notify_groups = coalesce((_patch->>'notify_groups')::boolean, notify_groups),
    notify_calls = coalesce((_patch->>'notify_calls')::boolean, notify_calls),
    sound = coalesce((_patch->>'sound')::boolean, sound),
    vibrate = coalesce((_patch->>'vibrate')::boolean, vibrate),
    previews = coalesce((_patch->>'previews')::boolean, previews),
    updated_at = now()
  where user_id = _me;
  if _patch ?| array['sound_prayer', 'sound_routine', 'sound_system', 'sound_call'] then
    insert into public.chat_sound_settings (user_id) values (_me) on conflict do nothing;
    update public.chat_sound_settings set
      sound_prayer = coalesce((_patch->>'sound_prayer')::boolean, sound_prayer),
      sound_routine = coalesce((_patch->>'sound_routine')::boolean, sound_routine),
      sound_system = coalesce((_patch->>'sound_system')::boolean, sound_system),
      sound_call = coalesce((_patch->>'sound_call')::boolean, sound_call),
      updated_at = now()
    where user_id = _me;
  end if;
  return public.chat_get_settings();
end $$;

-- ---------- 2. prayer calls on the existing call table ----------
alter table public.hw_voice_calls
  add column if not exists call_kind text not null default 'task',
  add column if not exists prayer text,
  add column if not exists prayer_date date,
  add column if not exists minutes_before int not null default 1;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_voice_calls_kind_check') then
    alter table public.hw_voice_calls add constraint hw_voice_calls_kind_check check (
      (call_kind = 'task')
      or (call_kind = 'prayer' and prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah') and prayer_date is not null
          and activity_id is null and occurrence_id is null and minutes_before between 1 and 60));
  end if;
end $$;
-- One prayer call per user, day and prayer, ever (a cancelled one may be replaced when the time moves).
create unique index if not exists uq_hw_voice_prayer on public.hw_voice_calls (user_id, prayer_date, prayer)
  where call_kind = 'prayer' and status <> 'cancelled';

-- ---------- 3. one-minute-before message for every task reminder ----------
-- Same rules as before, plus 1 minute always (it does not count against "max reminders").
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
    _m := greatest(_first, _repeat_every);
    while _m >= _repeat_every loop
      if not (_m = any(_explicit)) then _fill := _fill || _m; end if;
      _m := _m - _repeat_every;
    end loop;
  end if;
  _room := greatest(coalesce(_max, 6) - cardinality(_explicit), 0);
  _fill := coalesce((select array_agg(m order by m desc) from (select m from unnest(_fill) m order by m asc limit _room) s), '{}');
  return coalesce((select array_agg(distinct m order by m desc) from unnest(_explicit || _fill || 1) m), '{1}');
end $$;

-- ---------- 4. planner: progress check, and prayer calls are never touched by it ----------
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
    -- halfway through a session of 20+ minutes: "how is it going?" (skipped at send time unless started)
    select o.id, 'hw_progress', o.planned_start + make_interval(mins => o.duration_minutes / 2), o.duration_minutes / 2, 1, 1
      from occ o where o.ask_on_end and o.duration_minutes >= 20 and o.status in ('scheduled', 'started', 'delayed')
    union all
    -- at the end: "did you complete it?" and one reminder 30 minutes later
    select o.id, 'hw_end', o.planned_end, 0, 1, 1 from occ o where o.ask_on_end
    union all
    select o.id, 'hw_end_followup', o.planned_end + interval '30 minutes', 30, 1, 1 from occ o where o.ask_on_end
  ), win as (
    select p.* from points p
     where p.at <= _until
       and p.at >= _now - case p.kind when 'hw_before' then interval '1 minute' when 'hw_start' then interval '15 minutes'
                                      when 'hw_start_followup' then interval '10 minutes' when 'hw_progress' then interval '10 minutes' else interval '60 minutes' end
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
     where c.status = 'scheduled' and c.call_kind = 'task'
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
                            'call_kind', 'task', 'dedupe', format('hw:call:%s', i.id)),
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
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on function public.hw_plan(uuid, uuid, int) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function public.hw_plan(uuid, uuid, int) to authenticated'; end if;
end $$;

-- ---------- 5. call JSON knows the kind ----------
create or replace function public.hw_voice_json(_c public.hw_voice_calls)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', _c.id, 'status', _c.status, 'title', _c.title, 'planned_start', _c.planned_start,
    'scheduled_at', _c.scheduled_at, 'timezone', _c.timezone, 'language', _c.language,
    'ring_started_at', _c.ring_started_at, 'ring_expires_at', _c.ring_started_at + interval '60 seconds',
    'answered_at', _c.answered_at, 'ended_at', _c.ended_at,
    'call_kind', _c.call_kind, 'prayer', _c.prayer, 'minutes_before', _c.minutes_before,
    'caller_name', 'HAFIZUL WAQT', 'caller_id', '09000000000')
$$;

-- ---------- 6. prayer call planning (service role; called by the scheduler) ----------
-- _calls: [{user_id, prayer, prayer_date, planned_start, timezone, language}] computed by the scheduler.
-- Idempotent: an unchanged call is left alone; a moved one is cancelled and replaced; at most one live
-- call per user, day and prayer (unique index) and one dispatcher job per call (idempotency key).
create or replace function public.hw_voice_plan_prayer(_calls jsonb, _minutes int default 15)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; _c public.hw_voice_calls; _at timestamptz; _added int := 0; _moved int := 0; _kept int := 0; _off int := 0;
  _mins int := least(greatest(coalesce(_minutes, 15), 1), 60);
  _names jsonb := '{"fajr":"ফজর","dhuhr":"যোহর","asr":"আসর","maghrib":"মাগরিব","isha":"এশা","jumuah":"জুমা"}';
begin
  if jsonb_typeof(_calls) <> 'array' then return jsonb_build_object('added', 0); end if;
  for r in
    select (x->>'user_id')::uuid as user_id, x->>'prayer' as prayer, (x->>'prayer_date')::date as prayer_date,
           (x->>'planned_start')::timestamptz as planned_start, coalesce(nullif(x->>'timezone', ''), 'Asia/Dhaka') as timezone,
           case when x->>'language' = 'en' then 'en' else 'bn' end as language
      from jsonb_array_elements(_calls) x
     where x->>'prayer' in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah')
  loop
    -- the user's switch (default on) and the admin pause decide; prefs rows exist for every user
    if not exists (select 1 from public.notification_preferences p where p.user_id = r.user_id and p.prayer_voice_call and not p.admin_paused) then
      _off := _off + 1; continue;
    end if;
    _at := r.planned_start - make_interval(mins => _mins);
    if _at < now() - interval '30 seconds' then continue; end if;
    select * into _c from public.hw_voice_calls
     where call_kind = 'prayer' and user_id = r.user_id and prayer_date = r.prayer_date and prayer = r.prayer and status <> 'cancelled'
     for update;
    if found then
      if _c.status = 'scheduled' and abs(extract(epoch from (_c.planned_start - r.planned_start))) > 60 then
        update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason = 'prayer time changed' where id = _c.id;
        update public.notification_jobs set status = 'cancelled', last_error = 'prayer time changed'
         where kind = 'hw_call' and status in ('pending', 'retry') and payload->>'call_id' = _c.id::text;
        _moved := _moved + 1;
      else
        _kept := _kept + 1; continue;
      end if;
    end if;
    insert into public.hw_voice_calls (user_id, call_kind, prayer, prayer_date, minutes_before, title, planned_start, scheduled_at, timezone, language)
    values (r.user_id, 'prayer', r.prayer, r.prayer_date, _mins,
            case when r.language = 'en' then initcap(case r.prayer when 'jumuah' then 'jumu''ah' else r.prayer end) || ' prayer'
                 else (_names->>r.prayer) || ' নামাজ' end,
            r.planned_start, _at, r.timezone, r.language)
    on conflict (user_id, prayer_date, prayer) where call_kind = 'prayer' and status <> 'cancelled' do nothing
    returning * into _c;
    if _c.id is null then continue; end if;
    insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
    values (_c.user_id, 'in_app'::public.notification_channel, 'hw_call', 'hw_call', _c.scheduled_at,
            format('%s:in_app:hw:call:%s', _c.user_id, _c.id),
            jsonb_build_object('call_id', _c.id, 'call_kind', 'prayer', 'prayer', _c.prayer, 'date', _c.prayer_date,
                               'minutes_before', _mins, 'title', _c.title, 'planned_start', _c.planned_start,
                               'timezone', _c.timezone, 'language', _c.language, 'dedupe', format('hw:call:%s', _c.id)),
            2)
    on conflict (idempotency_key) do nothing;
    _added := _added + 1;
  end loop;
  return jsonb_build_object('added', _added, 'moved', _moved, 'kept', _kept, 'switched_off', _off);
end $$;

-- Switching the prayer call off (or an admin pause) stops waiting prayer calls at once.
create or replace function public.hw_voice_prefs_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (not new.prayer_voice_call or new.admin_paused) and (old.prayer_voice_call or not old.admin_paused) then
    with gone as (
      update public.hw_voice_calls set status = 'cancelled', ended_at = now(),
             end_reason = case when new.admin_paused then 'user paused by administrator' else 'prayer call switched off' end
       where user_id = new.user_id and call_kind = 'prayer' and status = 'scheduled'
      returning id
    )
    update public.notification_jobs j set status = 'cancelled', last_error = 'prayer call switched off'
      from gone where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = gone.id::text;
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_prefs on public.notification_preferences;
create trigger trg_hw_voice_prefs after update of prayer_voice_call, admin_paused on public.notification_preferences
  for each row execute function public.hw_voice_prefs_changed();

-- ---------- 7. ring / answer: prayer calls get their own checks, task calls keep the old ones ----------
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'hw_voice_ring_task' and pronamespace = 'public'::regnamespace) then
    alter function public.hw_voice_ring(uuid, text) rename to hw_voice_ring_task;
  end if;
  if not exists (select 1 from pg_proc where proname = 'hw_voice_answer_task' and pronamespace = 'public'::regnamespace) then
    alter function public.hw_voice_answer(uuid, uuid, text) rename to hw_voice_answer_task;
  end if;
end $$;

create or replace function public.hw_voice_ring(_call uuid, _source text default 'server')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _now timestamptz := now(); _why text; _p public.notification_preferences;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found then return jsonb_build_object('ring', false, 'reason', 'not found'); end if;
  if _c.call_kind <> 'prayer' then return public.hw_voice_ring_task(_call, _source); end if;
  if _c.status = 'ringing' then
    if _c.ring_started_at > _now - interval '60 seconds' then
      return jsonb_build_object('ring', true, 'already', true, 'call', public.hw_voice_json(_c));
    end if;
    return jsonb_build_object('ring', false, 'reason', 'ring timed out', 'call', public.hw_voice_json(_c));
  end if;
  if _c.status <> 'scheduled' then return jsonb_build_object('ring', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  select * into _p from public.notification_preferences where user_id = _c.user_id;
  _why := case
    when _p.user_id is null or not _p.prayer_voice_call then 'prayer call switched off'
    when _p.admin_paused then 'user paused by administrator'
    when exists (select 1 from public.prayer_tracking t where t.user_id = _c.user_id and t.prayer_date = _c.prayer_date
                  and t.prayer::text = case when _c.prayer = 'jumuah' then 'dhuhr' else _c.prayer end
                  and t.status::text in ('prayed', 'on_time', 'late', 'jamaat', 'qada')) then 'user already prayed'
    when _now < _c.scheduled_at - interval '2 minutes' then 'too early'
    when _now > _c.scheduled_at + interval '3 minutes' then 'too late'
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
    then format('📞 HAFIZUL WAQT is calling you — %s begins in %s minutes (%s).', _c.title, _c.minutes_before, public.hw_voice_clock(_c))
    else format('📞 HAFIZUL WAQT আপনাকে কল করছে — %s মিনিট পর %s-এর ওয়াক্ত (%s)।',
                translate(_c.minutes_before::text, '0123456789', '০১২৩৪৫৬৭৮৯'), _c.title, public.hw_voice_clock(_c)) end);
  return jsonb_build_object('ring', true, 'call', public.hw_voice_json(_c));
end $$;

create or replace function public.hw_voice_answer(_call uuid, _user uuid, _device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _now timestamptz := now(); _dev text := left(coalesce(_device, 'web'), 120);
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.call_kind <> 'prayer' then return public.hw_voice_answer_task(_call, _user, _device); end if;
  if _c.status = 'answered' and _c.answered_device = _dev and _c.answered_at > _now - interval '2 minutes' then
    null;
  elsif _c.status <> 'ringing' then
    return jsonb_build_object('ok', false, 'reason', case when _c.status = 'answered' then 'answered on another device' else _c.status end, 'call', public.hw_voice_json(_c));
  elsif _c.ring_started_at < _now - interval '75 seconds' then
    update public.hw_voice_calls set status = 'missed', ended_at = _now, end_reason = 'answered too late' where id = _c.id returning * into _c;
    return jsonb_build_object('ok', false, 'reason', 'missed', 'call', public.hw_voice_json(_c));
  else
    update public.hw_voice_calls set status = 'answered', answered_at = _now, answered_device = _dev where id = _c.id returning * into _c;
  end if;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c), 'task', jsonb_build_object(
    'kind', 'prayer', 'prayer', _c.prayer, 'title', _c.title, 'minutes_before', _c.minutes_before,
    'planned_start', _c.planned_start, 'timezone', _c.timezone, 'clock', public.hw_voice_clock(_c), 'language', _c.language,
    'user_name', (select full_name from public.profiles where id = _c.user_id)));
end $$;

-- ---------- 8. admin Gmail: server-side super admin (only when none exists) ----------
create or replace function public.hw_claim_owner_admin()
returns boolean language plpgsql security definer set search_path = public, auth as $$
declare _uid uuid;
begin
  if exists (select 1 from public.user_roles where role = 'super_admin') then return false; end if;
  select id into _uid from auth.users
   where lower(email) = 'alahsanfoundationbangladesh@gmail.com' and email_confirmed_at is not null limit 1;
  if _uid is null then return false; end if;
  insert into public.user_roles (user_id, role) values (_uid, 'super_admin') on conflict do nothing;
  return found;
end $$;
create or replace function public.hw_owner_admin_trigger()
returns trigger language plpgsql security definer set search_path = public, auth as $$
begin
  if lower(coalesce(new.email, '')) = 'alahsanfoundationbangladesh@gmail.com' and new.email_confirmed_at is not null then
    perform public.hw_claim_owner_admin();
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_owner_admin on auth.users;
create trigger on_auth_user_owner_admin after insert or update of email_confirmed_at, email on auth.users
  for each row execute function public.hw_owner_admin_trigger();
select public.hw_claim_owner_admin();

-- Delivery status for the admin: counts only, never message text or transcripts.
create or replace function public.hw_admin_call_stats(_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('call_kind', call_kind, 'status', status, 'count', n) order by call_kind, status)
      from (select call_kind, status, count(*) n from public.hw_voice_calls
             where scheduled_at > now() - make_interval(days => least(greatest(coalesce(_days, 7), 1), 90))
             group by 1, 2) s), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.hw_voice_json(public.hw_voice_calls)', 'public.hw_voice_plan_prayer(jsonb, int)', 'public.hw_voice_prefs_changed()',
    'public.hw_voice_ring(uuid, text)', 'public.hw_voice_answer(uuid, uuid, text)',
    'public.hw_voice_ring_task(uuid, text)', 'public.hw_voice_answer_task(uuid, uuid, text)',
    'public.hw_claim_owner_admin()', 'public.hw_owner_admin_trigger()'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  execute 'revoke all on function public.hw_admin_call_stats(int) from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on function public.hw_admin_call_stats(int) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function public.hw_admin_call_stats(int) to authenticated'; end if;
end $$;
