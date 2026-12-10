-- Staged task calls and caller controls. Reuses hw_plan(), notification_jobs and the existing dispatcher.
-- Stage 0: 5 minutes before; stage 1: 2 minutes before; stage 2: 5 minutes after;
-- stage 3: 20 minutes after (15 minutes after the first follow-up).

alter table public.hw_preferences
  add column if not exists voice_calls_enabled boolean not null default true,
  add column if not exists daily_voice_call_limit smallint not null default 4,
  add column if not exists call_dnd_enabled boolean not null default true;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_preferences_daily_voice_call_limit_check') then
    alter table public.hw_preferences add constraint hw_preferences_daily_voice_call_limit_check
      check (daily_voice_call_limit between 1 and 10);
  end if;
end $$;

alter table public.hw_voice_calls
  add column if not exists call_stage smallint not null default 0,
  add column if not exists root_call_id uuid references public.hw_voice_calls(id) on delete cascade;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_voice_calls_call_stage_check') then
    alter table public.hw_voice_calls add constraint hw_voice_calls_call_stage_check check (call_stage between 0 and 3);
  end if;
end $$;
create unique index if not exists uq_hw_voice_child_stage on public.hw_voice_calls (root_call_id, call_stage)
  where root_call_id is not null and status in ('scheduled', 'ringing', 'answered');
create index if not exists idx_hw_voice_root_stage on public.hw_voice_calls (root_call_id, call_stage);

-- Policy is checked again at ring time, so changed settings take effect before any call is answered.
create or replace function public.hw_voice_policy_allows(_user uuid, _at timestamptz)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  p public.hw_preferences;
  _tz text := coalesce(public.hw_user_timezone(_user), 'Asia/Dhaka');
  _local timestamp;
  _clock time;
  _sleep time := time '23:00';
  _wake time := time '06:00';
  _cap int := 4;
  _count int;
begin
  select * into p from public.hw_preferences where user_id = _user;
  if found then
    if not p.voice_calls_enabled then return false; end if;
    _tz := coalesce(p.timezone, _tz);
    _sleep := coalesce(p.sleep_time, _sleep);
    _wake := coalesce(p.wake_time, _wake);
    _cap := least(greatest(coalesce(p.daily_voice_call_limit, 4), 1), 10);
    if p.call_dnd_enabled and _sleep <> _wake then
      _local := _at at time zone _tz;
      _clock := _local::time;
      if (_sleep < _wake and _clock >= _sleep and _clock < _wake)
         or (_sleep > _wake and (_clock >= _sleep or _clock < _wake)) then
        return false;
      end if;
    end if;
  end if;
  select count(*) into _count
    from public.hw_voice_calls c
   where c.user_id = _user and c.call_kind = 'task' and c.ring_started_at is not null
     and (c.ring_started_at at time zone _tz)::date = (_at at time zone _tz)::date;
  return _count < _cap;
end $$;

-- The planner still creates one root row per occurrence, now at T-5. Existing queue and indexes remain.
create or replace function public.hw_voice_wanted(_user uuid, _activity uuid, _now timestamptz, _until timestamptz)
returns table (occurrence_id uuid, user_id uuid, activity_id uuid, version int, title text, planned_start timestamptz,
               scheduled_at timestamptz, timezone text, language text)
language sql stable security definer set search_path = public as $$
  select o.id, o.user_id, o.activity_id, a.version, a.title, o.planned_start, o.planned_start - interval '5 minutes',
         a.timezone, case when np.language = 'en' then 'en' else 'bn' end
    from public.hw_occurrences o
    join public.hw_activities a on a.id = o.activity_id and a.status = 'active' and a.voice_call
    join public.notification_preferences np on np.user_id = o.user_id and not np.admin_paused
   where o.status = 'scheduled' and o.start_response is null
     and o.planned_start - interval '5 minutes' between _now - interval '30 seconds' and _until
     and public.hw_voice_policy_allows(o.user_id, o.planned_start - interval '5 minutes')
     and not exists (select 1 from public.hw_voice_calls existing
       where existing.status <> 'cancelled' and existing.planned_start = o.planned_start
         and (existing.occurrence_id = o.id or exists (select 1 from public.hw_voice_calls root
           where root.id = existing.root_call_id and root.occurrence_id = o.id)))
     and (_user is null or o.user_id = _user)
     and (_activity is null or o.activity_id = _activity)
