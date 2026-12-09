-- Al Ahsan Messenger tests: customer IDs, system account, engine delivery, support inbox,
-- groups, media, replies/edits/reactions, receipts, calls, contacts, privacy, reports.
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'm-a@example.com', '{"full_name":"Messenger Alpha"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'm-b@example.com', '{"full_name":"Messenger Beta"}'),
  ('00000000-0000-0000-0000-0000000000d3', 'm-c@example.com', '{"full_name":"Messenger Gamma"}'),
  ('00000000-0000-0000-0000-0000000000d9', 'm-admin@example.com', '{"full_name":"Support Admin"}')
on conflict do nothing;
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000d9', 'super_admin') on conflict do nothing;
-- The copy into the official chat is off by default since the Notification Center (20261214000100); these tests cover it switched on.
update public.platform_settings set value = value || '{"engine_delivery":"mirror"}' where key = 'messenger';
update public.notification_preferences set push_enabled = true, push_consent_at = now()
 where user_id::text like '00000000-0000-0000-0000-0000000000d%';

-- ---------- customer IDs ----------
do $$
declare _a text; _b text; _c text;
begin
  select member_id into _a from public.profiles where id = '00000000-0000-0000-0000-0000000000d1';
  select member_id into _b from public.profiles where id = '00000000-0000-0000-0000-0000000000d2';
  select member_id into _c from public.profiles where id = '00000000-0000-0000-0000-0000000000d3';
  assert _a ~ '^09[0-9]{9}$' and _b ~ '^09[0-9]{9}$', 'format 09 + 9 digits, stored as text';
  assert right(_b, 9)::bigint = right(_a, 9)::bigint + 1 and right(_c, 9)::bigint = right(_b, 9)::bigint + 1, 'sequential';
  assert (select count(distinct member_id) = count(*) from public.profiles), 'unique';
  perform set_config('request.jwt.claim.role', 'service_role', false);   -- even the server cannot take it
  begin
    update public.profiles set member_id = '09000000000' where id = '00000000-0000-0000-0000-0000000000d1';
    assert false, 'system ID must be reserved';
  exception when check_violation then null; end;
  perform set_config('request.jwt.claim.role', '', false);
  raise notice 'PASS customer ids';
end $$;

