-- AL AHSAN NAMAZ Telegram bot: one-time links, account linking, preferences RLS, webhook
-- idempotency, blocking, OAuth single use, admin-only read models and grants.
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
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('d0000000-0000-0000-0000-00000000000a', 'tg-a@example.com', '{"full_name":"TG A"}'),
  ('d0000000-0000-0000-0000-00000000000b', 'tg-b@example.com', '{"full_name":"TG B"}'),
  ('d0000000-0000-0000-0000-0000000000ad', 'tg-admin@example.com', '{"full_name":"TG Admin"}')
on conflict do nothing;
insert into public.user_roles (user_id, role) values ('d0000000-0000-0000-0000-0000000000ad', 'super_admin') on conflict do nothing;

-- ---------------------------------------------------------------- config + enum
do $$
begin
  assert 'telegram' = any(enum_range(null::public.notification_channel)::text[]), 'telegram channel exists';
  perform pg_temp.as_user(null);
  assert (public.tg_public_config()->>'enabled')::boolean, 'public config readable';
  assert not (public.tg_public_config() ? 'templates'), 'public config shows no settings beyond the safe keys';
  assert (select count(*) from public.telegram_content where is_active) >= 15, 'content seeded';
  raise notice 'PASS telegram channel, public config and content';
end $$;

-- ---------------------------------------------------------------- one-time link: create (user), consume (service)
create temp table t_tok (u text, token text);
grant all on t_tok to authenticated, service_role;
do $$
declare _tok text; _r jsonb;
begin
  perform pg_temp.as_user('d0000000-0000-0000-0000-00000000000a');
  select token into _tok from public.tg_create_link_token();
  assert _tok ~ '^[a-f0-9]{64}$', 'token is 64 hex';
  assert (select token_hash from public.telegram_link_tokens where user_id = 'd0000000-0000-0000-0000-00000000000a' order by created_at desc limit 1) = public.tg_hash(_tok), 'only the hash is stored';
  assert not exists (select 1 from public.telegram_link_tokens where token_hash = _tok), 'raw token never stored';
  perform pg_temp.as_service();
  _r := public.tg_consume_link_token(public.tg_hash('f' || repeat('0', 63)), 111, 111, 'a', 'A');
  assert _r->>'error' = 'invalid', 'unknown token rejected';
  _r := public.tg_consume_link_token(public.tg_hash(_tok), 111, 111, 'usera', 'A', 'en');
  assert (_r->>'ok')::boolean, 'valid token links';
  assert exists (select 1 from public.telegram_accounts where user_id = 'd0000000-0000-0000-0000-00000000000a' and telegram_user_id = 111 and is_active), 'account active';
  assert (select language from public.telegram_preferences where user_id = 'd0000000-0000-0000-0000-00000000000a') = 'en', 'preferences created with language';
  assert (select consent_at is not null from public.telegram_preferences where user_id = 'd0000000-0000-0000-0000-00000000000a'), 'consent recorded';
  _r := public.tg_consume_link_token(public.tg_hash(_tok), 111, 111, 'usera', 'A');
  assert _r->>'error' = 'used', 'token is single use';
  -- user B tries to take Telegram user 111
  perform pg_temp.as_user('d0000000-0000-0000-0000-00000000000b');
  select token into _tok from public.tg_create_link_token();
  perform pg_temp.as_service();
  _r := public.tg_consume_link_token(public.tg_hash(_tok), 111, 111, 'usera', 'A');
  assert _r->>'error' = 'linked_other', 'a Telegram account cannot be linked to two website accounts';
  update public.telegram_link_tokens set expires_at = now() - interval '1 second' where token_hash = public.tg_hash(_tok);
  _r := public.tg_consume_link_token(public.tg_hash(_tok), 222, 222, 'userb', 'B');
  assert _r->>'error' = 'expired', 'expired token rejected';
  raise notice 'PASS one-time connect links are hashed, single use, expiring and exclusive';
end $$;

do $$
declare _i int;
begin
  perform pg_temp.as_user('d0000000-0000-0000-0000-00000000000b');
  for _i in 1..4 loop perform public.tg_create_link_token(); end loop;
  begin perform public.tg_create_link_token(); assert false, 'link creation is rate limited'; exception when sqlstate 'P0001' then null; end;
  perform pg_temp.as_user(null);
  begin perform public.tg_create_link_token(); assert false, 'anon cannot create links'; exception when insufficient_privilege then null; end;
  raise notice 'PASS connect links are rate limited and need sign-in';
