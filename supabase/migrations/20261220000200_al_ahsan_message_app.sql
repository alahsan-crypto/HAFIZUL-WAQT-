-- AL AHSAN MESSAGE: a second, independently installable Android app on the same backend.
-- Same auth.users, same chat tables, same notification queue; only the phone registry learns which app a
-- linked phone runs, so the dispatcher can route chats to AL AHSAN MESSAGE and prayer/routine to HAFIZUL WAQT.

alter table public.hw_call_devices add column if not exists app text not null default 'hafizul_waqt';
alter table public.hw_call_link_codes add column if not exists app text not null default 'hafizul_waqt';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_call_devices_app_check') then
    alter table public.hw_call_devices add constraint hw_call_devices_app_check check (app in ('hafizul_waqt', 'al_ahsan_message'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hw_call_link_codes_app_check') then
    alter table public.hw_call_link_codes add constraint hw_call_link_codes_app_check check (app in ('hafizul_waqt', 'al_ahsan_message'));
  end if;
end $$;
create index if not exists idx_hw_call_devices_user_app on public.hw_call_devices (user_id, app) where revoked_at is null;
create index if not exists idx_hw_call_devices_fcm on public.hw_call_devices (fcm_token) where fcm_token is not null;

-- Decline a Messenger call from the phone's notification without opening the app.
-- Called by the voice-call Edge Function after it verified the device secret (service role only).
create or replace function public.chat_call_decline_as(_call uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _call is null or _user is null then return; end if;
  perform set_config('request.jwt.claim.sub', _user::text, true);
  perform public.chat_call_decline(_call);
end $$;

-- Phones linked to my account (for Settings > Devices): app, model and last contact, never the secret.
create or replace function public.my_linked_devices()
returns table (id uuid, app text, model text, app_version text, push_provider text, last_seen_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.id, d.app, d.model, d.app_version, d.push_provider, d.last_seen_at, d.created_at
    from public.hw_call_devices d
   where d.user_id = auth.uid() and d.revoked_at is null
   order by d.last_seen_at desc nulls last
$$;

create or replace function public.my_linked_device_revoke(_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.hw_call_devices set revoked_at = now(), fcm_token = null
   where id = _id and user_id = auth.uid() and revoked_at is null;
  return found;
end $$;

do $$ begin
  revoke all on function public.chat_call_decline_as(uuid, uuid) from public;
  revoke all on function public.my_linked_devices() from public;
  revoke all on function public.my_linked_device_revoke(uuid) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.chat_call_decline_as(uuid, uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.chat_call_decline_as(uuid, uuid) from authenticated;
    grant execute on function public.my_linked_devices() to authenticated;
    -- Users read which app each of their phones belongs to (never the secret hash or the push token).
    grant select (app) on public.hw_call_devices to authenticated;
    grant execute on function public.my_linked_device_revoke(uuid) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.chat_call_decline_as(uuid, uuid) to service_role;
  end if;
end $$;