-- A user cannot change their own ID.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$
declare _before text := (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000d1');
begin
  update public.profiles set member_id = '09123456789' where id = '00000000-0000-0000-0000-0000000000d1';
  assert (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000d1') = _before, 'ID is permanent';
  raise notice 'PASS id permanent';
end $$;

select set_config('test.a', (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000d1'), false);
select set_config('test.b', (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000d2'), false);
select set_config('test.c', (select member_id from public.profiles where id = '00000000-0000-0000-0000-0000000000d3'), false);

-- ---------- system account: search, open, reply ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare _cid uuid; _cid2 uuid; r record;
begin
  select * into r from public.chat_search_users('09000000000');
  assert r.is_system and r.full_name = 'HAFIZUL WAQT' and r.user_id is null, 'search 09000000000 returns HAFIZUL WAQT';
  assert (select full_name from public.chat_find_user('09000000000')) = 'HAFIZUL WAQT', 'find by ID';
  assert (public.chat_user_profile(null)->>'verified')::boolean, 'official profile';
  _cid := public.chat_open_direct('09000000000');
  _cid2 := public.chat_open_direct('09000000000');
  assert _cid = _cid2, 'one system conversation per user';
  assert (select kind from public.chat_list() where conversation_id = _cid) = 'system', 'listed as system';
  perform public.chat_send_message(_cid, 'text', 'আসসালামু আলাইকুম, সাহায্য দরকার');
  perform set_config('test.sys_a', _cid::text, false);
  begin perform public.chat_admin_inbox(); assert false, 'users cannot open the support inbox';
  exception when insufficient_privilege then null; end;
  begin perform public.chat_admin_reply(_cid, 'fake'); assert false, 'users cannot answer as admin';
  exception when insufficient_privilege then null; end;
  begin perform public.chat_call_start(_cid, 'audio'); assert false, 'no calls to the system account';
  exception when sqlstate '22023' then null; end;
  raise notice 'PASS system account';
end $$;
reset role;

-- B cannot see A's system conversation.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_messages where conversation_id = current_setting('test.sys_a')::uuid) = 0, 'private';
  begin perform public.chat_history(current_setting('test.sys_a')::uuid); assert false, 'B cannot read A history';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS system conversation is private';
end $$;
reset role;

-- ---------- admin support inbox ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d9');
set role authenticated;
do $$
declare r record; m public.chat_messages;
begin
  assert public.chat_admin_unread() >= 1, 'admin sees unread support chats';
  select * into r from public.chat_admin_inbox('open') where conversation_id = current_setting('test.sys_a')::uuid;
  assert r.member_id = current_setting('test.a') and r.unread = 1, 'admin sees which user wrote';
  assert (select count(*) from public.chat_admin_messages(r.conversation_id)) = 1, 'admin reads the conversation';
  m := public.chat_admin_reply(r.conversation_id, 'ওয়ালাইকুম আসসালাম, বলুন কীভাবে সাহায্য করতে পারি?');
  assert m.sender_kind = 'admin' and m.sender_id is null, 'reply is sent as HAFIZUL WAQT';
  perform public.chat_admin_mark(r.conversation_id, 'closed');
  assert (select count(*) from public.chat_admin_inbox('open') where conversation_id = r.conversation_id) = 0, 'closed';
  raise notice 'PASS admin inbox';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000d1'
                 and payload->>'conversation_id' = current_setting('test.sys_a')), 'admin reply rings the user';
  assert exists (select 1 from public.chat_admin_replies), 'admin recorded privately';
  raise notice 'PASS admin reply push';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_history(current_setting('test.sys_a')::uuid) where sender_kind = 'admin') = 1, 'user sees the answer';
  assert not exists (select 1 from information_schema.role_table_grants where table_name = 'chat_admin_replies' and grantee = 'authenticated'), 'admin identity hidden';
  raise notice 'PASS user sees admin reply';
end $$;
reset role;

select pg_temp.as_user(null);   -- server context (cron / Edge Functions)
reset role;
-- ---------- engine delivery (the engine records each message in the bell inbox) ----------
do $$
declare _n int; _id uuid;
begin
  -- Five prayers and a routine reminder for A, one prayer for B.
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:fajr:2026-12-13', 'rule_reminder', 'ফজরের সময় হয়েছে', 'নামাজের প্রস্তুতি নিন', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:dhuhr:2026-12-13', 'rule_reminder', 'যোহরের সময় হয়েছে', '', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:asr:2026-12-13', 'rule_reminder', 'আসরের সময় হয়েছে', '', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:maghrib:2026-12-13', 'rule_reminder', 'মাগরিবের সময় হয়েছে', '', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:isha:2026-12-13', 'rule_reminder', 'এশার সময় হয়েছে', '', '/namaz', 'push', null, '{}'::jsonb,
    '[{"label":"নামাজ পড়েছি","url":"https://example.com/x"}]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:hw:physics:-30', 'hw_before', 'ফিজিক্স পড়ার সময় আসছে', '৩০ মিনিট বাকি', '/routine', 'push', null, '{}'::jsonb, '[]'::jsonb);
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d2'::uuid, 'd2:rule:fajr:2026-12-13', 'rule_reminder', 'ফজরের সময় হয়েছে', '', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  -- The same reminder again (push + Gmail of one reminder share the key): no duplicate.
  perform public.inbox_record('00000000-0000-0000-0000-0000000000d1'::uuid, 'd1:rule:fajr:2026-12-13', 'rule_reminder', 'ফজরের সময় হয়েছে', 'নামাজের প্রস্তুতি নিন', '/namaz', 'gmail', null, '{}'::jsonb, '[]'::jsonb);
  select count(*) into _n from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
   where c.kind = 'system' and c.system_user_id = '00000000-0000-0000-0000-0000000000d1' and m.sender_kind = 'system';
  assert _n = 6, format('A got 5 prayers + 1 routine reminder, got %s', _n);
  select count(*) into _n from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
   where c.kind = 'system' and c.system_user_id = '00000000-0000-0000-0000-0000000000d2';
  assert _n = 1, 'B got only its own reminder';
  assert (select count(*) from public.chat_system_outbox where status = 'delivered') = 7, 'delivery receipts';
  assert (select meta->'actions'->0->>'label' from public.chat_messages where body like 'এশার%') = 'নামাজ পড়েছি', 'buttons carried over';
  raise notice 'PASS engine delivery';
end $$;

-- A messenger failure never stops the engine; the message is retried later.
create function pg_temp.fail_trigger() returns trigger language plpgsql as $$
begin if new.body like 'FAILME%' then raise exception 'simulated outage'; end if; return new; end $$;
create trigger trg_test_fail before insert on public.chat_messages for each row execute function pg_temp.fail_trigger();
do $$
declare _inbox uuid;
begin
  _inbox := public.inbox_record('00000000-0000-0000-0000-0000000000d2'::uuid, 'd2:announce:1', 'announcement', 'FAILME ঘোষণা', 'বিস্তারিত', null, 'push', null, '{}'::jsonb, '[]'::jsonb);
  assert _inbox is not null, 'engine inbox write still succeeded';
  assert (select status from public.chat_system_outbox where source_key like '%d2:announce:1') = 'pending', 'queued for retry';
  assert (select attempts from public.chat_system_outbox where source_key like '%d2:announce:1') = 1, 'attempt counted';
  assert (select last_error from public.chat_system_outbox where source_key like '%d2:announce:1') like '%simulated outage%', 'error logged';
  raise notice 'PASS engine isolated from messenger failure';
end $$;
drop trigger trg_test_fail on public.chat_messages;
update public.chat_system_outbox set next_attempt_at = now() where source_key like '%d2:announce:1';
do $$ begin
  perform public.chat_system_flush(100);
  assert (select status from public.chat_system_outbox where source_key like '%d2:announce:1') = 'delivered', 'retry delivered';
  assert (select count(*) from public.chat_messages where body like 'FAILME%') = 1, 'delivered once';
  perform public.chat_system_flush(100);
  assert (select count(*) from public.chat_messages where body like 'FAILME%') = 1, 'no duplicate after another flush';
  raise notice 'PASS retry';
end $$;
-- Mode "off" stops mirroring (the bell inbox and push keep working).
update public.platform_settings set value = value || '{"engine_delivery":"off"}' where key = 'messenger';
select public.inbox_record('00000000-0000-0000-0000-0000000000d2'::uuid, 'd2:off:1', 'announcement', 'OFFMODE', '', null, 'push', null, '{}'::jsonb, '[]'::jsonb);
do $$ begin
  assert not exists (select 1 from public.chat_messages where body = 'OFFMODE'), 'off mode does not mirror';
  assert exists (select 1 from public.in_app_notifications where title = 'OFFMODE'), 'old delivery untouched';
  raise notice 'PASS delivery switch';
end $$;
update public.platform_settings set value = value || '{"engine_delivery":"mirror"}' where key = 'messenger';

-- ---------- direct chat: media, reply, edit, react, hide, receipts ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare _cid uuid; m1 public.chat_messages; m2 public.chat_messages; m3 public.chat_messages; again public.chat_messages;
begin
  _cid := public.chat_open_direct(current_setting('test.b'));
  perform set_config('test.ab', _cid::text, false);
  m1 := public.chat_send_message(_cid, 'text', 'হ্যালো', null, null, false, 'client-1');
  again := public.chat_send_message(_cid, 'text', 'হ্যালো', null, null, false, 'client-1');
  assert m1.id = again.id, 'retried send does not duplicate';
  m2 := public.chat_send_message(_cid, 'image', 'ছবি দেখুন', jsonb_build_object('path', _cid || '/' || auth.uid() || '/a1.jpg', 'mime', 'image/jpeg', 'size', 1200, 'name', 'a.jpg'), m1.id);
  assert m2.reply_to = m1.id and m2.kind = 'image', 'image with reply';
  m3 := public.chat_send_message(_cid, 'voice', '', jsonb_build_object('path', _cid || '/' || auth.uid() || '/v1.webm', 'mime', 'audio/webm', 'size', 5000, 'duration', 4));
  assert m3.kind = 'voice', 'voice message';
  begin perform public.chat_send_message(_cid, 'image', '', jsonb_build_object('path', 'other/' || auth.uid() || '/x.jpg', 'mime', 'image/jpeg', 'size', 1)); assert false, 'path outside chat rejected';
  exception when sqlstate '22023' then null; end;
  begin perform public.chat_send_message(_cid, 'image', '', jsonb_build_object('path', _cid || '/' || auth.uid() || '/x.exe', 'mime', 'application/x-msdownload', 'size', 1)); assert false, 'wrong type rejected';
  exception when sqlstate '22023' then null; end;
  begin perform public.chat_send_message(_cid, 'video', '', jsonb_build_object('path', _cid || '/' || auth.uid() || '/big.mp4', 'mime', 'video/mp4', 'size', 30000000)); assert false, 'too large rejected';
  exception when sqlstate '22023' then null; end;
  perform public.chat_edit_message(m1.id, 'হ্যালো, কেমন আছেন?');
  assert (select edited_at is not null and body = 'হ্যালো, কেমন আছেন?' from public.chat_messages where id = m1.id), 'edited';
  perform public.chat_react(m2.id, '❤️');
  perform public.chat_react(m2.id, '👍');
  assert (select count(*) from public.chat_reactions where message_id = m2.id) = 1, 'one reaction per person';
  assert (select reply->>'preview' from public.chat_history(_cid) where id = m2.id) = 'হ্যালো, কেমন আছেন?', 'reply preview';
  perform public.chat_hide_message(m3.id);
  assert (select count(*) from public.chat_history(_cid) where id = m3.id) = 0, 'deleted for me';
  assert (select last_message_preview from public.chat_list() where conversation_id = _cid) = '🎤 ভয়েস মেসেজ', 'preview of voice';
  raise notice 'PASS messages';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
do $$
declare _cid uuid := current_setting('test.ab')::uuid;
begin
  assert (select count(*) from public.chat_history(_cid)) = 3, 'B sees all three (hide was only for A)';
  assert (select unread from public.chat_list() where conversation_id = _cid) = 3, 'unread';
  perform public.chat_heartbeat();
  perform public.chat_mark_read(_cid);
  assert (select unread from public.chat_list() where conversation_id = _cid) = 0, 'read';
  begin perform public.chat_edit_message((select id from public.chat_messages where conversation_id = _cid limit 1), 'hack'); assert false, 'cannot edit others';
  exception when sqlstate 'P0002' then null; end;
  raise notice 'PASS read by B';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare r record;
begin
  select * into r from public.chat_list() where conversation_id = current_setting('test.ab')::uuid;
  assert r.other_last_read_at is not null and r.other_last_delivered_at is not null, 'seen and delivered ticks';
  assert (select (chat_user_profile->>'online')::boolean from public.chat_user_profile('00000000-0000-0000-0000-0000000000d2')), 'B online';
  raise notice 'PASS receipts and presence';
end $$;
reset role;

-- Read receipts off / last seen hidden.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
select public.chat_update_settings('{"read_receipts": false, "last_seen_visibility": "nobody", "username": "beta.user", "about": "পড়ছি"}');
do $$ begin
  begin perform public.chat_update_settings('{"username": "hafizul_waqt"}'); assert false, 'reserved username';
  exception when sqlstate '22023' then null; end;
  raise notice 'PASS settings';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  assert (select other_last_read_at from public.chat_list() where conversation_id = current_setting('test.ab')::uuid) is null, 'read receipts hidden';
  assert (select chat_user_profile->>'last_seen_at' from public.chat_user_profile('00000000-0000-0000-0000-0000000000d2')) is null, 'last seen hidden';
  assert (select count(*) from public.chat_search_users('beta.user')) = 1, 'search by username';
  assert (select count(*) from public.chat_search_users('@beta')) = 1, 'search by username prefix';
  assert (select count(*) from public.chat_search_users('Messenger Gam')) = 1, 'search by name';
  assert (select count(*) from public.chat_search_users(current_setting('test.b'))) = 1, 'search by ID';
  assert not exists (select 1 from public.chat_search_users('Messenger') where user_id = auth.uid()), 'not myself';
  perform public.chat_set_contact('00000000-0000-0000-0000-0000000000d2', true, 'বেটা ভাই');
  assert (select nickname from public.chat_contacts_list()) = 'বেটা ভাই', 'contact saved';
  assert (select title from public.chat_list() where conversation_id = current_setting('test.ab')::uuid) = 'বেটা ভাই', 'nickname shown';
  perform public.chat_report('00000000-0000-0000-0000-0000000000d3', null, null, 'spam', 'বারবার মেসেজ');
  assert (select count(*) from public.chat_reports where reporter_id = auth.uid()) = 1, 'report filed';
  raise notice 'PASS search, contacts, reports';
end $$;
reset role;

-- Gamma hides from name search.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
select public.chat_update_settings('{"discoverable_by_name": false}');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_search_users('Messenger Gam')) = 0, 'hidden from name search';
  assert (select count(*) from public.chat_search_users(current_setting('test.c'))) = 1, 'still found by ID';
  raise notice 'PASS discoverability';
end $$;
reset role;

-- ---------- groups ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare _g uuid; _code text; r jsonb;
begin
  _g := public.chat_create_group('পড়ার গ্রুপ', 'ফিজিক্স', array['00000000-0000-0000-0000-0000000000d2'::uuid]);
  perform set_config('test.g', _g::text, false);
  assert public.chat_conversation_info(_g)->>'my_role' = 'owner', 'creator is owner';
  perform public.chat_send_message(_g, 'text', 'সবাইকে স্বাগতম');
  perform public.chat_group_set_role(_g, '00000000-0000-0000-0000-0000000000d2', 'admin');
  _code := public.chat_group_invite(_g);
  perform set_config('test.code', _code, false);
  perform public.chat_group_update(_g, '{"only_admins_send": false, "description": "নতুন বিবরণ"}');
  r := public.chat_conversation_info(_g);
  assert jsonb_array_length(r->'members') = 2 and r->>'invite_code' = _code, 'group info';
  raise notice 'PASS group create';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.notification_jobs where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-0000000000d2'
                 and payload->>'conversation_id' = current_setting('test.g') and payload->>'group_title' = 'পড়ার গ্রুপ'), 'group notification';
  raise notice 'PASS group push';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
do $$
declare _g uuid := current_setting('test.g')::uuid;
begin
  begin perform public.chat_history(_g); assert false, 'non-member cannot read';
  exception when insufficient_privilege then null; end;
  assert (public.chat_group_preview(current_setting('test.code'))->>'member_count')::int = 2, 'invite preview';
  assert public.chat_group_join(current_setting('test.code')) = _g, 'joined by link';
  begin perform public.chat_group_update(_g, '{"title": "hacked"}'); assert false, 'members cannot edit by default';
  exception when insufficient_privilege then null; end;
  begin perform public.chat_group_remove_member(_g, '00000000-0000-0000-0000-0000000000d1'); assert false, 'member cannot remove';
  exception when insufficient_privilege then null; end;
  perform public.chat_send_message(_g, 'text', 'আমিও আছি');
  raise notice 'PASS group join';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare _g uuid := current_setting('test.g')::uuid;
begin
  perform public.chat_group_update(_g, '{"only_admins_send": true}');
  reset role;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
do $$ begin
  begin perform public.chat_send_message(current_setting('test.g')::uuid, 'text', 'x'); assert false, 'only admins send';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS group permissions';
end $$;
reset role;
-- Beta (admin) removes Gamma; Alpha (owner) leaves -> Beta becomes owner.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
select public.chat_group_remove_member(current_setting('test.g')::uuid, '00000000-0000-0000-0000-0000000000d3');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select public.chat_group_leave(current_setting('test.g')::uuid);
reset role;
do $$ begin
  assert not public.is_chat_member(current_setting('test.g')::uuid, '00000000-0000-0000-0000-0000000000d3'), 'removed';
  assert public.chat_member_role(current_setting('test.g')::uuid, '00000000-0000-0000-0000-0000000000d2') = 'owner', 'ownership passed on';
  raise notice 'PASS group membership';
end $$;

-- ---------- calls ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare c public.chat_calls;
begin
  c := public.chat_call_start(current_setting('test.ab')::uuid, 'video');
  assert c.status = 'ringing', 'ringing';
  perform set_config('test.call', c.id::text, false);
  begin perform public.chat_call_signal(c.id, '00000000-0000-0000-0000-0000000000d2', 'hack', '{}'); assert false, 'bad signal kind';
  exception when sqlstate '22023' then null; end;
  raise notice 'PASS call start';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.notification_jobs where kind = 'chat_call' and user_id = '00000000-0000-0000-0000-0000000000d2'
                 and payload->>'call_id' = current_setting('test.call')), 'incoming call push queued';
  raise notice 'PASS call push';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_calls where id = current_setting('test.call')::uuid) = 0, 'outsiders cannot see the call';
  begin perform public.chat_call_join(current_setting('test.call')::uuid); assert false, 'outsider cannot join';
  exception when sqlstate 'P0002' then null; end;
  raise notice 'PASS call privacy';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
