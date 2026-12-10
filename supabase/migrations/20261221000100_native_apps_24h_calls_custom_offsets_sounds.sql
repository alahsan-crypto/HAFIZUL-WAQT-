-- Native Android apps (Capacitor), 24-hour AI calls, custom call times and admin notification sounds.
--
-- 1) AI calls are active 24 hours: the sleep-time "do not disturb" for task calls is retired (all rows off, the
--    policy no longer reads it). The daily cap stays as a safety limit but its range is raised (default 20, max 50)
--    so a day with several reminders is not cut off after the first task.
-- 2) Every call time is custom:
--      hw_preferences.call_offsets   - the user's default task-call times, minutes relative to the task start
--                                      (negative = before, positive = after), 1 to 4 values, default {-5,-2,5,20}.
--      hw_activities.call_offsets    - per reminder override (null = use the user's default).
--      notification_preferences.prayer_call_minutes - prayer call this many minutes before the waqt (1-60, default 15).
--    The planner, the follow-up trigger and the stage of each call follow these values.
-- 3) platform_settings.app_sounds: notification sounds of the AL AHSAN MESSAGE app, chosen in the admin panel.
-- Re-runnable: every statement is guarded or "create or replace".

-- ---------- 1) 24-hour calls ----------
update public.hw_preferences set call_dnd_enabled = false where call_dnd_enabled;
alter table public.hw_preferences alter column call_dnd_enabled set default false;

alter table public.hw_preferences drop constraint if exists hw_preferences_daily_voice_call_limit_check;
alter table public.hw_preferences add constraint hw_preferences_daily_voice_call_limit_check
  check (daily_voice_call_limit between 1 and 50);
alter table public.hw_preferences alter column daily_voice_call_limit set default 20;
update public.hw_preferences set daily_voice_call_limit = 20 where daily_voice_call_limit = 4;

-- ---------- 2) custom call times ----------
alter table public.hw_preferences add column if not exists call_offsets smallint[] not null default '{-5,-2,5,20}';
alter table public.hw_activities add column if not exists call_offsets smallint[];
alter table public.notification_preferences add column if not exists prayer_call_minutes smallint not null default 15;

create or replace function public.hw_valid_call_offsets(_o smallint[])
returns boolean language sql immutable as $$
  select _o is null or (
    cardinality(_o) between 1 and 4
    and not exists (select 1 from unnest(_o) v where v is null or v < -180 or v > 180)
    and (select count(distinct v) from unnest(_o) v) = cardinality(_o))
$$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_preferences_call_offsets_check') then
    alter table public.hw_preferences add constraint hw_preferences_call_offsets_check check (public.hw_valid_call_offsets(call_offsets));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hw_activities_call_offsets_check') then
    alter table public.hw_activities add constraint hw_activities_call_offsets_check check (public.hw_valid_call_offsets(call_offsets));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_preferences_prayer_call_minutes_check') then
    alter table public.notification_preferences add constraint notification_preferences_prayer_call_minutes_check
      check (prayer_call_minutes between 1 and 60);
  end if;
end $$;

-- The call times (sorted, earliest first) for a reminder: its own, else the user's, else the defaults.
create or replace function public.hw_voice_offsets(_user uuid, _activity uuid)
returns smallint[] language sql stable security definer set search_path = public as $$
  select array(select v from unnest(coalesce(
           (select a.call_offsets from public.hw_activities a where a.id = _activity and a.call_offsets is not null),
           (select p.call_offsets from public.hw_preferences p where p.user_id = _user),
           '{-5,-2,5,20}'::smallint[])) v order by v)
$$;

-- Stage = position (0-based) of the call's offset among the reminder's call times.
create or replace function public.hw_voice_stage_for_user(_user uuid, _activity uuid, _planned timestamptz, _at timestamptz)
returns smallint language sql stable security definer set search_path = public as $$
  select coalesce((select (o.i - 1)::smallint
                     from unnest(public.hw_voice_offsets(_user, _activity)) with ordinality o(v, i)
                    where o.v = round(extract(epoch from (_at - _planned)) / 60)
                    limit 1), 0::smallint)
$$;

