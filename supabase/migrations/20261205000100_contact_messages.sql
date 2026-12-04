-- =====================================================================
-- Al Ahsan Namaz Portal — contact form messages.
-- The /contact form used to show "sent" without sending anything. Messages
-- are now stored here and read by the super admin in /admin → "যোগাযোগের বার্তা".
-- Additive and safe to re-run.
--  * Anyone (guest or signed in) may INSERT a message; nobody but the super
--    admin can read, mark or delete messages.
--  * Length checks, an email check, and a per-email limit of 5 messages an
--    hour keep the table from being flooded.
-- =====================================================================

create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 100),
  email text not null check (char_length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone is null or char_length(phone) <= 40),
  message text not null check (char_length(btrim(message)) between 5 and 3000),
  user_id uuid references auth.users(id) on delete set null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists contact_messages_created_idx on public.contact_messages (created_at desc);
create index if not exists contact_messages_email_idx on public.contact_messages (lower(email), created_at desc);

alter table public.contact_messages enable row level security;

drop policy if exists contact_messages_insert on public.contact_messages;
create policy contact_messages_insert on public.contact_messages
  for insert to anon, authenticated
  with check (is_read = false and (user_id is null or user_id = auth.uid()));

drop policy if exists contact_messages_admin_select on public.contact_messages;
create policy contact_messages_admin_select on public.contact_messages
  for select to authenticated using (public.is_admin());

drop policy if exists contact_messages_admin_update on public.contact_messages;
create policy contact_messages_admin_update on public.contact_messages
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists contact_messages_admin_delete on public.contact_messages;
create policy contact_messages_admin_delete on public.contact_messages
  for delete to authenticated using (public.is_admin());

grant insert on public.contact_messages to anon, authenticated;
grant select, update, delete on public.contact_messages to authenticated;

-- Flood guard: at most 5 messages per email address per hour.
create or replace function public.contact_messages_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.email := lower(btrim(new.email));
  new.name := btrim(new.name);
  new.message := btrim(new.message);
  if (select count(*) from public.contact_messages
      where lower(email) = new.email and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many messages, try again later' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists contact_messages_guard on public.contact_messages;
create trigger contact_messages_guard before insert on public.contact_messages
  for each row execute function public.contact_messages_guard();