do $$
declare c public.chat_calls;
begin
  c := public.chat_call_join(current_setting('test.call')::uuid);
  assert c.status = 'active' and c.answered_at is not null, 'answered';
  perform public.chat_call_signal(c.id, '00000000-0000-0000-0000-0000000000d1', 'answer', '{"sdp":"v=0"}');
  assert (select count(*) from public.chat_call_signals where call_id = c.id) = 1, 'signal stored';
  raise notice 'PASS call join';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  assert (select count(*) from public.chat_call_signals where call_id = current_setting('test.call')::uuid and to_user = auth.uid()) = 1, 'A receives the answer';
  perform public.chat_call_leave(current_setting('test.call')::uuid);
  assert (select status from public.chat_calls where id = current_setting('test.call')::uuid) = 'ended', 'ended';
  assert exists (select 1 from public.chat_history(current_setting('test.ab')::uuid) where kind = 'call'), 'call in chat';
  assert (select count(*) from public.chat_call_history() where call_id = current_setting('test.call')::uuid) = 1, 'call history';
  raise notice 'PASS call end';
end $$;
reset role;

-- Group call: three people, one declines; unanswered ringing expires.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
do $$
declare _g uuid := current_setting('test.g')::uuid; c public.chat_calls;
begin
  perform public.chat_group_add_members(_g, array['00000000-0000-0000-0000-0000000000d1'::uuid, '00000000-0000-0000-0000-0000000000d3'::uuid]);
  c := public.chat_call_start(_g, 'audio');
  perform set_config('test.gcall', c.id::text, false);
  assert (select count(*) from public.chat_call_participants where call_id = c.id) = 3, 'everyone invited';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select public.chat_call_join(current_setting('test.gcall')::uuid);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