$$;

-- The earlier planner's stale-call cleanup only understands root rows (by occurrence_id).
-- Keep its full behavior while preventing it from treating intentional child stages as stale.
do $$
declare _ddl text; _patched text;
begin
  _ddl := pg_get_functiondef('public.hw_plan(uuid,uuid,integer)'::regprocedure);
  if position('and c.root_call_id is null' in _ddl) = 0 then
    _patched := replace(_ddl,
      E'where c.status = ''scheduled'' and c.call_kind = ''task''\n       and (_user is null or c.user_id = _user)',
      E'where c.status = ''scheduled'' and c.call_kind = ''task''\n       and c.root_call_id is null\n       and (_user is null or c.user_id = _user)');
    if _patched = _ddl then raise exception 'Could not patch hw_plan stale-call cleanup for staged calls'; end if;
    execute _patched;
  end if;
end $$;

-- Insert follow-up call records and dispatcher jobs from each newly planned root.
create or replace function public.hw_voice_add_task_stages()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  _at timestamptz;
  _child public.hw_voice_calls;
begin
  if new.call_kind <> 'task' or new.call_stage <> 0 or new.occurrence_id is null or new.root_call_id is not null then
    return new;
  end if;
  for r in select * from (values (1::smallint, -2), (2::smallint, 5), (3::smallint, 20)) as s(stage, offset_minutes) loop
    _at := new.planned_start + make_interval(mins => r.offset_minutes);
    if _at < now() - interval '30 seconds' or not public.hw_voice_policy_allows(new.user_id, _at) then continue; end if;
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
      jsonb_build_object('call_id', _child.id, 'root_call_id', new.id, 'call_stage', _child.call_stage,
        'occurrence_id', new.occurrence_id, 'activity_id', new.activity_id, 'version', new.version,
        'title', new.title, 'planned_start', new.planned_start, 'timezone', new.timezone, 'language', new.language,
        'dedupe', format('hw:call:%s', _child.id)), 2)
    on conflict (idempotency_key) do nothing;
  end loop;
  return new;
end $$;
drop trigger if exists trg_hw_voice_add_task_stages on public.hw_voice_calls;
create trigger trg_hw_voice_add_task_stages after insert on public.hw_voice_calls
  for each row execute function public.hw_voice_add_task_stages();

