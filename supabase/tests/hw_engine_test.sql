-- HAFIZUL WAQT engine tests: planner, reminders, answers, edits, RLS.
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'hw-a@example.com', '{"full_name":"HW A"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'hw-b@example.com', '{"full_name":"HW B"}')
on conflict do nothing;
update public.notification_preferences set push_enabled = true, push_consent_at = now()
 where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values ('00000000-0000-0000-0000-0000000000a1', 'https://push.example/hw-a', 'k', 'a') on conflict do nothing;

do $$ begin
  assert (select count(*) from public.hw_preferences where user_id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1')) = 2, 'signup creates hw_preferences';
  assert public.hw_before_offsets('{30,15,10,5}', 5, 8) = '{30,25,20,15,10,5,1}', 'repeats fill the gaps (+ one minute before, always)';
  assert public.hw_before_offsets('{30,15,10,5}', 5, 4) = '{30,15,10,5,1}', 'user picks always stay within the limit';
  assert public.hw_before_offsets('{30}', 5, 3) = '{30,10,5,1}', 'repeats closest to the start are kept';
  assert public.hw_before_offsets('{}', 0, 5) = '{1}', 'only the one-minute message';
  assert public.hw_before_offsets('{}', 10, 2) = '{20,10,1}'::int[] or public.hw_before_offsets('{}', 10, 2) = '{10,1}'::int[], 'repeat without advance';
  raise notice 'PASS helpers';
end $$;

-- ---------- User A creates an activity 40 minutes from now ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
insert into public.hw_activities (id, user_id, title, category, start_date, start_time, duration_minutes, timezone,
  advance_minutes, repeat_every_minutes, max_reminders, channels, questions)
select '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', '  Study Physics ', 'study',
       ((now() + interval '40 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '40 minutes') at time zone 'Asia/Dhaka')::time,
       60, 'Asia/Dhaka', '{5,30,15,10,15}', 5, 8, '{push,in_app}',
       '[{"id":"chapter","label":"Which chapter?","type":"text"}]';

do $$
declare _occ uuid; n int;
begin
  assert (select title from public.hw_activities where id = '10000000-0000-0000-0000-000000000001') = 'Study Physics', 'title trimmed';
  assert (select advance_minutes from public.hw_activities where id = '10000000-0000-0000-0000-000000000001') = '{30,15,10,5}', 'advance sorted and unique';
  select id into _occ from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000001';
  assert _occ is not null, 'occurrence planned on insert';
  select count(*) into n from public.notification_jobs where payload->>'occurrence_id' = _occ::text;
  assert n = 26, format('26 jobs expected (13 per channel × push, in_app: 7 before incl. 1 min, start, follow-ups, progress, end), got %s', n);
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_before' and channel = 'push') = 7, '7 reminders before the start (incl. one minute before)';
  assert (select array_agg((payload->>'minutes')::int order by scheduled_at) from public.notification_jobs
           where payload->>'occurrence_id' = _occ::text and kind = 'hw_before' and channel = 'push') = '{30,25,20,15,10,5,1}', 'reminder minutes in order';
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_start') = 2, 'start question on both channels';
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_end') = 2, 'end question on both channels';
  perform public.hw_plan_mine();
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text) = 26, 're-plan adds nothing (idempotent)';
  raise notice 'PASS planning';
end $$;

-- A cannot write occurrences directly, nor another user's activity.
do $$ begin
  begin
    insert into public.hw_occurrences (activity_id, user_id, occurrence_date, planned_start, planned_end)
    values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', current_date + 10, now(), now());
    raise exception 'direct occurrence insert should fail';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.hw_activities (user_id, title, start_date, start_time) values ('00000000-0000-0000-0000-0000000000b1', 'evil', current_date, '10:00');
    raise exception 'insert for another user should fail';
  exception when insufficient_privilege or check_violation then null;
  end;
  begin
    insert into public.hw_activities (user_id, title, start_date, start_time, timezone) values ('00000000-0000-0000-0000-0000000000a1', 'bad tz', current_date, '10:00', 'Mars/Base');
    raise exception 'unknown timezone should fail';
  exception when invalid_parameter_value then null; end;
  raise notice 'PASS write protection';
end $$;

-- ---------- User B sees nothing of A and cannot answer for A ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$
declare _occ uuid;
begin
  assert (select count(*) from public.hw_activities) = 0, 'B cannot see A activities';
  assert (select count(*) from public.hw_occurrences) = 0, 'B cannot see A occurrences';
  reset role;
  select id into _occ from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000001';
  set role authenticated;
  begin
    perform public.hw_respond(_occ, 'started');
    raise exception 'B must not answer for A';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hw_submit_feedback(_occ, 'yes');
    raise exception 'B must not report for A';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS isolation';
end $$;

-- Anonymous callers cannot act either.
select pg_temp.as_user(null);
set role anon;
do $$ begin
  begin
    perform public.hw_respond(gen_random_uuid(), 'started');
    raise exception 'anon must not call hw_respond';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anon blocked';
end $$;
reset role;

-- ---------- A answers ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
do $$
declare _occ uuid; r jsonb;
begin
  select id into _occ from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000001';
  r := public.hw_respond(_occ, 'started');
  assert r->>'status' = 'started', 'started';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and status = 'pending'
           and kind in ('hw_before', 'hw_start', 'hw_start_followup')) = 0, 'start reminders stop once started';
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and status = 'pending' and kind = 'hw_end') = 2, 'end question still waits';
  set role authenticated;
  r := public.hw_submit_feedback(_occ, 'yes', 55, 4, '{"chapter":"Optics"}', 'Lenses');
  assert r->>'status' = 'completed', 'completed only after the user says so';
  assert (select actual_minutes from public.hw_occurrences where id = _occ) = 55, 'actual minutes saved';
  assert (select answers->>'chapter' from public.hw_feedback where occurrence_id = _occ) = 'Optics', 'custom answer saved';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and status = 'pending') = 0, 'all reminders stop after the report';
  raise notice 'PASS answers';
