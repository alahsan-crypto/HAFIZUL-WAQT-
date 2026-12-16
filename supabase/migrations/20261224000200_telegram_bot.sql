-- AL AHSAN NAMAZ Telegram bot, step 2: accounts, one-time connect links, Telegram Login,
-- bot preferences, webhook idempotency, Islamic content, admin read models.
-- Additive and idempotent. No second scheduler: Telegram messages are rows of the existing
-- notification_jobs queue (channel 'telegram'), planned by notification-scheduler and sent
-- by notification-dispatcher. Secrets (bot token, webhook secret, login client secret) live
-- only in Edge Function secrets and never in these tables.

-- ---------------------------------------------------------------- linked Telegram chats
create table if not exists public.telegram_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  telegram_user_id bigint not null,
  chat_id bigint not null,
  username text,
  first_name text,
  is_active boolean not null default true,
  blocked_at timestamptz,                 -- the user blocked the bot (403 / my_chat_member kicked)
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz,
  disconnect_reason text,
  last_interaction_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One active Telegram chat per website account, and one website account per Telegram account.
create unique index if not exists uq_tg_account_user_active on public.telegram_accounts (user_id) where is_active;
create unique index if not exists uq_tg_account_tg_active on public.telegram_accounts (telegram_user_id) where is_active;
create index if not exists idx_tg_account_chat on public.telegram_accounts (chat_id);

-- ---------------------------------------------------------------- what the bot sends (same table for website and bot)
create table if not exists public.telegram_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  fajr boolean not null default true,
  dhuhr boolean not null default true,
  asr boolean not null default true,
  maghrib boolean not null default true,
  isha boolean not null default true,
  daily_timetable boolean not null default false,
  daily_content boolean not null default false,
  announcements boolean not null default true,
  language text not null default 'bn' check (language in ('bn', 'en')),
  consent_at timestamptz,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- one-time connect links (hash only)
create table if not exists public.telegram_link_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_telegram_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists idx_tg_link_user on public.telegram_link_tokens (user_id, created_at desc);

-- ---------------------------------------------------------------- Telegram Login (OpenID Connect)
create table if not exists public.telegram_oauth_states (
  id uuid primary key default gen_random_uuid(),
  state_hash text not null unique,
  code_verifier text not null,           -- PKCE verifier; single use, deleted after 1 day
  nonce text not null,
  purpose text not null check (purpose in ('login', 'link')),
  user_id uuid references auth.users(id) on delete cascade,
  client_hash text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_tg_oauth_created on public.telegram_oauth_states (created_at);

create table if not exists public.telegram_login_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null unique,          -- verified id_token "sub"
  telegram_user_id bigint,
  username text,
  name text,
  linked_at timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index if not exists uq_tg_identity_user on public.telegram_login_identities (user_id);

-- A verified Telegram login that is not linked to a website account yet (short-lived ticket).
create table if not exists public.telegram_pending_logins (
  id uuid primary key default gen_random_uuid(),
  ticket_hash text not null unique,
  subject text not null,
  telegram_user_id bigint,
  username text,
  name text,
  bot_access boolean not null default false,
  client_hash text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- webhook updates (idempotency + monitoring)
create table if not exists public.telegram_updates (
  update_id bigint primary key,
  telegram_user_id bigint,
  kind text not null,
  command text,
  status text not null default 'received' check (status in ('received', 'handled', 'ignored', 'rate_limited', 'error')),
  error text,
  ms integer,
  received_at timestamptz not null default now()
);
create index if not exists idx_tg_updates_received on public.telegram_updates (received_at desc);
create index if not exists idx_tg_updates_user on public.telegram_updates (telegram_user_id, received_at desc);

-- ---------------------------------------------------------------- authentic Islamic content (admin managed)
create table if not exists public.telegram_content (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('quran', 'hadith', 'dua')),
  arabic text not null,
  text_bn text not null,
  text_en text,
  reference text not null,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, reference)
);

-- ---------------------------------------------------------------- RLS
alter table public.telegram_accounts enable row level security;
alter table public.telegram_preferences enable row level security;
alter table public.telegram_link_tokens enable row level security;
alter table public.telegram_oauth_states enable row level security;
alter table public.telegram_login_identities enable row level security;
alter table public.telegram_pending_logins enable row level security;
alter table public.telegram_updates enable row level security;
alter table public.telegram_content enable row level security;