-- Attendance, skip, snooze, task edits and rescheduling stop every pending ring for that occurrence.
create or replace function public.hw_voice_cancel_occurrence_calls()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  if new.start_response is null and new.status = 'scheduled' and new.planned_start is not distinct from old.planned_start then return new; end if;
  with gone as (
    update public.hw_voice_calls c set status = 'cancelled', ended_at = now(), end_reason =
      case when new.planned_start is distinct from old.planned_start then 'task rescheduled or moved' else 'task acknowledged, skipped or snoozed' end
     where c.status in ('scheduled', 'ringing')
       and (c.occurrence_id = old.id or c.root_call_id in
         (select root.id from public.hw_voice_calls root where root.occurrence_id = old.id))
    returning c.id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'task call no longer needed'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_cancel_occurrence_calls on public.hw_occurrences;
create trigger trg_hw_voice_cancel_occurrence_calls after update of status, start_response, planned_start on public.hw_occurrences
  for each row execute function public.hw_voice_cancel_occurrence_calls();

create or replace function public.hw_voice_cancel_activity_calls()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  if new.version is not distinct from old.version and new.status = 'active' and new.voice_call then return new; end if;
  with gone as (
    update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason = 'task edited, paused or voice calls switched off'
     where activity_id = old.id and call_kind = 'task' and status in ('scheduled', 'ringing')
       and (version < new.version or new.status <> 'active' or not new.voice_call) returning id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'task call no longer needed'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_cancel_activity_calls on public.hw_activities;
create trigger trg_hw_voice_cancel_activity_calls after update of version, status, voice_call on public.hw_activities
  for each row execute function public.hw_voice_cancel_activity_calls();

create or replace function public.hw_voice_delete_activity_calls()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  with gone as (
    update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason = 'task deleted'
     where activity_id = old.id and call_kind = 'task' and status in ('scheduled', 'ringing')
    returning id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'task call no longer needed'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  return old;
end $$;
drop trigger if exists trg_hw_voice_delete_activity_calls on public.hw_activities;
create trigger trg_hw_voice_delete_activity_calls before delete on public.hw_activities
  for each row execute function public.hw_voice_delete_activity_calls();

-- Re-plan immediately when caller controls or sleep/wake times change. Turning calls off also clears child rows.
create or replace function public.hw_voice_preferences_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  with gone as (
    update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason =
      case when not new.voice_calls_enabled then 'task voice calls switched off' else 'call moved into sleep-time do-not-disturb' end
     where user_id = new.user_id and call_kind = 'task' and status in ('scheduled', 'ringing')
       and (not new.voice_calls_enabled or not public.hw_voice_policy_allows(new.user_id, scheduled_at)) returning id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'task call no longer allowed by preferences'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  perform public.hw_plan(new.user_id, null, 36);
  return new;
end $$;
drop trigger if exists trg_hw_voice_preferences_changed on public.hw_preferences;
create trigger trg_hw_voice_preferences_changed after update of voice_calls_enabled, daily_voice_call_limit, call_dnd_enabled, sleep_time, wake_time, timezone
  on public.hw_preferences for each row execute function public.hw_voice_preferences_changed();

do $$ begin
  revoke all on function public.hw_voice_policy_allows(uuid, timestamptz) from public;
  revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from public;
  revoke all on function public.hw_voice_add_task_stages() from public;
  revoke all on function public.hw_voice_cancel_occurrence_calls() from public;
  revoke all on function public.hw_voice_cancel_activity_calls() from public;
  revoke all on function public.hw_voice_delete_activity_calls() from public;
  revoke all on function public.hw_voice_preferences_changed() from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.hw_voice_policy_allows(uuid, timestamptz) from anon;
    revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from anon;
    revoke all on function public.hw_voice_add_task_stages() from anon;
    revoke all on function public.hw_voice_cancel_occurrence_calls() from anon;
    revoke all on function public.hw_voice_cancel_activity_calls() from anon;
    revoke all on function public.hw_voice_delete_activity_calls() from anon;
    revoke all on function public.hw_voice_preferences_changed() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.hw_voice_policy_allows(uuid, timestamptz) from authenticated;
    revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from authenticated;
    revoke all on function public.hw_voice_add_task_stages() from authenticated;
    revoke all on function public.hw_voice_cancel_occurrence_calls() from authenticated;
    revoke all on function public.hw_voice_cancel_activity_calls() from authenticated;
    revoke all on function public.hw_voice_delete_activity_calls() from authenticated;
    revoke all on function public.hw_voice_preferences_changed() from authenticated;
  end if;
end $$;

-- Extra stages must use the same server-side validation as root calls. Prayer and support calls keep their existing path.
do $$ begin
  if exists (select 1 from pg_proc where proname = 'hw_voice_ring_task' and pronamespace = 'public'::regnamespace)
     and not exists (select 1 from pg_proc where proname = 'hw_voice_ring_task_legacy' and pronamespace = 'public'::regnamespace) then
    alter function public.hw_voice_ring_task(uuid, text) rename to hw_voice_ring_task_legacy;
  end if;
end $$;

create or replace function public.hw_voice_ring_task(_call uuid, _source text default 'server')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _c public.hw_voice_calls;
  _root public.hw_voice_calls;
  _a public.hw_activities;
  _o public.hw_occurrences;
  _occ uuid;
  _now timestamptz := now();
  _why text;
  _mins int;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found then return jsonb_build_object('ring', false, 'reason', 'not found'); end if;
  if _c.call_kind <> 'task' then return public.hw_voice_ring_task_legacy(_call, _source); end if;
  if _c.status = 'ringing' then
    if _c.ring_started_at > _now - interval '60 seconds' then return jsonb_build_object('ring', true, 'already', true, 'call', public.hw_voice_json(_c)); end if;
    return jsonb_build_object('ring', false, 'reason', 'ring timed out', 'call', public.hw_voice_json(_c));
  end if;
  if _c.status <> 'scheduled' then return jsonb_build_object('ring', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  if _c.root_call_id is not null then
    select * into _root from public.hw_voice_calls where id = _c.root_call_id;
    _occ := _root.occurrence_id;
  else
    _occ := _c.occurrence_id;
  end if;
  select * into _a from public.hw_activities where id = _c.activity_id;
  select * into _o from public.hw_occurrences where id = _occ;
  _why := case
    when _a.id is null or _o.id is null then 'task or occurrence no longer exists'
    when _a.user_id <> _c.user_id or _o.user_id <> _c.user_id then 'task belongs to another user'
    when _a.status <> 'active' or not _a.voice_call then 'task voice call switched off'
    when _a.version <> _c.version or abs(extract(epoch from (_o.planned_start - _c.planned_start))) > 60 then 'task changed or moved'
    when _o.status <> 'scheduled' or _o.start_response is not null then 'user already responded'
    when not public.hw_voice_policy_allows(_c.user_id, _c.scheduled_at) then 'call limit or sleep-time do-not-disturb'
    when _now < _c.scheduled_at - interval '2 minutes' then 'too early'
    when _now > _c.scheduled_at + interval '2 minutes' then 'too late'
  end;
  if _why = 'too early' then return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c)); end if;
  if _why is not null then
    update public.hw_voice_calls set status = case when _why = 'too late' then 'expired' else 'cancelled' end,
      end_reason = _why, ended_at = _now where id = _c.id returning * into _c;
    return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c));
  end if;
  update public.hw_voice_calls set status = 'ringing', ring_started_at = _now, ring_source = left(coalesce(_source, 'server'), 60),
    ring_attempts = ring_attempts + 1 where id = _c.id returning * into _c;
  _mins := abs(round(extract(epoch from (_c.planned_start - _now)) / 60.0)::int);
  if _c.language = 'en' then
    perform public.hw_voice_notice(_c, 'ring', case when _c.planned_start >= _now
      then format('HAFIZUL WAQT is calling about "%s" — your task starts in about %s minutes (%s).', _c.title, greatest(_mins, 1), public.hw_voice_clock(_c))
      else format('HAFIZUL WAQT is checking in about "%s" — it was planned for %s.', _c.title, public.hw_voice_clock(_c)) end);
  else
    perform public.hw_voice_notice(_c, 'ring', case when _c.planned_start >= _now
      then format('HAFIZUL WAQT আপনাকে কল করছে — "%s" কাজটি প্রায় %s মিনিট পর শুরু (%s)।', _c.title,
        translate(greatest(_mins, 1)::text, '0123456789', '০১২৩৪৫৬৭৮৯'), public.hw_voice_clock(_c))
      else format('HAFIZUL WAQT "%s" কাজের খোঁজ নিচ্ছে — কাজটি %s-এ শুরু হওয়ার কথা ছিল।', _c.title, public.hw_voice_clock(_c)) end);
  end if;
  return jsonb_build_object('ring', true, 'call', public.hw_voice_json(_c));
end $$;

-- Public call JSON includes the stage so Android and the web app can describe the actual reminder.
create or replace function public.hw_voice_json(_c public.hw_voice_calls)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', _c.id, 'status', _c.status, 'title', _c.title, 'planned_start', _c.planned_start,
    'scheduled_at', _c.scheduled_at, 'timezone', _c.timezone, 'language', _c.language,
    'ring_started_at', _c.ring_started_at, 'ring_expires_at', _c.ring_started_at + interval '60 seconds',
    'answered_at', _c.answered_at, 'ended_at', _c.ended_at,
    'call_kind', _c.call_kind, 'call_stage', _c.call_stage, 'root_call_id', _c.root_call_id,
    'prayer', _c.prayer, 'minutes_before', _c.minutes_before, 'purpose', _c.purpose,
    'caller_name', 'HAFIZUL WAQT', 'caller_id', '09000000000')
