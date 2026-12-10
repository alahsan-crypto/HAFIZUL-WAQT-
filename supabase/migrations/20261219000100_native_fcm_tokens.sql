-- Native Android delivery. The FCM token is never exposed to end users; only service_role
-- writes it through the authenticated linked-device API.
alter table public.hw_call_devices
  add column if not exists fcm_token text,
  add column if not exists push_provider text not null default 'none';

create unique index if not exists uq_hw_call_devices_fcm_token
  on public.hw_call_devices (fcm_token) where fcm_token is not null and revoked_at is null;

comment on column public.hw_call_devices.fcm_token is 'FCM registration token for this linked Android installation';