-- 24 hours: only the user's on/off switch and the daily cap (no sleep-time block).
create or replace function public.hw_voice_policy_allows(_user uuid, _at timestamptz)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  p public.hw_preferences;
  _tz text := coalesce(public.hw_user_timezone(_user), 'Asia/Dhaka');
  _cap int := 20;
  _count int;
begin
  select * into p from public.hw_preferences where user_id = _user;
  if found then
    if not p.voice_calls_enabled then return false; end if;
    _tz := coalesce(p.timezone, _tz);
    _cap := least(greatest(coalesce(p.daily_voice_call_limit, 20), 1), 50);
  end if;
  select count(*) into _count
    from public.hw_voice_calls c
   where c.user_id = _user and c.call_kind = 'task' and c.ring_started_at is not null
     and (c.ring_started_at at time zone _tz)::date = (_at at time zone _tz)::date;
  return _count < _cap;
end $$;

-- Planner: the first call time that is still ahead (and allowed) becomes the root of the series.
create or replace function public.hw_voice_wanted(_user uuid, _activity uuid, _now timestamptz, _until timestamptz)
returns table (occurrence_id uuid, user_id uuid, activity_id uuid, version int, title text, planned_start timestamptz,
               scheduled_at timestamptz, timezone text, language text)
language sql stable security definer set search_path = public as $$
  select o.id, o.user_id, o.activity_id, a.version, a.title, o.planned_start, s.at,
         a.timezone, case when np.language = 'en' then 'en' else 'bn' end
    from public.hw_occurrences o
    join public.hw_activities a on a.id = o.activity_id and a.status = 'active' and a.voice_call
    join public.notification_preferences np on np.user_id = o.user_id and not np.admin_paused
    cross join lateral (
      select o.planned_start + make_interval(mins => v) as at
        from unnest(public.hw_voice_offsets(o.user_id, o.activity_id)) v
       where o.planned_start + make_interval(mins => v) between _now - interval '30 seconds' and _until
         and public.hw_voice_policy_allows(o.user_id, o.planned_start + make_interval(mins => v))
       order by v
       limit 1
    ) s
   where o.status = 'scheduled' and o.start_response is null
     and (_user is null or o.user_id = _user)
     and (_activity is null or o.activity_id = _activity)
     and not exists (select 1 from public.hw_voice_calls c
                      where c.occurrence_id = o.id and c.call_kind = 'task' and c.version = a.version
                        and c.status not in ('scheduled', 'cancelled'))
$$;

create or replace function public.hw_voice_set_root_stage()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.call_kind = 'task' and new.root_call_id is null and new.occurrence_id is not null and new.planned_start is not null then
    new.call_stage := public.hw_voice_stage_for_user(new.user_id, new.activity_id, new.planned_start, new.scheduled_at);
  end if;
  return new;
end $$;

-- Follow-ups: the reminder's later call times after the root's own.
create or replace function public.hw_voice_add_task_stages()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  _at timestamptz;
  _child public.hw_voice_calls;
begin
  if new.call_kind <> 'task' or new.occurrence_id is null or new.root_call_id is not null then
    return new;
  end if;
  for r in select (o.i - 1)::smallint as stage, o.v as offset_minutes
             from unnest(public.hw_voice_offsets(new.user_id, new.activity_id)) with ordinality o(v, i)
            where (o.i - 1) > new.call_stage loop
    _at := new.planned_start + make_interval(mins => r.offset_minutes);
    if _at < now() - interval '30 seconds' or not public.hw_voice_policy_allows(new.user_id, _at) then continue; end if;
    _child := null;
    insert into public.hw_voice_calls
      (user_id, activity_id, root_call_id, call_stage, call_kind, version, title, planned_start, scheduled_at, timezone, language)
    values
      (new.user_id, new.activity_id, new.id, r.stage, 'task', new.version, new.title, new.planned_start, _at, new.timezone, new.language)
    on conflict (root_call_id, call_stage) where root_call_id is not null and status in ('scheduled', 'ringing', 'answered') do nothing
    returning * into _child;
    if _child.id is null then continue; end if;
    insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
    values (_child.user_id, 'in_app'::public.notification_channel, 'hw_call', 'hw_call', _child.scheduled_at,
      format('%s:in_app:hw:call:%s', _child.user_id, _child.id),
      jsonb_build_object('call_id', _child.id, 'root_call_id', new.id, 'call_stage', _child.call_stage, 'call_kind', 'task',
        'occurrence_id', new.occurrence_id, 'activity_id', new.activity_id, 'version', new.version,
        'title', new.title, 'planned_start', new.planned_start, 'timezone', new.timezone, 'language', new.language,
        'dedupe', format('hw:call:%s', _child.id)), 2)
    on conflict (idempotency_key) do nothing;
  end loop;
  return new;
