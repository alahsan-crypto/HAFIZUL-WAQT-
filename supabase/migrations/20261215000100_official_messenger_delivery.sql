-- =====================================================================
-- HAFIZUL WAQT: every engine message is a Messenger message from the official account.
--
-- * Prayer, routine, reminder and system messages are saved in the user's private chat with
--   the official HAFIZUL WAQT account (Customer ID 09000000000) before any push goes out.
--   The existing pipeline is reused (in_app_notifications -> chat_system_outbox ->
--   chat_messages, unique keys, retries, failure tracking). No new engine or scheduler.
-- * engine_delivery is switched back to 'mirror'. The Notification Center keeps working as a
--   delivery-history view; the official chat is the main place users read these messages.
-- * Per-category notification sound switches (prayer / routine / official / messages).
-- * chat_system_link(inbox id): conversation + message id for the push deep link.
-- * chat_system_record_answer(): a one-tap answer from a notification is also saved in the
--   official chat as the user's own reply (server only; nobody can post as the system).
-- Idempotent; existing data is kept.
-- =====================================================================

update public.platform_settings
   set value = value || jsonb_build_object('engine_delivery', 'mirror', 'official_messenger_delivery', true), updated_at = now()
 where key = 'messenger' and coalesce(value->>'official_messenger_delivery', 'false') <> 'true';

-- Per-category sounds live in their own table: chat_settings is built with a fixed row()
-- constructor in chat_setting(), so adding columns to it would break that helper.
create table if not exists public.chat_sound_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  sound_prayer boolean not null default true,
  sound_routine boolean not null default true,
  sound_system boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.chat_sound_settings enable row level security;
drop policy if exists chat_sound_settings_own on public.chat_sound_settings;
create policy chat_sound_settings_own on public.chat_sound_settings for select to authenticated using (user_id = auth.uid());
do $$ begin
  revoke all on public.chat_sound_settings from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on public.chat_sound_settings from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.chat_sound_settings from authenticated;
    grant select on public.chat_sound_settings to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.chat_sound_settings to service_role;
  end if;
end $$;

create index if not exists idx_chat_outbox_inbox on public.chat_system_outbox ((meta->>'inbox_id'));

-- Deep link for one engine message (service role only).
create or replace function public.chat_system_link(_inbox uuid)
returns table (conversation_id uuid, message_id uuid)
language sql stable security definer set search_path = public as $$
  select m.conversation_id, m.id
    from public.chat_system_outbox o
    join public.chat_messages m on m.id = o.message_id
   where o.meta->>'inbox_id' = _inbox::text and o.status = 'delivered'
   limit 1
$$;

-- A notification answer ("সম্পন্ন হয়েছে", "পরে করব", "নামাজ পড়েছি") saved in the official chat
-- as the user's reply. Server only (signed links are verified in the Edge Function first).
create or replace function public.chat_system_record_answer(_user uuid, _text text, _key text, _meta jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare _cid uuid; _m public.chat_messages; _body text := left(btrim(coalesce(_text, '')), 500);
begin
  if _user is null or _body = '' then return null; end if;
  _cid := public.chat_system_conversation(_user);
  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, notify_key, meta)
  values (_cid, _user, 'user', 'text', _body,
          case when nullif(_key, '') is null then null else 'answer:' || _user::text || ':' || left(_key, 300) end,
          coalesce(_meta, '{}'::jsonb) || jsonb_build_object('via', 'notification_action'))
  on conflict (notify_key) where notify_key is not null do nothing
  returning * into _m;
  if _m.id is null then return null; end if;
  update public.chat_conversations set last_message_at = _m.created_at, last_message_preview = left(_body, 140),
         last_sender_id = _user, updated_at = now() where id = _cid;
  -- The user wrote it from the notification, so it is already read on their side.
  update public.chat_members set last_read_at = greatest(coalesce(last_read_at, '-infinity'), _m.created_at)
   where conversation_id = _cid and user_id = _user;
  return _m.id;
