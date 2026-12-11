-- Central Intelligence Engine: admin-only read models, delivery policy + gate, routine guard,
-- recovery/dead letters, AI proposals that only an admin can approve, traces and grants.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;
create or replace function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', 'service_role', false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('c0000000-0000-0000-0000-00000000000a', 'ce-user@example.com', '{"full_name":"CE User"}'),
  ('c0000000-0000-0000-0000-0000000000ad', 'ce-admin@example.com', '{"full_name":"CE Admin"}')
on conflict do nothing;
insert into public.user_roles (user_id, role) values ('c0000000-0000-0000-0000-0000000000ad', 'super_admin') on conflict do nothing;

-- ---------------------------------------------------------------- admin-only
do $$
begin
  perform pg_temp.as_user('c0000000-0000-0000-0000-00000000000a');
  begin perform public.ce_network_snapshot(15); assert false, 'user must not read the network'; exception when insufficient_privilege then null; end;
  begin perform public.ce_facts(); assert false, 'user must not read facts'; exception when insufficient_privilege then null; end;
  begin perform public.ce_policy_save('{}'); assert false, 'user must not change policy'; exception when insufficient_privilege then null; end;
  begin perform public.ce_self_test(); assert false, 'user must not run self test'; exception when insufficient_privilege then null; end;
  begin perform public.ce_action_propose('admin', 'run_health_check', '{}', 'x'); assert false, 'user must not propose'; exception when insufficient_privilege then null; end;
  perform pg_temp.as_service();
  assert public.ce_facts() ? 'today', 'service role (Edge Functions) reads facts';
  raise notice 'PASS central engine read models are admin/service only';
end $$;

-- ---------------------------------------------------------------- policy save + validation
do $$
declare _p jsonb;
begin
  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  _p := public.ce_policy_save('{"limits":{"push":{"day":2}},"gmail":{"global_daily":120},"routine":{"max_active_per_user":2,"min_repeat_minutes":10},"retry":{"interval_seconds":30,"backoff":3}}');
  assert (_p->'limits'->'push'->>'day')::int = 2, 'push day limit saved';
  assert (_p->'limits'->'email'->>'day')::int = 20, 'untouched values keep defaults';
  assert (_p->'gmail'->>'global_daily')::int = 120, 'gmail limit stored in email_limits';
  assert (select (value->>'daily_limit')::int from public.platform_settings where key = 'email_limits') = 120, 'one source of truth for gmail';
  begin perform public.ce_policy_save('{"quiet_hours":{"start":"25:00"}}'); assert false, 'bad time rejected'; exception when others then null; end;
  begin perform public.ce_policy_save('{"limits":{"push":{"day":-1}}}'); assert false, 'negative limit rejected'; exception when others then null; end;
  assert exists (select 1 from public.admin_audit_logs where action = 'delivery_policy.save'), 'policy change audited';
  perform pg_temp.as_service();
  assert public.ce_retry_delay_seconds(1) = 30 and public.ce_retry_delay_seconds(3) = 270, 'retry interval and backoff applied';
  raise notice 'PASS delivery policy saved, validated and audited';
end $$;

-- ---------------------------------------------------------------- routine guard
do $$
begin
  perform pg_temp.as_user(null);
  insert into public.hw_activities (user_id, title, start_date, start_time, repeat_every_minutes) values
    ('c0000000-0000-0000-0000-00000000000a', 'One', current_date + 1, '10:00', 5),
    ('c0000000-0000-0000-0000-00000000000a', 'Two', current_date + 1, '11:00', 0);
  assert (select repeat_every_minutes from public.hw_activities where title = 'One' and user_id = 'c0000000-0000-0000-0000-00000000000a') = 10,
    'repeat gap raised to the admin minimum';
  begin
    insert into public.hw_activities (user_id, title, start_date, start_time) values ('c0000000-0000-0000-0000-00000000000a', 'Three', current_date + 1, '12:00');
    assert false, 'third active item must be refused';
  exception when raise_exception then null; end;
  raise notice 'PASS routine items follow the admin policy';
end $$;

-- ---------------------------------------------------------------- delivery gate
insert into public.notification_jobs (user_id, kind, template_key, channel, status, scheduled_at, sent_at, idempotency_key, payload)
select 'c0000000-0000-0000-0000-00000000000a', 'brain_step', 'x', 'push', 'sent', now() - interval '1 hour', now() - interval '1 hour', 'ce-sent-' || g, '{}'::jsonb
  from generate_series(1, 1) g;