$$;

-- The call result updates the routine only after the user ends the call.
create or replace function public.hw_voice_finish(_call uuid, _user uuid, _outcome jsonb, _summary text, _transcript jsonb, _reason text default 'ended')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _c public.hw_voice_calls;
  _out jsonb := case when jsonb_typeof(_outcome) = 'object' then _outcome else '{}'::jsonb end;
  _tr jsonb := case when jsonb_typeof(_transcript) = 'array' then _transcript else '[]'::jsonb end;
  _secs int;
  _later int;
  _reschedule int;
  _occ uuid;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.status = 'completed' then return jsonb_build_object('ok', true, 'unchanged', true, 'call', public.hw_voice_json(_c)); end if;
  if _c.status <> 'answered' then return jsonb_build_object('ok', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  if length(_tr::text) > 60000 then _tr := '[]'::jsonb; end if;
  if length(_out::text) > 4000 then _out := '{}'::jsonb; end if;
  _occ := coalesce(_c.occurrence_id, (select root.occurrence_id from public.hw_voice_calls root where root.id = _c.root_call_id));
  update public.hw_voice_calls set status = 'completed', ended_at = now(), end_reason = left(coalesce(_reason, 'ended'), 300),
    outcome = _out, summary = nullif(left(btrim(coalesce(_summary, '')), 2000), ''), transcript = _tr
   where id = _c.id returning * into _c;
  _secs := greatest(0, extract(epoch from (_c.ended_at - _c.answered_at))::int);
  perform public.hw_voice_notice(_c, 'completed', case when _c.language = 'en'
    then format('AI call about "%s" finished (%s min %s sec).%s', _c.title, _secs / 60, _secs % 60, coalesce(E'\nSummary: ' || _c.summary, ''))
    else format('"%s" নিয়ে AI কল শেষ হয়েছে (%s মিনিট %s সেকেন্ড)।%s', _c.title,
      translate((_secs / 60)::text, '0123456789', '০১২৩৪৫৬৭৮৯'), translate((_secs % 60)::text, '0123456789', '০১২৩৪৫৬৭৮৯'),
      coalesce(E'\nসারসংক্ষেপ: ' || _c.summary, '')) end);
  if _occ is not null then
    begin
      if (_out->>'skipped') = 'true' then
        perform public.hw_respond(_occ, 'skip', null, _c.user_id);
      elsif (_out->>'reschedule_minutes') ~ '^[0-9]{1,4}$' and (_out->>'reschedule_minutes')::int > 0 then
        _reschedule := least((_out->>'reschedule_minutes')::int, 10080);
        perform public.hw_reschedule_occurrence(_occ, now() + make_interval(mins => _reschedule), _c.user_id);
      elsif (_out->>'later_minutes') ~ '^[0-9]{1,3}$' and (_out->>'later_minutes')::int > 0 then
        _later := least((_out->>'later_minutes')::int, 240);
        perform public.hw_respond(_occ, 'later', _later, _c.user_id);
      elsif (_out->>'started') = 'true' then
        perform public.hw_respond(_occ, 'started', null, _c.user_id);
      elsif (_out->>'started') = 'false' then
        perform public.hw_respond(_occ, 'not_started', null, _c.user_id);
      end if;
    exception when others then
      update public.hw_voice_calls set last_error = left('routine update: ' || sqlerrm, 500) where id = _c.id;
    end;
  end if;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c));
end $$;

-- Keep the existing service-only access boundary after replacing the task ring helper.
do $$ begin
  revoke all on function public.hw_voice_ring_task(uuid, text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.hw_voice_ring_task(uuid, text) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function public.hw_voice_ring_task(uuid, text) from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.hw_voice_ring_task(uuid, text) to service_role; end if;
end $$;
