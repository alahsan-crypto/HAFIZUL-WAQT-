-- Al Ahsan Messenger: a WhatsApp-like messenger at /messages inside HAFIZUL WAQT.
-- Builds on 20261212000100_hafizul_waqt_messenger.sql (direct chats) and keeps it working.
--
--  1) Customer IDs: "09" + 9 digits (09000001002). The number of every existing ID stays the
--     same (HW-001002 -> 09000001002); new users get the next number from the same atomic
--     sequence. 09000000000 is reserved for the official HAFIZUL WAQT system account.
--  2) Richer chats: groups, media/voice/files, replies, forwards, edits, reactions, delivered
--     and seen ticks, pin/archive/clear, delete for me, contacts, reports, privacy settings.
--  3) Calls: WebRTC call records, participants and signaling rows (Realtime), call history.
--  4) Official system account: a protected virtual account (no login exists for it). Every
--     user has one private conversation with it.
--  5) Engine delivery: every notification the existing engine records in the bell inbox is
--     also placed in the user's system conversation through a queue with unique keys,
--     retries and failure tracking. The engine itself is not changed and never fails
--     because of the messenger. Admins answer users' replies from the support inbox.
-- Safe to run more than once.

-- =====================================================================
-- 1) Customer IDs
-- =====================================================================
create or replace function public.normalize_member_id(_id text)
returns text language sql immutable set search_path = public as $$
  select case
    when v = '' then v
    when v ~ '^09[0-9]{9}$' then v
    when v ~ '^9[0-9]{9}$' then '0' || v                      -- leading zero lost (e.g. typed as a number)
    when v ~ '^\+?8809[0-9]{9}$' then right(v, 11)
    when v ~ '^[0-9]{1,9}$' then '09' || lpad(v, 9, '0')
    when v ~ '^(HW|AA)-?[0-9]{1,9}$' then '09' || lpad(regexp_replace(v, '^(HW|AA)-?', ''), 9, '0')
    else v end
  from (select upper(regexp_replace(coalesce(_id, ''), '\s', '', 'g')) as v) s
$$;

alter table public.profiles disable trigger trg_guard_member_id;
update public.profiles set member_id = public.normalize_member_id(member_id)
 where member_id ~ '^(HW|AA)-[0-9]{1,9}$';
-- Every user always has an ID (also users created before IDs existed).
update public.profiles set member_id = '09' || lpad(nextval('public.member_id_seq')::text, 9, '0') where member_id is null;
alter table public.profiles enable trigger trg_guard_member_id;
alter table public.profiles alter column member_id set default ('09' || lpad(nextval('public.member_id_seq')::text, 9, '0'));
-- The sequence never hands out 0, so 09000000000 can only ever be the system account.
alter sequence public.member_id_seq minvalue 1;
do $$ begin
  alter table public.profiles add constraint profiles_member_id_not_system check (member_id is distinct from '09000000000');
exception when duplicate_object then null; end $$;

create or replace function public.chat_system_member_id() returns text language sql immutable as $$ select '09000000000'::text $$;

-- =====================================================================
-- 2) Tables (additive changes to the existing chat tables + new ones)
-- =====================================================================
alter table public.chat_conversations
  add column if not exists kind text not null default 'direct',
  add column if not exists title text,
  add column if not exists description text,
  add column if not exists avatar_path text,
  add column if not exists invite_code text,
  add column if not exists only_admins_send boolean not null default false,
  add column if not exists only_admins_edit boolean not null default true,
  add column if not exists system_user_id uuid references auth.users(id) on delete cascade,
  add column if not exists admin_read_at timestamptz,
  add column if not exists support_status text not null default 'open',
  add column if not exists last_user_message_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();