end $$;

-- ---------------------------------------------------------------- RLS on accounts and preferences
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$
begin
  assert (select count(*) from public.telegram_accounts) = 0, 'user B sees no other accounts';
  assert (select count(*) from public.telegram_preferences) = 0, 'user B sees no other preferences';
  update public.telegram_preferences set fajr = false where user_id = 'd0000000-0000-0000-0000-00000000000a';
  begin perform count(*) from public.telegram_link_tokens; assert false, 'link tokens not readable'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.telegram_oauth_states; assert false, 'oauth states not readable'; exception when insufficient_privilege then null; end;
  begin insert into public.telegram_accounts (user_id, telegram_user_id, chat_id) values ('d0000000-0000-0000-0000-00000000000b', 9, 9); assert false, 'users cannot insert accounts'; exception when insufficient_privilege then null; end;
  begin perform public.tg_consume_link_token('x', 1, 1, null, null); assert false, 'users cannot consume tokens'; exception when insufficient_privilege then null; end;
  begin perform public.tg_set_blocked(111, true); assert false, 'users cannot block'; exception when insufficient_privilege then null; end;
  begin perform public.tg_admin_overview(); assert false, 'users cannot read the admin overview'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select fajr from public.telegram_preferences where user_id = 'd0000000-0000-0000-0000-00000000000a'), 'other user''s preferences unchanged';
  raise notice 'PASS RLS: users see and change only their own Telegram rows';
end $$;

select pg_temp.as_user('d0000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$
begin
  assert (select count(*) from public.telegram_accounts) = 1, 'owner sees own account';
  update public.telegram_preferences set asr = false, daily_content = true where user_id = 'd0000000-0000-0000-0000-00000000000a';
  assert not (select asr from public.telegram_preferences), 'owner updates own preferences';
  begin update public.telegram_preferences set consent_at = null; assert false, 'consent column not writable'; exception when insufficient_privilege then null; end;
  assert (public.tg_my_status()->>'connected')::boolean, 'status says connected';
  assert public.tg_my_status()->>'username' = 'usera', 'status shows username';
  assert not (public.tg_my_status() ? 'chat_id'), 'status hides chat id';
end $$;
reset role;
do $$ begin raise notice 'PASS owner manages preferences; consent is server-side'; end $$;

-- ---------------------------------------------------------------- webhook idempotency + flood limit + block
do $$
declare _r jsonb; _i int;
begin
  perform pg_temp.as_service();
  _r := public.tg_register_update(1001, 111, 'message', 'namaz');
  assert (_r->>'fresh')::boolean, 'first delivery fresh';
  _r := public.tg_register_update(1001, 111, 'message', 'namaz');
  assert not (_r->>'fresh')::boolean, 'redelivery is a duplicate';
  for _i in 1..31 loop _r := public.tg_register_update(2000 + _i, 333, 'message', 'help'); end loop;
  assert (_r->>'rate_limited')::boolean, 'flood limit after 30 updates a minute';
  insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key)
  values ('d0000000-0000-0000-0000-00000000000a', 'telegram', 'tg_prayer', 'tg_prayer', '{"prayer":"asr"}', now() + interval '1 hour', 'tg-test-1');
  perform public.tg_set_blocked(111, true);
  assert (select blocked_at is not null from public.telegram_accounts where telegram_user_id = 111 and is_active), 'blocked recorded';
  assert (select status from public.notification_jobs where idempotency_key = 'tg-test-1') = 'cancelled', 'pending Telegram jobs cancelled on block';
  perform public.tg_set_blocked(111, false);
  assert (select blocked_at is null from public.telegram_accounts where telegram_user_id = 111 and is_active), 'unblock clears';
  raise notice 'PASS webhook updates processed once, flood limited, blocks handled';
end $$;