end $$;

-- Changed call times: waiting calls at the old times are cancelled (their follow-ups go with them) and re-planned.
create or replace function public.hw_voice_replan_offsets(_user uuid, _activity uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  with gone as (
    update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason = 'call times changed'
     where user_id = _user and call_kind = 'task' and status = 'scheduled'
       and (_activity is null or activity_id = _activity)
    returning id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'call times changed'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  perform public.hw_plan(_user, _activity, 36);
end $$;

create or replace function public.hw_voice_offsets_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'hw_preferences' then
    perform public.hw_voice_replan_offsets(new.user_id, null);
  else
    perform public.hw_voice_replan_offsets(new.user_id, new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_pref_offsets_changed on public.hw_preferences;
create trigger trg_hw_pref_offsets_changed after update of call_offsets on public.hw_preferences
  for each row when (old.call_offsets is distinct from new.call_offsets) execute function public.hw_voice_offsets_changed();
drop trigger if exists trg_hw_activity_offsets_changed on public.hw_activities;
create trigger trg_hw_activity_offsets_changed after update of call_offsets on public.hw_activities
  for each row when (old.call_offsets is distinct from new.call_offsets) execute function public.hw_voice_offsets_changed();

-- Prayer call: the user's own "minutes before" (falls back to the scheduler's value).
create or replace function public.hw_voice_plan_prayer(_calls jsonb, _minutes int default 15)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; _c public.hw_voice_calls; _at timestamptz; _added int := 0; _moved int := 0; _kept int := 0; _off int := 0;
  _default int := least(greatest(coalesce(_minutes, 15), 1), 60);
  _mins int;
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
    select least(greatest(coalesce(p.prayer_call_minutes, _default), 1), 60) into _mins
      from public.notification_preferences p where p.user_id = r.user_id and p.prayer_voice_call and not p.admin_paused;
    if not found then _off := _off + 1; continue; end if;
    _at := r.planned_start - make_interval(mins => _mins);
    if _at < now() - interval '30 seconds' then continue; end if;
    select * into _c from public.hw_voice_calls
     where call_kind = 'prayer' and user_id = r.user_id and prayer_date = r.prayer_date and prayer = r.prayer and status <> 'cancelled'
     for update;
    if found then
      if _c.status = 'scheduled' and (abs(extract(epoch from (_c.planned_start - r.planned_start))) > 60 or _c.minutes_before <> _mins) then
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

-- ---------- 3) admin-chosen app sounds (public: the website plays a preview) ----------
insert into public.platform_settings (key, value, is_public)
values ('app_sounds', '{"messages":"msg_chime","calls":"ring_classic","system":"msg_soft"}'::jsonb, true)
on conflict (key) do nothing;

do $$ begin
  revoke all on function public.hw_voice_offsets(uuid, uuid) from public;
  revoke all on function public.hw_voice_stage_for_user(uuid, uuid, timestamptz, timestamptz) from public;
  revoke all on function public.hw_voice_replan_offsets(uuid, uuid) from public;
  revoke all on function public.hw_voice_offsets_changed() from public;
  revoke all on function public.hw_voice_plan_prayer(jsonb, int) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.hw_voice_offsets(uuid, uuid) from anon;
    revoke all on function public.hw_voice_replan_offsets(uuid, uuid) from anon;
    revoke all on function public.hw_voice_plan_prayer(jsonb, int) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.hw_voice_replan_offsets(uuid, uuid) from authenticated;
    revoke all on function public.hw_voice_plan_prayer(jsonb, int) from authenticated;
  end if;
end $$;

-- Re-plan open task calls once with the 24-hour policy and the call times.
do $$ begin
  if exists (select 1 from pg_proc where proname = 'hw_plan') then
    perform public.hw_plan(null, null, 36);
  end if;
exception when others then raise notice 'hw_plan re-plan skipped: %', sqlerrm;
end $$;
