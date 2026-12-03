-- =====================================================================
-- Al Ahsan Namaz Portal — adhan time per mosque, Maghrib lead, mosque managers.
--  * mosques.adhan_times / mosque_jamaat_calendar.adhan_times: when the adhan
--    is called for each waqt ("12:45" or "+N" minutes after the waqt begins).
--    Empty = 15 minutes before the jamaat (Maghrib: right at the waqt).
--  * jamaat_reminders gets maghrib_lead_minutes (30) and
--    adhan_before_jamaat_minutes (15). Existing values are kept.
--  * mosque_managers: the super admin can let a user manage one or more
--    mosques (adhan/jamaat times and the date-wise calendar) without making
--    them a full admin.
--  * jamaat_prepare templates ("the time for prayer is near, get ready").
-- Additive and safe to re-run.
-- =====================================================================

alter table public.mosques add column if not exists adhan_times jsonb not null default '{}'::jsonb;
alter table public.mosque_jamaat_calendar add column if not exists adhan_times jsonb not null default '{}'::jsonb;

-- ---------- reminder rule: new keys, existing values win ----------
insert into public.platform_settings (key, value, is_public) values
  ('jamaat_reminders', '{"admin_controlled": true, "start_from_waqt": true, "repeat_minutes": 5, "max_window_minutes": 120, "maghrib_lead_minutes": 30, "adhan_before_jamaat_minutes": 15}'::jsonb, true)
on conflict (key) do update
  set value = '{"maghrib_lead_minutes": 30, "adhan_before_jamaat_minutes": 15}'::jsonb || public.platform_settings.value;

-- ---------- mosque managers ----------
create table if not exists public.mosque_managers (
  user_id uuid not null references auth.users(id) on delete cascade,
  mosque_id uuid not null references public.mosques(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (user_id, mosque_id)
);
create index if not exists idx_mosque_managers_mosque on public.mosque_managers (mosque_id);
alter table public.mosque_managers enable row level security;

create or replace function public.can_manage_mosque(_mosque_id uuid, _user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin(_user_id)
      or exists (select 1 from public.mosque_managers mm where mm.user_id = _user_id and mm.mosque_id = _mosque_id);
$$;
revoke all on function public.can_manage_mosque(uuid, uuid) from public;
grant execute on function public.can_manage_mosque(uuid, uuid) to authenticated;

drop policy if exists mosque_managers_read on public.mosque_managers;
create policy mosque_managers_read on public.mosque_managers for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists mosque_managers_super_admin_write on public.mosque_managers;
create policy mosque_managers_super_admin_write on public.mosque_managers for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
grant select, insert, delete on public.mosque_managers to authenticated;
drop trigger if exists trg_mosque_managers_audit on public.mosque_managers;
create trigger trg_mosque_managers_audit after insert or update or delete on public.mosque_managers
  for each row execute function public.audit_admin_change();

-- Managers may update their mosque's times (not its name, status or default flag).
drop policy if exists mosques_manager_update on public.mosques;
create policy mosques_manager_update on public.mosques for update to authenticated
  using (public.can_manage_mosque(id)) with check (public.can_manage_mosque(id));

create or replace function public.mosques_manager_guard()
returns trigger language plpgsql as $$
begin
  if not public.is_admin() then
    new.name := old.name; new.area := old.area; new.note := old.note;
    new.is_active := old.is_active; new.is_default := old.is_default;
  end if;
  return new;
end $$;
drop trigger if exists trg_mosques_manager_guard on public.mosques;
create trigger trg_mosques_manager_guard before update on public.mosques
  for each row execute function public.mosques_manager_guard();

drop policy if exists mosque_jamaat_calendar_manager_write on public.mosque_jamaat_calendar;
create policy mosque_jamaat_calendar_manager_write on public.mosque_jamaat_calendar for all to authenticated
  using (public.can_manage_mosque(mosque_id)) with check (public.can_manage_mosque(mosque_id));

-- ---------- templates ----------
insert into public.notification_templates (template_key, language, title, body) values
  ('jamaat_prepare', 'bn', '🕌 {{prayer}}-এর নামাজের সময় হয়ে আসছে',
   'আসসালামু আলাইকুম। {{location}}-এ {{prayer}}-এর জামাত {{time}}-এ, আর {{minutes}} মিনিট বাকি। অজু করে নামাজের প্রস্তুতি নিন।'),
  ('jamaat_prepare', 'en', '🕌 {{prayer}} is near',
   'Assalamu alaikum. {{prayer}} jamaat at {{location}} is at {{time}}, {{minutes}} minutes from now. Make wudu and get ready.')
on conflict (template_key, language) do nothing;

insert into public.email_templates (template_key, language, subject, html_body, text_body)
select n.template_key, n.language, n.title,
  '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">'
  || '<h2 style="color:#4A90E2;margin:0 0 12px">' || n.title || '</h2><p style="font-size:16px;color:#333">' || n.body || '</p>'
  || '<p style="font-size:12px;color:#6b7280;margin-top:24px">আল আহসান নামাজ পোর্টাল · Al Ahsan Namaz Portal<br>'
  || '<a href="{{manage_url}}">নোটিফিকেশন সেটিংস / Notification settings</a></p></div>',
  n.body || E'\n\n{{manage_url}}'
from public.notification_templates n
where n.template_key = 'jamaat_prepare'
on conflict (template_key, language) do nothing;
