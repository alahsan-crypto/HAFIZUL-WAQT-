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
  assert _c.scheduled_at = (select planned_start from public.hw_occurrences where id = _occ) - interval '1 minute', 'one minute before the start';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _c.id::text and status = 'pending') = 1, 'one dispatcher job';
  assert (select scheduled_at from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _c.id::text) = _c.scheduled_at, 'job at the call time';
  assert not exists (select 1 from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000002'), 'no call when switched off';
  perform public.hw_plan(null, null, 36);
  perform public.hw_plan(null, null, 36);
  assert (select count(*) from public.hw_voice_calls where occurrence_id = _occ) = 1, 're-planning adds no second call';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'occurrence_id' = _occ::text) = 1, 're-planning adds no second job';
  raise notice 'PASS planning: Messenger copy for every reminder, AI call only where switched on';
end $$;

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
  assert (select count(*) from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and status = 'scheduled') = 1, 'one live call after the move';
  assert (select scheduled_at from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000001' and status = 'scheduled')
         = (select planned_start from public.hw_occurrences where id = _occ) - interval '1 minute', 'call follows the new time';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'activity_id' = '20000000-0000-0000-0000-000000000001' and status = 'pending') = 1,
    'old call job cancelled, new one pending';
  assert (select count(*) from public.hw_voice_calls where activity_id = '20000000-0000-0000-0000-000000000002' and status = 'scheduled') = 1, 'switching on plans the call';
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
  raise notice 'PASS answering before the call cancels it';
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
-- Starts in ~2 minutes: the call time (start - 1 min) is now or within a minute.
insert into public.hw_activities (id, user_id, title, start_date, start_time, timezone, advance_minutes, channels, voice_call, duration_minutes)
select '20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'Quran reading',
       ((now() + interval '2 minutes') at time zone 'Asia/Dhaka')::date,
       date_trunc('minute', (now() + interval '2 minutes') at time zone 'Asia/Dhaka')::time, 'Asia/Dhaka', '{}', '{in_app}', true, 30;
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