end $$;

-- ---------- edits, snooze, skip, reschedule, pause, delete ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
insert into public.hw_activities (id, user_id, title, category, start_date, start_time, duration_minutes, timezone,
  repeat_type, advance_minutes, repeat_every_minutes, max_reminders, channels)
select '10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Exercise', 'exercise',
       ((now() + interval '3 hours') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '3 hours') at time zone 'Asia/Dhaka')::time,
       30, 'Asia/Dhaka', 'daily', '{10}', 0, 5, '{in_app}';
do $$
declare _occ uuid; v int; r jsonb;
begin
  select id into _occ from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000002' order by planned_start limit 1;
  assert _occ is not null, 'daily activity planned';
  update public.hw_activities set start_time = start_time + interval '30 minutes' where id = '10000000-0000-0000-0000-000000000002';
  select version into v from public.hw_activities where id = '10000000-0000-0000-0000-000000000002';
  assert v = 2, 'edit bumps the version';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'activity_id' = '10000000-0000-0000-0000-000000000002'
           and status = 'pending' and (payload->>'version')::int = 1) = 0, 'old-version reminders cancelled';
  assert (select count(*) from public.notification_jobs where payload->>'activity_id' = '10000000-0000-0000-0000-000000000002'
           and status = 'pending' and (payload->>'version')::int = 2) > 0, 'new-version reminders planned';
  set role authenticated;
  select id into _occ from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000002' and planned_start > now() order by planned_start limit 1;
  r := public.hw_respond(_occ, 'later', 15);
  assert r->>'status' = 'delayed', 'later = delayed';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_snooze' and status = 'pending') = 1, 'snooze reminder queued';
  set role authenticated;
  r := public.hw_reschedule_occurrence(_occ, now() + interval '5 hours');
  assert (select rescheduled from public.hw_occurrences where id = _occ), 'occurrence moved';
  assert (select status from public.hw_occurrences where id = _occ) = 'scheduled', 'moved day is open again';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_snooze' and status = 'pending') = 0, 'snooze cancelled by the move';
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and kind = 'hw_start' and status = 'pending'
           and abs(extract(epoch from scheduled_at - (now() + interval '5 hours'))) < 120) = 1, 'start question at the new time';
  set role authenticated;
  r := public.hw_respond(_occ, 'skip');
  assert r->>'status' = 'skipped', 'skip';
  update public.hw_activities set status = 'paused' where id = '10000000-0000-0000-0000-000000000002';
  reset role;
  assert (select count(*) from public.notification_jobs where payload->>'activity_id' = '10000000-0000-0000-0000-000000000002' and status = 'pending') = 0, 'pause stops every reminder';
  set role authenticated;
  delete from public.hw_activities where id = '10000000-0000-0000-0000-000000000002';
  assert (select count(*) from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000002') = 0, 'delete removes its days';
  raise notice 'PASS edit / snooze / move / skip / pause / delete';
end $$;
reset role;

-- ---------- overdue days become missed, never completed ----------
insert into public.hw_activities (id, user_id, title, start_date, start_time, duration_minutes, timezone, channels)
values ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Old task',
        ((now() - interval '6 hours') at time zone 'Asia/Dhaka')::date,
        date_trunc('minute', (now() - interval '6 hours') at time zone 'Asia/Dhaka')::time, 60, 'Asia/Dhaka', '{in_app}');
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false);  -- cron runs without a user
do $$
declare r jsonb;
begin
  assert (select count(*) from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000003') = 1, 'past day recorded for history';
  r := public.hw_tick();
  assert coalesce(r->>'ok', 'true') = 'true', format('tick ok: %s', r);
  assert (select status from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000003') = 'missed', 'no answer → missed';
  assert (select status from public.hw_occurrences where activity_id = '10000000-0000-0000-0000-000000000001') = 'completed', 'completed stays completed';
  raise notice 'PASS overdue';
end $$;


-- Admin: overview and planner switch are super admin only; the switch pauses planning.
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'hw-admin@example.com') on conflict do nothing;
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000f1', 'super_admin') on conflict do nothing;
do $$
declare _ok boolean := false;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
  begin perform public.hw_admin_overview(); exception when insufficient_privilege then _ok := true; end;
  assert _ok, 'a normal user cannot read the admin overview';
  _ok := false;
  begin perform public.hw_admin_run_planner(); exception when insufficient_privilege then _ok := true; end;
  assert _ok, 'a normal user cannot run the planner';
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
  assert public.hw_admin_overview() ? 'jobs_24h', 'super admin reads the overview';
  update public.platform_settings set value = value || '{"enabled":false}' where key = 'hafizul_waqt';
  assert (public.hw_admin_run_planner()->>'paused')::boolean, 'switched off: the planner pauses';
  update public.platform_settings set value = value || '{"enabled":true}' where key = 'hafizul_waqt';
  assert public.hw_admin_run_planner() ? 'jobs', 'switched on: the planner runs';
  perform pg_temp.as_user(null);
  raise notice 'PASS admin overview and switch';
end $$;

select 'HW ENGINE TESTS PASSED' as result;
