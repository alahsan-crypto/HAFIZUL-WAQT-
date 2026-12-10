-- Staged task calls: fixes found after 20261219000100.
-- 1) A task created (or moved) less than five minutes before its start got no call at all, because only the
--    T-5 root was planned and every later stage hangs off that root.
-- 2) With "Do not disturb" on (default 23:00-06:00), a task at 06:00 got no call: the T-5 and T-2 stages fall
--    in the quiet hours, so no root existed for the allowed T+5 / T+20 stages.
-- 3) A root cancelled by re-planning left its follow-up stages scheduled (orphans shown to the Android app).
-- The planner now plans the FIRST stage that is still ahead and allowed (T-5, T-2, T+5, T+20) as the root;
-- the root's stage follows from its time, and only later stages are added as children.

create or replace function public.hw_voice_stage_for(_planned timestamptz, _at timestamptz)
returns smallint language sql immutable as $$
  select case round(extract(epoch from (_planned - _at)) / 60)
           when 5 then 0 when 2 then 1 when -5 then 2 when -20 then 3 else 0 end::smallint
$$;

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
      select x.at
        from (values (o.planned_start - interval '5 minutes'), (o.planned_start - interval '2 minutes'),
                     (o.planned_start + interval '5 minutes'), (o.planned_start + interval '20 minutes')) as x(at)
       where x.at between _now - interval '30 seconds' and _until
         and public.hw_voice_policy_allows(o.user_id, x.at)
       order by x.at
       limit 1
    ) s
   where o.status = 'scheduled' and o.start_response is null
     and (_user is null or o.user_id = _user)
     and (_activity is null or o.activity_id = _activity)
     -- A root for this occurrence and version already rang (or is ringing/answered): never start the series again.
     and not exists (select 1 from public.hw_voice_calls c
                      where c.occurrence_id = o.id and c.call_kind = 'task' and c.version = a.version
                        and c.status not in ('scheduled', 'cancelled'))
$$;

-- Root rows get the stage that matches their time (planner inserts them without a stage).
create or replace function public.hw_voice_set_root_stage()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.call_kind = 'task' and new.root_call_id is null and new.occurrence_id is not null and new.planned_start is not null then
    new.call_stage := public.hw_voice_stage_for(new.planned_start, new.scheduled_at);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_set_root_stage on public.hw_voice_calls;
create trigger trg_hw_voice_set_root_stage before insert on public.hw_voice_calls
  for each row execute function public.hw_voice_set_root_stage();

-- Children: only the stages after the root's own stage.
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
  for r in select * from (values (1::smallint, -2), (2::smallint, 5), (3::smallint, 20)) as s(stage, offset_minutes)
            where s.stage > new.call_stage loop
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

-- A root that is cancelled before it rings takes its scheduled follow-ups (and their queue jobs) with it.
create or replace function public.hw_voice_cancel_children()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids uuid[];
begin
  if new.status <> 'cancelled' or old.status <> 'scheduled' or new.root_call_id is not null or new.call_kind <> 'task' then
    return new;
  end if;
  with gone as (
    update public.hw_voice_calls c set status = 'cancelled', ended_at = now(), end_reason = coalesce(new.end_reason, 'first call cancelled')
     where c.root_call_id = new.id and c.status = 'scheduled'
    returning c.id
  ) select array_agg(id) into _ids from gone;
  if coalesce(cardinality(_ids), 0) > 0 then
    update public.notification_jobs j set status = 'cancelled', last_error = 'task call no longer needed'
     where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = any(_ids::text[]);
  end if;
  return new;
end $$;
drop trigger if exists trg_hw_voice_cancel_children on public.hw_voice_calls;
create trigger trg_hw_voice_cancel_children after update of status on public.hw_voice_calls
  for each row execute function public.hw_voice_cancel_children();

do $$ begin
  revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from public;
  revoke all on function public.hw_voice_set_root_stage() from public;
  revoke all on function public.hw_voice_add_task_stages() from public;
  revoke all on function public.hw_voice_cancel_children() from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.hw_voice_wanted(uuid, uuid, timestamptz, timestamptz) from authenticated;
  end if;
end $$;

-- Re-plan open task calls once so existing reminders pick up the corrected first stage.
do $$ begin
  if exists (select 1 from pg_proc where proname = 'hw_plan') then
    perform public.hw_plan(null, null, 36);
  end if;
exception when others then raise notice 'hw_plan re-plan skipped: %', sqlerrm;
end $$;