drop policy if exists tg_accounts_read on public.telegram_accounts;
create policy tg_accounts_read on public.telegram_accounts for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists tg_prefs_read on public.telegram_preferences;
create policy tg_prefs_read on public.telegram_preferences for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists tg_prefs_update on public.telegram_preferences;
create policy tg_prefs_update on public.telegram_preferences for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists tg_identity_read on public.telegram_login_identities;
create policy tg_identity_read on public.telegram_login_identities for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists tg_updates_admin on public.telegram_updates;
create policy tg_updates_admin on public.telegram_updates for select to authenticated using (public.is_admin());
drop policy if exists tg_content_read on public.telegram_content;
create policy tg_content_read on public.telegram_content for select to anon, authenticated using (is_active or public.is_admin());
drop policy if exists tg_content_admin on public.telegram_content;
create policy tg_content_admin on public.telegram_content for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
-- link tokens, oauth states and pending logins: no policies (Edge Functions with the service role only).

revoke all on public.telegram_accounts, public.telegram_preferences, public.telegram_link_tokens,
  public.telegram_oauth_states, public.telegram_login_identities, public.telegram_pending_logins,
  public.telegram_updates, public.telegram_content from anon, authenticated;
grant select on public.telegram_accounts, public.telegram_login_identities, public.telegram_updates to authenticated;
grant select on public.telegram_preferences to authenticated;
grant update (enabled, fajr, dhuhr, asr, maghrib, isha, daily_timetable, daily_content, announcements, language, updated_at)
  on public.telegram_preferences to authenticated;
grant select on public.telegram_content to anon, authenticated;
grant insert, update, delete on public.telegram_content to authenticated;
grant all on public.telegram_accounts, public.telegram_preferences, public.telegram_link_tokens,
  public.telegram_oauth_states, public.telegram_login_identities, public.telegram_pending_logins,
  public.telegram_updates, public.telegram_content to service_role;

-- ---------------------------------------------------------------- settings (admin controlled, not public)
insert into public.platform_settings (key, value, is_public) values ('telegram', jsonb_build_object(
  'enabled', true,
  'prayers', jsonb_build_object('fajr', true, 'dhuhr', true, 'asr', true, 'maghrib', true, 'isha', true),
  'daily_timetable_time', '04:00',
  'daily_content_time', '07:00',
  'templates', jsonb_build_object(
    'prayer_bn', E'🕌 {prayer} এর ওয়াক্ত শুরু হয়েছে\n\n🕐 সময়: {time}\n📍 এলাকা: {location}\n📅 {date}\n\nনামাজের প্রস্তুতি নিন। আল্লাহ আমাদের নামাজ কবুল করুন।',
    'prayer_en', E'🕌 It is time for {prayer}\n\n🕐 Time: {time}\n📍 Location: {location}\n📅 {date}\n\nPlease prepare for the prayer. May Allah accept our salah.'),
  'welcome_bn', 'আসসালামু আলাইকুম। আল আহসান নামাজ বটে আপনাকে স্বাগতম।',
  'welcome_en', 'Assalamu alaikum. Welcome to the Al Ahsan Namaz bot.',
  'bot_username', null,
  'login_configured', false,
  'webhook_registered_at', null
), false) on conflict (key) do nothing;

-- What the website may show anyone: bot username and whether Telegram Login is ready. No secrets.
create or replace function public.tg_public_config()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce((s.value->>'enabled')::boolean, true),
    'bot_username', s.value->>'bot_username',
    'login_configured', coalesce((s.value->>'login_configured')::boolean, false))
  from (select (select value from public.platform_settings where key = 'telegram') as value) s
$$;

-- ---------------------------------------------------------------- helpers
create or replace function public.tg_hash(_v text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(_v, ''), 'UTF8')), 'hex')
$$;