-- ---------------------------------------------------------------- OAuth state and pending login are single use
do $$
declare _r jsonb;
begin
  perform pg_temp.as_service();
  insert into public.telegram_oauth_states (state_hash, code_verifier, nonce, purpose, client_hash, expires_at)
  values ('s1', 'v1', 'n1', 'login', 'c1', now() + interval '10 minutes'), ('s2', 'v2', 'n2', 'login', 'c2', now() - interval '1 second');
  _r := public.tg_take_oauth_state('s1');
  assert _r->>'code_verifier' = 'v1' and _r->>'nonce' = 'n1', 'state returns verifier and nonce';
  assert public.tg_take_oauth_state('s1') is null, 'state is single use';
  assert public.tg_take_oauth_state('s2') is null, 'expired state rejected';
  insert into public.telegram_pending_logins (ticket_hash, subject, telegram_user_id, client_hash, expires_at) values ('t1', 'sub1', 444, 'c1', now() + interval '15 minutes');
  _r := public.tg_take_pending_login('t1');
  assert _r->>'subject' = 'sub1' and not (_r ? 'ticket_hash'), 'pending login returned once, without its hash';
  assert public.tg_take_pending_login('t1') is null, 'pending login single use';
  _r := public.tg_link_chat_from_login('d0000000-0000-0000-0000-00000000000b', 111, 'x', 'X');
  assert _r->>'error' = 'linked_other', 'login cannot steal a chat linked to someone else';
  _r := public.tg_link_chat_from_login('d0000000-0000-0000-0000-00000000000b', 555, 'userb', 'B');
  assert (_r->>'ok')::boolean and exists (select 1 from public.telegram_accounts where user_id = 'd0000000-0000-0000-0000-00000000000b' and chat_id = 555 and is_active), 'login with bot access links chat';
  raise notice 'PASS OAuth state, pending logins and login-linked chats';
end $$;

-- ---------------------------------------------------------------- admin
do $$
declare _o jsonb; _s jsonb;
begin
  perform pg_temp.as_user('d0000000-0000-0000-0000-0000000000ad');
  _o := public.tg_admin_overview();
  assert (_o->>'connected')::int = 2, 'two connected';
  assert (select count(*) from public.tg_admin_users(null, 50, 0)) = 2, 'admin lists users';
  assert (select count(*) from public.tg_admin_users('userb', 50, 0)) = 1, 'admin searches by username';
  _s := public.tg_admin_save_settings('{"enabled":false,"prayers":{"isha":false},"daily_timetable_time":"05:30","templates":{"prayer_bn":"{prayer} {time}"}}');
  assert not (_s->>'enabled')::boolean and not (_s->'prayers'->>'isha')::boolean and (_s->'prayers'->>'fajr')::boolean, 'settings merged';
  assert _s->'templates'->>'prayer_en' is not null, 'untouched template kept';
  begin perform public.tg_admin_save_settings('{"daily_content_time":"25:00"}'); assert false, 'bad time rejected'; exception when sqlstate '22023' then null; end;
  begin perform public.tg_admin_save_settings('{"templates":{"prayer_bn":"x"}}'); assert false, 'too short template rejected'; exception when sqlstate '22023' then null; end;
  assert exists (select 1 from public.admin_audit_logs where action = 'telegram_settings'), 'settings audited';
  assert public.tg_admin_disconnect('d0000000-0000-0000-0000-00000000000b'), 'admin disconnects';
  assert not exists (select 1 from public.telegram_accounts where user_id = 'd0000000-0000-0000-0000-00000000000b' and is_active), 'B disconnected';
  assert exists (select 1 from public.admin_audit_logs where action = 'telegram_disconnect'), 'disconnect audited';
  perform public.tg_admin_save_settings('{"enabled":true,"prayers":{"isha":true}}');
  raise notice 'PASS admin overview, search, validated settings and audited disconnect';
end $$;

-- ---------------------------------------------------------------- user disconnect + announcements channel
do $$
begin
  perform pg_temp.as_user('d0000000-0000-0000-0000-00000000000a');
  assert public.tg_disconnect(), 'user disconnects';
  assert not (public.tg_my_status()->>'connected')::boolean, 'status disconnected';
  assert public.tg_my_status()->>'last_disconnected_at' is not null, 'disconnect time shown';
  perform pg_temp.as_service();
  insert into public.announcements (title_bn, body_bn, channels, starts_at, is_published) values ('t', 'b', array['telegram', 'push'], now(), false);
  begin insert into public.announcements (title_bn, body_bn, channels) values ('t', 'b', array['fax']); assert false, 'unknown channel rejected'; exception when check_violation then null; end;
  perform public.tg_cleanup();
  raise notice 'PASS user disconnect, Telegram announcements, cleanup';
end $$;

do $$ begin raise notice 'PASSED telegram_test'; end $$;
