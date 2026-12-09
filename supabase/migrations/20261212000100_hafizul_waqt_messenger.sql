-- HAFIZUL WAQT Messenger: users chat with each other by their HAFIZUL WAQT ID (HW-001234),
-- like WhatsApp. Messages are stored here, appear instantly (Realtime) and ring the phone
-- through the existing notification queue (kind "chat_message"), even when the app is closed.
--
-- 1) IDs: the old "AA-" prefix (Al Ahsan Namaz Portal) becomes "HW-"; the number stays the same.
--    Old IDs typed by people ("AA-001002", "1002", "hw1002") still find the right person.
-- 2) chat_conversations / chat_members / chat_messages / chat_blocks with RLS: only members
--    read a conversation; writes go through the functions below (never straight inserts).
-- 3) chat_* functions: find by ID, open a chat, send, read, delete, mute, block, list, unread.
-- Safe to run more than once.

-- ---------- 1) HAFIZUL WAQT IDs ----------
-- The guard trigger keeps IDs fixed for app users; this one-time rename runs without it.
alter table public.profiles disable trigger trg_guard_member_id;
update public.profiles set member_id = 'HW-' || substr(member_id, 4) where member_id like 'AA-%';
alter table public.profiles enable trigger trg_guard_member_id;
alter table public.profiles alter column member_id set default ('HW-' || lpad(nextval('public.member_id_seq')::text, 6, '0'));

-- "hw-1002", "HW001002", "AA-001002", "1002" -> "HW-001002".
create or replace function public.normalize_member_id(_id text)
returns text language sql immutable set search_path = public as $$
  select case
    when v ~ '^[0-9]{1,9}$' then 'HW-' || lpad(v, greatest(6, length(v)), '0')
    when v ~ '^(HW|AA)-?[0-9]{1,9}$' then 'HW-' || lpad(regexp_replace(v, '^(HW|AA)-?', ''), greatest(6, length(regexp_replace(v, '^(HW|AA)-?', ''))), '0')
    else v end
  from (select upper(regexp_replace(coalesce(_id, ''), '\s', '', 'g')) as v) s
$$;

-- Progress sharing ("guardian") finds people the same way.
create or replace function public.guardian_invite(_member_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _viewer uuid; _id uuid; _name text;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select id into _viewer from public.profiles where member_id = public.normalize_member_id(_member_id);
  if _viewer is null then raise exception 'এই আইডিতে কোনো ব্যবহারকারী নেই' using errcode = 'P0002'; end if;
  if _viewer = auth.uid() then raise exception 'নিজের আইডি দেওয়া যাবে না' using errcode = '22023'; end if;
  insert into public.guardian_links (owner_id, viewer_id, status) values (auth.uid(), _viewer, 'pending')
  on conflict (owner_id, viewer_id) do update set status = 'pending', responded_at = null, created_at = now()
  returning id into _id;
  select coalesce(full_name, member_id) into _name from public.profiles where id = auth.uid();
  perform public.inbox_record(_viewer, 'guardian:' || _id::text || ':' || extract(epoch from now())::bigint, 'guardian',
    'অগ্রগতি দেখার অনুরোধ', coalesce(_name, 'একজন ব্যবহারকারী') || ' আপনাকে তার নামাজের অগ্রগতি দেখার অনুমতি দিতে চান। ড্যাশবোর্ড থেকে গ্রহণ বা প্রত্যাখ্যান করুন।',
    '/namaz/dashboard#guardian', 'in_app', null, jsonb_build_object('kind', 'guardian', 'link_id', _id), '[]'::jsonb);
  return jsonb_build_object('ok', true, 'id', _id);
end $$;

-- ---------- 2) tables ----------
create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  direct_key text unique,                       -- "<smaller uuid>:<larger uuid>" for one-to-one chats
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  last_message_preview text,
  last_sender_id uuid
);

create table if not exists public.chat_members (
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz,
  muted boolean not null default false,
  primary key (conversation_id, user_id)
);
create index if not exists idx_chat_members_user on public.chat_members (user_id);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default clock_timestamp(),  -- keeps order even within one transaction
  deleted_at timestamptz,
  constraint chat_messages_body_check check (deleted_at is not null or char_length(body) between 1 and 4000)
);
create index if not exists idx_chat_messages_conv on public.chat_messages (conversation_id, created_at desc);
create index if not exists idx_chat_messages_sender on public.chat_messages (sender_id, created_at desc);

create table if not exists public.chat_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

-- ---------- RLS: members only ----------
create or replace function public.is_chat_member(_cid uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_members where conversation_id = _cid and user_id = _uid)
$$;

alter table public.chat_conversations enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_blocks enable row level security;

drop policy if exists chat_conv_members on public.chat_conversations;
create policy chat_conv_members on public.chat_conversations for select to authenticated
  using (public.is_chat_member(id, auth.uid()));