select public.chat_call_join(current_setting('test.gcall')::uuid);
reset role;
do $$ begin
  assert (select count(*) from public.chat_call_participants where call_id = current_setting('test.gcall')::uuid and status = 'joined') = 3, 'three in the group call';
  raise notice 'PASS group call';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
set role authenticated;
select public.chat_call_leave(current_setting('test.gcall')::uuid);
reset role;
do $$ begin
  assert (select status from public.chat_calls where id = current_setting('test.gcall')::uuid) = 'active', 'two remain, call continues';
  raise notice 'PASS group call leave';
end $$;
-- Unanswered call times out.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select public.chat_call_leave(current_setting('test.gcall')::uuid);
select set_config('test.miss', (public.chat_call_start(current_setting('test.ab')::uuid, 'audio')).id::text, false);
reset role;
update public.chat_calls set started_at = now() - interval '2 minutes' where id = current_setting('test.miss')::uuid;
update public.chat_call_participants set invited_at = now() - interval '2 minutes' where call_id = current_setting('test.miss')::uuid;
do $$ begin
  perform public.chat_call_expire();
  assert (select status from public.chat_calls where id = current_setting('test.miss')::uuid) = 'missed', 'missed';
  assert (select status from public.notification_jobs where kind = 'chat_call' and payload->>'call_id' = current_setting('test.miss')) = 'cancelled', 'ring cancelled';
  raise notice 'PASS missed call';
