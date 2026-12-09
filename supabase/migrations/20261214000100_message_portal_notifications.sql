-- =====================================================================
-- Message portal Notification Center + Secure Notification API.
--
-- * Every HAFIZUL WAQT notification already lands in in_app_notifications (one row per
--   notification, de-duplicated by mirror_key). The Message portal's Notification Center
--   now shows it; the old bell UI is removed from the site. Storage, scheduling and the
--   dispatcher are unchanged, so nothing is lost or sent twice.
-- * The copy of each notification into the official chat (chat_system_outbox) is switched
--   off by default, otherwise users would see every notification twice inside the portal.
--   Super admins can turn it back on in Messenger > Support > Delivery.
-- * notification_jobs.device_received_at: signed receipt from the phone's service worker.
-- * notification_delivery(id): delivery status of one notification for its owner.
-- * portal_notify_requests + portal_notify_status(key): log/status of server-to-server sends.
-- Idempotent; safe to run again.
-- =====================================================================

alter table public.notification_jobs add column if not exists device_received_at timestamptz;

update public.platform_settings
   set value = value || jsonb_build_object('engine_delivery', 'off'), updated_at = now()
 where key = 'messenger' and coalesce(value->>'engine_delivery', 'mirror') = 'mirror'
   and coalesce(value->>'notification_center_migrated', 'false') <> 'true';
update public.platform_settings
   set value = value || jsonb_build_object('notification_center_migrated', true)
 where key = 'messenger';

-- Delivery status of one notification (Notification Center detail view). Owner only.
create or replace function public.notification_delivery(_id uuid)
returns table (channel text, status text, attempts int, scheduled_at timestamptz, sent_at timestamptz,
               device_received_at timestamptz, error text)
language plpgsql stable security definer set search_path = public as $$
declare _n public.in_app_notifications; _base text;
begin
  select * into _n from public.in_app_notifications where id = _id and user_id = auth.uid();
  if _n.id is null then return; end if;
  _base := case when _n.mirror_key like _n.user_id::text || ':%' then substr(_n.mirror_key, length(_n.user_id::text) + 2) else null end;
  return query
  select j.channel::text, j.status::text, j.attempts, j.scheduled_at, j.sent_at, j.device_received_at,
         case when j.status::text in ('failed', 'skipped', 'retry') then left(j.last_error, 160) end
    from public.notification_jobs j
   where j.user_id = _n.user_id
     and (j.id = _n.job_id
          or (_base is not null and j.idempotency_key in (
                _n.user_id::text || ':push:' || _base, _n.user_id::text || ':email:' || _base, _n.user_id::text || ':in_app:' || _base))
          or (_base is not null and j.payload->>'dedupe' = _base and j.user_id = _n.user_id
              and j.created_at between _n.created_at - interval '2 days' and _n.created_at + interval '2 days'))
   order by j.channel::text;
end $$;
revoke all on function public.notification_delivery(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.notification_delivery(uuid) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.notification_delivery(uuid) to authenticated; end if;
end $$;

-- Server-to-server sends (notify-api Edge Function). One row per request key.
create table if not exists public.portal_notify_requests (
  idem_key text primary key,
  audience text not null check (audience in ('all', 'ids')),
  recipients int not null default 0,
  unknown_ids text[] not null default '{}',
  channels text[] not null default '{}',
  kind text,
  title text,
  created_at timestamptz not null default now()
);
alter table public.portal_notify_requests enable row level security;
drop policy if exists "admins read portal notify requests" on public.portal_notify_requests;
create policy "admins read portal notify requests" on public.portal_notify_requests for select using (public.is_admin(auth.uid()));
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on public.portal_notify_requests from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.portal_notify_requests from authenticated;
    grant select on public.portal_notify_requests to authenticated;
  end if;
end $$;

-- Delivery status of one API request (service role / admins).
create or replace function public.portal_notify_status(_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'request', (select to_jsonb(r) from public.portal_notify_requests r where r.idem_key = _key),
    'by_channel', (select coalesce(jsonb_object_agg(channel, x), '{}'::jsonb) from (
        select j.channel::text as channel, jsonb_build_object(
                 'total', count(*),
                 'sent', count(*) filter (where j.status::text = 'sent'),
                 'pending', count(*) filter (where j.status::text in ('pending', 'retry', 'processing')),
                 'failed', count(*) filter (where j.status::text = 'failed'),
                 'skipped', count(*) filter (where j.status::text = 'skipped'),
                 'received_on_device', count(*) filter (where j.device_received_at is not null)) as x
          from public.notification_jobs j
         where j.kind = 'portal_notice' and j.payload->>'dedupe' = 'api:' || _key
         group by j.channel) s));
end $$;
revoke all on function public.portal_notify_status(text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.portal_notify_status(text) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.portal_notify_status(text) to authenticated; end if;
end $$;

create index if not exists idx_jobs_portal_notice on public.notification_jobs ((payload->>'dedupe')) where kind = 'portal_notice';