drop policy if exists chat_members_members on public.chat_members;
create policy chat_members_members on public.chat_members for select to authenticated
  using (public.is_chat_member(conversation_id, auth.uid()));
drop policy if exists chat_messages_members on public.chat_messages;
create policy chat_messages_members on public.chat_messages for select to authenticated
  using (public.is_chat_member(conversation_id, auth.uid()));
drop policy if exists chat_blocks_own on public.chat_blocks;
create policy chat_blocks_own on public.chat_blocks for select to authenticated
  using (blocker_id = auth.uid());

-- Explicit grants (do not rely on Supabase default privileges): read only; writes via functions.
revoke all on public.chat_conversations, public.chat_members, public.chat_messages, public.chat_blocks from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.chat_conversations, public.chat_members, public.chat_messages, public.chat_blocks from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.chat_conversations, public.chat_members, public.chat_messages, public.chat_blocks from authenticated;
    grant select on public.chat_conversations, public.chat_members, public.chat_messages, public.chat_blocks to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.chat_conversations, public.chat_members, public.chat_messages, public.chat_blocks to service_role;
  end if;
end $$;

-- ---------- 3) functions ----------
create or replace function public.chat_require_user()
returns uuid language plpgsql stable set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  return auth.uid();
end $$;

-- Find a person by ID: only the name and ID are shown (never the email).
create or replace function public.chat_find_user(_member_id text)
returns table (user_id uuid, member_id text, full_name text, avatar_url text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chat_require_user();
  return query
  select p.id, p.member_id, p.full_name, p.avatar_url from public.profiles p
   where p.member_id = public.normalize_member_id(_member_id) and p.is_active;
end $$;

-- Open (or create) the one-to-one chat with the person who has this ID.
create or replace function public.chat_open_direct(_member_id text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := public.chat_require_user(); _other uuid; _key text; _cid uuid;
begin
  select id into _other from public.profiles where member_id = public.normalize_member_id(_member_id) and is_active;
  if _other is null then raise exception 'এই আইডিতে কোনো ব্যবহারকারী নেই' using errcode = 'P0002'; end if;
  if _other = _me then raise exception 'নিজের আইডিতে মেসেজ পাঠানো যায় না' using errcode = '22023'; end if;
  _key := least(_me::text, _other::text) || ':' || greatest(_me::text, _other::text);
  insert into public.chat_conversations (direct_key, created_by) values (_key, _me) on conflict (direct_key) do nothing;
  select id into _cid from public.chat_conversations where direct_key = _key;
  insert into public.chat_members (conversation_id, user_id) values (_cid, _me), (_cid, _other) on conflict do nothing;
  return _cid;
end $$;

-- Send a message. Rings the other person's phone through the notification queue: while a
-- ring for this chat is still waiting, newer messages update it instead of adding more.
create or replace function public.chat_send(_cid uuid, _body text)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare
  _me uuid := public.chat_require_user();
  _text text := btrim(coalesce(_body, ''));
  _msg public.chat_messages;
  _name text; _mid text; _preview text; r record;
begin
  if not public.is_chat_member(_cid, _me) then raise exception 'এই চ্যাটে আপনি নেই' using errcode = '42501'; end if;
  if _text = '' then raise exception 'খালি মেসেজ পাঠানো যায় না' using errcode = '22023'; end if;
  if char_length(_text) > 4000 then raise exception 'মেসেজ অনেক বড় (সর্বোচ্চ ৪০০০ অক্ষর)' using errcode = '22001'; end if;
  if exists (select 1 from public.chat_members m join public.chat_blocks b
               on (b.blocker_id = m.user_id and b.blocked_id = _me) or (b.blocker_id = _me and b.blocked_id = m.user_id)
              where m.conversation_id = _cid and m.user_id <> _me) then
    raise exception 'এই ব্যবহারকারীকে মেসেজ পাঠানো যাচ্ছে না' using errcode = '42501';
  end if;
  -- Spam guard: at most 30 messages a minute.
  if (select count(*) from public.chat_messages where sender_id = _me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'খুব দ্রুত মেসেজ পাঠাচ্ছেন, একটু পরে চেষ্টা করুন' using errcode = '54000';
  end if;

  insert into public.chat_messages (conversation_id, sender_id, body) values (_cid, _me, _text) returning * into _msg;
  _preview := left(regexp_replace(_text, '\s+', ' ', 'g'), 140);
  update public.chat_conversations set last_message_at = _msg.created_at, last_message_preview = _preview, last_sender_id = _me where id = _cid;
  update public.chat_members set last_read_at = _msg.created_at where conversation_id = _cid and user_id = _me;

  select coalesce(nullif(btrim(full_name), ''), member_id), member_id into _name, _mid from public.profiles where id = _me;
  for r in
    select m.user_id, coalesce(p.preferred_language, 'bn') as lang
      from public.chat_members m left join public.profiles p on p.id = m.user_id
     where m.conversation_id = _cid and m.user_id <> _me and not m.muted
  loop
    update public.notification_jobs
       set payload = payload || jsonb_build_object('message_id', _msg.id, 'preview', _preview, 'sent_at', _msg.created_at,
                                                   'count', coalesce((payload->>'count')::int, 1) + 1),
           updated_at = now()
     where user_id = r.user_id and kind = 'chat_message' and status = 'pending' and locked_at is null
       and payload->>'conversation_id' = _cid::text;
    if not found then
      insert into public.notification_jobs (user_id, channel, kind, template_key, payload, scheduled_at, idempotency_key, max_attempts)
      values (r.user_id, 'push', 'chat_message', 'chat_message',
              jsonb_build_object('conversation_id', _cid, 'message_id', _msg.id, 'sender_id', _me, 'sender_name', coalesce(_name, 'HAFIZUL WAQT'),
                                 'sender_member_id', _mid, 'preview', _preview, 'sent_at', _msg.created_at, 'count', 1,
                                 'language', case when r.lang = 'en' then 'en' else 'bn' end),
              now(), r.user_id::text || ':push:chat:' || _msg.id::text, 3)
      on conflict (idempotency_key) do nothing;
    end if;
  end loop;
  return _msg;
end $$;

-- Mark a chat as read up to now.
create or replace function public.chat_mark_read(_cid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.chat_members set last_read_at = now() where conversation_id = _cid and user_id = public.chat_require_user();
end $$;

-- Delete one's own message (for everyone): the text is removed, a placeholder stays.
create or replace function public.chat_delete_message(_mid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _cid uuid;
begin
  update public.chat_messages set deleted_at = now(), body = ''
   where id = _mid and sender_id = public.chat_require_user() and deleted_at is null
  returning conversation_id into _cid;
  if _cid is null then raise exception 'মেসেজটি পাওয়া যায়নি' using errcode = 'P0002'; end if;
  update public.chat_conversations c set last_message_preview = coalesce(
      (select left(regexp_replace(body, '\s+', ' ', 'g'), 140) from public.chat_messages
        where conversation_id = _cid and deleted_at is null order by created_at desc limit 1), '')
   where c.id = _cid;
  -- A waiting ring for this message is cancelled.
  update public.notification_jobs set status = 'cancelled', last_error = 'মেসেজ মুছে ফেলা হয়েছে', updated_at = now()
   where kind = 'chat_message' and status = 'pending' and payload->>'message_id' = _mid::text;
end $$;

create or replace function public.chat_set_mute(_cid uuid, _muted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.chat_members set muted = coalesce(_muted, false) where conversation_id = _cid and user_id = public.chat_require_user();
end $$;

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

-- My chats, newest first, with the other person's name and ID and the unread count.
-- (Dropped first so this file can run again after 20261213000100 changed the columns.)
drop function if exists public.chat_list();
create function public.chat_list()
returns table (conversation_id uuid, other_id uuid, other_member_id text, other_name text, other_avatar text,
  last_message_at timestamptz, last_message_preview text, last_sender_id uuid, unread bigint, muted boolean,
  blocked boolean, other_last_read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, o.user_id, p.member_id, p.full_name, p.avatar_url,
         c.last_message_at, c.last_message_preview, c.last_sender_id,
         (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.sender_id <> auth.uid()
             and x.deleted_at is null and x.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)),
         me.muted,
         exists (select 1 from public.chat_blocks b where b.blocker_id = auth.uid() and b.blocked_id = o.user_id),
         o.last_read_at
    from public.chat_members me
    join public.chat_conversations c on c.id = me.conversation_id
    left join public.chat_members o on o.conversation_id = c.id and o.user_id <> me.user_id
    left join public.profiles p on p.id = o.user_id
   where me.user_id = auth.uid()
   order by coalesce(c.last_message_at, c.created_at) desc
$$;

create or replace function public.chat_unread_total()
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.chat_messages x
    join public.chat_members me on me.conversation_id = x.conversation_id and me.user_id = auth.uid()
   where x.sender_id <> auth.uid() and x.deleted_at is null and x.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)
$$;

-- Execute rights: signed-in users only.
do $$
declare f text;
begin
  foreach f in array array[
    'public.normalize_member_id(text)', 'public.chat_find_user(text)', 'public.chat_open_direct(text)',
    'public.chat_send(uuid, text)', 'public.chat_mark_read(uuid)', 'public.chat_delete_message(uuid)',
    'public.chat_set_mute(uuid, boolean)', 'public.chat_set_block(uuid, boolean)', 'public.chat_list()',
    'public.chat_unread_total()', 'public.is_chat_member(uuid, uuid)', 'public.chat_require_user()'
  ] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end $$;

-- Realtime: new messages and "seen" ticks appear instantly (RLS still applies).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['chat_messages', 'chat_members', 'chat_conversations'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
