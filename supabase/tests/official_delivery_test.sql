-- Official HAFIZUL WAQT account delivery (20261215000100): every engine message is saved as a
-- Messenger message from the system account, once per event, with a deep link for the push;
-- notification answers land in the same chat as the user's reply; nobody can post as the system;
-- per-category sound switches.
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000f1', 'od-a@example.com', '{"full_name":"Official Alpha"}'),
  ('00000000-0000-0000-0000-0000000000f2', 'od-b@example.com', '{"full_name":"Official Beta"}')
on conflict do nothing;

-- ---------- prayer reminder recorded by the engine -> one official chat message ----------
do $$
declare _u uuid := '00000000-0000-0000-0000-0000000000f1'; _n uuid; _n2 uuid; _cid uuid; _mid uuid; r record;
begin
  _n := public.inbox_record(_u, _u || ':prayer:2026-12-15:fajr:10', 'prayer_reminder', 'ফজরের নামাজ', '১০ মিনিট পরে ফজরের আজান', '/namaz', null, null,
                            '{"prayer":"fajr"}'::jsonb, '[{"label":"নামাজ পড়েছি","url":"/namaz/tracker"}]'::jsonb);
  -- Same event again (push delivered, then in-app): still one message.
  _n2 := public.inbox_record(_u, _u || ':prayer:2026-12-15:fajr:10', 'prayer_reminder', 'ফজরের নামাজ', '১০ মিনিট পরে ফজরের আজান', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  assert _n = _n2, 'same inbox row';
  assert (select count(*) from public.chat_system_outbox where user_id = _u) = 1, 'one outbox row';
  assert (select status from public.chat_system_outbox where user_id = _u) = 'delivered', 'delivered at once';
  select conversation_id, message_id into _cid, _mid from public.chat_system_link(_n);
  assert _cid is not null and _mid is not null, 'deep link';
  assert (select kind from public.chat_conversations where id = _cid) = 'system', 'official conversation';
  assert (select system_user_id from public.chat_conversations where id = _cid) = _u, 'owned by the user';
  select * into r from public.chat_messages where id = _mid;
  assert r.sender_kind = 'system' and r.sender_id is null, 'sent by the system account';
  assert r.body like 'ফজরের নামাজ%', 'title + body';
  assert jsonb_array_length(r.meta->'actions') = 1, 'buttons kept';
  assert (select count(*) from public.chat_messages where conversation_id = _cid and sender_kind = 'system') = 1, 'no duplicate message';
  perform set_config('test.cid', _cid::text, false);
  raise notice 'PASS engine message saved once in the official chat';
end $$;

-- ---------- notification answer -> user's reply in the same chat, once ----------
do $$
declare _u uuid := '00000000-0000-0000-0000-0000000000f1'; _a uuid; _b uuid;
begin
  _a := public.chat_system_record_answer(_u, '✅ সম্পন্ন হয়েছে', 'hw:occ-1:done', '{"action":"done"}'::jsonb);
  _b := public.chat_system_record_answer(_u, '✅ সম্পন্ন হয়েছে', 'hw:occ-1:done', '{"action":"done"}'::jsonb);
  assert _a is not null and _b is null, 'answer saved once';
  assert (select sender_id from public.chat_messages where id = _a) = _u, 'sent as the user';
  assert (select conversation_id from public.chat_messages where id = _a) = current_setting('test.cid')::uuid, 'same official chat';
  raise notice 'PASS notification answer saved in the official chat';
end $$;

-- ---------- privacy and protection ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_messages where conversation_id = current_setting('test.cid')::uuid) = 0, 'other users cannot read it';
  begin
    perform public.chat_system_record_answer('00000000-0000-0000-0000-0000000000f1', 'fake', 'x', '{}'::jsonb);
    assert false, 'users cannot call the server function';
  exception when insufficient_privilege then null; end;
  begin
    perform * from public.chat_system_link(gen_random_uuid());
    assert false, 'users cannot call the link function';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body)
    values (current_setting('test.cid')::uuid, null, 'system', 'system', 'fake system message');
    assert false, 'no direct insert as the system';
  exception when insufficient_privilege then null; end;
  begin
    perform public.chat_update_settings('{"username":"hafizul_waqt"}'::jsonb);
    assert false, 'official-looking username blocked';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.chat_update_settings('{"username":"waqt.official"}'::jsonb);
    assert false, 'waqt username blocked';
  exception when invalid_parameter_value then null; end;
  raise notice 'PASS official account cannot be impersonated';
end $$;

-- ---------- per-category sound switches ----------
do $$
declare s jsonb;
begin
  s := public.chat_update_settings('{"sound_prayer":false,"sound_routine":true,"sound_system":false}'::jsonb);
  assert (s->>'sound_prayer')::boolean = false and (s->>'sound_routine')::boolean and (s->>'sound_system')::boolean = false, 'saved';
  assert s->>'official_member_id' = '09000000000', 'official id exposed';
  raise notice 'PASS sound switches';
end $$;
reset role;

-- ---------- the Customer ID 09000000000 can never belong to a real user ----------
do $$ begin
  begin
    update public.profiles set member_id = '09000000000' where id = '00000000-0000-0000-0000-0000000000f2';
  exception when check_violation or raise_exception or insufficient_privilege then null; end;
  -- Either refused or silently kept by the member-id guard: never stored.
  assert not exists (select 1 from public.profiles where member_id = '09000000000'), 'reserved id never stored';
  raise notice 'PASS reserved official Customer ID';
end $$;

select 'OFFICIAL DELIVERY TESTS PASSED' as result;