insert into public.notification_jobs (id, user_id, kind, template_key, channel, status, scheduled_at, idempotency_key, payload, attempts, locked_at) values
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'brain_step', 'x', 'push', 'processing', now() - interval '1 minute', 'ce-g1', '{}', 1, now()),
  ('c1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'brain_step', 'x', 'push', 'processing', now(), 'ce-g2', '{}', 1, now()),
  ('c1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a', 'chat_message', 'x', 'push', 'processing', now(), 'ce-g3', '{}', 1, now()),
  ('c1000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000a', 'brain_step', 'x', 'in_app', 'processing', now(), 'ce-g4', '{}', 9, now());
do $$
declare _held jsonb;
begin
  perform pg_temp.as_service();
  select coalesce(jsonb_object_agg(id, verdict), '{}') into _held from public.ce_policy_gate(array[
    'c1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000004']::uuid[]);
  assert not (_held ? 'c1000000-0000-0000-0000-000000000001'), 'first job within the daily limit (1 sent + 1 = 2) goes';
  assert _held->>'c1000000-0000-0000-0000-000000000002' = 'skip', format('second job over the daily push limit is skipped (%s)', _held);
  assert not (_held ? 'c1000000-0000-0000-0000-000000000003'), 'chat messages are exempt';
  assert _held->>'c1000000-0000-0000-0000-000000000004' = 'fail', 'attempts over the policy fail';
  assert (select status::text from public.notification_jobs where id = 'c1000000-0000-0000-0000-000000000002') = 'skipped', 'held job updated';
  assert (select last_error from public.notification_jobs where id = 'c1000000-0000-0000-0000-000000000002') like 'policy: daily push limit%', 'reason recorded';
  raise notice 'PASS delivery gate enforces limits and attempts';
end $$;

-- quiet hours: everything but urgent is deferred to the end of the window
do $$
declare _held jsonb; _local time := ((now() at time zone 'Asia/Dhaka') - interval '1 hour')::time;
begin
  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  perform public.ce_policy_save(jsonb_build_object('limits', jsonb_build_object('push', jsonb_build_object('day', 0)),
    'quiet_hours', jsonb_build_object('enabled', true, 'mode', 'defer', 'start', to_char(_local, 'HH24:MI'), 'end', to_char(_local + interval '2 hours', 'HH24:MI'))));
  perform pg_temp.as_service();
  assert (public.ce_quiet_state()->>'active')::boolean, 'quiet window active now';
  insert into public.notification_jobs (id, user_id, kind, template_key, channel, status, scheduled_at, idempotency_key, payload, attempts, locked_at) values
    ('c1000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-00000000000a', 'hw_before', 'x', 'push', 'processing', now(), 'ce-q1', '{}', 1, now()),
    ('c1000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-00000000000a', 'brain_step', 'x', 'push', 'processing', now(), 'ce-q2', '{"stage":"adhan"}', 1, now());
  select coalesce(jsonb_object_agg(id, verdict), '{}') into _held from public.ce_policy_gate(array['c1000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-000000000006']::uuid[]);
  assert _held->>'c1000000-0000-0000-0000-000000000005' = 'defer', 'routine reminder deferred in quiet hours';
  assert not (_held ? 'c1000000-0000-0000-0000-000000000006'), 'adhan stage passes quiet hours';
  assert (select next_attempt_at > now() and status::text = 'retry' from public.notification_jobs where id = 'c1000000-0000-0000-0000-000000000005'), 'deferred to window end';
  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  perform public.ce_policy_save('{"quiet_hours":{"enabled":false}}');
  raise notice 'PASS quiet hours defer normal reminders, urgent ones pass';
end $$;

-- ---------------------------------------------------------------- recovery, dead letters, incidents
insert into public.notification_jobs (id, user_id, kind, template_key, channel, status, scheduled_at, idempotency_key, payload, locked_at, last_error) values
  ('c2000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'test', 'x', 'push', 'processing', now() - interval '20 minutes', 'ce-stale', '{}', now() - interval '20 minutes', null),
  ('c2000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a', 'test', 'x', 'push', 'processing', now() - interval '20 minutes', 'ce-stale-spent', '{}', now() - interval '20 minutes', null),
  ('c2000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'test', 'x', 'email', 'failed', now() - interval '20 minutes', 'ce-dead', '{}', null, 'Gmail said no for someone@example.com token abcdefghijklmnopqrstuvwxyz0123456789ABCD');
insert into public.notification_jobs (user_id, kind, template_key, channel, status, scheduled_at, sent_at, idempotency_key, payload)
select 'c0000000-0000-0000-0000-00000000000a', 'hw_before', 'dup', 'push', 'sent', date_trunc('minute', now()) - interval '10 minutes', now() - interval '9 minutes', 'ce-dup-' || g, '{}'::jsonb from generate_series(1, 2) g;
update public.notification_jobs set attempts = 4, max_attempts = 4 where id = 'c2000000-0000-0000-0000-000000000003';
do $$
declare _r jsonb; _w jsonb;
begin
  perform pg_temp.as_service();
  _r := public.ce_engine_tick();
  assert (_r->>'stale_released')::int = 2, format('stale jobs released (%s)', _r);
  assert (select status::text from public.notification_jobs where id = 'c2000000-0000-0000-0000-000000000003') = 'failed', 'stale job with no attempts left fails instead of looping';
  assert (select status::text from public.notification_jobs where id = 'c2000000-0000-0000-0000-000000000001') = 'retry', 'stale job back to retry';
  assert (_r->>'dead_letters_added')::int >= 1, 'failed job added to dead letters';
  assert (select last_error from public.ce_dead_letters where job_id = 'c2000000-0000-0000-0000-000000000002') not like '%example.com%', 'emails scrubbed';
  assert (select last_error from public.ce_dead_letters where job_id = 'c2000000-0000-0000-0000-000000000002') not like '%abcdefghijklmnopqrstuvwxyz%', 'tokens scrubbed';
  assert (_r->>'duplicates')::int >= 1 and exists (select 1 from public.ops_incidents where rule_key = 'ce:duplicates' and status = 'open'), 'duplicate delivery raised';
  assert (_r->>'db_ms') is not null, 'db time measured';
  assert exists (select 1 from public.ce_decisions where kind = 'recovery'), 'recovery decision recorded';
  assert (public.ce_engine_tick()->>'dead_letters_added')::int = 0, 'dead letters never duplicated';
  -- watchdog: heartbeat fresh -> no incident; stale -> critical
  _w := public.ce_watchdog();
  assert not exists (select 1 from public.ops_incidents where rule_key = 'ce:central_engine_down' and status <> 'resolved'), 'healthy engine -> no incident';
  update public.ce_agents set last_heartbeat_at = now() - interval '10 minutes' where id = 'central_engine';
  perform public.ce_watchdog();
  assert exists (select 1 from public.ops_incidents where rule_key = 'ce:central_engine_down' and severity = 'critical' and status = 'open'), 'stopped engine -> critical incident';
  perform public.ce_engine_tick();
  assert not exists (select 1 from public.ops_incidents where rule_key = 'ce:central_engine_down' and status <> 'resolved'), 'engine back -> incident auto-resolved';
  raise notice 'PASS recovery, dead letters, duplicate detection and watchdog';
end $$;

-- ---------------------------------------------------------------- admin handles dead letters, AI proposals
do $$
declare _id uuid; _id2 uuid; _r jsonb;
begin
  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  assert public.ce_dead_letter_handle(array['c2000000-0000-0000-0000-000000000002']::uuid[], 'requeue') = 1, 'admin requeues a dead letter';
  assert (select status::text from public.notification_jobs where id = 'c2000000-0000-0000-0000-000000000002') = 'retry', 'job back in the queue';

  perform pg_temp.as_service();
  _id := public.ce_action_propose('gemini_live', 'pause_notifications', '{}', 'test proposal');
  assert public.ce_action_propose('gemini_live', 'pause_notifications', '{}', 'again') = _id, 'same open proposal not repeated';
  assert (select coalesce((value->>'paused')::boolean, false) from public.platform_settings where key = 'notifications_global') is not true, 'nothing happens before approval';
  _id2 := public.ce_action_propose('central_engine', 'release_stale_jobs', '{}', 'test');

  perform pg_temp.as_user('c0000000-0000-0000-0000-00000000000a');
  begin perform public.ce_action_decide(_id, true); assert false, 'user cannot approve'; exception when insufficient_privilege then null; end;

  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  _r := public.ce_action_decide(_id2, false, 'not needed');
  assert _r->>'status' = 'rejected', 'admin rejects';
  insert into public.platform_settings (key, value) values ('notifications_global', '{"paused":false}') on conflict (key) do nothing;
  _r := public.ce_action_decide(_id, true);
  assert _r->>'status' = 'executed', format('approved action executed (%s)', _r);
  assert (select (value->>'paused')::boolean from public.platform_settings where key = 'notifications_global'), 'pause applied after approval';
  begin perform public.ce_action_decide(_id, true); assert false, 'cannot run twice'; exception when others then null; end;
  assert exists (select 1 from public.admin_audit_logs where action = 'ce_action.approve'), 'approval audited';
  update public.platform_settings set value = value || '{"paused": false}' where key = 'notifications_global';
  raise notice 'PASS AI proposals run only after admin approval, audited';
end $$;

-- ---------------------------------------------------------------- traces, snapshot, bridge, self test
do $$
declare _s jsonb; _t jsonb;
begin
  perform pg_temp.as_service();
  assert public.ce_record_traces('[{"source":"central_engine","target":"gemini_live","operation":"probe","status":"ok","duration_ms":420},
    {"source":"central_engine","target":"gmail","operation":"oauth","status":"failed","duration_ms":900,"error":"invalid_grant for owner@example.com"},
    {"source":"BAD SOURCE","target":"x","operation":"y","status":"ok"}]'::jsonb) = 2, 'valid traces stored, invalid dropped';
  assert (select error from public.ce_traces where target = 'gmail' order by id desc limit 1) not like '%example.com%', 'trace errors scrubbed';
  perform public.ce_bridge_log('gemini_live', 'central_engine', 'query', 'admin_voice_session', '{"q":"status"}', 'answered', 120);

  perform pg_temp.as_user('c0000000-0000-0000-0000-0000000000ad');
  perform public.ce_client_trace('snapshot', 85, true);
  _s := public.ce_network_snapshot(15);
  assert (_s->'edges'->'central_engine>gemini_live'->>'avg_ms')::numeric = 420, format('measured link latency (%s)', _s->'edges'->'central_engine>gemini_live');
  assert (_s->'edges'->'central_engine>gmail'->>'failed')::int = 1, 'failed link counted';
  assert _s->'edges' ? 'admin_panel>central_engine', 'browser round trip recorded';
  assert _s->'infra'->'host' = 'null'::jsonb or _s->'infra'->'host' is null, 'no CPU/memory figure without a real sample';
  assert (_s->'infra'->>'db_connections')::int >= 1, 'database connections measured';
  assert jsonb_array_length(_s->'agents') = 3, 'three agents listed';
  assert jsonb_array_length(_s->'events') >= 1, 'event stream present';
  assert (public.ce_network_snapshot(7)->>'window_minutes')::int = 15, 'unknown window falls back to 15';
  _t := public.ce_edge_detail('central_engine', 'gmail', 60);
  assert jsonb_array_length(_t->'traces') = 1 and jsonb_array_length(_t->'errors') = 1, 'edge detail lists requests and errors';
  _t := public.ce_self_test();
  assert jsonb_array_length(_t->'checks') >= 15, 'self test returns every check';
  assert not exists (select 1 from jsonb_array_elements(_t->'checks') c where c->>'status' not in ('success', 'failed', 'not_tested')), 'only success/failed/not_tested';
  assert (select c->>'status' from jsonb_array_elements(_t->'checks') c where c->>'key' = 'security') = 'success', 'security check passes';
  assert (select c->>'status' from jsonb_array_elements(_t->'checks') c where c->>'key' = 'dual_ai_exchange') = 'not_tested', 'one-way bridge is not claimed as tested';
  raise notice 'PASS traces, live snapshot, edge detail and self test use real rows only';
end $$;

-- ---------------------------------------------------------------- grants
do $$
begin
  assert not has_table_privilege('anon', 'public.ce_traces', 'select'), 'anon cannot read traces';
  assert not has_table_privilege('authenticated', 'public.ce_traces', 'insert'), 'users cannot write traces';
  assert not has_function_privilege('authenticated', 'public.ce_engine_tick()', 'execute'), 'users cannot run the engine tick';
  assert not has_function_privilege('authenticated', 'public.ce_policy_gate(uuid[])', 'execute'), 'users cannot call the gate';
  assert not has_function_privilege('anon', 'public.ce_network_snapshot(int)', 'execute'), 'anon cannot read the network';
  assert has_function_privilege('authenticated', 'public.ce_network_snapshot(int)', 'execute'), 'admins (checked inside) can';
  raise notice 'PASS central engine grants';
end $$;
-- ---------- phase 1 live fixes (20261223000100) ----------
reset role;
do $$ begin
  assert not exists (select 1 from public.notification_templates where (title || body) ~* '(আল[- ]?আহসান নামাজ|Al[- ]?Ahsan Namaz)'), 'old name gone from templates';
  assert exists (select 1 from public.notification_templates where body like '%HAFIZUL WAQT%'), 'new name in templates';
  assert public.ce_cron_history_cleanup() >= 0, 'history cleanup runs';
  assert not has_function_privilege('authenticated', 'public.ce_cron_history_cleanup()', 'execute'), 'cleanup is server-only';
  assert position('max(runid)' in pg_get_functiondef('public.ce_engine_tick()'::regprocedure)) > 0, 'tick reads only newest cron records';
  raise notice 'PASS phase 1 live fixes';
end $$;
\echo CENTRAL ENGINE TESTS PASSED