do $$ begin
  alter table public.chat_conversations add constraint chat_conversations_kind_check check (kind in ('direct', 'group', 'system'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chat_conversations add constraint chat_conversations_support_check check (support_status in ('open', 'closed'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chat_conversations add constraint chat_conversations_title_check check (title is null or char_length(title) <= 100);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chat_conversations add constraint chat_conversations_desc_check check (description is null or char_length(description) <= 1000);
exception when duplicate_object then null; end $$;
create unique index if not exists uq_chat_conv_invite on public.chat_conversations (invite_code) where invite_code is not null;
create unique index if not exists uq_chat_conv_system on public.chat_conversations (system_user_id) where kind = 'system';
create index if not exists idx_chat_conv_support on public.chat_conversations (last_user_message_at desc) where kind = 'system';

alter table public.chat_members
  add column if not exists role text not null default 'member',
  add column if not exists pinned_at timestamptz,
  add column if not exists archived_at timestamptz,
  add column if not exists cleared_at timestamptz,
  add column if not exists last_delivered_at timestamptz,
  add column if not exists added_by uuid references auth.users(id) on delete set null;
do $$ begin
  alter table public.chat_members add constraint chat_members_role_check check (role in ('member', 'admin', 'owner'));
exception when duplicate_object then null; end $$;

alter table public.chat_messages
  add column if not exists kind text not null default 'text',
  add column if not exists sender_kind text not null default 'user',
  add column if not exists attachment jsonb,
  add column if not exists reply_to uuid references public.chat_messages(id) on delete set null,
  add column if not exists forwarded boolean not null default false,
  add column if not exists edited_at timestamptz,
  add column if not exists client_id text,
  add column if not exists notify_key text,
  add column if not exists meta jsonb not null default '{}'::jsonb;
alter table public.chat_messages drop constraint if exists chat_messages_body_check;
do $$ begin
  alter table public.chat_messages add constraint chat_messages_body_check check (
    deleted_at is not null
    or (char_length(body) <= 4000 and (char_length(body) >= 1 or attachment is not null or kind in ('system', 'notice', 'call'))));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chat_messages add constraint chat_messages_kind_check check (kind in ('text', 'image', 'video', 'audio', 'voice', 'file', 'system', 'notice', 'call'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chat_messages add constraint chat_messages_sender_kind_check check (sender_kind in ('user', 'system', 'admin'));
exception when duplicate_object then null; end $$;
create unique index if not exists uq_chat_messages_client on public.chat_messages (conversation_id, sender_id, client_id) where client_id is not null;
create unique index if not exists uq_chat_messages_notify on public.chat_messages (notify_key) where notify_key is not null;
create index if not exists idx_chat_messages_reply on public.chat_messages (reply_to) where reply_to is not null;

-- Which admin answered (never shown to users; the user sees "HAFIZUL WAQT").
create table if not exists public.chat_admin_replies (
  message_id uuid primary key references public.chat_messages(id) on delete cascade,
  admin_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_reactions (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.chat_hidden_messages (
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

create table if not exists public.chat_contacts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references auth.users(id) on delete cascade,
  nickname text check (nickname is null or char_length(nickname) <= 80),
  created_at timestamptz not null default now(),
  primary key (owner_id, contact_id),
  check (owner_id <> contact_id)
);
create index if not exists idx_chat_contacts_contact on public.chat_contacts (contact_id);

create table if not exists public.chat_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid references auth.users(id) on delete cascade,
  conversation_id uuid references public.chat_conversations(id) on delete set null,
  message_id uuid references public.chat_messages(id) on delete set null,
  reason text not null check (reason in ('spam', 'abuse', 'impersonation', 'inappropriate', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_chat_reports_status on public.chat_reports (status, created_at desc);

create table if not exists public.chat_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text check (username is null or username ~ '^[a-z0-9_.]{3,30}$'),
  about text check (about is null or char_length(about) <= 200),
  last_seen_visibility text not null default 'everyone' check (last_seen_visibility in ('everyone', 'contacts', 'nobody')),
  read_receipts boolean not null default true,
  discoverable_by_name boolean not null default true,
  group_add text not null default 'everyone' check (group_add in ('everyone', 'contacts')),
  notify_messages boolean not null default true,
  notify_groups boolean not null default true,
  notify_calls boolean not null default true,
  sound boolean not null default true,
  vibrate boolean not null default true,
  previews boolean not null default true,
  last_seen_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_chat_settings_username on public.chat_settings (lower(username)) where username is not null;
create index if not exists idx_profiles_name_search on public.profiles (lower(full_name));

create table if not exists public.chat_calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  kind text not null check (kind in ('audio', 'video')),
  started_by uuid references auth.users(id) on delete set null,
  status text not null default 'ringing' check (status in ('ringing', 'active', 'ended', 'missed', 'declined', 'failed')),
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  end_reason text
);
create index if not exists idx_chat_calls_conv on public.chat_calls (conversation_id, started_at desc);
create index if not exists idx_chat_calls_open on public.chat_calls (status, started_at) where status in ('ringing', 'active');

create table if not exists public.chat_call_participants (
  call_id uuid not null references public.chat_calls(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'ringing' check (status in ('ringing', 'joined', 'left', 'declined', 'missed')),
  invited_at timestamptz not null default now(),
  joined_at timestamptz,
  left_at timestamptz,
  muted boolean not null default false,
  camera_off boolean not null default false,
  primary key (call_id, user_id)
);
create index if not exists idx_chat_call_part_user on public.chat_call_participants (user_id, invited_at desc);

create table if not exists public.chat_call_signals (
  id bigint generated always as identity primary key,
  call_id uuid not null references public.chat_calls(id) on delete cascade,
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('offer', 'answer', 'ice', 'bye')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_chat_call_signals_to on public.chat_call_signals (to_user, call_id, id);
create index if not exists idx_chat_call_signals_age on public.chat_call_signals (created_at);

-- Engine -> Messenger delivery queue (one row per engine notification, unique source key).
create table if not exists public.chat_system_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_key text not null unique,
  source_kind text,
  title text,
  body text,
  link text,
  actions jsonb not null default '[]'::jsonb,
  meta jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'skipped')),
  attempts int not null default 0,
  last_error text,
  message_id uuid references public.chat_messages(id) on delete set null,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists idx_chat_outbox_due on public.chat_system_outbox (next_attempt_at) where status = 'pending';
create index if not exists idx_chat_outbox_user on public.chat_system_outbox (user_id, created_at desc);

insert into public.platform_settings (key, value, is_public)
values ('messenger', jsonb_build_object('engine_delivery', 'mirror', 'max_upload_mb', 25, 'max_group_members', 256), false)
on conflict (key) do nothing;

-- =====================================================================
-- 3) RLS + grants (reads through RLS; every write goes through functions)
-- =====================================================================
create or replace function public.chat_call_member(_call uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_calls c join public.chat_members m on m.conversation_id = c.conversation_id
                  where c.id = _call and m.user_id = _uid)
$$;

alter table public.chat_admin_replies enable row level security;
alter table public.chat_reactions enable row level security;
alter table public.chat_hidden_messages enable row level security;
alter table public.chat_contacts enable row level security;
alter table public.chat_reports enable row level security;
alter table public.chat_settings enable row level security;
alter table public.chat_calls enable row level security;
alter table public.chat_call_participants enable row level security;
alter table public.chat_call_signals enable row level security;
alter table public.chat_system_outbox enable row level security;

drop policy if exists chat_reactions_members on public.chat_reactions;
create policy chat_reactions_members on public.chat_reactions for select to authenticated
  using (exists (select 1 from public.chat_messages m where m.id = message_id and public.is_chat_member(m.conversation_id, auth.uid())));
drop policy if exists chat_hidden_own on public.chat_hidden_messages;
create policy chat_hidden_own on public.chat_hidden_messages for select to authenticated using (user_id = auth.uid());
drop policy if exists chat_contacts_own on public.chat_contacts;
create policy chat_contacts_own on public.chat_contacts for select to authenticated using (owner_id = auth.uid());
drop policy if exists chat_reports_own on public.chat_reports;
create policy chat_reports_own on public.chat_reports for select to authenticated using (reporter_id = auth.uid() or public.is_admin(auth.uid()));
drop policy if exists chat_settings_own on public.chat_settings;
create policy chat_settings_own on public.chat_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists chat_calls_members on public.chat_calls;
create policy chat_calls_members on public.chat_calls for select to authenticated using (public.is_chat_member(conversation_id, auth.uid()));
drop policy if exists chat_call_part_members on public.chat_call_participants;
create policy chat_call_part_members on public.chat_call_participants for select to authenticated using (public.chat_call_member(call_id, auth.uid()));
drop policy if exists chat_call_signals_own on public.chat_call_signals;
create policy chat_call_signals_own on public.chat_call_signals for select to authenticated using (to_user = auth.uid() or from_user = auth.uid());
drop policy if exists chat_outbox_own on public.chat_system_outbox;
create policy chat_outbox_own on public.chat_system_outbox for select to authenticated using (user_id = auth.uid() or public.is_admin(auth.uid()));
-- chat_admin_replies: no policy -> only security-definer functions and the server read it.

do $$
declare t text;
begin
  foreach t in array array['chat_admin_replies', 'chat_reactions', 'chat_hidden_messages', 'chat_contacts', 'chat_reports',
                           'chat_settings', 'chat_calls', 'chat_call_participants', 'chat_call_signals', 'chat_system_outbox'] loop
    execute format('revoke all on public.%I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on public.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on public.%I from authenticated', t);
      if t <> 'chat_admin_replies' then execute format('grant select on public.%I to authenticated', t); end if;
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;

-- =====================================================================
-- 4) Helpers
-- =====================================================================
create or replace function public.chat_setting(_uid uuid)
returns public.chat_settings language sql stable security definer set search_path = public as $$
  select coalesce((select s from public.chat_settings s where s.user_id = _uid),
                  row(_uid, null, null, 'everyone', true, true, 'everyone', true, true, true, true, true, true, null, now())::public.chat_settings)
$$;

create or replace function public.chat_is_blocked_between(_a uuid, _b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_blocks where (blocker_id = _a and blocked_id = _b) or (blocker_id = _b and blocked_id = _a))
$$;

create or replace function public.chat_member_role(_cid uuid, _uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.chat_members where conversation_id = _cid and user_id = _uid
$$;

create or replace function public.chat_display_name(_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(btrim(full_name), ''), member_id, 'ব্যবহারকারী') from public.profiles where id = _uid
$$;

-- Short text for chat lists and notifications ("📷 ছবি", "🎤 ভয়েস মেসেজ").
create or replace function public.chat_preview(_kind text, _body text, _attachment jsonb)
returns text language sql immutable set search_path = public as $$
  select left(regexp_replace(case
    when _kind = 'image' then '📷 ' || coalesce(nullif(btrim(_body), ''), 'ছবি')
    when _kind = 'video' then '🎬 ' || coalesce(nullif(btrim(_body), ''), 'ভিডিও')
    when _kind = 'voice' then '🎤 ভয়েস মেসেজ'
    when _kind = 'audio' then '🎵 ' || coalesce(nullif(btrim(_body), ''), _attachment->>'name', 'অডিও')
    when _kind = 'file' then '📄 ' || coalesce(nullif(btrim(_body), ''), _attachment->>'name', 'ফাইল')
    else coalesce(_body, '') end, '\s+', ' ', 'g'), 140)
$$;

-- Online / last seen as this viewer may see it.
create or replace function public.chat_last_seen_for(_viewer uuid, _uid uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select case
    when s.last_seen_visibility = 'everyone' then s.last_seen_at
    when s.last_seen_visibility = 'contacts' and exists (select 1 from public.chat_contacts c where c.owner_id = _uid and c.contact_id = _viewer) then s.last_seen_at
    else null end
  from public.chat_setting(_uid) s
  where not public.chat_is_blocked_between(_viewer, _uid)
$$;

-- The user's private conversation with the official HAFIZUL WAQT account (created on first use).
create or replace function public.chat_system_conversation(_uid uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _cid uuid;
begin
  if _uid is null then return null; end if;
  select id into _cid from public.chat_conversations where kind = 'system' and system_user_id = _uid;
  if _cid is null then
    insert into public.chat_conversations (kind, system_user_id, created_by, title)
    values ('system', _uid, _uid, 'HAFIZUL WAQT')
    on conflict (system_user_id) where kind = 'system' do nothing
    returning id into _cid;
    if _cid is null then select id into _cid from public.chat_conversations where kind = 'system' and system_user_id = _uid; end if;
  end if;
  insert into public.chat_members (conversation_id, user_id, role) values (_cid, _uid, 'member') on conflict do nothing;
  return _cid;
end $$;

-- Queue a push ring for a new message (one waiting ring per chat; newer messages update it).
create or replace function public.chat_enqueue_ring(_msg public.chat_messages, _sender_name text, _sender_mid text, _exclude uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; _conv public.chat_conversations; _preview text; _title text;
begin
  select * into _conv from public.chat_conversations where id = _msg.conversation_id;
  _preview := public.chat_preview(_msg.kind, _msg.body, _msg.attachment);
  for r in
    select m.user_id, coalesce(p.preferred_language, 'bn') as lang, s.notify_messages, s.notify_groups, s.previews
      from public.chat_members m
      left join public.profiles p on p.id = m.user_id
      cross join lateral public.chat_setting(m.user_id) s
     where m.conversation_id = _msg.conversation_id and m.user_id is distinct from _exclude and not m.muted
  loop
    continue when _conv.kind = 'group' and not r.notify_groups;
    continue when _conv.kind <> 'group' and not r.notify_messages;
    continue when _exclude is not null and public.chat_is_blocked_between(r.user_id, _exclude);
    _title := case when _conv.kind = 'group' then coalesce(_conv.title, 'গ্রুপ') else null end;
    update public.notification_jobs
       set payload = payload || jsonb_build_object('message_id', _msg.id, 'preview', case when r.previews then _preview else null end,
                                                   'sent_at', _msg.created_at, 'sender_name', _sender_name,
                                                   'count', coalesce((payload->>'count')::int, 1) + 1),
           updated_at = now()
     where user_id = r.user_id and kind = 'chat_message' and status = 'pending' and locked_at is null
       and payload->>'conversation_id' = _msg.conversation_id::text;
    if not found then
      insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
      values (r.user_id, 'push', 'chat_message', 'chat_message',
              jsonb_build_object('conversation_id', _msg.conversation_id, 'message_id', _msg.id, 'sender_id', _exclude,
                                 'sender_name', coalesce(_sender_name, 'HAFIZUL WAQT'), 'sender_member_id', _sender_mid,
                                 'group_title', _title, 'conversation_kind', _conv.kind,
                                 'preview', case when r.previews then _preview else null end,
                                 'sent_at', _msg.created_at, 'count', 1,
                                 'language', case when r.lang = 'en' then 'en' else 'bn' end),
              now(), r.user_id::text || ':push:chat:' || _msg.id::text, 3)
      on conflict (idempotency_key) do nothing;
    end if;
  end loop;
end $$;

-- A notice line inside a chat ("X added Y", "call missed"), no ring.
create or replace function public.chat_notice(_cid uuid, _body text, _meta jsonb default '{}'::jsonb, _kind text default 'notice')
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare _m public.chat_messages;
begin
  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, meta)
  values (_cid, null, 'system', _kind, left(coalesce(_body, ''), 4000), coalesce(_meta, '{}'::jsonb)) returning * into _m;
  update public.chat_conversations set last_message_at = _m.created_at, last_message_preview = left(_body, 140), last_sender_id = null, updated_at = now()
   where id = _cid;
  return _m;
end $$;

-- =====================================================================
-- 5) Users: search, profile, contacts, settings, presence, reports
-- =====================================================================
create or replace function public.chat_find_user(_member_id text)
returns table (user_id uuid, member_id text, full_name text, avatar_url text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare _me uuid := public.chat_require_user();
begin
  if public.normalize_member_id(_member_id) = public.chat_system_member_id() then
    return query select null::uuid, public.chat_system_member_id(), 'HAFIZUL WAQT'::text, '/namaz-icon-192.png'::text;
    return;
  end if;
  return query
  select p.id, p.member_id, p.full_name, p.avatar_url from public.profiles p
   where p.member_id = public.normalize_member_id(_member_id) and p.is_active
     and not exists (select 1 from public.chat_blocks b where b.blocker_id = p.id and b.blocked_id = _me);
end $$;

drop function if exists public.chat_search_users(text, int);
create function public.chat_search_users(_q text, _limit int default 20)
returns table (user_id uuid, member_id text, full_name text, avatar_url text, username text, about text,
               is_contact boolean, is_system boolean, match text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  _me uuid := public.chat_require_user();
  _raw text := btrim(coalesce(_q, ''));
  _id text := public.normalize_member_id(_raw);
  _name text := lower(regexp_replace(_raw, '^@', ''));
  _lim int := least(greatest(coalesce(_limit, 20), 1), 50);
begin
  if char_length(_raw) < 2 then return; end if;
  -- The official account.
  if _id = public.chat_system_member_id() or _name like 'hafizul%' or _raw like '%হাফিজুল%' then
    return query select null::uuid, public.chat_system_member_id(), 'HAFIZUL WAQT'::text, '/namaz-icon-192.png'::text,
      'hafizulwaqt'::text, 'অফিসিয়াল HAFIZUL WAQT অ্যাকাউন্ট — নোটিফিকেশন ও সহায়তা'::text, false, true, 'id'::text;
  end if;
  return query
  select p.id, p.member_id, p.full_name, p.avatar_url, s.username, s.about,
         exists (select 1 from public.chat_contacts c where c.owner_id = _me and c.contact_id = p.id),
         false,
         case when p.member_id = _id then 'id' when lower(s.username) = _name then 'username' else 'name' end
    from public.profiles p
    left join public.chat_settings s on s.user_id = p.id
   where p.is_active and p.id <> _me
     and not exists (select 1 from public.chat_blocks b where b.blocker_id = p.id and b.blocked_id = _me)
     and (p.member_id = _id
          or (s.username is not null and lower(s.username) like _name || '%' and char_length(_name) >= 3)
          or (coalesce(s.discoverable_by_name, true) and char_length(_name) >= 3 and lower(p.full_name) like '%' || _name || '%'))
   order by (p.member_id = _id) desc, (lower(s.username) = _name) desc nulls last, p.full_name
   limit _lim;
end $$;

drop function if exists public.chat_user_profile(uuid);
create function public.chat_user_profile(_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _p public.profiles; _s public.chat_settings; _seen timestamptz;
begin
  if _user is null then
    return jsonb_build_object('is_system', true, 'member_id', public.chat_system_member_id(), 'full_name', 'HAFIZUL WAQT',
      'avatar_url', '/namaz-icon-192.png', 'about', 'অফিসিয়াল HAFIZUL WAQT অ্যাকাউন্ট। নামাজ, রুটিন ও সিস্টেমের সব নোটিফিকেশন এখানে আসে; উত্তর দিলে অ্যাডমিন দেখবেন।',
      'verified', true);
  end if;
  select * into _p from public.profiles where id = _user and is_active;
  if _p.id is null or exists (select 1 from public.chat_blocks b where b.blocker_id = _user and b.blocked_id = _me) then
    raise exception 'ব্যবহারকারী পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  _s := public.chat_setting(_user);
  _seen := case when _user = _me then _s.last_seen_at else public.chat_last_seen_for(_me, _user) end;
  return jsonb_build_object(
    'user_id', _p.id, 'member_id', _p.member_id, 'full_name', _p.full_name, 'avatar_url', _p.avatar_url,
    'username', _s.username, 'about', _s.about, 'last_seen_at', _seen,
    'online', _seen is not null and _seen > now() - interval '75 seconds',
    'is_contact', exists (select 1 from public.chat_contacts c where c.owner_id = _me and c.contact_id = _user),
    'nickname', (select nickname from public.chat_contacts c where c.owner_id = _me and c.contact_id = _user),
    'blocked', exists (select 1 from public.chat_blocks b where b.blocker_id = _me and b.blocked_id = _user),
    'common_groups', (select count(*) from public.chat_members a join public.chat_members b on b.conversation_id = a.conversation_id
                        join public.chat_conversations c on c.id = a.conversation_id and c.kind = 'group'
                       where a.user_id = _me and b.user_id = _user),
    'is_system', false);
end $$;

create or replace function public.chat_contacts_list()
returns table (user_id uuid, member_id text, full_name text, avatar_url text, nickname text, username text, about text,
               last_seen_at timestamptz, blocked boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.member_id, p.full_name, p.avatar_url, c.nickname, s.username, s.about,
         public.chat_last_seen_for(auth.uid(), p.id),
         exists (select 1 from public.chat_blocks b where b.blocker_id = auth.uid() and b.blocked_id = p.id)
    from public.chat_contacts c join public.profiles p on p.id = c.contact_id
    left join public.chat_settings s on s.user_id = p.id
   where c.owner_id = auth.uid()
   order by lower(coalesce(c.nickname, p.full_name, p.member_id))
$$;

create or replace function public.chat_set_contact(_user uuid, _add boolean, _nickname text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if _user is null or _user = _me then raise exception 'invalid user' using errcode = '22023'; end if;
  if coalesce(_add, true) then
    if not exists (select 1 from public.profiles where id = _user and is_active) then raise exception 'ব্যবহারকারী পাওয়া যায়নি' using errcode = 'P0002'; end if;
    if (select count(*) from public.chat_contacts where owner_id = _me) >= 5000 then raise exception 'কন্টাক্টের সীমা পূর্ণ' using errcode = '54000'; end if;
    insert into public.chat_contacts (owner_id, contact_id, nickname) values (_me, _user, nullif(btrim(left(_nickname, 80)), ''))
    on conflict (owner_id, contact_id) do update set nickname = coalesce(excluded.nickname, public.chat_contacts.nickname);
  else
    delete from public.chat_contacts where owner_id = _me and contact_id = _user;
  end if;
end $$;

create or replace function public.chat_get_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _s public.chat_settings;
begin
  _s := public.chat_setting(_me);
  return to_jsonb(_s) || jsonb_build_object('member_id', (select member_id from public.profiles where id = _me),
    'full_name', (select full_name from public.profiles where id = _me), 'avatar_url', (select avatar_url from public.profiles where id = _me),
    'is_admin', public.is_admin(_me));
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
    if _u is not null and (_u like 'hafizul%' or _u like '%admin%' or _u in ('support', 'official', 'system', 'alahsan')) then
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
  return public.chat_get_settings();
end $$;

-- Called every ~30 s while the messenger is open: "online" / "last seen" and "delivered" ticks.
create or replace function public.chat_heartbeat()
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  insert into public.chat_settings (user_id, last_seen_at) values (_me, now())
  on conflict (user_id) do update set last_seen_at = now();
  update public.chat_members set last_delivered_at = now() where user_id = _me;
end $$;

create or replace function public.chat_presence(_users uuid[])
returns table (user_id uuid, last_seen_at timestamptz, online boolean)
language sql stable security definer set search_path = public as $$
  select u, s, s is not null and s > now() - interval '75 seconds'
    from unnest(coalesce(_users, '{}'::uuid[])) as u
    cross join lateral (select public.chat_last_seen_for(auth.uid(), u) as s) x
   where auth.uid() is not null
   limit 300
$$;

create or replace function public.chat_set_block(_user uuid, _blocked boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if _user is null or _user = _me then raise exception 'invalid user' using errcode = '22023'; end if;
  if coalesce(_blocked, false) then
    insert into public.chat_blocks (blocker_id, blocked_id) values (_me, _user) on conflict do nothing;
  else
    delete from public.chat_blocks where blocker_id = _me and blocked_id = _user;
  end if;
end $$;

create or replace function public.chat_blocked_list()
returns table (user_id uuid, member_id text, full_name text, avatar_url text, blocked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.member_id, p.full_name, p.avatar_url, b.created_at
    from public.chat_blocks b join public.profiles p on p.id = b.blocked_id
   where b.blocker_id = auth.uid() order by b.created_at desc
$$;

create or replace function public.chat_report(_user uuid, _cid uuid, _mid uuid, _reason text, _details text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _id uuid;
begin
  if _reason not in ('spam', 'abuse', 'impersonation', 'inappropriate', 'other') then raise exception 'invalid reason' using errcode = '22023'; end if;
  if _cid is not null and not public.is_chat_member(_cid, _me) then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  if _mid is not null and not exists (select 1 from public.chat_messages m where m.id = _mid and public.is_chat_member(m.conversation_id, _me)) then
    raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = '42501';
  end if;
  if (select count(*) from public.chat_reports where reporter_id = _me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'আজ অনেক রিপোর্ট করেছেন, পরে চেষ্টা করুন' using errcode = '54000';
  end if;
  insert into public.chat_reports (reporter_id, reported_user_id, conversation_id, message_id, reason, details)
  values (_me, _user, _cid, _mid, _reason, nullif(left(btrim(_details), 1000), '')) returning id into _id;
  return _id;
end $$;

-- =====================================================================
-- 6) Conversations: open, list, pin/archive/clear, read/delivered
-- =====================================================================
create or replace function public.chat_open_direct(_member_id text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _other uuid; _key text; _cid uuid;
begin
  if public.normalize_member_id(_member_id) = public.chat_system_member_id() then
    return public.chat_system_conversation(_me);
  end if;
  select id into _other from public.profiles where member_id = public.normalize_member_id(_member_id) and is_active;
  if _other is null then raise exception 'এই আইডিতে কোনো ব্যবহারকারী নেই' using errcode = 'P0002'; end if;
  if _other = _me then raise exception 'নিজের আইডিতে মেসেজ পাঠানো যায় না' using errcode = '22023'; end if;
  if exists (select 1 from public.chat_blocks where blocker_id = _other and blocked_id = _me) then
    raise exception 'এই আইডিতে কোনো ব্যবহারকারী নেই' using errcode = 'P0002';
  end if;
  _key := least(_me::text, _other::text) || ':' || greatest(_me::text, _other::text);
  insert into public.chat_conversations (direct_key, created_by, kind) values (_key, _me, 'direct') on conflict (direct_key) do nothing;
  select id into _cid from public.chat_conversations where direct_key = _key;
  insert into public.chat_members (conversation_id, user_id) values (_cid, _me), (_cid, _other) on conflict do nothing;
  update public.chat_members set archived_at = null where conversation_id = _cid and user_id = _me;
  return _cid;
end $$;

create or replace function public.chat_open_user(_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _mid text;
begin
  perform public.chat_require_user();
  if _user is null then return public.chat_system_conversation(auth.uid()); end if;
  select member_id into _mid from public.profiles where id = _user;
  if _mid is null then raise exception 'ব্যবহারকারী পাওয়া যায়নি' using errcode = 'P0002'; end if;
  return public.chat_open_direct(_mid);
end $$;

drop function if exists public.chat_list();
create function public.chat_list()
returns table (conversation_id uuid, kind text, title text, avatar text, other_id uuid, other_member_id text, other_name text,
  other_avatar text, last_message_at timestamptz, last_message_preview text, last_sender_id uuid, last_sender_name text,
  unread bigint, muted boolean, pinned boolean, archived boolean, blocked boolean, other_last_read_at timestamptz,
  other_last_delivered_at timestamptz, member_count bigint, my_role text, is_system boolean, other_read_receipts boolean,
  other_last_seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.kind,
         case when c.kind = 'group' then c.title when c.kind = 'system' then 'HAFIZUL WAQT' else coalesce(nullif(ct.nickname, ''), p.full_name, p.member_id) end,
         case when c.kind = 'group' then c.avatar_path when c.kind = 'system' then '/namaz-icon-192.png' else p.avatar_url end,
         o.user_id, case when c.kind = 'system' then public.chat_system_member_id() else p.member_id end,
         case when c.kind = 'system' then 'HAFIZUL WAQT' else coalesce(nullif(ct.nickname, ''), p.full_name) end,
         case when c.kind = 'system' then '/namaz-icon-192.png' else p.avatar_url end,
         c.last_message_at, c.last_message_preview, c.last_sender_id,
         case when c.kind = 'group' and c.last_sender_id is not null and c.last_sender_id <> auth.uid() then public.chat_display_name(c.last_sender_id) end,
         (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.sender_id is distinct from auth.uid()
             and x.deleted_at is null and x.kind <> 'notice'
             and x.created_at > greatest(coalesce(me.last_read_at, '-infinity'::timestamptz), coalesce(me.cleared_at, '-infinity'::timestamptz))),
         me.muted, me.pinned_at is not null, me.archived_at is not null,
         coalesce(exists (select 1 from public.chat_blocks b where b.blocker_id = auth.uid() and b.blocked_id = o.user_id), false),
         case when coalesce(os.read_receipts, true) and coalesce(ms.read_receipts, true) then o.last_read_at end,
         o.last_delivered_at,
         (select count(*) from public.chat_members z where z.conversation_id = c.id),
         me.role, c.kind = 'system', coalesce(os.read_receipts, true),
         case when c.kind = 'direct' then public.chat_last_seen_for(auth.uid(), o.user_id) end
    from public.chat_members me
    join public.chat_conversations c on c.id = me.conversation_id
    left join public.chat_members o on c.kind = 'direct' and o.conversation_id = c.id and o.user_id <> me.user_id
    left join public.profiles p on p.id = o.user_id
    left join public.chat_contacts ct on ct.owner_id = auth.uid() and ct.contact_id = o.user_id
    left join public.chat_settings os on os.user_id = o.user_id
    left join public.chat_settings ms on ms.user_id = auth.uid()
   where me.user_id = auth.uid()
     and (c.kind <> 'direct' or c.last_message_at is not null or c.created_by = auth.uid())
   order by (me.pinned_at is not null) desc, me.pinned_at desc nulls last, coalesce(c.last_message_at, c.created_at) desc
$$;

create or replace function public.chat_unread_total()
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.chat_messages x
    join public.chat_members me on me.conversation_id = x.conversation_id and me.user_id = auth.uid()
   where x.sender_id is distinct from auth.uid() and x.deleted_at is null and x.kind <> 'notice' and not me.muted
     and x.created_at > greatest(coalesce(me.last_read_at, '-infinity'::timestamptz), coalesce(me.cleared_at, '-infinity'::timestamptz))
$$;

create or replace function public.chat_mark_read(_cid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.chat_members set last_read_at = now(), last_delivered_at = now()
   where conversation_id = _cid and user_id = public.chat_require_user();
end $$;

create or replace function public.chat_mark_delivered()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.chat_members set last_delivered_at = now() where user_id = public.chat_require_user();
end $$;

create or replace function public.chat_set_member_flag(_cid uuid, _flag text, _on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if not public.is_chat_member(_cid, _me) then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  if _flag = 'pin' then
    if coalesce(_on, false) and (select count(*) from public.chat_members where user_id = _me and pinned_at is not null and conversation_id <> _cid) >= 5 then
      raise exception 'সর্বোচ্চ ৫টি চ্যাট পিন করা যায়' using errcode = '54000';
    end if;
    update public.chat_members set pinned_at = case when _on then now() end where conversation_id = _cid and user_id = _me;
  elsif _flag = 'archive' then
    update public.chat_members set archived_at = case when _on then now() end where conversation_id = _cid and user_id = _me;
  elsif _flag = 'mute' then
    update public.chat_members set muted = coalesce(_on, false) where conversation_id = _cid and user_id = _me;
  elsif _flag = 'clear' then
    update public.chat_members set cleared_at = now(), last_read_at = now() where conversation_id = _cid and user_id = _me;
  else
    raise exception 'invalid flag' using errcode = '22023';
  end if;
end $$;

create or replace function public.chat_set_mute(_cid uuid, _muted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin perform public.chat_set_member_flag(_cid, 'mute', _muted); end $$;

-- One conversation's header: kind, title, members and my role.
create or replace function public.chat_conversation_info(_cid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_conversations; _m public.chat_members;
begin
  select * into _m from public.chat_members where conversation_id = _cid and user_id = _me;
  if _m.user_id is null then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  select * into _c from public.chat_conversations where id = _cid;
  return jsonb_build_object(
    'id', _c.id, 'kind', _c.kind, 'title', case when _c.kind = 'system' then 'HAFIZUL WAQT' else _c.title end,
    'description', _c.description, 'avatar_path', _c.avatar_path, 'created_at', _c.created_at, 'created_by', _c.created_by,
    'only_admins_send', _c.only_admins_send, 'only_admins_edit', _c.only_admins_edit,
    'invite_code', case when _m.role in ('admin', 'owner') then _c.invite_code end,
    'my_role', _m.role, 'muted', _m.muted, 'pinned', _m.pinned_at is not null, 'archived', _m.archived_at is not null,
    'cleared_at', _m.cleared_at,
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', mm.user_id, 'member_id', p.member_id, 'full_name', coalesce(nullif(ct.nickname, ''), p.full_name), 'avatar_url', p.avatar_url,
        'role', mm.role, 'last_read_at', case when coalesce(s.read_receipts, true) then mm.last_read_at end, 'last_delivered_at', mm.last_delivered_at,
        'last_seen_at', public.chat_last_seen_for(_me, mm.user_id),
        'blocked', exists (select 1 from public.chat_blocks b where b.blocker_id = _me and b.blocked_id = mm.user_id))
        order by (mm.role = 'owner') desc, (mm.role = 'admin') desc, p.full_name), '[]'::jsonb)
      from public.chat_members mm left join public.profiles p on p.id = mm.user_id
      left join public.chat_settings s on s.user_id = mm.user_id
      left join public.chat_contacts ct on ct.owner_id = _me and ct.contact_id = mm.user_id
      where mm.conversation_id = _cid));
end $$;

-- Messages of one chat (newest page first), without "deleted for me" and cleared ones.
drop function if exists public.chat_history(uuid, timestamptz, int);
create function public.chat_history(_cid uuid, _before timestamptz default null, _limit int default 50)
returns table (id uuid, conversation_id uuid, sender_id uuid, sender_kind text, kind text, body text, attachment jsonb,
  reply_to uuid, forwarded boolean, edited_at timestamptz, deleted_at timestamptz, created_at timestamptz, meta jsonb,
  client_id text, reactions jsonb, reply jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare _me uuid := public.chat_require_user(); _cleared timestamptz;
begin
  if not public.is_chat_member(_cid, _me) then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  select cleared_at into _cleared from public.chat_members where conversation_id = _cid and user_id = _me;
  return query
  select m.id, m.conversation_id, m.sender_id, m.sender_kind, m.kind,
         case when m.deleted_at is null then m.body else '' end,
         case when m.deleted_at is null then m.attachment end,
         m.reply_to, m.forwarded, m.edited_at, m.deleted_at, m.created_at, m.meta, m.client_id,
         (select coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'emoji', r.emoji)), '[]'::jsonb) from public.chat_reactions r where r.message_id = m.id),
         (select jsonb_build_object('id', q.id, 'sender_id', q.sender_id, 'sender_kind', q.sender_kind, 'kind', q.kind,
                 'preview', case when q.deleted_at is null then public.chat_preview(q.kind, q.body, q.attachment) else '' end)
            from public.chat_messages q where q.id = m.reply_to)
    from public.chat_messages m
   where m.conversation_id = _cid
     and (_cleared is null or m.created_at > _cleared)
     and (_before is null or m.created_at < _before)
     and not exists (select 1 from public.chat_hidden_messages h where h.user_id = _me and h.message_id = m.id)
   order by m.created_at desc
   limit least(greatest(coalesce(_limit, 50), 1), 200);
end $$;

-- Single message (for realtime inserts: adds reply preview and reactions).
create or replace function public.chat_message(_mid uuid)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
declare _cid uuid; _at timestamptz;
begin
  select conversation_id, created_at into _cid, _at from public.chat_messages where id = _mid;
  if _cid is null then return; end if;
  -- Page that ends right after this message, so old messages (reactions/edits) are found too.
  return query select to_jsonb(h) from public.chat_history(_cid, _at + interval '1 millisecond', 50) h where h.id = _mid;
end $$;

create or replace function public.chat_search_messages(_q text, _cid uuid default null, _limit int default 50)
returns table (id uuid, conversation_id uuid, sender_id uuid, kind text, body text, created_at timestamptz, conversation_title text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare _me uuid := public.chat_require_user(); _t text := btrim(coalesce(_q, ''));
begin
  if char_length(_t) < 2 then return; end if;
  return query
  select m.id, m.conversation_id, m.sender_id, m.kind, m.body, m.created_at,
         case when c.kind = 'group' then c.title when c.kind = 'system' then 'HAFIZUL WAQT'
              else (select public.chat_display_name(o.user_id) from public.chat_members o where o.conversation_id = c.id and o.user_id <> _me limit 1) end
    from public.chat_messages m
    join public.chat_members me on me.conversation_id = m.conversation_id and me.user_id = _me
    join public.chat_conversations c on c.id = m.conversation_id
   where m.deleted_at is null and m.body ilike '%' || replace(replace(_t, '%', '\%'), '_', '\_') || '%'
     and (_cid is null or m.conversation_id = _cid)
     and (me.cleared_at is null or m.created_at > me.cleared_at)
     and not exists (select 1 from public.chat_hidden_messages h where h.user_id = _me and h.message_id = m.id)
   order by m.created_at desc
   limit least(greatest(coalesce(_limit, 50), 1), 100);
end $$;

-- =====================================================================
-- 7) Messages: send, edit, delete, react
-- =====================================================================
create or replace function public.chat_valid_attachment(_cid uuid, _uid uuid, _kind text, _a jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare _path text := _a->>'path'; _mime text := lower(coalesce(_a->>'mime', '')); _size bigint;
begin
  if _a is null or jsonb_typeof(_a) <> 'object' then return false; end if;
  if _path is null or _path !~ ('^' || _cid::text || '/' || _uid::text || '/[A-Za-z0-9._-]{1,200}$') then return false; end if;
  begin _size := coalesce((_a->>'size')::bigint, 0); exception when others then return false; end;
  if _size < 0 or _size > 26214400 then return false; end if;
  return case _kind
    when 'image' then _mime like 'image/%' and _mime <> 'image/svg+xml'
    when 'video' then _mime like 'video/%'
    when 'voice' then _mime like 'audio/%'
    when 'audio' then _mime like 'audio/%'
    when 'file' then _mime <> '' and _mime not in ('text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/x-msdownload')
    else false end;
end $$;

drop function if exists public.chat_send_message(uuid, text, text, jsonb, uuid, boolean, text);
create function public.chat_send_message(_cid uuid, _kind text default 'text', _body text default '', _attachment jsonb default null,
  _reply_to uuid default null, _forwarded boolean default false, _client_id text default null)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare
  _me uuid := public.chat_require_user();
  _text text := btrim(coalesce(_body, ''));
  _k text := coalesce(nullif(_kind, ''), 'text');
  _conv public.chat_conversations; _role text; _msg public.chat_messages; _name text; _mid text;
begin
  select * into _conv from public.chat_conversations where id = _cid;
  _role := public.chat_member_role(_cid, _me);
  if _conv.id is null or _role is null then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  if _k not in ('text', 'image', 'video', 'audio', 'voice', 'file') then raise exception 'invalid kind' using errcode = '22023'; end if;
  if _client_id is not null then
    if char_length(_client_id) > 64 then raise exception 'invalid client id' using errcode = '22023'; end if;
    select * into _msg from public.chat_messages where conversation_id = _cid and sender_id = _me and client_id = _client_id;
    if _msg.id is not null then return _msg; end if;               -- a retried send never duplicates
  end if;
  if _k = 'text' then
    if _text = '' then raise exception 'খালি মেসেজ পাঠানো যায় না' using errcode = '22023'; end if;
    _attachment := null;
  elsif not public.chat_valid_attachment(_cid, _me, _k, _attachment) then
    raise exception 'ফাইলটি গ্রহণযোগ্য নয়' using errcode = '22023';
  end if;
  if char_length(_text) > 4000 then raise exception 'মেসেজ অনেক বড় (সর্বোচ্চ ৪০০০ অক্ষর)' using errcode = '22001'; end if;
  if _conv.kind = 'group' and _conv.only_admins_send and _role not in ('admin', 'owner') then
    raise exception 'এই গ্রুপে শুধু অ্যাডমিনরা মেসেজ পাঠাতে পারেন' using errcode = '42501';
  end if;
  if _conv.kind = 'direct' and exists (select 1 from public.chat_members m where m.conversation_id = _cid and m.user_id <> _me
                                         and public.chat_is_blocked_between(m.user_id, _me)) then
    raise exception 'এই ব্যবহারকারীকে মেসেজ পাঠানো যাচ্ছে না' using errcode = '42501';
  end if;
  if _reply_to is not null and not exists (select 1 from public.chat_messages where id = _reply_to and conversation_id = _cid) then
    _reply_to := null;
  end if;
  if (select count(*) from public.chat_messages where sender_id = _me and created_at > now() - interval '1 minute') >= 40 then
    raise exception 'খুব দ্রুত মেসেজ পাঠাচ্ছেন, একটু পরে চেষ্টা করুন' using errcode = '54000';
  end if;
  if _k <> 'text' and (select count(*) from public.chat_messages where sender_id = _me and attachment is not null and created_at > now() - interval '1 hour') >= 200 then
    raise exception 'এক ঘণ্টায় অনেক ফাইল পাঠিয়েছেন, পরে চেষ্টা করুন' using errcode = '54000';
  end if;

  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, attachment, reply_to, forwarded, client_id)
  values (_cid, _me, 'user', _k, _text, _attachment, _reply_to, coalesce(_forwarded, false), _client_id) returning * into _msg;
  update public.chat_conversations set last_message_at = _msg.created_at, last_message_preview = public.chat_preview(_k, _text, _attachment),
         last_sender_id = _me, updated_at = now(),
         last_user_message_at = case when kind = 'system' then _msg.created_at else last_user_message_at end,
         support_status = case when kind = 'system' then 'open' else support_status end
   where id = _cid;
  update public.chat_members set last_read_at = _msg.created_at, last_delivered_at = _msg.created_at, archived_at = null
   where conversation_id = _cid and user_id = _me;
  -- The other person sees the chat again even if they had archived it (like WhatsApp, unless muted).
  update public.chat_members set archived_at = null where conversation_id = _cid and user_id <> _me and not muted and archived_at is not null;
  select coalesce(nullif(btrim(full_name), ''), member_id), member_id into _name, _mid from public.profiles where id = _me;
  if _conv.kind <> 'system' then perform public.chat_enqueue_ring(_msg, _name, _mid, _me); end if;
  return _msg;
end $$;

-- Older clients keep working.
create or replace function public.chat_send(_cid uuid, _body text)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
begin return public.chat_send_message(_cid, 'text', _body, null, null, false, null); end $$;

create or replace function public.chat_edit_message(_mid uuid, _body text)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _m public.chat_messages; _t text := btrim(coalesce(_body, ''));
begin
  select * into _m from public.chat_messages where id = _mid and sender_id = _me and deleted_at is null;
  if _m.id is null then raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if _m.created_at < now() - interval '24 hours' then raise exception '২৪ ঘণ্টা পরে মেসেজ এডিট করা যায় না' using errcode = '42501'; end if;
  if _m.kind = 'text' and _t = '' then raise exception 'খালি মেসেজ রাখা যায় না' using errcode = '22023'; end if;
  if char_length(_t) > 4000 then raise exception 'মেসেজ অনেক বড়' using errcode = '22001'; end if;
  if _m.kind not in ('text', 'image', 'video', 'file', 'audio') then raise exception 'এই মেসেজ এডিট করা যায় না' using errcode = '22023'; end if;
  update public.chat_messages set body = _t, edited_at = now() where id = _mid returning * into _m;
  update public.chat_conversations c set last_message_preview = public.chat_preview(_m.kind, _t, _m.attachment)
   where c.id = _m.conversation_id and c.last_message_at = _m.created_at;
  return _m;
end $$;

create or replace function public.chat_delete_message(_mid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _cid uuid; _me uuid := public.chat_require_user(); _role text;
begin
  select conversation_id into _cid from public.chat_messages where id = _mid and deleted_at is null;
  if _cid is null then raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = 'P0002'; end if;
  _role := public.chat_member_role(_cid, _me);
  -- Own message, or a group admin removing someone's message.
  update public.chat_messages set deleted_at = now(), body = '', attachment = null
   where id = _mid and (sender_id = _me
     or (_role in ('admin', 'owner') and sender_kind = 'user'
         and exists (select 1 from public.chat_conversations c where c.id = _cid and c.kind = 'group')));
  if not found then raise exception 'এই মেসেজ মুছতে পারবেন না' using errcode = '42501'; end if;
  delete from public.chat_reactions where message_id = _mid;
  update public.chat_conversations c set last_message_preview = coalesce(
      (select public.chat_preview(kind, body, attachment) from public.chat_messages
        where conversation_id = _cid and deleted_at is null order by created_at desc limit 1), '')
   where c.id = _cid;
  update public.notification_jobs set status = 'cancelled', last_error = 'মেসেজ মুছে ফেলা হয়েছে', updated_at = now()
   where kind = 'chat_message' and status = 'pending' and payload->>'message_id' = _mid::text;
end $$;

create or replace function public.chat_hide_message(_mid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if not exists (select 1 from public.chat_messages m where m.id = _mid and public.is_chat_member(m.conversation_id, _me)) then
    raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  insert into public.chat_hidden_messages (user_id, message_id) values (_me, _mid) on conflict do nothing;
end $$;

create or replace function public.chat_react(_mid uuid, _emoji text)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if not exists (select 1 from public.chat_messages m where m.id = _mid and m.deleted_at is null and public.is_chat_member(m.conversation_id, _me)) then
    raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  if nullif(btrim(coalesce(_emoji, '')), '') is null then
    delete from public.chat_reactions where message_id = _mid and user_id = _me;
  else
    if char_length(_emoji) > 16 then raise exception 'invalid emoji' using errcode = '22023'; end if;
    insert into public.chat_reactions (message_id, user_id, emoji) values (_mid, _me, btrim(_emoji))
    on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  end if;
end $$;

-- =====================================================================
-- 8) Groups
-- =====================================================================
create or replace function public.chat_can_add(_adder uuid, _user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = _user and is_active)
     and not public.chat_is_blocked_between(_adder, _user)
     and ((public.chat_setting(_user)).group_add = 'everyone'
          or exists (select 1 from public.chat_contacts c where c.owner_id = _user and c.contact_id = _adder))
$$;

create or replace function public.chat_create_group(_title text, _description text default null, _members uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _cid uuid; _t text := btrim(coalesce(_title, '')); _u uuid; _added int := 0; _skipped int := 0;
  _max int := coalesce(((select value from public.platform_settings where key = 'messenger')->>'max_group_members')::int, 256);
begin
  if _t = '' or char_length(_t) > 100 then raise exception 'গ্রুপের নাম ১–১০০ অক্ষরের হবে' using errcode = '22023'; end if;
  if (select count(*) from public.chat_conversations where created_by = _me and kind = 'group' and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'এক ঘণ্টায় অনেক গ্রুপ খুলেছেন, পরে চেষ্টা করুন' using errcode = '54000';
  end if;
  if coalesce(array_length(_members, 1), 0) + 1 > _max then raise exception 'গ্রুপে সর্বোচ্চ % জন', _max using errcode = '54000'; end if;
  insert into public.chat_conversations (kind, title, description, created_by, last_message_at)
  values ('group', _t, nullif(left(btrim(coalesce(_description, '')), 1000), ''), _me, now()) returning id into _cid;
  insert into public.chat_members (conversation_id, user_id, role, added_by) values (_cid, _me, 'owner', _me);
  foreach _u in array coalesce(_members, '{}'::uuid[]) loop
    continue when _u is null or _u = _me;
    if public.chat_can_add(_me, _u) then
      insert into public.chat_members (conversation_id, user_id, role, added_by) values (_cid, _u, 'member', _me) on conflict do nothing;
      _added := _added + 1;
    else _skipped := _skipped + 1; end if;
  end loop;
  perform public.chat_notice(_cid, public.chat_display_name(_me) || ' গ্রুপটি তৈরি করেছেন', jsonb_build_object('event', 'created', 'skipped', _skipped));
  return _cid;
end $$;

create or replace function public.chat_require_group_admin(_cid uuid, _me uuid, _edit boolean default false)
returns public.chat_conversations language plpgsql stable security definer set search_path = public as $$
declare _c public.chat_conversations; _role text;
begin
  select * into _c from public.chat_conversations where id = _cid and kind = 'group';
  _role := public.chat_member_role(_cid, _me);
  if _c.id is null or _role is null then raise exception 'গ্রুপ পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if _edit and not _c.only_admins_edit then return _c; end if;
  if _role not in ('admin', 'owner') then raise exception 'শুধু গ্রুপ অ্যাডমিনরা এটা করতে পারেন' using errcode = '42501'; end if;
  return _c;
end $$;

create or replace function public.chat_group_update(_cid uuid, _patch jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_conversations; _role text; _t text;
begin
  _c := public.chat_require_group_admin(_cid, _me, true);
  _role := public.chat_member_role(_cid, _me);
  _patch := coalesce(_patch, '{}'::jsonb);
  if _patch ? 'title' then
    _t := btrim(coalesce(_patch->>'title', ''));
    if _t = '' or char_length(_t) > 100 then raise exception 'গ্রুপের নাম ১–১০০ অক্ষরের হবে' using errcode = '22023'; end if;
  end if;
  if _patch ? 'avatar_path' and _patch->>'avatar_path' is not null
     and (_patch->>'avatar_path') !~ ('^' || _cid::text || '/' || _me::text || '/[A-Za-z0-9._-]{1,200}$') then
    raise exception 'invalid image' using errcode = '22023';
  end if;
  if (_patch ? 'only_admins_send' or _patch ? 'only_admins_edit') and _role not in ('admin', 'owner') then
    raise exception 'শুধু গ্রুপ অ্যাডমিনরা অনুমতি বদলাতে পারেন' using errcode = '42501';
  end if;
  update public.chat_conversations set
    title = coalesce(_t, title),
    description = case when _patch ? 'description' then nullif(left(btrim(coalesce(_patch->>'description', '')), 1000), '') else description end,
    avatar_path = case when _patch ? 'avatar_path' then _patch->>'avatar_path' else avatar_path end,
    only_admins_send = coalesce((_patch->>'only_admins_send')::boolean, only_admins_send),
    only_admins_edit = coalesce((_patch->>'only_admins_edit')::boolean, only_admins_edit),
    updated_at = now()
  where id = _cid;
  if _t is not null and _t is distinct from _c.title then
    perform public.chat_notice(_cid, public.chat_display_name(_me) || ' গ্রুপের নাম বদলে "' || _t || '" রেখেছেন', jsonb_build_object('event', 'title'));
  end if;
end $$;

create or replace function public.chat_group_add_members(_cid uuid, _users uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _u uuid; _added int := 0; _skipped int := 0; _names text[] := '{}';
  _max int := coalesce(((select value from public.platform_settings where key = 'messenger')->>'max_group_members')::int, 256);
begin
  perform public.chat_require_group_admin(_cid, _me);
  foreach _u in array coalesce(_users, '{}'::uuid[]) loop
    continue when _u is null or public.is_chat_member(_cid, _u);
    if (select count(*) from public.chat_members where conversation_id = _cid) >= _max then _skipped := _skipped + 1; continue; end if;
    if public.chat_can_add(_me, _u) then
      insert into public.chat_members (conversation_id, user_id, role, added_by) values (_cid, _u, 'member', _me) on conflict do nothing;
      _added := _added + 1; _names := _names || public.chat_display_name(_u);
    else _skipped := _skipped + 1; end if;
  end loop;
  if _added > 0 then
    perform public.chat_notice(_cid, public.chat_display_name(_me) || ' যোগ করেছেন: ' || array_to_string(_names[1:5], ', ') || case when _added > 5 then ' …' else '' end,
      jsonb_build_object('event', 'added'));
  end if;
  return jsonb_build_object('added', _added, 'skipped', _skipped);
end $$;

create or replace function public.chat_group_remove_member(_cid uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _target text;
begin
  perform public.chat_require_group_admin(_cid, _me);
  _target := public.chat_member_role(_cid, _user);
  if _target is null then return; end if;
  if _user = _me then raise exception 'নিজেকে সরাতে "গ্রুপ ছাড়ুন" ব্যবহার করুন' using errcode = '22023'; end if;
  if _target = 'owner' then raise exception 'গ্রুপের মালিককে সরানো যায় না' using errcode = '42501'; end if;
  if _target = 'admin' and public.chat_member_role(_cid, _me) <> 'owner' then raise exception 'শুধু মালিক অ্যাডমিনকে সরাতে পারেন' using errcode = '42501'; end if;
  delete from public.chat_members where conversation_id = _cid and user_id = _user;
  update public.chat_call_participants p set status = 'left', left_at = now()
    from public.chat_calls c where c.id = p.call_id and c.conversation_id = _cid and p.user_id = _user and p.status in ('ringing', 'joined');
  perform public.chat_notice(_cid, public.chat_display_name(_me) || ' সরিয়েছেন: ' || public.chat_display_name(_user), jsonb_build_object('event', 'removed'));
end $$;

create or replace function public.chat_group_set_role(_cid uuid, _user uuid, _role text)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _mine text; _target text;
begin
  perform public.chat_require_group_admin(_cid, _me);
  _mine := public.chat_member_role(_cid, _me);
  _target := public.chat_member_role(_cid, _user);
  if _target is null then raise exception 'সদস্য পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if _role not in ('admin', 'member', 'owner') then raise exception 'invalid role' using errcode = '22023'; end if;
  if _target = 'owner' then raise exception 'মালিকের ভূমিকা বদলানো যায় না' using errcode = '42501'; end if;
  if _role = 'owner' then
    if _mine <> 'owner' then raise exception 'শুধু মালিক মালিকানা দিতে পারেন' using errcode = '42501'; end if;
    update public.chat_members set role = 'admin' where conversation_id = _cid and user_id = _me;
  elsif _target = 'admin' and _role = 'member' and _mine <> 'owner' then
    raise exception 'শুধু মালিক অ্যাডমিন সরাতে পারেন' using errcode = '42501';
  end if;
  update public.chat_members set role = _role where conversation_id = _cid and user_id = _user;
  perform public.chat_notice(_cid, public.chat_display_name(_user) || case _role when 'admin' then ' এখন গ্রুপ অ্যাডমিন' when 'owner' then ' এখন গ্রুপের মালিক' else ' আর অ্যাডমিন নন' end,
    jsonb_build_object('event', 'role'));
end $$;

create or replace function public.chat_group_leave(_cid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _role text; _next uuid;
begin
  if not exists (select 1 from public.chat_conversations where id = _cid and kind = 'group') then raise exception 'গ্রুপ পাওয়া যায়নি' using errcode = 'P0002'; end if;
  _role := public.chat_member_role(_cid, _me);
  if _role is null then return; end if;
  delete from public.chat_members where conversation_id = _cid and user_id = _me;
  if _role = 'owner' then
    select user_id into _next from public.chat_members where conversation_id = _cid
     order by (role = 'admin') desc, joined_at limit 1;
    if _next is not null then update public.chat_members set role = 'owner' where conversation_id = _cid and user_id = _next; end if;
  end if;
  if exists (select 1 from public.chat_members where conversation_id = _cid) then
    perform public.chat_notice(_cid, public.chat_display_name(_me) || ' গ্রুপ ছেড়ে গেছেন', jsonb_build_object('event', 'left'));
  end if;
end $$;

create or replace function public.chat_group_invite(_cid uuid, _reset boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_conversations;
begin
  _c := public.chat_require_group_admin(_cid, _me);
  if _c.invite_code is null or coalesce(_reset, false) then
    update public.chat_conversations set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)
     where id = _cid returning invite_code into _c.invite_code;
  end if;
  return _c.invite_code;
end $$;

create or replace function public.chat_group_preview(_code text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _c public.chat_conversations;
begin
  perform public.chat_require_user();
  select * into _c from public.chat_conversations where kind = 'group' and invite_code = btrim(coalesce(_code, ''));
  if _c.id is null then raise exception 'লিংকটি আর কাজ করে না' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', _c.id, 'title', _c.title, 'description', _c.description,
    'member_count', (select count(*) from public.chat_members where conversation_id = _c.id),
    'is_member', public.is_chat_member(_c.id, auth.uid()));
end $$;

create or replace function public.chat_group_join(_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_conversations;
  _max int := coalesce(((select value from public.platform_settings where key = 'messenger')->>'max_group_members')::int, 256);
begin
  select * into _c from public.chat_conversations where kind = 'group' and invite_code = btrim(coalesce(_code, ''));
  if _c.id is null then raise exception 'লিংকটি আর কাজ করে না' using errcode = 'P0002'; end if;
  if public.is_chat_member(_c.id, _me) then return _c.id; end if;
  if (select count(*) from public.chat_members where conversation_id = _c.id) >= _max then raise exception 'গ্রুপটি পূর্ণ' using errcode = '54000'; end if;
  insert into public.chat_members (conversation_id, user_id, role) values (_c.id, _me, 'member') on conflict do nothing;
  perform public.chat_notice(_c.id, public.chat_display_name(_me) || ' লিংক দিয়ে যোগ দিয়েছেন', jsonb_build_object('event', 'joined'));
  return _c.id;
end $$;

-- =====================================================================
-- 9) Calls (WebRTC signaling through the database + Realtime)
-- =====================================================================
create or replace function public.chat_call_start(_cid uuid, _kind text default 'audio')
returns public.chat_calls language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _conv public.chat_conversations; _call public.chat_calls; r record; _name text; _n int := 0;
begin
  select * into _conv from public.chat_conversations where id = _cid;
  if _conv.id is null or not public.is_chat_member(_cid, _me) then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  if _conv.kind = 'system' then raise exception 'অফিসিয়াল অ্যাকাউন্টে কল করা যায় না' using errcode = '22023'; end if;
  if _kind not in ('audio', 'video') then raise exception 'invalid call kind' using errcode = '22023'; end if;
  perform public.chat_call_expire();
  -- A call already going on in this chat: join it instead of starting another.
  select * into _call from public.chat_calls where conversation_id = _cid and status in ('ringing', 'active') order by started_at desc limit 1;
  if _call.id is not null then
    insert into public.chat_call_participants (call_id, user_id, status, joined_at) values (_call.id, _me, 'joined', now())
    on conflict (call_id, user_id) do update set status = 'joined', joined_at = now(), left_at = null;
    update public.chat_calls set status = 'active', answered_at = coalesce(answered_at, now()) where id = _call.id returning * into _call;
    return _call;
  end if;
  if _conv.kind = 'direct' and exists (select 1 from public.chat_members m where m.conversation_id = _cid and m.user_id <> _me
                                         and public.chat_is_blocked_between(m.user_id, _me)) then
    raise exception 'এই ব্যবহারকারীকে কল করা যাচ্ছে না' using errcode = '42501';
  end if;
  if (select count(*) from public.chat_calls where started_by = _me and started_at > now() - interval '5 minutes') >= 10 then
    raise exception 'খুব ঘন ঘন কল করছেন, একটু পরে চেষ্টা করুন' using errcode = '54000';
  end if;
  insert into public.chat_calls (conversation_id, kind, started_by) values (_cid, _kind, _me) returning * into _call;
  insert into public.chat_call_participants (call_id, user_id, status, joined_at) values (_call.id, _me, 'joined', now());
  _name := public.chat_display_name(_me);
  for r in
    select m.user_id, coalesce(p.preferred_language, 'bn') as lang, (public.chat_setting(m.user_id)).notify_calls as notify
      from public.chat_members m left join public.profiles p on p.id = m.user_id
     where m.conversation_id = _cid and m.user_id <> _me
     limit 32
  loop
    continue when public.chat_is_blocked_between(r.user_id, _me);
    insert into public.chat_call_participants (call_id, user_id, status) values (_call.id, r.user_id, 'ringing') on conflict do nothing;
    _n := _n + 1;
    if r.notify then
      insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
      values (r.user_id, 'push', 'chat_call', 'chat_call',
              jsonb_build_object('call_id', _call.id, 'conversation_id', _cid, 'kind', _kind, 'sender_id', _me, 'sender_name', _name,
                                 'group_title', case when _conv.kind = 'group' then _conv.title end, 'sent_at', _call.started_at,
                                 'language', case when r.lang = 'en' then 'en' else 'bn' end),
              now(), r.user_id::text || ':push:call:' || _call.id::text, 1)
      on conflict (idempotency_key) do nothing;
    end if;
  end loop;
  if _n = 0 then
    update public.chat_calls set status = 'failed', ended_at = now(), end_reason = 'no one to call' where id = _call.id returning * into _call;
  end if;
  return _call;
end $$;

create or replace function public.chat_call_finish(_call uuid, _status text, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _c public.chat_calls; _dur int; _txt text;
begin
  update public.chat_calls set status = _status, ended_at = now(), end_reason = _reason
   where id = _call and status in ('ringing', 'active') returning * into _c;
  if _c.id is null then return; end if;
  update public.chat_call_participants set status = case when status = 'ringing' then 'missed' when status = 'joined' then 'left' else status end,
         left_at = case when status = 'joined' then now() else left_at end
   where call_id = _call and status in ('ringing', 'joined');
  update public.notification_jobs set status = 'cancelled', last_error = 'কল শেষ', updated_at = now()
   where kind = 'chat_call' and status in ('pending', 'retry') and payload->>'call_id' = _call::text;
  delete from public.chat_call_signals where call_id = _call;
  _dur := case when _c.answered_at is not null then extract(epoch from (_c.ended_at - _c.answered_at))::int end;
  _txt := case
    when _status = 'ended' and _dur is not null then (case when _c.kind = 'video' then '📹 ভিডিও কল' else '📞 ভয়েস কল' end) || ' · ' || (_dur / 60) || ':' || lpad((_dur % 60)::text, 2, '0')
    when _status = 'declined' then (case when _c.kind = 'video' then '📹 ভিডিও কল' else '📞 ভয়েস কল' end) || ' · প্রত্যাখ্যাত'
    else (case when _c.kind = 'video' then '📹 মিসড ভিডিও কল' else '📞 মিসড ভয়েস কল' end) end;
  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, meta)
  values (_c.conversation_id, _c.started_by, 'user', 'call', _txt,
          jsonb_build_object('call_id', _c.id, 'call_kind', _c.kind, 'status', _status, 'duration', _dur));
  update public.chat_conversations set last_message_at = now(), last_message_preview = _txt, last_sender_id = _c.started_by where id = _c.conversation_id;
end $$;

create or replace function public.chat_call_join(_call uuid)
returns public.chat_calls language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_calls;
begin
  select * into _c from public.chat_calls where id = _call;
  if _c.id is null or not public.is_chat_member(_c.conversation_id, _me) then raise exception 'কল পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if _c.status not in ('ringing', 'active') then raise exception 'কলটি শেষ হয়ে গেছে' using errcode = '22023'; end if;
  insert into public.chat_call_participants (call_id, user_id, status, joined_at) values (_call, _me, 'joined', now())
  on conflict (call_id, user_id) do update set status = 'joined', joined_at = now(), left_at = null;
  update public.chat_calls set status = 'active', answered_at = coalesce(answered_at, now()) where id = _call returning * into _c;
  update public.notification_jobs set status = 'cancelled', last_error = 'কল ধরা হয়েছে', updated_at = now()
   where kind = 'chat_call' and user_id = _me and status in ('pending', 'retry') and payload->>'call_id' = _call::text;
  return _c;
end $$;

create or replace function public.chat_call_decline(_call uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_calls;
begin
  select * into _c from public.chat_calls where id = _call;
  if _c.id is null or not public.is_chat_member(_c.conversation_id, _me) then return; end if;
  update public.chat_call_participants set status = 'declined', left_at = now() where call_id = _call and user_id = _me and status = 'ringing';
  update public.notification_jobs set status = 'cancelled', last_error = 'কল প্রত্যাখ্যাত', updated_at = now()
   where kind = 'chat_call' and user_id = _me and status in ('pending', 'retry') and payload->>'call_id' = _call::text;
  -- Nobody else is ringing or talking with the caller: the call is over.
  if not exists (select 1 from public.chat_call_participants where call_id = _call and user_id <> _c.started_by and status in ('ringing', 'joined')) then
    perform public.chat_call_finish(_call, case when _c.answered_at is null then 'declined' else 'ended' end, 'declined');
  end if;
end $$;

create or replace function public.chat_call_leave(_call uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _c public.chat_calls; _left int;
begin
  select * into _c from public.chat_calls where id = _call;
  if _c.id is null or not public.is_chat_member(_c.conversation_id, _me) then return; end if;
  update public.chat_call_participants set status = 'left', left_at = now() where call_id = _call and user_id = _me and status in ('joined', 'ringing');
  insert into public.chat_call_signals (call_id, from_user, to_user, kind)
  select _call, _me, p.user_id, 'bye' from public.chat_call_participants p where p.call_id = _call and p.status = 'joined' and p.user_id <> _me;
  select count(*) into _left from public.chat_call_participants where call_id = _call and status = 'joined';
  if _left = 0 or (_left = 1 and not exists (select 1 from public.chat_call_participants where call_id = _call and status = 'ringing')) then
    perform public.chat_call_finish(_call, case when _c.answered_at is null then 'missed' else 'ended' end, 'hangup');
  end if;
end $$;

create or replace function public.chat_call_update_state(_call uuid, _muted boolean, _camera_off boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.chat_call_participants set muted = coalesce(_muted, muted), camera_off = coalesce(_camera_off, camera_off)
   where call_id = _call and user_id = public.chat_require_user();
end $$;

create or replace function public.chat_call_signal(_call uuid, _to uuid, _kind text, _payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user();
begin
  if _kind not in ('offer', 'answer', 'ice', 'bye') then raise exception 'invalid signal' using errcode = '22023'; end if;
  if pg_column_size(_payload) > 65536 then raise exception 'signal too large' using errcode = '22001'; end if;
  if not exists (select 1 from public.chat_calls c where c.id = _call and c.status in ('ringing', 'active')) then
    raise exception 'কলটি শেষ হয়ে গেছে' using errcode = '22023';
  end if;
  if not exists (select 1 from public.chat_call_participants where call_id = _call and user_id = _me and status = 'joined')
     or not exists (select 1 from public.chat_call_participants where call_id = _call and user_id = _to) then
    raise exception 'কলে আপনি নেই' using errcode = '42501';
  end if;
  insert into public.chat_call_signals (call_id, from_user, to_user, kind, payload) values (_call, _me, _to, _kind, coalesce(_payload, '{}'::jsonb));
end $$;

-- Unanswered calls stop ringing after 45 s; calls with nobody left are closed; old signals removed.
create or replace function public.chat_call_expire()
returns int language plpgsql security definer set search_path = public as $$
declare r record; _n int := 0;
begin
  update public.chat_call_participants p set status = 'missed'
    from public.chat_calls c where c.id = p.call_id and p.status = 'ringing' and p.invited_at < now() - interval '45 seconds';
  for r in
    select c.id, c.answered_at from public.chat_calls c
     where c.status in ('ringing', 'active')
       and (c.started_at < now() - interval '6 hours'
            or (c.started_at < now() - interval '45 seconds'
                and not exists (select 1 from public.chat_call_participants p where p.call_id = c.id and p.status = 'ringing')
                and (select count(*) from public.chat_call_participants p where p.call_id = c.id and p.status = 'joined') <= 1))
  loop
    perform public.chat_call_finish(r.id, case when r.answered_at is null then 'missed' else 'ended' end, 'timeout');
    _n := _n + 1;
  end loop;
  delete from public.chat_call_signals where created_at < now() - interval '1 hour';
  return _n;
end $$;

create or replace function public.chat_call_history(_limit int default 100)
returns table (call_id uuid, conversation_id uuid, kind text, status text, my_status text, started_by uuid, outgoing boolean,
  started_at timestamptz, answered_at timestamptz, ended_at timestamptz, title text, avatar text, is_group boolean, other_id uuid)
language sql stable security definer set search_path = public as $$
  select c.id, c.conversation_id, c.kind, c.status, p.status, c.started_by, c.started_by = auth.uid(),
         c.started_at, c.answered_at, c.ended_at,
         case when cv.kind = 'group' then cv.title else (select public.chat_display_name(o.user_id) from public.chat_members o where o.conversation_id = cv.id and o.user_id <> auth.uid() limit 1) end,
         case when cv.kind = 'group' then cv.avatar_path else (select pr.avatar_url from public.chat_members o join public.profiles pr on pr.id = o.user_id where o.conversation_id = cv.id and o.user_id <> auth.uid() limit 1) end,
         cv.kind = 'group',
         case when cv.kind = 'direct' then (select o.user_id from public.chat_members o where o.conversation_id = cv.id and o.user_id <> auth.uid() limit 1) end
    from public.chat_call_participants p
    join public.chat_calls c on c.id = p.call_id
    join public.chat_conversations cv on cv.id = c.conversation_id
   where p.user_id = auth.uid()
   order by c.started_at desc
   limit least(greatest(coalesce(_limit, 100), 1), 300)
$$;

-- =====================================================================
-- 10) Engine -> Messenger delivery (system account)
-- =====================================================================
create or replace function public.chat_system_deliver(_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _o public.chat_system_outbox; _cid uuid; _m public.chat_messages; _text text;
begin
  select * into _o from public.chat_system_outbox where id = _id for update skip locked;
  if _o.id is null or _o.status <> 'pending' then return _o.message_id; end if;
  begin
    _cid := public.chat_system_conversation(_o.user_id);
    _text := btrim(concat_ws(E'\n', nullif(btrim(coalesce(_o.title, '')), ''), nullif(btrim(coalesce(_o.body, '')), '')));
    if _text = '' then _text := 'HAFIZUL WAQT'; end if;
    insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, notify_key, meta)
    values (_cid, null, 'system', 'system', left(_text, 4000), 'outbox:' || _o.source_key,
            jsonb_build_object('title', _o.title, 'link', _o.link, 'actions', _o.actions, 'source_kind', _o.source_kind) || coalesce(_o.meta, '{}'::jsonb))
    on conflict (notify_key) where notify_key is not null do nothing
    returning * into _m;
    if _m.id is null then select * into _m from public.chat_messages where notify_key = 'outbox:' || _o.source_key; end if;
    update public.chat_conversations set last_message_at = _m.created_at, last_message_preview = left(regexp_replace(_text, '\s+', ' ', 'g'), 140),
           last_sender_id = null, updated_at = now() where id = _cid and coalesce(last_message_at, '-infinity') <= _m.created_at;
    update public.chat_system_outbox set status = 'delivered', delivered_at = now(), message_id = _m.id, attempts = attempts + 1, last_error = null
     where id = _o.id;
    return _m.id;
  exception when others then
    update public.chat_system_outbox set attempts = attempts + 1, last_error = left(sqlerrm, 500),
           status = case when attempts + 1 >= 8 then 'failed' else 'pending' end,
           next_attempt_at = now() + make_interval(mins => least(power(2, attempts + 1)::int, 60))
     where id = _o.id;
    return null;
  end;
end $$;

-- Retries waiting / failed-before deliveries (pg_cron every minute; also callable by admins).
create or replace function public.chat_system_flush(_limit int default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; _ok int := 0; _bad int := 0;
begin
  if auth.uid() is not null and not public.is_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select id from public.chat_system_outbox where status = 'pending' and next_attempt_at <= now()
            order by created_at limit least(greatest(coalesce(_limit, 500), 1), 5000) loop
    if public.chat_system_deliver(r.id) is not null then _ok := _ok + 1; else _bad := _bad + 1; end if;
  end loop;
  perform public.chat_call_expire();
  return jsonb_build_object('delivered', _ok, 'failed', _bad);
end $$;

-- Every engine message recorded in the bell inbox also goes to the user's HAFIZUL WAQT conversation.
-- Never raises: the engine keeps working even if the messenger part fails (the row is retried).
create or replace function public.chat_mirror_inbox()
returns trigger language plpgsql security definer set search_path = public as $$
declare _mode text; _id uuid;
begin
  begin
    _mode := coalesce((select value->>'engine_delivery' from public.platform_settings where key = 'messenger'), 'mirror');
    if _mode = 'off' or new.user_id is null then return new; end if;
    insert into public.chat_system_outbox (user_id, source_key, source_kind, title, body, link, actions, meta)
    values (new.user_id, 'inbox:' || new.user_id::text || ':' || coalesce(new.mirror_key, new.id::text), new.kind, new.title, new.body, new.link,
            coalesce(new.actions, '[]'::jsonb), jsonb_build_object('inbox_id', new.id))
    on conflict (source_key) do nothing
    returning id into _id;
    if _id is not null then perform public.chat_system_deliver(_id); end if;
  exception when others then
    raise warning 'messenger mirror failed: %', sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists trg_chat_mirror_inbox on public.in_app_notifications;
create trigger trg_chat_mirror_inbox after insert on public.in_app_notifications for each row execute function public.chat_mirror_inbox();

-- =====================================================================
-- 11) Admin support inbox
-- =====================================================================
create or replace function public.chat_require_admin()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return auth.uid();
end $$;

create or replace function public.chat_admin_inbox(_status text default 'open', _search text default null, _limit int default 100)
returns table (conversation_id uuid, user_id uuid, member_id text, full_name text, email text, avatar_url text,
  last_user_message_at timestamptz, last_message_at timestamptz, last_message_preview text, unread bigint, support_status text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.chat_require_admin();
  return query
  select c.id, c.system_user_id, p.member_id, p.full_name, p.email, p.avatar_url, c.last_user_message_at, c.last_message_at,
         (select public.chat_preview(m.kind, m.body, m.attachment) from public.chat_messages m
           where m.conversation_id = c.id and m.sender_kind <> 'system' and m.deleted_at is null order by m.created_at desc limit 1),
         (select count(*) from public.chat_messages m where m.conversation_id = c.id and m.sender_kind = 'user' and m.deleted_at is null
             and m.created_at > coalesce(c.admin_read_at, '-infinity'::timestamptz)),
         c.support_status
    from public.chat_conversations c
    left join public.profiles p on p.id = c.system_user_id
   where c.kind = 'system' and c.last_user_message_at is not null
     and (_status is null or _status = 'all' or c.support_status = _status)
     and (_search is null or btrim(_search) = '' or p.member_id = public.normalize_member_id(_search)
          or p.full_name ilike '%' || _search || '%' or p.email ilike '%' || _search || '%')
   order by c.last_user_message_at desc
   limit least(greatest(coalesce(_limit, 100), 1), 500);
end $$;

create or replace function public.chat_admin_messages(_cid uuid, _before timestamptz default null, _limit int default 100)
returns table (id uuid, sender_kind text, kind text, body text, attachment jsonb, created_at timestamptz, deleted_at timestamptz,
  meta jsonb, admin_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.chat_require_admin();
  if not exists (select 1 from public.chat_conversations where id = _cid and kind = 'system') then raise exception 'not a support conversation' using errcode = '22023'; end if;
  return query
  select m.id, m.sender_kind, m.kind, case when m.deleted_at is null then m.body else '' end,
         case when m.deleted_at is null then m.attachment end, m.created_at, m.deleted_at, m.meta,
         (select public.chat_display_name(a.admin_id) from public.chat_admin_replies a where a.message_id = m.id)
    from public.chat_messages m
   where m.conversation_id = _cid and (_before is null or m.created_at < _before)
   order by m.created_at desc
   limit least(greatest(coalesce(_limit, 100), 1), 300);
end $$;

create or replace function public.chat_admin_reply(_cid uuid, _body text)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare _admin uuid := public.chat_require_admin(); _c public.chat_conversations; _m public.chat_messages; _t text := btrim(coalesce(_body, ''));
begin
  select * into _c from public.chat_conversations where id = _cid and kind = 'system';
  if _c.id is null then raise exception 'not a support conversation' using errcode = '22023'; end if;
  if _t = '' or char_length(_t) > 4000 then raise exception 'উত্তর ১–৪০০০ অক্ষরের হবে' using errcode = '22023'; end if;
  insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body) values (_cid, null, 'admin', 'text', _t) returning * into _m;
  insert into public.chat_admin_replies (message_id, admin_id) values (_m.id, _admin);
  update public.chat_conversations set last_message_at = _m.created_at, last_message_preview = left(regexp_replace(_t, '\s+', ' ', 'g'), 140),
         last_sender_id = null, admin_read_at = now(), updated_at = now() where id = _cid;
  perform public.chat_enqueue_ring(_m, 'HAFIZUL WAQT', public.chat_system_member_id(), null);
  return _m;
end $$;

create or replace function public.chat_admin_mark(_cid uuid, _status text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.chat_require_admin();
  if _status is not null and _status not in ('open', 'closed') then raise exception 'invalid status' using errcode = '22023'; end if;
  update public.chat_conversations set admin_read_at = now(), support_status = coalesce(_status, support_status) where id = _cid and kind = 'system';
end $$;

create or replace function public.chat_admin_unread()
returns bigint language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin(auth.uid()) then return 0; end if;
  return (select count(*) from public.chat_conversations c where c.kind = 'system' and c.support_status = 'open'
            and c.last_user_message_at > coalesce(c.admin_read_at, '-infinity'::timestamptz));
end $$;

create or replace function public.chat_admin_reports(_status text default 'open', _limit int default 100)
returns table (id uuid, reason text, details text, status text, created_at timestamptz, reporter_member_id text, reporter_name text,
  reported_user_id uuid, reported_member_id text, reported_name text, message_body text, conversation_id uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.chat_require_admin();
  return query
  select r.id, r.reason, r.details, r.status, r.created_at, a.member_id, a.full_name, r.reported_user_id, b.member_id, b.full_name,
         (select m.body from public.chat_messages m where m.id = r.message_id), r.conversation_id
    from public.chat_reports r left join public.profiles a on a.id = r.reporter_id left join public.profiles b on b.id = r.reported_user_id
   where _status is null or _status = 'all' or r.status = _status
   order by r.created_at desc limit least(greatest(coalesce(_limit, 100), 1), 500);
end $$;

create or replace function public.chat_admin_resolve_report(_id uuid, _status text)
returns void language plpgsql security definer set search_path = public as $$
declare _admin uuid := public.chat_require_admin();
begin
  if _status not in ('reviewed', 'dismissed', 'open') then raise exception 'invalid status' using errcode = '22023'; end if;
  update public.chat_reports set status = _status, handled_by = _admin, handled_at = now() where id = _id;
end $$;

create or replace function public.chat_admin_delivery()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chat_require_admin();
  return jsonb_build_object(
    'mode', coalesce((select value->>'engine_delivery' from public.platform_settings where key = 'messenger'), 'mirror'),
    'last_24h', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from public.chat_system_outbox where created_at > now() - interval '24 hours' group by status) s),
    'pending', (select count(*) from public.chat_system_outbox where status = 'pending'),
    'failed', (select count(*) from public.chat_system_outbox where status = 'failed'),
    'recent_failures', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select o.id, o.source_kind, o.title, o.attempts, o.last_error, o.created_at, p.member_id
          from public.chat_system_outbox o left join public.profiles p on p.id = o.user_id
         where o.status in ('failed', 'pending') and o.attempts > 0 order by o.created_at desc limit 20) x));
end $$;

create or replace function public.chat_admin_set_delivery(_mode text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if _mode not in ('mirror', 'off') then raise exception 'invalid mode' using errcode = '22023'; end if;
  update public.platform_settings set value = value || jsonb_build_object('engine_delivery', _mode), updated_at = now(), updated_by = auth.uid()
   where key = 'messenger';
end $$;

create or replace function public.chat_admin_retry_failed()
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  perform public.chat_require_admin();
  update public.chat_system_outbox set status = 'pending', next_attempt_at = now(), attempts = 0 where status = 'failed';
  get diagnostics _n = row_count;
  perform public.chat_system_flush(1000);
  return _n;
end $$;

-- Server-side immediate push for the caller's new chat rings/calls (used by the chat-push Edge Function).
create or replace function public.chat_claim_push_jobs(_sender uuid)
returns setof public.notification_jobs language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.notification_jobs j
     set status = 'processing', locked_at = now(), attempts = j.attempts + 1
   where j.id in (
     select id from public.notification_jobs
      where status = 'pending' and kind in ('chat_message', 'chat_call') and payload->>'sender_id' = _sender::text
        and created_at > now() - interval '2 minutes' and scheduled_at <= now() + interval '5 seconds'
      order by scheduled_at limit 100 for update skip locked)
  returning j.*;
end $$;

-- =====================================================================
-- 12) Storage: private "chat-media" bucket, members of a chat only
-- =====================================================================
-- Object names are "<conversation id>/<uploader id>/<file>". Never raises on other names.
create or replace function public.chat_storage_can(_name text, _write boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _parts text[] := string_to_array(coalesce(_name, ''), '/'); _cid uuid;
begin
  if auth.uid() is null or array_length(_parts, 1) <> 3 then return false; end if;
  begin _cid := _parts[1]::uuid; exception when others then return false; end;
  if _write and _parts[2] <> auth.uid()::text then return false; end if;
  -- Admins may open files users sent to the HAFIZUL WAQT support conversation (read only).
  return public.is_chat_member(_cid, auth.uid())
      or (not _write and public.is_admin(auth.uid())
          and exists (select 1 from public.chat_conversations c where c.id = _cid and c.kind = 'system'));
end $$;
revoke all on function public.chat_storage_can(text, boolean) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.chat_storage_can(text, boolean) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.chat_storage_can(text, boolean) to authenticated; end if;
end $$;

do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit)
  values ('chat-media', 'chat-media', false, 26214400)
  on conflict (id) do update set public = false, file_size_limit = 26214400;
  execute 'drop policy if exists chat_media_read on storage.objects';
  execute $p$create policy chat_media_read on storage.objects for select to authenticated using (
    bucket_id = 'chat-media' and public.chat_storage_can(name, false))$p$;
  execute 'drop policy if exists chat_media_insert on storage.objects';
  execute $p$create policy chat_media_insert on storage.objects for insert to authenticated with check (
    bucket_id = 'chat-media' and public.chat_storage_can(name, true))$p$;
  execute 'drop policy if exists chat_media_delete on storage.objects';
  execute $p$create policy chat_media_delete on storage.objects for delete to authenticated using (
    bucket_id = 'chat-media' and public.chat_storage_can(name, true))$p$;
end $$;

-- =====================================================================
-- 13) Function rights, Realtime, cron
-- =====================================================================
do $$
declare f text;
begin
  -- Signed-in users.
  foreach f in array array[
    'public.normalize_member_id(text)', 'public.chat_find_user(text)', 'public.chat_search_users(text, int)',
    'public.chat_user_profile(uuid)', 'public.chat_contacts_list()', 'public.chat_set_contact(uuid, boolean, text)',
    'public.chat_get_settings()', 'public.chat_update_settings(jsonb)', 'public.chat_heartbeat()', 'public.chat_presence(uuid[])',
    'public.chat_set_block(uuid, boolean)', 'public.chat_blocked_list()', 'public.chat_report(uuid, uuid, uuid, text, text)',
    'public.chat_open_direct(text)', 'public.chat_open_user(uuid)', 'public.chat_list()', 'public.chat_unread_total()',
    'public.chat_mark_read(uuid)', 'public.chat_mark_delivered()', 'public.chat_set_member_flag(uuid, text, boolean)',
    'public.chat_set_mute(uuid, boolean)', 'public.chat_conversation_info(uuid)', 'public.chat_history(uuid, timestamptz, int)',
    'public.chat_message(uuid)', 'public.chat_search_messages(text, uuid, int)',
    'public.chat_send_message(uuid, text, text, jsonb, uuid, boolean, text)', 'public.chat_send(uuid, text)',
    'public.chat_edit_message(uuid, text)', 'public.chat_delete_message(uuid)', 'public.chat_hide_message(uuid)',
    'public.chat_react(uuid, text)', 'public.chat_create_group(text, text, uuid[])', 'public.chat_group_update(uuid, jsonb)',
    'public.chat_group_add_members(uuid, uuid[])', 'public.chat_group_remove_member(uuid, uuid)',
    'public.chat_group_set_role(uuid, uuid, text)', 'public.chat_group_leave(uuid)', 'public.chat_group_invite(uuid, boolean)',
    'public.chat_group_preview(text)', 'public.chat_group_join(text)',
    'public.chat_call_start(uuid, text)', 'public.chat_call_join(uuid)', 'public.chat_call_decline(uuid)', 'public.chat_call_leave(uuid)',
    'public.chat_call_update_state(uuid, boolean, boolean)', 'public.chat_call_signal(uuid, uuid, text, jsonb)', 'public.chat_call_history(int)',
    'public.chat_admin_inbox(text, text, int)', 'public.chat_admin_messages(uuid, timestamptz, int)', 'public.chat_admin_reply(uuid, text)',
    'public.chat_admin_mark(uuid, text)', 'public.chat_admin_unread()', 'public.chat_admin_reports(text, int)',
    'public.chat_admin_resolve_report(uuid, text)', 'public.chat_admin_delivery()', 'public.chat_admin_set_delivery(text)',
    'public.chat_admin_retry_failed()', 'public.chat_system_flush(int)',
    'public.is_chat_member(uuid, uuid)', 'public.chat_call_member(uuid, uuid)', 'public.chat_require_user()'
  ] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  -- Internal only (server / other functions).
  foreach f in array array[
    'public.chat_setting(uuid)', 'public.chat_is_blocked_between(uuid, uuid)', 'public.chat_member_role(uuid, uuid)',
    'public.chat_display_name(uuid)', 'public.chat_last_seen_for(uuid, uuid)', 'public.chat_system_conversation(uuid)',
    'public.chat_enqueue_ring(public.chat_messages, text, text, uuid)', 'public.chat_notice(uuid, text, jsonb, text)',
    'public.chat_valid_attachment(uuid, uuid, text, jsonb)', 'public.chat_can_add(uuid, uuid)',
    'public.chat_require_group_admin(uuid, uuid, boolean)', 'public.chat_call_finish(uuid, text, text)', 'public.chat_call_expire()',
    'public.chat_system_deliver(uuid)', 'public.chat_mirror_inbox()', 'public.chat_require_admin()', 'public.chat_claim_push_jobs(uuid)'
  ] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end $$;
-- chat_require_admin / chat_setting etc. run inside security-definer functions owned by the migration role.
grant execute on function public.chat_preview(text, text, jsonb) to authenticated;
grant execute on function public.chat_system_member_id() to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['chat_reactions', 'chat_calls', 'chat_call_participants', 'chat_call_signals'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

do $outer$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron not available, skipping messenger flush schedule: %', sqlerrm;
    return;
  end;
  begin
    perform cron.unschedule(jobname) from cron.job where jobname = 'messenger-flush';
    perform cron.schedule('messenger-flush', '* * * * *', 'select public.chat_system_flush(1000)');
  exception when others then
    raise notice 'messenger-flush schedule skipped: %', sqlerrm;
  end;
end
$outer$;