create or replace function public.tg_require_service()
returns void language plpgsql stable set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'service role only' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- ---------------------------------------------------------------- user: connect / status / disconnect
-- A fresh one-time link (15 minutes). Only its SHA-256 hash is stored; the raw token goes to
-- the signed-in user once, inside the t.me deep link. At most 5 links per 10 minutes.
create or replace function public.tg_create_link_token()
returns table(token text, expires_at timestamptz) language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _tok text; _n int;
begin
  if _uid is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  select count(*) into _n from public.telegram_link_tokens t where t.user_id = _uid and t.created_at > now() - interval '10 minutes';
  if _n >= 5 then raise exception 'too many connect links, wait a few minutes' using errcode = 'P0001'; end if;
  -- two random v4 UUIDs = 244 random bits, 64 hex characters (Telegram's /start limit is 64).
  _tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  -- Older unused links of this user stop working.
  update public.telegram_link_tokens t set expires_at = least(t.expires_at, now()) where t.user_id = _uid and t.used_at is null;
  insert into public.telegram_link_tokens (user_id, token_hash, expires_at) values (_uid, public.tg_hash(_tok), now() + interval '15 minutes');
  token := _tok; expires_at := now() + interval '15 minutes';
  return next;
end $$;

create or replace function public.tg_my_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'connected', a.id is not null,
    'username', a.username, 'first_name', a.first_name, 'connected_at', a.connected_at,
    'blocked', a.blocked_at is not null, 'last_interaction_at', a.last_interaction_at,
    'last_disconnected_at', (select max(x.disconnected_at) from public.telegram_accounts x where x.user_id = auth.uid() and not x.is_active),
    'login_linked', exists (select 1 from public.telegram_login_identities i where i.user_id = auth.uid()),
    'preferences', (select to_jsonb(p) - 'user_id' from public.telegram_preferences p where p.user_id = auth.uid()),
    'last_delivery', (select jsonb_build_object('status', l.status, 'at', l.created_at, 'error', l.error)
                        from public.notification_logs l where l.user_id = auth.uid() and l.channel::text = 'telegram'
                       order by l.created_at desc limit 1))
  from (select auth.uid() as uid) me
  left join public.telegram_accounts a on a.user_id = me.uid and a.is_active
  where me.uid is not null
$$;

create or replace function public.tg_disconnect_user(_user uuid, _reason text)
returns boolean language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  update public.telegram_accounts set is_active = false, disconnected_at = now(), disconnect_reason = left(_reason, 200), updated_at = now()
   where user_id = _user and is_active;
  get diagnostics _n = row_count;
  update public.notification_jobs set status = 'cancelled', last_error = 'Telegram disconnected', locked_at = null
   where user_id = _user and channel::text = 'telegram' and status in ('pending', 'retry');
  return _n > 0;
end $$;

create or replace function public.tg_disconnect()
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  return public.tg_disconnect_user(auth.uid(), 'user (website)');
end $$;

-- ---------------------------------------------------------------- service: bot side
-- /start <token>: validate the one-time link and connect this Telegram chat to its owner.
create or replace function public.tg_consume_link_token(_token_hash text, _tg_user bigint, _chat bigint, _username text, _first_name text, _lang text default 'bn')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _t record; _other uuid;
begin
  perform public.tg_require_service();
  select * into _t from public.telegram_link_tokens where token_hash = _token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if _t.used_at is not null then return jsonb_build_object('ok', false, 'error', 'used'); end if;
  if _t.expires_at <= now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select user_id into _other from public.telegram_accounts where telegram_user_id = _tg_user and is_active;
  if _other is not null and _other <> _t.user_id then return jsonb_build_object('ok', false, 'error', 'linked_other'); end if;
  update public.telegram_link_tokens set used_at = now(), used_by_telegram_id = _tg_user where id = _t.id;
  -- A different Telegram account of the same user is replaced.
  update public.telegram_accounts set is_active = false, disconnected_at = now(), disconnect_reason = 'replaced by a new Telegram account', updated_at = now()
   where user_id = _t.user_id and is_active and telegram_user_id <> _tg_user;
  if exists (select 1 from public.telegram_accounts where user_id = _t.user_id and telegram_user_id = _tg_user and is_active) then
    update public.telegram_accounts set chat_id = _chat, username = _username, first_name = _first_name, blocked_at = null,
           last_interaction_at = now(), updated_at = now()
     where user_id = _t.user_id and telegram_user_id = _tg_user and is_active;
  else
    insert into public.telegram_accounts (user_id, telegram_user_id, chat_id, username, first_name, last_interaction_at)
    values (_t.user_id, _tg_user, _chat, _username, _first_name, now());
  end if;
  insert into public.telegram_preferences (user_id, language, consent_at)
  values (_t.user_id, case when _lang = 'en' then 'en' else 'bn' end, now())
  on conflict (user_id) do update set consent_at = coalesce(public.telegram_preferences.consent_at, now()), updated_at = now();
  return jsonb_build_object('ok', true, 'user_id', _t.user_id);
end $$;

