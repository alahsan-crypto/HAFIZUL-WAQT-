-- HAFIZUL WAQT Messenger tests: IDs, opening chats, sending, push queue, read, delete, block, RLS.
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'chat-a@example.com', '{"full_name":"Chat A"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'chat-b@example.com', '{"full_name":"Chat B"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'chat-c@example.com', '{"full_name":"Chat C"}')
on conflict do nothing;

do $$
declare _b text;
begin
  assert (select bool_and(member_id ~ '^09[0-9]{9}$') from public.profiles where id::text like '00000000-0000-0000-0000-0000000000c%'), 'new IDs are 09 + 9 digits';
  assert public.normalize_member_id(' aa-001002 ') = '09000001002', 'old AA- IDs still work';
  assert public.normalize_member_id('HW-001002') = '09000001002', 'old HW- IDs still work';
  assert public.normalize_member_id('1002') = '09000001002', 'number only';
  assert public.normalize_member_id('hw1002') = '09000001002', 'no dash, lower case';
  assert public.normalize_member_id('9000001002') = '09000001002', 'leading zero lost';
  assert public.normalize_member_id('+8809000001002') = '09000001002', 'country code';
  assert public.normalize_member_id('09000001002') = '09000001002', 'full ID unchanged';
  raise notice 'PASS ids';
end $$;

select set_config('test.b_id', (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000c2'), false);
select set_config('test.c_id', (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000c3'), false);

-- B allows push, so a message to B goes into the push queue.
update public.notification_preferences set push_enabled = true, push_consent_at = now()
 where user_id = '00000000-0000-0000-0000-0000000000c2';

-- ---------- A opens a chat with B and sends two messages ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
do $$
declare _cid uuid; _cid2 uuid; n int; m public.chat_messages;
begin
  assert (select count(*) from public.chat_find_user(lower(current_setting('test.b_id')))) = 1, 'find by ID';
  assert (select full_name from public.chat_find_user(current_setting('test.b_id'))) = 'Chat B', 'name shown';
  _cid := public.chat_open_direct(current_setting('test.b_id'));
  _cid2 := public.chat_open_direct(ltrim(substr(current_setting('test.b_id'), 3), '0'));
  assert _cid = _cid2, 'the same chat opens again';
  begin perform public.chat_open_direct((select member_id from public.profiles where id = auth.uid())); assert false, 'self chat must fail';
  exception when sqlstate '22023' then null; end;
  begin perform public.chat_open_direct('09999999999'); assert false, 'unknown ID must fail';
  exception when sqlstate 'P0002' then null; end;
  m := public.chat_send(_cid, '  আসসালামু আলাইকুম  ');
  assert m.body = 'আসসালামু আলাইকুম', 'text trimmed';
  perform public.chat_send(_cid, 'কেমন আছেন?');
  begin perform public.chat_send(_cid, '   '); assert false, 'empty must fail';
  exception when sqlstate '22023' then null; end;
  assert (select count(*) from public.chat_messages where conversation_id = _cid) = 2, 'A reads own chat';
  assert (select unread from public.chat_list() where conversation_id = _cid) = 0, 'own messages are not unread';
  perform set_config('test.cid', _cid::text, false);
  raise notice 'PASS open and send';
end $$;

-- Direct writes are not allowed (only through the functions).
do $$ begin
  begin
    insert into public.chat_messages (conversation_id, sender_id, body) values (current_setting('test.cid')::uuid, auth.uid(), 'x');
    assert false, 'direct insert must fail';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS no direct writes';
end $$;
reset role;

do $$ begin
  -- One waiting ring per chat: the second message updated it (count 2, newest text).
  assert (select count(*) from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000c2') = 1, 'one ring queued for B';
  assert (select (payload->>'count')::int from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000c2') = 2, 'ring counts both messages';
  assert (select payload->>'preview' from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000c2') = 'কেমন আছেন?', 'ring shows newest text';
  assert (select count(*) from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000c1') = 0, 'no ring for the sender';
  raise notice 'PASS push queue';
end $$;

-- ---------- B reads, C cannot ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
do $$ begin
  assert public.chat_unread_total() = 2, 'B has 2 unread';
  assert (select other_name from public.chat_list() where conversation_id = current_setting('test.cid')::uuid) = 'Chat A', 'B sees A''s name';
  perform public.chat_mark_read(current_setting('test.cid')::uuid);
  assert public.chat_unread_total() = 0, 'read clears unread';
  raise notice 'PASS read';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_messages where conversation_id = current_setting('test.cid')::uuid) = 0, 'C cannot read A-B messages';
  assert (select count(*) from public.chat_conversations where id = current_setting('test.cid')::uuid) = 0, 'C cannot see the chat';
  begin perform public.chat_send(current_setting('test.cid')::uuid, 'hi'); assert false, 'C cannot send';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS privacy';
end $$;
reset role;

-- ---------- delete and block ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
do $$
declare _mid uuid;
begin
  select id into _mid from public.chat_messages where conversation_id = current_setting('test.cid')::uuid order by created_at desc limit 1;
  perform public.chat_delete_message(_mid);
  assert (select body from public.chat_messages where id = _mid) = '', 'deleted text removed';
  assert (select last_message_preview from public.chat_conversations where id = current_setting('test.cid')::uuid) = 'আসসালামু আলাইকুম', 'preview falls back';
  raise notice 'PASS delete';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select public.chat_set_block('00000000-0000-0000-0000-0000000000c1', true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
do $$ begin
  begin perform public.chat_send(current_setting('test.cid')::uuid, 'are you there?'); assert false, 'blocked sender must fail';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS block';
end $$;
reset role;

-- Anonymous visitors get nothing.
select pg_temp.as_user(null);
set role anon;
do $$ begin
  begin perform public.chat_unread_total(); assert false, 'anon must not call chat functions';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anon';
end $$;
reset role;

do $$ begin raise notice 'CHAT TESTS PASSED'; end $$;
