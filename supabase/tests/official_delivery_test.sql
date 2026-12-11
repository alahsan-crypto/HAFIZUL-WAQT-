-- Official HAFIZUL WAQT account (20261215000100, changed by 20261223000100): engine messages are
-- saved once in the Notification Center and never copied into the official chat; nobody can post
-- as the system; per-category sound switches.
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

-- ---------- prayer reminder: one Notification Center row, no copy in the official chat (20261223000100) ----------
do $$
declare _u uuid := '00000000-0000-0000-0000-0000000000f1'; _n uuid; _n2 uuid; _cid uuid;
begin
  _n := public.inbox_record(_u, _u || ':prayer:2026-12-15:fajr:10', 'prayer_reminder', 'ফজরের নামাজ', '১০ মিনিট পরে ফজরের আজান', '/namaz', null, null,
                            '{"prayer":"fajr"}'::jsonb, '[{"label":"নামাজ পড়েছি","url":"/namaz/tracker"}]'::jsonb);
  _n2 := public.inbox_record(_u, _u || ':prayer:2026-12-15:fajr:10', 'prayer_reminder', 'ফজরের নামাজ', '১০ মিনিট পরে ফজরের আজান', '/namaz', 'push', null, '{}'::jsonb, '[]'::jsonb);
  assert _n = _n2, 'same inbox row';
  assert (select count(*) from public.in_app_notifications where user_id = _u) = 1, 'one notification';
  assert jsonb_array_length((select actions from public.in_app_notifications where id = _n)) = 1, 'buttons kept';
  assert (select count(*) from public.chat_system_outbox where user_id = _u) = 0, 'not queued for chat';
  assert not exists (select 1 from public.chat_system_link(_n)), 'no chat deep link (push opens the notification link)';
  _cid := public.chat_system_conversation(_u);          -- the official chat still exists for support messages
  assert (select count(*) from public.chat_messages where conversation_id = _cid and notify_key like 'outbox:%') = 0, 'no chat copy';
  perform set_config('test.cid', _cid::text, false);
  raise notice 'PASS engine message saved once (Notification Center only)';
end $$;

-- ---------- notification answer stays in attendance/routine, no chat copy ----------
do $$ begin
  assert public.chat_system_record_answer('00000000-0000-0000-0000-0000000000f1', '✅ সম্পন্ন হয়েছে', 'hw:occ-1:done', '{"action":"done"}'::jsonb) is null, 'no chat copy';
  assert not exists (select 1 from public.chat_messages where notify_key like 'answer:%'), 'nothing saved in chat';
  raise notice 'PASS notification answer not copied to chat';
end $$;

-- ---------- existing copies are hidden by the migration (re-run on purpose) ----------
do $$
declare _u uuid := '00000000-0000-0000-0000-0000000000f2'; _cid uuid; _m uuid;
begin
  _cid := public.chat_system_conversation(_u);
  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, notify_key)
  values (_cid, null, 'system', 'system', 'old copy', 'outbox:inbox:' || _u || ':legacy') returning id into _m;
  insert into public.chat_hidden_messages (user_id, message_id)
  select c.system_user_id, m.id from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
   where c.kind = 'system' and m.notify_key like 'outbox:inbox:%' on conflict do nothing;
  assert exists (select 1 from public.chat_hidden_messages where user_id = _u and message_id = _m), 'old copy hidden';
  assert exists (select 1 from public.chat_messages where id = _m), 'not deleted';
  raise notice 'PASS old copies hidden, not deleted';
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
