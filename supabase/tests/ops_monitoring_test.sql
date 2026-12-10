-- Admin Monitoring Center, incidents/alert rules and AL AHSAN MESSAGE device registry.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('70000000-0000-0000-0000-00000000000a', 'ops-a@example.com', '{"full_name":"Ops A"}'),
  ('70000000-0000-0000-0000-0000000000ad', 'ops-admin@example.com', '{"full_name":"Ops Admin"}')
on conflict do nothing;
insert into public.user_roles (user_id, role) values ('70000000-0000-0000-0000-0000000000ad', 'super_admin') on conflict do nothing;

-- Measured data: 3 sent pushes (one with a device receipt), 1 failed, 6 overdue jobs.
insert into public.notification_jobs (user_id, kind, template_key, channel, status, scheduled_at, sent_at, device_received_at, idempotency_key, payload)
select '70000000-0000-0000-0000-00000000000a', 'test', 'test', 'push', 'sent', now() - interval '10 minutes', now() - interval '10 minutes' + interval '2 seconds',
       case when g = 1 then now() - interval '10 minutes' + interval '3 seconds' end, 'ops-sent-' || g, '{}'::jsonb
  from generate_series(1, 3) g;
insert into public.notification_jobs (user_id, kind, template_key, channel, status, scheduled_at, idempotency_key, payload, last_error)
values ('70000000-0000-0000-0000-00000000000a', 'test', 'test', 'push', 'failed', now() - interval '5 minutes', 'ops-failed-1', '{}'::jsonb, 'no active push devices');
insert into public.notification_jobs (user_id, kind, template_key, channel, status, scheduled_at, idempotency_key, payload)
select '70000000-0000-0000-0000-00000000000a', 'test', 'test', 'in_app', 'pending', now() - interval '6 minutes', 'ops-due-' || g, '{}'::jsonb
  from generate_series(1, 6) g;

do $$
declare _s jsonb;
begin
  perform pg_temp.as_user('70000000-0000-0000-0000-00000000000a');
  begin
    perform public.ops_monitor_snapshot(60);
    assert false, 'a normal user must not read the monitor';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.ops_incidents) = 0, 'normal user sees no incidents';

  perform pg_temp.as_user('70000000-0000-0000-0000-0000000000ad');
  _s := public.ops_monitor_snapshot(60);
  assert (_s->'notifications'->>'sent')::int = 3, format('sent counted from the queue (%s)', _s->'notifications'->>'sent');
  assert (_s->'notifications'->>'failed')::int = 1, 'failed counted';
  assert (_s->'notifications'->>'push_receipts')::int = 1, 'device receipts counted';
  assert (_s->'notifications'->>'avg_dispatch_ms')::numeric = 2000, 'dispatch delay measured (2 s)';
  assert (_s->'notifications'->>'overdue_now')::int = 6, 'overdue jobs counted';
  assert (_s->>'window_minutes')::int = 60 and (public.ops_monitor_snapshot(7)->>'window_minutes')::int = 60, 'unknown window falls back to 60';
  assert _s->'scheduler' ? 'cron', 'scheduler section present (cron null without pg_cron)';
  assert position('ops-sent' in _s::text) = 0, 'no idempotency keys/payloads leak into the snapshot';
  raise notice 'PASS monitor snapshot is admin-only and measured';
end $$;