end $$;

-- Blocked users cannot call or message.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
select public.chat_set_block('00000000-0000-0000-0000-0000000000d1', true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  begin perform public.chat_call_start(current_setting('test.ab')::uuid, 'audio'); assert false, 'blocked call';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.chat_search_users(current_setting('test.b'))) = 0, 'blocker hidden from search';
  raise notice 'PASS block';
end $$;
reset role;

-- Older messages are still found for live updates; SVG "images" are refused; admins can open support files.
reset role;
insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, created_at)
select current_setting('test.ab')::uuid, '00000000-0000-0000-0000-0000000000d1', 'user', 'text', 'old ' || g, now() - interval '2 days' + g * interval '1 second'
  from generate_series(1, 70) g;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$
declare _old uuid; _cid uuid := current_setting('test.ab')::uuid; _me text := auth.uid()::text;
begin
  select id into _old from public.chat_messages where conversation_id = _cid and body = 'old 1';
  assert (select count(*) from public.chat_message(_old)) = 1, 'old message found by chat_message';
  begin
    perform public.chat_send_message(_cid, 'image', '', jsonb_build_object('path', _cid || '/' || _me || '/x.svg', 'mime', 'image/svg+xml', 'size', 10));
    assert false, 'svg image accepted';
  exception when others then
    if sqlerrm like '%svg image accepted%' then raise; end if;
  end;
  assert public.chat_storage_can(_cid || '/' || _me || '/a.jpg', true), 'member can upload to own folder';
  assert not public.chat_storage_can(_cid || '/00000000-0000-0000-0000-0000000000d2/a.jpg', true), 'cannot upload into someone else folder';
  assert not public.chat_storage_can('not-a-uuid/x/a.jpg', false), 'bad names never raise';
  raise notice 'PASS old messages, svg, storage';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d9');
