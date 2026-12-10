-- Staged task calls after 20261220000100: late-created tasks, quiet hours and orphan follow-ups.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;
create or replace function pg_temp.as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', 'service_role', false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'late@example.com', '{"full_name":"Late"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'quiet@example.com', '{"full_name":"Quiet"}')
on conflict do nothing;
insert into public.hw_preferences (user_id, timezone, call_dnd_enabled, daily_voice_call_limit)
values ('00000000-0000-0000-0000-0000000000d1', 'Asia/Dhaka', false, 10)
on conflict (user_id) do update set call_dnd_enabled = false, daily_voice_call_limit = 10, timezone = 'Asia/Dhaka';
-- Quiet hours end one minute after the task starts: T-5 and T-2 fall inside them, T+5 and T+20 do not.
insert into public.hw_preferences (user_id, timezone, call_dnd_enabled, daily_voice_call_limit, sleep_time, wake_time)
values ('00000000-0000-0000-0000-0000000000d2', 'Asia/Dhaka', true, 10,
        ((now() - interval '60 minutes') at time zone 'Asia/Dhaka')::time(0),
        (date_trunc('minute', (now() + interval '31 minutes') at time zone 'Asia/Dhaka'))::time)
on conflict (user_id) do update set call_dnd_enabled = true, sleep_time = excluded.sleep_time, wake_time = excluded.wake_time,
  timezone = 'Asia/Dhaka', daily_voice_call_limit = 10;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
-- Created three minutes before its start: the T-5 call is already past.
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'Late task',
       ((now() + interval '3 minutes 30 seconds') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '3 minutes 30 seconds') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{}', '{push}', true;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', 'Early task',
       ((now() + interval '30 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '30 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{}', '{push}', true;
reset role;
select pg_temp.as_server();

do $$
declare _root public.hw_voice_calls; _start timestamptz;
begin
  select o.planned_start into _start from public.hw_occurrences o where o.activity_id = '40000000-0000-0000-0000-000000000001';
  select * into _root from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000001' and root_call_id is null and status = 'scheduled';
  assert _root.id is not null, 'a task created 3 minutes before its start still gets a call';
  assert _root.scheduled_at = _start - interval '2 minutes' and _root.call_stage = 1, 'first call is the T-2 stage';
  assert (select count(*) from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled') = 2, 'T+5 and T+20 follow-ups staged';
  assert not exists (select 1 from public.hw_voice_calls where root_call_id = _root.id and call_stage <= 1), 'no duplicate earlier stage';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and status = 'pending'
           and payload->>'call_id' in (select id::text from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000001')) = 3,
    'one dispatcher job per call';
  raise notice 'PASS late-created task gets T-2, T+5, T+20';
end $$;

do $$
declare _root public.hw_voice_calls; _start timestamptz;
begin
  select o.planned_start into _start from public.hw_occurrences o where o.activity_id = '40000000-0000-0000-0000-000000000002';
  select * into _root from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000002' and root_call_id is null and status = 'scheduled';
  assert _root.id is not null, 'a task during old sleep time still gets calls (24 hours)';
  assert _root.scheduled_at = _start - interval '5 minutes' and _root.call_stage = 0, '24-hour calls: T-5 is kept even inside sleep time';
  assert (select count(*) from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled') = 3, 'T-2, T+5, T+20 follow';
  raise notice 'PASS 24-hour calls ignore the old sleep window';
end $$;

-- Re-planning after the first call rang must not start the series again.
do $$
declare _root public.hw_voice_calls; _n int;
begin
  select * into _root from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000001' and root_call_id is null and status = 'scheduled';
  update public.hw_voice_calls set status = 'missed', ring_started_at = now(), ended_at = now() where id = _root.id;
  perform public.hw_plan('00000000-0000-0000-0000-0000000000d1', null, 36);
  select count(*) into _n from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000001' and root_call_id is null;
  assert _n = 1, format('no second root after the first call rang (found %s)', _n);
  assert (select count(*) from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled') = 2, 'follow-ups still pending';
  raise notice 'PASS re-planning keeps one series';
end $$;

-- A first call cancelled before ringing takes its follow-ups and their jobs with it.
do $$
declare _root public.hw_voice_calls;
begin
  select * into _root from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000002' and root_call_id is null and status = 'scheduled';
  update public.hw_voice_calls set status = 'cancelled', end_reason = 'reminder changed', ended_at = now() where id = _root.id;
  assert not exists (select 1 from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled'), 'no orphan follow-ups';
  assert not exists (select 1 from public.notification_jobs j join public.hw_voice_calls c on j.payload->>'call_id' = c.id::text
                      where c.root_call_id = _root.id and j.status in ('pending', 'retry')), 'their queue jobs are cancelled';
  raise notice 'PASS cancelled first call cancels follow-ups';
end $$;

-- Custom call times: the owner sets this reminder's calls to 10 minutes before and 15 minutes after.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
update public.hw_activities set call_offsets = '{15,-10}' where id = '40000000-0000-0000-0000-000000000002';
reset role;
select pg_temp.as_server();
do $$
declare _root public.hw_voice_calls; _start timestamptz; _ok boolean := false;
begin
  select o.planned_start into _start from public.hw_occurrences o where o.activity_id = '40000000-0000-0000-0000-000000000002';
  select * into _root from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000002' and root_call_id is null and status = 'scheduled';
  assert _root.id is not null and _root.scheduled_at = _start - interval '10 minutes' and _root.call_stage = 0, 'custom first call at T-10';
  assert (select count(*) from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled') = 1, 'one custom follow-up';
  assert (select scheduled_at from public.hw_voice_calls where root_call_id = _root.id and status = 'scheduled') = _start + interval '15 minutes', 'follow-up at T+15';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and status = 'pending'
           and payload->>'call_id' in (select id::text from public.hw_voice_calls where activity_id = '40000000-0000-0000-0000-000000000002' and status = 'scheduled')) = 2,
    'one queue job per custom call';
  begin
    update public.hw_activities set call_offsets = '{1,2,3,4,5}' where id = '40000000-0000-0000-0000-000000000002';
  exception when check_violation then _ok := true; end;
  assert _ok, 'more than four call times is rejected';
  raise notice 'PASS custom call times re-plan the series';
end $$;

-- Prayer call minutes are per user.
update public.notification_preferences set prayer_call_minutes = 25 where user_id = '00000000-0000-0000-0000-0000000000d1';
do $$
declare _r jsonb; _c public.hw_voice_calls;
begin
  _r := public.hw_voice_plan_prayer(jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d1', 'prayer', 'isha',
          'prayer_date', current_date + 1, 'planned_start', now() + interval '1 day', 'timezone', 'Asia/Dhaka', 'language', 'bn')), 15);
  select * into _c from public.hw_voice_calls where user_id = '00000000-0000-0000-0000-0000000000d1' and call_kind = 'prayer' and status = 'scheduled';
  assert _c.minutes_before = 25, 'prayer call uses the user''s minutes';
  raise notice 'PASS prayer call minutes are per user';
end $$;

select 'TASK CALL CATCHUP TESTS PASSED' as result;
