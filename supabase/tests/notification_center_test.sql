-- Message portal Notification Center tests: default delivery mode, per-notification delivery
-- status (owner only), push receipts column, Secure Notification API status, RLS on the log.
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'nc-a@example.com', '{"full_name":"Center Alpha"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'nc-b@example.com', '{"full_name":"Center Beta"}'),
  ('00000000-0000-0000-0000-0000000000e9', 'nc-admin@example.com', '{"full_name":"Center Admin"}')
on conflict do nothing;
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000e9', 'super_admin') on conflict do nothing;

-- ---------- default: one canonical record in the Notification Center, no chat copy (20261223000100) ----------
do $$ begin
  assert (select value->>'engine_delivery' from public.platform_settings where key = 'messenger') = 'off', 'no chat copy by default';
  assert (select (value->>'canonical_delivery')::boolean from public.platform_settings where key = 'messenger'), 'canonical delivery flag';
  assert not exists (select 1 from pg_trigger where tgname = 'trg_chat_mirror_inbox'), 'mirror trigger removed';
  assert (select (value->>'notification_center_migrated')::boolean from public.platform_settings where key = 'messenger'), 'migration flag';
  raise notice 'PASS default delivery mode';
end $$;

-- ---------- one notification sent by push + Gmail + in-app: one Notification Center row, three statuses ----------
do $$
declare _u uuid := '00000000-0000-0000-0000-0000000000e1'; _j1 uuid; _j2 uuid; _j3 uuid; _n uuid;
begin
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, status, sent_at, payload)
  values (_u, 'push', 'portal_notice', 'portal_notice', now(), _u || ':push:api:test-key-1', 'sent', now(), '{"dedupe":"api:test-key-1"}') returning id into _j1;
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, status, last_error, payload)
  values (_u, 'email', 'portal_notice', 'portal_notice', now(), _u || ':email:api:test-key-1', 'failed', 'gmail down', '{"dedupe":"api:test-key-1"}') returning id into _j2;
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, status, sent_at, payload)
  values (_u, 'in_app', 'portal_notice', 'portal_notice', now(), _u || ':in_app:api:test-key-1', 'sent', now(), '{"dedupe":"api:test-key-1"}') returning id into _j3;
  -- Delivery records it once per user (mirror key = user:dedupe), whichever channel comes first.
  _n := public.inbox_record(_u, _u || ':api:test-key-1', 'portal_notice', 'System update', 'Body', '/routine', 'push', _j1, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record(_u, _u || ':api:test-key-1', 'portal_notice', 'System update', 'Body', '/routine', 'in_app', _j3, '{}'::jsonb, '[]'::jsonb);
  assert (select count(*) from public.in_app_notifications where user_id = _u and title = 'System update') = 1, 'one row per notification';
  update public.notification_jobs set device_received_at = now() where id = _j1;
  perform set_config('test.n', _n::text, false);
  raise notice 'PASS single notification row';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
set role authenticated;
do $$
declare r record; _cnt int := 0;
begin
  for r in select * from public.notification_delivery(current_setting('test.n')::uuid) loop
    _cnt := _cnt + 1;
    if r.channel = 'push' then assert r.status = 'sent' and r.device_received_at is not null, 'push receipt'; end if;
    if r.channel = 'email' then assert r.status = 'failed' and r.error = 'gmail down', 'email failure shown'; end if;
    if r.channel = 'in_app' then assert r.status = 'sent' and r.error is null, 'in-app delivered'; end if;
  end loop;
  assert _cnt = 3, 'three channels, got ' || _cnt;
  raise notice 'PASS owner sees delivery status';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
set role authenticated;
do $$ begin
  assert (select count(*) from public.notification_delivery(current_setting('test.n')::uuid)) = 0, 'other users see nothing';
  assert (select count(*) from public.portal_notify_requests) = 0, 'non-admin cannot read API log';
  begin
    perform public.portal_notify_status('test-key-1');
    assert false, 'non-admin cannot read API status';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS privacy';
end $$;
reset role;

-- ---------- API request log + status (service role / admin) ----------
insert into public.portal_notify_requests (idem_key, audience, recipients, channels, kind, title)
values ('test-key-1', 'ids', 1, '{push,email,in_app}', 'system', 'System update');
select pg_temp.as_user(null);
do $$
declare s jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', 'service_role', false);
  s := public.portal_notify_status('test-key-1');
  assert (s->'request'->>'recipients')::int = 1, 'request logged';
  assert (s->'by_channel'->'push'->>'received_on_device')::int = 1, 'push receipt counted';
  assert (s->'by_channel'->'email'->>'failed')::int = 1, 'email failure counted';
  raise notice 'PASS api status';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e9');
set role authenticated;
do $$ begin
  assert (select count(*) from public.portal_notify_requests) >= 1, 'admin reads API log';
  raise notice 'PASS admin reads log';
end $$;
reset role;

-- anon has no access
select pg_temp.as_user(null);
set role anon;
do $$ begin
  begin
    perform public.notification_delivery(current_setting('test.n')::uuid);
    assert false, 'anon cannot call notification_delivery';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anon';
end $$;
reset role;

select 'NOTIFICATION CENTER TESTS PASSED' as result;