end $$;

create or replace function public.chat_get_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _s public.chat_settings;
begin
  _s := public.chat_setting(_me);
  return to_jsonb(_s)
    || coalesce((select jsonb_build_object('sound_prayer', x.sound_prayer, 'sound_routine', x.sound_routine, 'sound_system', x.sound_system)
                   from public.chat_sound_settings x where x.user_id = _me),
                jsonb_build_object('sound_prayer', true, 'sound_routine', true, 'sound_system', true))
    || jsonb_build_object('member_id', (select member_id from public.profiles where id = _me),
    'full_name', (select full_name from public.profiles where id = _me), 'avatar_url', (select avatar_url from public.profiles where id = _me),
    'is_admin', public.is_admin(_me), 'official_member_id', public.chat_system_member_id());
end $$;

create or replace function public.chat_update_settings(_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _u text;
begin
  _patch := coalesce(_patch, '{}'::jsonb);
  insert into public.chat_settings (user_id) values (_me) on conflict do nothing;
  if _patch ? 'username' then
    _u := nullif(lower(btrim(_patch->>'username')), '');
    if _u is not null and (_u !~ '^[a-z0-9_.]{3,30}$') then raise exception 'ইউজারনেম ৩–৩০ অক্ষরের হবে: a-z, 0-9, _ বা .' using errcode = '22023'; end if;
    if _u is not null and (_u like 'hafizul%' or _u like '%admin%' or _u like '%waqt%' or _u in ('support', 'official', 'system', 'alahsan')) then
      raise exception 'এই ইউজারনেম সংরক্ষিত' using errcode = '22023';
    end if;
    if _u is not null and exists (select 1 from public.chat_settings where lower(username) = _u and user_id <> _me) then
      raise exception 'এই ইউজারনেম আগে থেকেই নেওয়া' using errcode = '23505';
    end if;
    update public.chat_settings set username = _u where user_id = _me;
  end if;
  update public.chat_settings set
    about = case when _patch ? 'about' then nullif(left(btrim(_patch->>'about'), 200), '') else about end,
    last_seen_visibility = coalesce(case when _patch->>'last_seen_visibility' in ('everyone', 'contacts', 'nobody') then _patch->>'last_seen_visibility' end, last_seen_visibility),
    group_add = coalesce(case when _patch->>'group_add' in ('everyone', 'contacts') then _patch->>'group_add' end, group_add),
    read_receipts = coalesce((_patch->>'read_receipts')::boolean, read_receipts),
    discoverable_by_name = coalesce((_patch->>'discoverable_by_name')::boolean, discoverable_by_name),
    notify_messages = coalesce((_patch->>'notify_messages')::boolean, notify_messages),
    notify_groups = coalesce((_patch->>'notify_groups')::boolean, notify_groups),
    notify_calls = coalesce((_patch->>'notify_calls')::boolean, notify_calls),
    sound = coalesce((_patch->>'sound')::boolean, sound),
    vibrate = coalesce((_patch->>'vibrate')::boolean, vibrate),
    previews = coalesce((_patch->>'previews')::boolean, previews),
    updated_at = now()
  where user_id = _me;
  if _patch ?| array['sound_prayer', 'sound_routine', 'sound_system'] then
    insert into public.chat_sound_settings (user_id) values (_me) on conflict do nothing;
    update public.chat_sound_settings set
      sound_prayer = coalesce((_patch->>'sound_prayer')::boolean, sound_prayer),
      sound_routine = coalesce((_patch->>'sound_routine')::boolean, sound_routine),
      sound_system = coalesce((_patch->>'sound_system')::boolean, sound_system),
      updated_at = now()
    where user_id = _me;
  end if;
  return public.chat_get_settings();
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.chat_system_link(uuid)', 'public.chat_system_record_answer(uuid, text, text, jsonb)'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  foreach f in array array['public.chat_get_settings()', 'public.chat_update_settings(jsonb)'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end $$;
