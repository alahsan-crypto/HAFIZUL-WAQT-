-- Simple admin panel + personal inbox ID
-- 1) notification_rules: a "waqt start → jamaat" rule type (messages spread evenly until the
--    user's jamaat) and a simple_key, so the simple admin page owns exactly one push rule and
--    up to two Gmail rules per prayer (fajr:push, fajr:email_before, fajr:email_missed).
-- 2) in_app_notifications: users can star and delete their own messages (soft delete, so the
--    engine never brings a deleted reminder back).
-- 3) profiles.member_id: every user's own ID (AA-000123), shown in the inbox and profile.

-- ---------- 1) rules ----------
alter table public.notification_rules drop constraint if exists notification_rules_rule_type_check;
alter table public.notification_rules add constraint notification_rules_rule_type_check
  check (rule_type in ('waqt', 'jamaat', 'until_jamaat'));
alter table public.notification_rules add column if not exists simple_key text;
create unique index if not exists uq_notification_rules_simple_key on public.notification_rules (simple_key)
  where simple_key is not null;

-- ---------- 2) inbox: star + delete ----------
alter table public.in_app_notifications
  add column if not exists starred_at timestamptz,
  add column if not exists deleted_at timestamptz;
create index if not exists idx_inapp_visible on public.in_app_notifications (user_id, created_at desc) where deleted_at is null;
grant update (read_at, starred_at, deleted_at) on public.in_app_notifications to authenticated;

-- Star / unstar, delete / restore own messages (one call for many).
create or replace function public.inbox_update(_ids uuid[], _action text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _action not in ('star', 'unstar', 'delete', 'restore', 'read', 'unread') then
    raise exception 'invalid action %', _action;
  end if;
  update public.in_app_notifications set
    starred_at = case _action when 'star' then now() when 'unstar' then null else starred_at end,
    deleted_at = case _action when 'delete' then now() when 'restore' then null else deleted_at end,
    read_at    = case _action when 'read' then coalesce(read_at, now()) when 'unread' then null
                              when 'delete' then coalesce(read_at, now()) else read_at end
   where user_id = auth.uid() and id = any(coalesce(_ids, '{}'::uuid[]));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.inbox_update(uuid[], text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.inbox_update(uuid[], text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.inbox_update(uuid[], text) to authenticated;
  end if;
end $$;

-- "Mark all read" skips deleted messages.
create or replace function public.mark_notifications_read(_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  update public.in_app_notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and deleted_at is null and (_ids is null or id = any(_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 3) personal ID ----------
create sequence if not exists public.member_id_seq start 1001;
alter table public.profiles add column if not exists member_id text;
update public.profiles set member_id = 'AA-' || lpad(nextval('public.member_id_seq')::text, 6, '0')
 where member_id is null;
alter table public.profiles alter column member_id set default ('AA-' || lpad(nextval('public.member_id_seq')::text, 6, '0'));
create unique index if not exists uq_profiles_member_id on public.profiles (member_id);
-- Nobody changes an ID from the app (only the server can).
create or replace function public.guard_member_id()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then new.member_id := old.member_id; end if;
  return new;
end $$;
drop trigger if exists trg_guard_member_id on public.profiles;
create trigger trg_guard_member_id before update on public.profiles for each row execute function public.guard_member_id();

-- Users list shows each user's ID (and can be searched by it).
drop function if exists public.admin_list_users(text, int, int);
create function public.admin_list_users(_search text default null, _limit int default 50, _offset int default 0)
returns table (id uuid, email text, full_name text, is_active boolean, roles public.app_role[],
  email_enabled boolean, push_enabled boolean, in_app_enabled boolean, admin_paused boolean,
  push_devices bigint, created_at timestamptz, last_seen_at timestamptz, member_id text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.email, p.full_name, p.is_active,
         coalesce(array_agg(distinct r.role) filter (where r.role is not null), '{}'),
         np.email_enabled, np.push_enabled, np.in_app_enabled, np.admin_paused,
         (select count(*) from public.push_subscriptions s where s.user_id = p.id and s.is_active),
         p.created_at, p.last_seen_at, p.member_id
  from public.profiles p
  left join public.user_roles r on r.user_id = p.id
  left join public.notification_preferences np on np.user_id = p.id
  where _search is null or p.email ilike '%' || _search || '%' or p.full_name ilike '%' || _search || '%'
     or p.member_id ilike '%' || _search || '%'
  group by p.id, np.id
  order by p.created_at desc
  limit least(greatest(_limit, 1), 200) offset greatest(_offset, 0);
end $$;
revoke all on function public.admin_list_users(text, int, int) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.admin_list_users(text, int, int) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.admin_list_users(text, int, int) to authenticated;
  end if;
end $$;

-- With exactly one active mosque and no default, that mosque becomes the default
-- (users who did not pick a mosque follow its jamaat times).
update public.mosques set is_default = true
 where is_active and not exists (select 1 from public.mosques where is_default)
   and (select count(*) from public.mosques where is_active) = 1;