set role authenticated;
do $$ begin
  assert public.chat_storage_can(current_setting('test.sys_a') || '/00000000-0000-0000-0000-0000000000d1/a.jpg', false), 'admin reads support files';
  assert not public.chat_storage_can(current_setting('test.sys_a') || '/00000000-0000-0000-0000-0000000000d9/a.jpg', true), 'admin cannot write there';
  assert not public.chat_storage_can(current_setting('test.ab') || '/00000000-0000-0000-0000-0000000000d1/a.jpg', false), 'admin cannot read private chats';
  raise notice 'PASS admin support files';
end $$;
reset role;

-- Direct table writes are impossible; anonymous users get nothing.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
do $$ begin
  begin insert into public.chat_reactions (message_id, user_id, emoji) select id, auth.uid(), 'x' from public.chat_messages limit 1; assert false, 'direct write';
  exception when insufficient_privilege then null; end;
  begin insert into public.chat_system_outbox (user_id, source_key) values (auth.uid(), 'x'); assert false, 'outbox write';
  exception when insufficient_privilege then null; end;
  begin perform public.chat_system_flush(1); assert false, 'flush is admin only';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS no direct writes';
end $$;
reset role;
select pg_temp.as_user(null);
set role anon;
do $$ begin
  begin perform public.chat_search_users('09000000000'); assert false, 'anon search';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anon';
end $$;
reset role;

select 'MESSENGER TESTS PASSED' as result;