do $$
declare _id uuid; _n int;
begin
  perform pg_temp.as_user(null);
  perform public.ops_evaluate_alerts();
  assert exists (select 1 from public.ops_incidents where rule_key = 'dispatch_backlog' and status = 'open'), 'backlog incident opened';
  assert exists (select 1 from public.ops_incidents where rule_key = 'scheduler_stalled' and severity = 'critical'), 'no scheduler heartbeat -> critical';
  perform public.ops_evaluate_alerts();
  select count(*) into _n from public.ops_incidents where rule_key = 'dispatch_backlog';
  assert _n = 1, 'repeated evaluation refreshes, never duplicates';
  assert (select occurrences from public.ops_incidents where rule_key = 'dispatch_backlog') = 2, 'occurrence counted';

  -- Recovery: the backlog is drained and the scheduler reports again -> auto-resolved.
  update public.notification_jobs set status = 'sent', sent_at = now() where idempotency_key like 'ops-due-%';
  insert into public.system_health_logs (component, status, message) values ('scheduler', 'ok', 'tick');
  perform public.ops_evaluate_alerts();
  assert (select status from public.ops_incidents where rule_key = 'dispatch_backlog') = 'resolved', 'backlog auto-resolved';
  assert (select auto_resolved from public.ops_incidents where rule_key = 'scheduler_stalled'), 'scheduler auto-resolved';

  -- Probe failure -> incident; admin acknowledges and resolves with a note.
  perform public.ops_record_probe('probe:storage', 'error', 'storage bucket unreachable', '{"latency_ms": 5000}');
  perform public.ops_evaluate_alerts();
  select id into _id from public.ops_incidents where rule_key = 'probe:probe:storage' and status = 'open';
  assert _id is not null, 'probe failure opened an incident';
  perform pg_temp.as_user('70000000-0000-0000-0000-00000000000a');
  begin perform public.ops_incident_update(_id, 'resolve', 'x'); assert false, 'user cannot resolve'; exception when insufficient_privilege then null; end;
  perform pg_temp.as_user('70000000-0000-0000-0000-0000000000ad');
  perform public.ops_incident_update(_id, 'acknowledge');
  assert (select status from public.ops_incidents where id = _id) = 'acknowledged', 'acknowledged';
  perform public.ops_incident_update(_id, 'resolve', 'Bucket policy fixed');
  assert (select status = 'resolved' and resolution_note = 'Bucket policy fixed' and not auto_resolved from public.ops_incidents where id = _id), 'resolved with note';
  begin perform public.ops_record_probe('scheduler', 'ok', 'spoof', null); assert false, 'only probe:* components'; exception when raise_exception then null; end;
  raise notice 'PASS incidents open, dedupe, auto-resolve and admin resolve';
end $$;

-- AL AHSAN MESSAGE phone registry.
insert into public.hw_call_devices (id, user_id, secret_hash, platform, app, fcm_token)
values ('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-00000000000a', 'h1', 'android', 'al_ahsan_message', 'tok-msg'),
       ('71000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-00000000000a', 'h2', 'android', default, 'tok-hw');

do $$
declare _ok boolean;
begin
  assert (select app from public.hw_call_devices where id = '71000000-0000-0000-0000-000000000002') = 'hafizul_waqt', 'existing phones default to HAFIZUL WAQT';
  begin
    insert into public.hw_call_devices (user_id, secret_hash, platform, app) values ('70000000-0000-0000-0000-00000000000a', 'h3', 'android', 'other');
    assert false, 'unknown app rejected';
  exception when check_violation then null; end;
  perform pg_temp.as_user('70000000-0000-0000-0000-00000000000a');
  assert (select count(*) from public.my_linked_devices()) = 2, 'user lists own phones';
  assert position('h1' in (select jsonb_agg(d)::text from public.my_linked_devices() d)) = 0, 'secret hash never listed';
  perform pg_temp.as_user('70000000-0000-0000-0000-0000000000ad');
  assert not public.my_linked_device_revoke('71000000-0000-0000-0000-000000000001'), 'cannot revoke another user''s phone';
  perform pg_temp.as_user('70000000-0000-0000-0000-00000000000a');
  assert public.my_linked_device_revoke('71000000-0000-0000-0000-000000000001'), 'own phone revoked';
  assert (select fcm_token is null from public.hw_call_devices where id = '71000000-0000-0000-0000-000000000001'), 'revoked phone loses its push token';
  raise notice 'PASS message app device registry';
end $$;

do $$ begin
  assert not has_function_privilege('anon', 'public.chat_call_decline_as(uuid, uuid)', 'execute'), 'anon cannot decline as someone';
  assert not has_function_privilege('authenticated', 'public.chat_call_decline_as(uuid, uuid)', 'execute'), 'users cannot decline as someone';
  assert not has_function_privilege('authenticated', 'public.ops_evaluate_alerts()', 'execute'), 'users cannot run alert rules';
  assert not has_function_privilege('authenticated', 'public.ops_record_probe(text, text, text, jsonb)', 'execute'), 'users cannot post probes';
  assert not has_function_privilege('anon', 'public.ops_monitor_snapshot(int)', 'execute'), 'anon cannot read the monitor';
  raise notice 'PASS monitoring grants';
  raise notice 'OPS MONITORING TESTS PASSED';
end $$;