-- Telegram Login with bot access granted: link the private chat (chat id = Telegram user id).
create or replace function public.tg_link_chat_from_login(_user uuid, _tg_user bigint, _username text, _first_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _other uuid;
begin
  perform public.tg_require_service();
  select user_id into _other from public.telegram_accounts where telegram_user_id = _tg_user and is_active;
  if _other is not null and _other <> _user then return jsonb_build_object('ok', false, 'error', 'linked_other'); end if;
  if _other = _user then return jsonb_build_object('ok', true, 'already', true); end if;
  update public.telegram_accounts set is_active = false, disconnected_at = now(), disconnect_reason = 'replaced by Telegram Login', updated_at = now()
   where user_id = _user and is_active;
  insert into public.telegram_accounts (user_id, telegram_user_id, chat_id, username, first_name, last_interaction_at)
  values (_user, _tg_user, _tg_user, _username, _first_name, now());
  insert into public.telegram_preferences (user_id, consent_at) values (_user, now())
  on conflict (user_id) do update set consent_at = coalesce(public.telegram_preferences.consent_at, now());
  return jsonb_build_object('ok', true);
end $$;

-- Webhook idempotency + per-user flood limit (30 updates a minute).
create or replace function public.tg_register_update(_update_id bigint, _tg_user bigint, _kind text, _command text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  perform public.tg_require_service();
  insert into public.telegram_updates (update_id, telegram_user_id, kind, command) values (_update_id, _tg_user, left(_kind, 40), left(_command, 40))
  on conflict (update_id) do nothing;
  if not found then return jsonb_build_object('fresh', false); end if;
  if _tg_user is not null then
    select count(*) into _n from public.telegram_updates where telegram_user_id = _tg_user and received_at > now() - interval '1 minute';
    if _n > 30 then
      update public.telegram_updates set status = 'rate_limited' where update_id = _update_id;
      return jsonb_build_object('fresh', true, 'rate_limited', true);
    end if;
    update public.telegram_accounts set last_interaction_at = now() where telegram_user_id = _tg_user and is_active;
  end if;
  return jsonb_build_object('fresh', true, 'rate_limited', false);
end $$;

-- Bot blocked / unblocked (my_chat_member) or a permanent send failure.
create or replace function public.tg_set_blocked(_tg_user bigint, _blocked boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.tg_require_service();
  update public.telegram_accounts set blocked_at = case when _blocked then coalesce(blocked_at, now()) else null end, updated_at = now()
   where telegram_user_id = _tg_user and is_active;
  if _blocked then
    update public.notification_jobs j set status = 'cancelled', last_error = 'Telegram: bot blocked by the user', locked_at = null
      from public.telegram_accounts a
     where a.telegram_user_id = _tg_user and a.is_active and j.user_id = a.user_id and j.channel::text = 'telegram' and j.status in ('pending', 'retry');
  end if;
end $$;

-- Single-use OAuth state (PKCE verifier + nonce come back exactly once).
create or replace function public.tg_take_oauth_state(_state_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _s record;
begin
  perform public.tg_require_service();
  update public.telegram_oauth_states set used_at = now()
   where state_hash = _state_hash and used_at is null and expires_at > now()
  returning * into _s;
  if not found then return null; end if;
  return jsonb_build_object('code_verifier', _s.code_verifier, 'nonce', _s.nonce, 'purpose', _s.purpose, 'user_id', _s.user_id, 'client_hash', _s.client_hash);
end $$;

create or replace function public.tg_take_pending_login(_ticket_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _p record;
begin
  perform public.tg_require_service();
  update public.telegram_pending_logins set used_at = now()
   where ticket_hash = _ticket_hash and used_at is null and expires_at > now()
  returning * into _p;
  if not found then return null; end if;
  return to_jsonb(_p) - 'ticket_hash';
end $$;

-- ---------------------------------------------------------------- admin read models + actions
create or replace function public.tg_require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return; end if;
  if auth.uid() is null or not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = 'insufficient_privilege';
  end if;
end $$;

create or replace function public.tg_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _day timestamptz := date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka'; _out jsonb;
begin
  perform public.tg_require_admin();
  select jsonb_build_object(
    'connected', (select count(*) from public.telegram_accounts where is_active),
    'blocked', (select count(*) from public.telegram_accounts where is_active and blocked_at is not null),
    'disconnected', (select count(distinct user_id) from public.telegram_accounts a where not a.is_active
                       and not exists (select 1 from public.telegram_accounts b where b.user_id = a.user_id and b.is_active)),
    'notifications_on', (select count(*) from public.telegram_accounts a join public.telegram_preferences p on p.user_id = a.user_id
                          where a.is_active and a.blocked_at is null and p.enabled),
    'login_identities', (select count(*) from public.telegram_login_identities),
    'sent_today', (select count(*) from public.notification_jobs where channel::text = 'telegram' and status = 'sent' and sent_at >= _day),
    'failed_today', (select count(*) from public.notification_jobs where channel::text = 'telegram' and status = 'failed' and updated_at >= _day),
    'skipped_today', (select count(*) from public.notification_jobs where channel::text = 'telegram' and status = 'skipped' and updated_at >= _day),
    'waiting', (select count(*) from public.notification_jobs where channel::text = 'telegram' and status in ('pending', 'retry', 'processing')),
    'retrying', (select count(*) from public.notification_jobs where channel::text = 'telegram' and status = 'retry'),
    'next_job_at', (select min(scheduled_at) from public.notification_jobs where channel::text = 'telegram' and status in ('pending', 'retry')),
    'avg_delay_seconds_today', (select round(avg(extract(epoch from (sent_at - scheduled_at)))::numeric, 1)
                                  from public.notification_jobs where channel::text = 'telegram' and status = 'sent' and sent_at >= _day),
    'by_prayer_today', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
                          select payload->>'prayer' k, count(*) n from public.notification_jobs
                           where channel::text = 'telegram' and kind = 'tg_prayer' and status = 'sent' and sent_at >= _day group by 1) s where k is not null),
    'updates_24h', (select count(*) from public.telegram_updates where received_at > now() - interval '24 hours'),
    'update_errors_24h', (select count(*) from public.telegram_updates where status = 'error' and received_at > now() - interval '24 hours'),
    'rate_limited_24h', (select count(*) from public.telegram_updates where status = 'rate_limited' and received_at > now() - interval '24 hours'),
    'last_update_at', (select max(received_at) from public.telegram_updates),
    'avg_update_ms_24h', (select round(avg(ms)::numeric, 0) from public.telegram_updates where ms is not null and received_at > now() - interval '24 hours'),
    'commands_24h', (select coalesce(jsonb_object_agg(command, n), '{}'::jsonb) from (
                       select command, count(*) n from public.telegram_updates where command is not null and received_at > now() - interval '24 hours' group by 1) c),
    'last_errors', (select coalesce(jsonb_agg(e order by e->>'at' desc), '[]'::jsonb) from (
                      select jsonb_build_object('at', l.created_at, 'error', l.error, 'provider_status', l.provider_status) e
                        from public.notification_logs l where l.channel::text = 'telegram' and l.status = 'failed'
                       order by l.created_at desc limit 10) x),
    'settings', (select value from public.platform_settings where key = 'telegram')
  ) into _out;
  return _out;
end $$;

create or replace function public.tg_admin_users(_q text default null, _limit int default 50, _offset int default 0)
returns table(user_id uuid, email text, full_name text, member_id text, telegram_username text, telegram_name text,
              is_active boolean, blocked boolean, connected_at timestamptz, disconnected_at timestamptz, last_interaction_at timestamptz,
              preferences jsonb, last_status text, last_at timestamptz, last_error text, total bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.tg_require_admin();
  return query
  with latest as (
    select distinct on (a.user_id) a.* from public.telegram_accounts a order by a.user_id, a.is_active desc, a.connected_at desc),
  f as (
    select l.*, p.email::text pe, p.full_name::text pn, (to_jsonb(p)->>'member_id') mid from latest l join public.profiles p on p.id = l.user_id
     where _q is null or _q = '' or p.email ilike '%' || _q || '%' or p.full_name ilike '%' || _q || '%'
        or l.username ilike '%' || _q || '%' or coalesce(to_jsonb(p)->>'member_id', '') ilike '%' || _q || '%')
  select f.user_id, f.pe, f.pn, f.mid, f.username, f.first_name, f.is_active, f.blocked_at is not null, f.connected_at, f.disconnected_at,
         f.last_interaction_at, (select to_jsonb(tp) - 'user_id' from public.telegram_preferences tp where tp.user_id = f.user_id),
         d.status, d.created_at, d.error, count(*) over ()
    from f left join lateral (select nl.status, nl.created_at, nl.error from public.notification_logs nl
                               where nl.user_id = f.user_id and nl.channel::text = 'telegram' order by nl.created_at desc limit 1) d on true
   order by f.is_active desc, f.connected_at desc
   limit least(greatest(coalesce(_limit, 50), 1), 200) offset greatest(coalesce(_offset, 0), 0);
end $$;

create or replace function public.tg_admin_logs(_status text default null, _limit int default 50, _offset int default 0)
returns table(id uuid, created_at timestamptz, user_id uuid, email text, status text, kind text, prayer text, attempt int,
              provider_message_id text, provider_status int, error text, scheduled_at timestamptz, total bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.tg_require_admin();
  return query
  select l.id, l.created_at, l.user_id, p.email::text, l.status, j.kind, j.payload->>'prayer', l.attempt, l.provider_message_id, l.provider_status, l.error,
         j.scheduled_at, count(*) over ()
    from public.notification_logs l
    left join public.notification_jobs j on j.id = l.job_id
    left join public.profiles p on p.id = l.user_id
   where l.channel::text = 'telegram' and (_status is null or _status = '' or l.status = _status)
   order by l.created_at desc
   limit least(greatest(coalesce(_limit, 50), 1), 200) offset greatest(coalesce(_offset, 0), 0);
end $$;

create or replace function public.tg_admin_disconnect(_user uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare _ok boolean;
begin
  perform public.tg_require_admin();
  _ok := public.tg_disconnect_user(_user, 'administrator');
  insert into public.admin_audit_logs (actor_id, action, target_table, target_id, details)
  values (auth.uid(), 'telegram_disconnect', 'telegram_accounts', _user::text, jsonb_build_object('disconnected', _ok));
  return _ok;
end $$;

-- Admin bot settings (validated). Secrets are never part of this value.
create or replace function public.tg_admin_save_settings(_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _cur jsonb; _new jsonb; _k text;
begin
  perform public.tg_require_admin();
  if jsonb_typeof(_value) <> 'object' then raise exception 'settings must be an object' using errcode = '22023'; end if;
  select value into _cur from public.platform_settings where key = 'telegram';
  _new := coalesce(_cur, '{}'::jsonb);
  if _value ? 'enabled' then _new := jsonb_set(_new, '{enabled}', to_jsonb(coalesce((_value->>'enabled')::boolean, true))); end if;
  if _value ? 'prayers' then
    foreach _k in array array['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] loop
      if _value->'prayers' ? _k then _new := jsonb_set(_new, array['prayers', _k], to_jsonb(coalesce((_value->'prayers'->>_k)::boolean, true)), true); end if;
    end loop;
  end if;
  foreach _k in array array['daily_timetable_time', 'daily_content_time'] loop
    if _value ? _k then
      if coalesce(_value->>_k, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception '% must be HH:MM', _k using errcode = '22023'; end if;
      _new := jsonb_set(_new, array[_k], to_jsonb(_value->>_k));
    end if;
  end loop;
  foreach _k in array array['welcome_bn', 'welcome_en'] loop
    if _value ? _k then _new := jsonb_set(_new, array[_k], to_jsonb(left(coalesce(_value->>_k, ''), 1000))); end if;
  end loop;
  if _value ? 'templates' then
    foreach _k in array array['prayer_bn', 'prayer_en'] loop
      if _value->'templates' ? _k then
        if length(coalesce(_value->'templates'->>_k, '')) < 5 or length(_value->'templates'->>_k) > 3000 then
          raise exception 'template % must be 5-3000 characters', _k using errcode = '22023'; end if;
        _new := jsonb_set(_new, array['templates', _k], to_jsonb(_value->'templates'->>_k), true);
      end if;
    end loop;
  end if;
  insert into public.platform_settings (key, value, is_public, updated_by) values ('telegram', _new, false, auth.uid())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  insert into public.admin_audit_logs (actor_id, action, target_table, target_id, details)
  values (auth.uid(), 'telegram_settings', 'platform_settings', 'telegram', _value);
  return _new;
end $$;

-- Old one-time rows are removed after a day (called by the scheduler; cheap).
create or replace function public.tg_cleanup()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.tg_require_service();
  delete from public.telegram_oauth_states where created_at < now() - interval '1 day';
  delete from public.telegram_pending_logins where created_at < now() - interval '1 day';
  delete from public.telegram_link_tokens where created_at < now() - interval '7 days';
  delete from public.telegram_updates where received_at < now() - interval '30 days';
end $$;

-- ---------------------------------------------------------------- function privileges
do $$
declare _f text;
begin
  foreach _f in array array[
    'tg_public_config()', 'tg_hash(text)', 'tg_require_service()', 'tg_create_link_token()', 'tg_my_status()',
    'tg_disconnect_user(uuid, text)', 'tg_disconnect()', 'tg_consume_link_token(text, bigint, bigint, text, text, text)',
    'tg_link_chat_from_login(uuid, bigint, text, text)', 'tg_register_update(bigint, bigint, text, text)', 'tg_set_blocked(bigint, boolean)',
    'tg_take_oauth_state(text)', 'tg_take_pending_login(text)', 'tg_require_admin()', 'tg_admin_overview()',
    'tg_admin_users(text, int, int)', 'tg_admin_logs(text, int, int)', 'tg_admin_disconnect(uuid)', 'tg_admin_save_settings(jsonb)', 'tg_cleanup()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', _f);
    execute format('grant execute on function public.%s to service_role', _f);
  end loop;
end $$;
grant execute on function public.tg_public_config() to anon, authenticated;
grant execute on function public.tg_create_link_token(), public.tg_my_status(), public.tg_disconnect() to authenticated;
grant execute on function public.tg_require_admin(), public.tg_admin_overview(), public.tg_admin_users(text, int, int),
  public.tg_admin_logs(text, int, int), public.tg_admin_disconnect(uuid), public.tg_admin_save_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------- authentic content (Qur'an / Sahih hadith / masnun du'a)
insert into public.telegram_content (kind, arabic, text_bn, text_en, reference, sort_order) values
 ('quran', 'يَا أَيُّهَا الَّذِينَ آمَنُوا اسْتَعِينُوا بِالصَّبْرِ وَالصَّلَاةِ ۚ إِنَّ اللَّهَ مَعَ الصَّابِرِينَ',
  'হে মুমিনগণ, তোমরা ধৈর্য ও সালাতের মাধ্যমে সাহায্য প্রার্থনা করো। নিশ্চয়ই আল্লাহ ধৈর্যশীলদের সঙ্গে আছেন।',
  'O you who believe, seek help through patience and prayer. Indeed, Allah is with the patient.', 'সূরা আল-বাকারা ২:১৫৩', 1),
 ('quran', 'إِنَّ الصَّلَاةَ كَانَتْ عَلَى الْمُؤْمِنِينَ كِتَابًا مَّوْقُوتًا',
  'নিশ্চয়ই নির্ধারিত সময়ে সালাত আদায় করা মুমিনদের জন্য ফরজ।',
  'Indeed, prayer has been decreed upon the believers at fixed times.', 'সূরা আন-নিসা ৪:১০৩', 2),
 ('quran', 'حَافِظُوا عَلَى الصَّلَوَاتِ وَالصَّلَاةِ الْوُسْطَىٰ وَقُومُوا لِلَّهِ قَانِتِينَ',
  'তোমরা সালাতসমূহের প্রতি যত্নবান হও, বিশেষত মধ্যবর্তী সালাতের প্রতি, এবং আল্লাহর সামনে বিনীতভাবে দাঁড়াও।',
  'Guard strictly the prayers, and the middle prayer, and stand before Allah devoutly obedient.', 'সূরা আল-বাকারা ২:২৩৮', 3),
 ('quran', 'وَأَقِمِ الصَّلَاةَ ۖ إِنَّ الصَّلَاةَ تَنْهَىٰ عَنِ الْفَحْشَاءِ وَالْمُنكَرِ',
  'আর সালাত কায়েম করো। নিশ্চয়ই সালাত অশ্লীল ও মন্দ কাজ থেকে বিরত রাখে।',
  'And establish prayer. Indeed, prayer prohibits immorality and wrongdoing.', 'সূরা আল-আনকাবুত ২৯:৪৫', 4),
 ('quran', 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ',
  'জেনে রাখো, আল্লাহর স্মরণেই অন্তরসমূহ প্রশান্তি লাভ করে।',
  'Verily, in the remembrance of Allah do hearts find rest.', 'সূরা আর-রা''দ ১৩:২৮', 5),
 ('hadith', 'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ',
  'নিশ্চয়ই সকল আমল নিয়তের ওপর নির্ভরশীল।',
  'Actions are only by intentions.', 'সহিহ বুখারি ১; সহিহ মুসলিম ১৯০৭', 10),
 ('hadith', 'الصَّلَاةُ عَلَى وَقْتِهَا',
  'আল্লাহর কাছে সবচেয়ে প্রিয় আমল কোনটি, জিজ্ঞাসা করা হলে নবী ﷺ বললেন: সময়মতো সালাত আদায় করা।',
  'Asked which deed is most beloved to Allah, the Prophet ﷺ said: Prayer at its proper time.', 'সহিহ বুখারি ৫২৭; সহিহ মুসলিম ৮৫', 11),
 ('hadith', 'صَلَاةُ الْجَمَاعَةِ أَفْضَلُ مِنْ صَلَاةِ الْفَذِّ بِسَبْعٍ وَعِشْرِينَ دَرَجَةً',
  'জামাতে সালাত একাকী সালাতের চেয়ে সাতাশ গুণ বেশি মর্যাদাপূর্ণ।',
  'Prayer in congregation is twenty-seven degrees better than prayer alone.', 'সহিহ বুখারি ৬৪৫; সহিহ মুসলিম ৬৫০', 12),
 ('hadith', 'الطُّهُورُ شَطْرُ الْإِيمَانِ',
  'পবিত্রতা ঈমানের অর্ধেক।',
  'Purification is half of faith.', 'সহিহ মুসলিম ২২৩', 13),
 ('hadith', 'مَنْ صَلَّى الْبَرْدَيْنِ دَخَلَ الْجَنَّةَ',
  'যে ব্যক্তি দুই শীতল সময়ের সালাত (ফজর ও আসর) আদায় করে, সে জান্নাতে প্রবেশ করবে।',
  'Whoever prays the two cool prayers (Fajr and Asr) will enter Paradise.', 'সহিহ বুখারি ৫৭৪; সহিহ মুসলিম ৬৩৫', 14),
 ('dua', 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ',
  'হে আমাদের রব, আমাদের দুনিয়াতে কল্যাণ দিন, আখিরাতে কল্যাণ দিন এবং আমাদের জাহান্নামের আজাব থেকে রক্ষা করুন।',
  'Our Lord, give us good in this world and good in the Hereafter, and protect us from the punishment of the Fire.', 'সূরা আল-বাকারা ২:২০১', 20),
 ('dua', 'رَبِّ اجْعَلْنِي مُقِيمَ الصَّلَاةِ وَمِن ذُرِّيَّتِي ۚ رَبَّنَا وَتَقَبَّلْ دُعَاءِ',
  'হে আমার রব, আমাকে এবং আমার বংশধরদের সালাত কায়েমকারী বানিয়ে দিন। হে আমাদের রব, আমার দোয়া কবুল করুন।',
  'My Lord, make me an establisher of prayer, and from my descendants. Our Lord, accept my supplication.', 'সূরা ইবরাহিম ১৪:৪০', 21),
 ('dua', 'رَّبِّ زِدْنِي عِلْمًا',
  'হে আমার রব, আমার জ্ঞান বৃদ্ধি করে দিন।',
  'My Lord, increase me in knowledge.', 'সূরা ত্বা-হা ২০:১১৪', 22),
 ('dua', 'اللَّهُمَّ أَعِنِّي عَلَى ذِكْرِكَ وَشُكْرِكَ وَحُسْنِ عِبَادَتِكَ',
  'হে আল্লাহ, আপনার জিকির, আপনার শোকর এবং সুন্দরভাবে আপনার ইবাদত করতে আমাকে সাহায্য করুন।',
  'O Allah, help me to remember You, to thank You, and to worship You well.', 'সুনান আবু দাউদ ১৫২২; সুনান নাসাঈ ১৩০৩', 23),
 ('dua', 'الْحَمْدُ لِلَّهِ الَّذِي أَحْيَانَا بَعْدَ مَا أَمَاتَنَا وَإِلَيْهِ النُّشُورُ',
  'সকল প্রশংসা আল্লাহর, যিনি আমাদের মৃত্যুর (ঘুমের) পর জীবিত করেছেন এবং তাঁর কাছেই প্রত্যাবর্তন।',
  'All praise is for Allah who gave us life after causing us to die, and to Him is the return.', 'সহিহ বুখারি ৬৩১২', 24)
on conflict (kind, reference) do nothing;

-- ---------- Announcements may also go to the Telegram bot ----------
alter table public.announcements drop constraint if exists announcements_channels_check;
alter table public.announcements add constraint announcements_channels_check
  check (cardinality(channels) between 1 and 4 and channels <@ array['in_app', 'email', 'push', 'telegram']::text[]);
