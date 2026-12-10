-- AI interactive voice call + Messenger copy for every reminder (20261216000100).
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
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
  ('00000000-0000-0000-0000-0000000000c1', 'vc-a@example.com', '{"full_name":"Voice A"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'vc-b@example.com', '{"full_name":"Voice B"}')
on conflict do nothing;
-- A switched the inbox off in the general settings and has no push device: the Messenger copy still comes.
update public.notification_preferences set in_app_enabled = false where user_id = '00000000-0000-0000-0000-0000000000c1';
insert into public.hw_preferences (user_id, call_dnd_enabled, daily_voice_call_limit)
values ('00000000-0000-0000-0000-0000000000c1', false, 10)
on conflict (user_id) do update set call_dnd_enabled = false, daily_voice_call_limit = 10;

-- ---------- planning ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
-- Physics in 30 minutes, AI call ON, only push chosen.
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Physics study',
       ((now() + interval '30 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '30 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{10}', '{push}', true;
-- Chemistry in 40 minutes, AI call OFF (default).
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels)
select '20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'Chemistry',
       ((now() + interval '40 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '40 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{10}', '{push}';
reset role;
select pg_temp.as_server();

do $$
declare _occ uuid; _c public.hw_voice_calls;
begin
  select id into _occ from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001';
  assert (select voice_call from public.hw_activities where id = '20000000-0000-0000-0000-000000000002') = false, 'AI call is OFF by default';
  assert (select messenger_enabled from public.hw_activities where id = '20000000-0000-0000-0000-000000000002'), 'Messenger copy ON by default';
  assert (select count(*) from public.notification_jobs where payload->>'occurrence_id' = _occ::text and channel = 'in_app' and kind like 'hw\_%' and kind <> 'hw_call') > 0,
    'reminders planned on the Messenger (in-app) channel even though only push was chosen';
  assert (select bool_and((payload->>'messenger')::boolean) from public.notification_jobs
           where payload->>'occurrence_id' = _occ::text and channel = 'in_app' and kind <> 'hw_call'), 'Messenger jobs flagged';
  select * into _c from public.hw_voice_calls where occurrence_id = _occ;
  assert _c.id is not null and _c.status = 'scheduled', 'call planned';
  assert _c.scheduled_at = (select planned_start from public.hw_occurrences where id = _occ) - interval '5 minutes', 'first call five minutes before the start';
  assert (select count(*) from public.hw_voice_calls where root_call_id = _c.id and status = 'scheduled') = 3, 'second pre-call and two follow-ups are staged';
  assert (select scheduled_at from public.hw_voice_calls where root_call_id = _c.id and call_stage = 1) = _c.planned_start - interval '2 minutes', 'second call two minutes before';
  assert (select scheduled_at from public.hw_voice_calls where root_call_id = _c.id and call_stage = 2) = _c.planned_start + interval '5 minutes', 'first missed-attendance follow-up after five minutes';
  assert (select scheduled_at from public.hw_voice_calls where root_call_id = _c.id and call_stage = 3) = _c.planned_start + interval '20 minutes', 'second follow-up fifteen minutes after the first';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _c.id::text and status = 'pending') = 1, 'one dispatcher job';
  assert (select scheduled_at from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _c.id::text) = _c.scheduled_at, 'job at the call time';
  assert not exists (select 1 from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000002'), 'no call when switched off';
  perform public.hw_plan(null, null, 36);
  perform public.hw_plan(null, null, 36);
  assert (select count(*) from public.hw_voice_calls where occurrence_id = _occ) = 1, 're-planning adds no second call';
  assert (select status from public.hw_voice_calls where id = _c.id) = 'scheduled', 're-planning preserves the root call';
  assert (select count(*) from public.hw_voice_calls where root_call_id = _c.id and status = 'scheduled') = 3, 're-planning preserves the three intentional child stages';
  assert (select count(*) from public.notification_jobs j where j.kind = 'hw_call' and j.status = 'pending'
           and j.payload->>'call_id' in (select c.id::text from public.hw_voice_calls c where c.id = _c.id or c.root_call_id = _c.id)) = 4,
    're-planning preserves one pending job per stage';
  raise notice 'PASS planning: Messenger copy for every reminder, AI call only where switched on';
end $$;

do $$
declare _at timestamptz; _local timestamp; _sleep time; _wake time;
begin
  select scheduled_at into _at from public.hw_voice_calls where occurrence_id =
    (select id from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001') and root_call_id is null and status = 'scheduled';
  _local := _at at time zone 'Asia/Dhaka';
  _sleep := (_local - interval '1 minute')::time;
  _wake := (_local + interval '26 minutes')::time;
   update public.hw_preferences set timezone = 'Asia/Dhaka', call_dnd_enabled = true, sleep_time = _sleep, wake_time = _wake
   where user_id = '00000000-0000-0000-0000-0000000000c1';
  assert (select status from public.hw_voice_calls where occurrence_id =
    (select id from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001') and root_call_id is null order by created_at desc limit 1) = 'cancelled',
    'changing quiet hours immediately cancels the root call scheduled inside sleep time';
  assert not exists (select 1 from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and status in ('scheduled', 'ringing')),
    'all stages inside quiet hours are cancelled';
  update public.hw_preferences set call_dnd_enabled = false, sleep_time = time '23:00', wake_time = time '06:00'
   where user_id = '00000000-0000-0000-0000-0000000000c1';
  perform public.hw_plan('00000000-0000-0000-0000-0000000000c1', null, 36);
end $$;

do $$
declare _occ uuid; _at timestamptz; _local timestamp; _sleep time; _wake time;
begin
  select id into _occ from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001';
  select scheduled_at into _at from public.hw_voice_calls where occurrence_id = _occ and root_call_id is null and status = 'scheduled';
  _local := _at at time zone 'UTC';
  _sleep := (_local - interval '1 minute')::time;
  _wake := (_local + interval '26 minutes')::time;
  update public.hw_preferences set call_dnd_enabled = true, sleep_time = _sleep, wake_time = _wake
   where user_id = '00000000-0000-0000-0000-0000000000c1';
  update public.hw_preferences set timezone = 'UTC'
   where user_id = '00000000-0000-0000-0000-0000000000c1';
  assert not exists (select 1 from public.hw_voice_calls where occurrence_id = _occ and root_call_id is null and status in ('scheduled', 'ringing')),
    'changing only the timezone immediately applies quiet hours';
  update public.hw_preferences set timezone = 'Asia/Dhaka', call_dnd_enabled = false, sleep_time = time '23:00', wake_time = time '06:00'
   where user_id = '00000000-0000-0000-0000-0000000000c1';
  perform public.hw_plan('00000000-0000-0000-0000-0000000000c1', null, 36);
end $$;

-- ---------- quiet time and daily ring cap ----------
update public.hw_preferences set timezone = 'Asia/Dhaka', call_dnd_enabled = true, sleep_time = time '23:00', wake_time = time '06:00', daily_voice_call_limit = 10
 where user_id = '00000000-0000-0000-0000-0000000000c1';
do $$ begin
  assert not public.hw_voice_policy_allows('00000000-0000-0000-0000-0000000000c1', '2026-06-15 23:30:00'::timestamp at time zone 'Asia/Dhaka'), 'DND blocks calls during sleep';
  assert public.hw_voice_policy_allows('00000000-0000-0000-0000-0000000000c1', '2026-06-15 12:00:00'::timestamp at time zone 'Asia/Dhaka'), 'DND permits daytime calls';
end $$;
update public.hw_preferences set call_dnd_enabled = false, daily_voice_call_limit = 1
 where user_id = '00000000-0000-0000-0000-0000000000c1';
insert into public.hw_voice_calls (user_id, call_kind, title, planned_start, scheduled_at, timezone, language, status, ring_started_at, ended_at)
values ('00000000-0000-0000-0000-0000000000c1', 'task', 'Daily cap test', now(), now(), 'Asia/Dhaka', 'bn', 'completed', now(), now());
do $$ begin
  assert not public.hw_voice_policy_allows('00000000-0000-0000-0000-0000000000c1',
    ((date_trunc('day', now() at time zone 'Asia/Dhaka') + interval '12 hours') at time zone 'Asia/Dhaka')), 'daily cap blocks a second call';
end $$;
update public.hw_preferences set daily_voice_call_limit = 10 where user_id = '00000000-0000-0000-0000-0000000000c1';

-- Moving the start re-plans the call; switching the AI call on for Chemistry adds one.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
update public.hw_activities set start_time = start_time + interval '10 minutes' where id = '20000000-0000-0000-0000-000000000001';
update public.hw_activities set voice_call = true where id = '20000000-0000-0000-0000-000000000002';
reset role;
do $$
declare _occ uuid;
begin
  select id into _occ from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001';
  assert (select count(*) from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and root_call_id is null and status = 'scheduled') = 1, 'one live root call after the move';
  assert (select count(*) from public.hw_voice_calls where root_call_id = (select id from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and root_call_id is null and status = 'scheduled')) = 3, 'three child stages follow the moved root';
  assert (select scheduled_at from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and root_call_id is null and status = 'scheduled')
         = (select planned_start from public.hw_occurrences where id = _occ) - interval '5 minutes', 'call follows the new time';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'activity_id' = '20000000-0000-0000-0000-000000000001' and status = 'pending') = 4,
    'old call jobs cancelled, one new job per stage pending';
  assert (select count(*) from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000002' and root_call_id is null and status = 'scheduled') = 1, 'switching on plans the root call';
  raise notice 'PASS edits re-plan the call';
end $$;

-- Switching off / answering before the call stops it.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
update public.hw_activities set voice_call = false where id = '20000000-0000-0000-0000-000000000002';
reset role;
do $$ begin
  assert not exists (select 1 from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000002' and status = 'scheduled'), 'switch off cancels';
  assert not exists (select 1 from public.notification_jobs where kind = 'hw_call' and payload->>'activity_id' = '20000000-0000-0000-0000-000000000002' and status = 'pending'), 'its job too';
  raise notice 'PASS switching off cancels the call';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.hw_respond((select id from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000001'), 'started', null, null);
select pg_temp.as_user(null);
do $$ begin
  assert not exists (select 1 from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and status = 'scheduled'), 'started early: no call';
  assert not exists (select 1 from public.hw_voice_calls c join public.hw_voice_calls r on r.id = c.root_call_id
    where r.activity_id = '20000000-0000-0000-0000-000000000001' and c.status in ('scheduled', 'ringing')), 'attendance cancels every staged call';
  raise notice 'PASS answering before the call cancels it';
end $$;

-- ---------- skip and reschedule outcomes cancel the old follow-up chain ----------
select pg_temp.as_server();
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c1', 'Skip outcome',
       ((now() + interval '45 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '45 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{10}', '{in_app}', true;
do $$
declare _c public.hw_voice_calls; _occ uuid;
begin
  select id into _occ from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000004';
  select * into _c from public.hw_voice_calls where occurrence_id = _occ and status = 'scheduled';
  update public.hw_voice_calls set status = 'answered', ring_started_at = now(), answered_at = now(), answered_device = 'sql-test' where id = _c.id;
  perform public.hw_voice_finish(_c.id, _c.user_id, '{"skipped":true,"reschedule_minutes":30}', 'skip', '[]', 'test');
  assert (select status from public.hw_occurrences where id = _occ) = 'skipped', 'explicit skip wins over a conflicting reschedule';
  assert not exists (select 1 from public.hw_voice_calls where (id = _c.id or root_call_id = _c.id) and status in ('scheduled', 'ringing')), 'skip cancels all staged calls';
end $$;

insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '20000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c1', 'Reschedule outcome',
       ((now() + interval '45 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '45 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{10}', '{in_app}', true;
do $$
declare _c public.hw_voice_calls; _occ uuid;
begin
  select id into _occ from public.hw_occurrences where activity_id = '20000000-0000-0000-0000-000000000005';
  select * into _c from public.hw_voice_calls where occurrence_id = _occ and status = 'scheduled';
  update public.hw_voice_calls set status = 'answered', ring_started_at = now(), answered_at = now(), answered_device = 'sql-test' where id = _c.id;
  perform public.hw_voice_finish(_c.id, _c.user_id, '{"reschedule_minutes":10}', 'reschedule', '[]', 'test');
  assert (select rescheduled and planned_start between now() + interval '9 minutes' and now() + interval '11 minutes' from public.hw_occurrences where id = _occ), 'reschedule outcome moves this occurrence';
  assert not exists (select 1 from public.hw_voice_calls where root_call_id = _c.id and status in ('scheduled', 'ringing')), 'reschedule cancels the previous follow-up chain';
end $$;

insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call)
select '20000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c1', 'Delete cleanup',
       ((now() + interval '45 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '45 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{10}', '{in_app}', true;
do $$
declare _ids uuid[];
begin
  select array_agg(id) into _ids from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000006';
  assert cardinality(_ids) = 4, 'delete fixture created a root and three child stages';
  delete from public.hw_activities where id = '20000000-0000-0000-0000-000000000006';
  assert not exists (select 1 from public.hw_voice_calls where id = any(_ids) and status in ('scheduled', 'ringing')),
    'deleting a task cancels root and child calls';
  assert not exists (select 1 from public.notification_jobs where payload->>'call_id' = any(_ids::text[]) and status in ('pending', 'retry')),
    'deleting a task cancels each call job';
end $$;

-- ---------- privacy ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
do $$ begin
  assert (select count(*) from public.hw_voice_calls) = 0, 'B sees none of A''s calls';
  begin
    insert into public.hw_voice_calls (user_id, planned_start, scheduled_at) values ('00000000-0000-0000-0000-0000000000c2', now(), now());
    raise exception 'direct insert should fail';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hw_voice_ring((select gen_random_uuid()), 'evil');
    raise exception 'users cannot ring';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hw_voice_finish(gen_random_uuid(), '00000000-0000-0000-0000-0000000000c2', '{}', 'x', '[]', 'x');
    raise exception 'users cannot finish calls';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.hw_call_link_codes;
    raise exception 'link codes are server only';
  exception when insufficient_privilege then null; end;
  begin
    perform secret_hash from public.hw_call_devices;
    raise exception 'device secret hash is hidden';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS users can only read their own calls; every change goes through the server';
end $$;
reset role;

-- ---------- ringing: answer, finish ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
-- Starts in ~6 minutes: the call time (start - 5 min) is now or within a minute.
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call, duration_minutes)
select '20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'Quran reading',
       ((now() + interval '6 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '6 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{}', '{in_app}', true, 30;
reset role;
select pg_temp.as_server();
do $$
declare _c public.hw_voice_calls; r jsonb; _occ uuid; _cid uuid;
begin
  select * into _c from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000003' and status = 'scheduled';
  assert _c.id is not null, 'near call planned';
  _occ := _c.occurrence_id;
  r := public.hw_voice_ring(_c.id, 'dispatcher');
  assert (r->>'ring')::boolean, 'rings: ' || r::text;
  assert r->'call'->>'caller_id' = '09000000000' and r->'call'->>'caller_name' = 'HAFIZUL WAQT', 'official identity';
  r := public.hw_voice_ring(_c.id, 'android');
  assert (r->>'ring')::boolean and (r->>'already')::boolean, 'phone and server together: same ringing call';
  assert (select ring_attempts from public.hw_voice_calls where id = _c.id) = 1, 'rung once';
  select id into _cid from public.chat_conversations where kind = 'system' and system_user_id = _c.user_id;
  assert (select count(*) from public.chat_messages where conversation_id = _cid and notify_key = 'aicall:' || _c.id || ':ring') = 1, 'one ring notice in the official chat';
  assert (select sender_kind from public.chat_messages where notify_key = 'aicall:' || _c.id || ':ring') = 'system', 'sent by the system account';

  r := public.hw_voice_answer(_c.id, '00000000-0000-0000-0000-0000000000c2', 'x');
  assert not (r->>'ok')::boolean, 'another user cannot answer';
  r := public.hw_voice_answer(_c.id, _c.user_id, 'android:1');
  assert (r->>'ok')::boolean and r->'task'->>'title' = 'Quran reading' and (r->'task'->>'duration_minutes')::int = 30, 'answered with task context';
  r := public.hw_voice_answer(_c.id, _c.user_id, 'android:1');
  assert (r->>'ok')::boolean, 'same phone may retry';
  r := public.hw_voice_answer(_c.id, _c.user_id, 'web');
  assert not (r->>'ok')::boolean and r->>'reason' = 'answered on another device', 'second device refused';

  r := public.hw_voice_finish(_c.id, _c.user_id, '{"ready":true,"started":true,"planned_minutes":30}', 'User is ready and started reading for 30 minutes.',
                              '[{"role":"ai","text":"Are you ready?"},{"role":"user","text":"Yes"}]', 'ai ended');
  assert (r->>'ok')::boolean, 'finished';
  select * into _c from public.hw_voice_calls where id = _c.id;
  assert _c.status = 'completed' and _c.summary like 'User is ready%' and jsonb_array_length(_c.transcript) = 2, 'outcome stored';
  assert (select start_response from public.hw_occurrences where id = _occ) = 'started', 'spoken answer updates the routine';
  assert (select count(*) from public.chat_messages where notify_key = 'aicall:' || _c.id || ':completed') = 1, 'summary in the official chat';
  r := public.hw_voice_finish(_c.id, _c.user_id, '{}', 'again', '[]', 'x');
  assert (r->>'unchanged')::boolean, 'finishing twice changes nothing';
  assert (select count(*) from public.chat_messages where notify_key like 'aicall:' || _c.id || ':%') = 2, 'no duplicate notices';
  raise notice 'PASS ring once, answer on one device, outcome saved and applied';
end $$;

-- ---------- declined, missed, expired, too early ----------
do $$
declare _id uuid; r jsonb; _u uuid := '00000000-0000-0000-0000-0000000000c1';
begin
  insert into public.hw_voice_calls (user_id, title, planned_start, scheduled_at, status, ring_started_at)
  values (_u, 'Decline me', now() + interval '1 minute', now(), 'ringing', now()) returning id into _id;
  r := public.hw_voice_decline(_id, _u);
  assert (r->>'ok')::boolean and (select status from public.hw_voice_calls where id = _id) = 'declined', 'declined';
  assert (select count(*) from public.chat_messages where notify_key = 'aicall:' || _id || ':declined') = 1, 'decline notice';
  r := public.hw_voice_answer(_id, _u, 'web');
  assert not (r->>'ok')::boolean, 'cannot answer a declined call';

  insert into public.hw_voice_calls (user_id, title, planned_start, scheduled_at, status, ring_started_at)
  values (_u, 'Miss me', now(), now() - interval '2 minutes', 'ringing', now() - interval '2 minutes') returning id into _id;
  perform public.hw_voice_expire();
  assert (select status from public.hw_voice_calls where id = _id) = 'missed', 'unanswered for 60 s: missed';
  assert (select count(*) from public.chat_messages where notify_key = 'aicall:' || _id || ':missed') = 1, 'missed-call notice';
  perform public.hw_voice_expire();
  assert (select count(*) from public.chat_messages where notify_key = 'aicall:' || _id || ':missed') = 1, 'missed notice once';

  insert into public.hw_voice_calls (user_id, title, planned_start, scheduled_at)
  values (_u, 'Never rung', now() - interval '4 minutes', now() - interval '5 minutes') returning id into _id;
  perform public.chat_system_flush(10);
  assert (select status from public.hw_voice_calls where id = _id) = 'expired', 'the every-minute sweep expires calls never rung';
  r := public.hw_voice_ring(_id, 'late phone');
  assert not (r->>'ring')::boolean, 'expired calls never ring';

  r := public.hw_voice_ring((select id from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' order by created_at desc limit 1), 'x');
  assert not (r->>'ring')::boolean, 'cancelled call does not ring';
  raise notice 'PASS declined, missed, expired and cancelled calls handled once';
end $$;

-- ---------- devices ----------
select pg_temp.as_user(null);
insert into public.hw_call_devices (id, user_id, secret_hash, model) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'hash', 'Pixel');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
do $$ begin
  assert not public.hw_call_device_revoke('30000000-0000-0000-0000-000000000001'), 'B cannot remove A''s phone';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
do $$ begin
  assert (select count(*) from public.hw_call_devices) = 1, 'A sees her phone';
  assert public.hw_call_device_revoke('30000000-0000-0000-0000-000000000001'), 'A removes her phone';
  raise notice 'PASS linked phones: own only';
end $$;
reset role;

select 'voice call tests PASSED' as result;
