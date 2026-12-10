-- Support assistant on a voice call + push subscription hand-over (20261218000100).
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
  ('00000000-0000-0000-0000-0000000000e1', 'as-a@example.com', '{"full_name":"Assist A"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'as-b@example.com', '{"full_name":"Assist B"}')
on conflict do nothing;

-- ---------- 1. push: the same browser endpoint moves to the account signed in now ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
set role authenticated;
select public.push_subscription_save('https://fcm.googleapis.com/fcm/send/shared-device', 'p1', 'a1', 'ua', 'Chrome · Android');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
set role authenticated;
do $$ begin
  -- the old way fails exactly like the reported error
  begin
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
    values ('00000000-0000-0000-0000-0000000000e2', 'https://fcm.googleapis.com/fcm/send/shared-device', 'p2', 'a2')
    on conflict (endpoint) do update set p256dh = excluded.p256dh;
    raise exception 'upsert over another user''s endpoint should be refused';
  exception when insufficient_privilege then null;
  end;
end $$;
select public.push_subscription_save('https://fcm.googleapis.com/fcm/send/shared-device', 'p2', 'a2', 'ua', 'Chrome · Android');
reset role;
do $$ begin
  assert (select count(*) from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/shared-device') = 1, 'one row per endpoint';
  assert (select user_id from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/shared-device') = '00000000-0000-0000-0000-0000000000e2', 'endpoint moved to B';
  assert (select p256dh from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/shared-device') = 'p2', 'keys updated';
  raise notice 'PASS push endpoint hand-over';
end $$;
select pg_temp.as_user(null);
set role anon;
do $$ begin
  begin perform public.push_subscription_save('https://x.example/1', 'p', 'a'); raise exception 'anon must not save';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ---------- 2. users cannot call the server functions ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
set role authenticated;
do $$ begin
  begin perform public.hw_voice_assistant_start('00000000-0000-0000-0000-0000000000e1', 'web'); raise exception 'start must be server only';
  exception when insufficient_privilege then null; end;
  begin perform public.hw_assistant_tool(gen_random_uuid(), '00000000-0000-0000-0000-0000000000e1', 'list_reminders', '{}'); raise exception 'tool must be server only';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS server-only functions';
end $$;
reset role;
select pg_temp.as_server();

-- ---------- 3. a help call and its actions ----------
do $$
declare r jsonb; _call uuid; _other uuid; _rid uuid; _cb uuid;
begin
  r := public.hw_voice_assistant_start('00000000-0000-0000-0000-0000000000e1', 'web');
  assert (r->>'ok')::boolean and r->'call'->>'status' = 'answered' and r->'task'->>'kind' = 'assistant' and r->'task'->>'origin' = 'direct', 'call started';
  _call := (r->'call'->>'id')::uuid;
  _other := ((public.hw_voice_assistant_start('00000000-0000-0000-0000-0000000000e2', 'web'))->'call'->>'id')::uuid;

  -- attendance
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'mark_prayer', '{"prayer":"fajr","status":"jamaat"}');
  assert (r->>'done')::boolean, 'fajr marked: ' || r::text;
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'mark_prayer', '{"prayer":"fajr","status":"late"}');
  assert (r->>'changed')::boolean and r->>'previous' = 'jamaat', 'fajr corrected';
  assert (select status from public.prayer_tracking where user_id = '00000000-0000-0000-0000-0000000000e1' and prayer = 'fajr'
           and prayer_date = (now() at time zone 'Asia/Dhaka')::date) = 'late', 'tracker row updated';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'mark_prayer', '{"prayer":"isha","status":"on_time","date":"2099-01-01"}');
  assert not (r->>'ok')::boolean, 'future date refused';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'attendance_report', '{"days":7}');
  assert (r->>'prayed')::int = 1 and (r->>'expected')::int = 35, 'report: ' || r::text;

  -- reminders
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'create_reminder', '{"title":"কুরআন পড়া","minutes_from_now":5}');
  assert (r->>'done')::boolean, 'reminder created: ' || r::text;
  _rid := (r->'reminder'->>'id')::uuid;
  assert exists (select 1 from public.hw_activities where id = _rid and user_id = '00000000-0000-0000-0000-0000000000e1' and repeat_type = 'none' and advance_minutes = '{}'),
    'one-time reminder for A, no early reminders for short notice';
  assert exists (select 1 from public.hw_occurrences where activity_id = _rid), 'planned at once';
  assert exists (select 1 from public.notification_jobs where payload->>'activity_id' = _rid::text and kind = 'hw_start'), 'start reminder queued';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'update_reminder', jsonb_build_object('id', _rid, 'title', 'কুরআন তিলাওয়াত', 'voice_call', true));
  assert (r->>'done')::boolean and (select voice_call from public.hw_activities where id = _rid), 'updated';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'set_reminder_status', jsonb_build_object('id', _rid, 'status', 'paused'));
  assert (select status from public.hw_activities where id = _rid) = 'paused', 'paused';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'list_reminders', '{}');
  assert jsonb_array_length(r->'reminders') = 1, 'list';
  -- another user's call cannot touch A's reminder; A's call cannot be used by B
  r := public.hw_assistant_tool(_other, '00000000-0000-0000-0000-0000000000e2', 'set_reminder_status', jsonb_build_object('id', _rid, 'status', 'active'));
  assert not (r->>'ok')::boolean and (select status from public.hw_activities where id = _rid) = 'paused', 'B cannot change A''s reminder';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e2', 'list_reminders', '{}');
  assert r->>'error' = 'call not found', 'B cannot use A''s call';
  -- delete needs a confirmation step with a pause
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'delete_reminder', jsonb_build_object('id', _rid, 'confirmed', true));
  assert (r->>'needs_confirmation')::boolean and exists (select 1 from public.hw_activities where id = _rid), 'first call never deletes';
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'delete_reminder', jsonb_build_object('id', _rid, 'confirmed', true));
  assert exists (select 1 from public.hw_activities where id = _rid), 'no delete without a pause for the user''s answer';
  update public.hw_voice_calls set assistant_state = jsonb_build_object('pending_delete', _rid, 'pending_at', now() - interval '10 seconds') where id = _call;
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'delete_reminder', jsonb_build_object('id', _rid, 'confirmed', true));
  assert (r->>'done')::boolean and not exists (select 1 from public.hw_activities where id = _rid), 'deleted after confirmation';

  -- call back in one minute: a real call row + one dispatcher job
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'schedule_callback', '{"minutes":1,"reason":"পড়া শুরু হলো কিনা"}');
  assert (r->>'done')::boolean, 'callback planned';
  _cb := (r->>'call_id')::uuid;
  assert (select status from public.hw_voice_calls where id = _cb) = 'scheduled', 'scheduled';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _cb::text and status = 'pending'
           and (payload->>'quick')::boolean) = 1, 'one job';
  update public.hw_voice_calls set scheduled_at = now() where id = _cb;
  r := public.hw_voice_ring(_cb, 'dispatcher');
  assert (r->>'ring')::boolean, 'rings: ' || r::text;
  assert (public.hw_voice_ring(_cb, 'android')->>'already')::boolean, 'second ring = same call';
  r := public.hw_voice_answer(_cb, '00000000-0000-0000-0000-0000000000e2', 'web');
  assert not (r->>'ok')::boolean, 'other user cannot answer';
  r := public.hw_voice_answer(_cb, '00000000-0000-0000-0000-0000000000e1', 'web');
  assert (r->>'ok')::boolean and r->'task'->>'origin' = 'callback' and r->'task'->>'purpose' = 'পড়া শুরু হলো কিনা', 'answered: ' || r::text;
  assert exists (select 1 from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
                  where c.kind = 'system' and c.system_user_id = '00000000-0000-0000-0000-0000000000e1' and m.notify_key = 'aicall:' || _cb || ':ring'),
    'ring notice in the official chat';

  -- admin request goes to the support inbox
  r := public.hw_assistant_tool(_cb, '00000000-0000-0000-0000-0000000000e1', 'send_admin_request', '{"message":"আমার নামাজের সময় ভুল দেখাচ্ছে"}');
  assert (r->>'done')::boolean, 'request sent';
  assert exists (select 1 from public.chat_conversations where kind = 'system' and system_user_id = '00000000-0000-0000-0000-0000000000e1' and support_status = 'open'),
    'support conversation open';
  -- every action logged
  assert (select count(*) from public.hw_assistant_actions where user_id = '00000000-0000-0000-0000-0000000000e1') >= 12, 'actions logged';
  -- a finished call takes no more actions
  perform public.hw_voice_finish(_call, '00000000-0000-0000-0000-0000000000e1', '{}', null, '[]', 'user ended');
  r := public.hw_assistant_tool(_call, '00000000-0000-0000-0000-0000000000e1', 'list_reminders', '{}');
  assert r->>'error' = 'this call is not active', 'ended call refuses actions';
  -- task / prayer calls still go through their own checks
  assert (public.hw_voice_ring(gen_random_uuid(), 'x')->>'reason') = 'not found', 'unknown call';
  raise notice 'PASS assistant actions';
end $$;

-- users see their own action log only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
set role authenticated;
do $$ begin
  assert (select count(*) from public.hw_assistant_actions where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'B cannot read A''s log';
  raise notice 'PASS action log RLS';
end $$;
reset role;
\echo 'ASSISTANT TESTS PASSED'
