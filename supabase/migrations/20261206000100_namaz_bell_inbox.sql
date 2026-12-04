-- Bell inbox (চ্যাট-স্টাইল ইনবক্স): every reminder, Gmail message, nasihat, attendance
-- request and admin announcement lands in the user's inbox once, whatever channel it
-- went out on (push / Gmail / in-app). Users can only read and mark read; only the
-- server (service role) writes. Realtime delivers new rows instantly to an open app.

alter table public.in_app_notifications
  add column if not exists mirror_key text,
  add column if not exists via text[] not null default '{}',
  add column if not exists meta jsonb not null default '{}'::jsonb,
  add column if not exists actions jsonb not null default '[]'::jsonb;

-- One inbox message per reminder per user, even when it goes out on several channels.
create unique index if not exists uq_inapp_mirror on public.in_app_notifications (user_id, mirror_key)
  where mirror_key is not null;

-- Server-only writer: inserts the message, or adds the channel to "via" when the same
-- reminder already arrived through another channel.
create or replace function public.inbox_record(
  _user uuid, _key text, _kind text, _title text, _body text, _link text,
  _via text default null, _job uuid default null, _meta jsonb default '{}'::jsonb, _actions jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if _user is null then return null; end if;
  if _via is not null and _via not in ('push', 'gmail', 'in_app') then
    raise exception 'invalid channel %', _via;
  end if;
  insert into public.in_app_notifications (user_id, job_id, kind, title, body, link, mirror_key, via, meta, actions)
  values (
    _user, _job, coalesce(nullif(_kind, ''), 'message'), left(coalesce(_title, ''), 300), left(coalesce(_body, ''), 4000),
    left(_link, 2000), _key, case when _via is null then '{}'::text[] else array[_via] end,
    coalesce(_meta, '{}'::jsonb),
    case when jsonb_typeof(_actions) = 'array' then _actions else '[]'::jsonb end
  )
  on conflict (user_id, mirror_key) where mirror_key is not null do update
    set via = (select coalesce(array_agg(distinct v order by v), '{}'::text[])
                 from unnest(public.in_app_notifications.via || excluded.via) as v),
        actions = case when jsonb_array_length(public.in_app_notifications.actions) = 0
                       then excluded.actions else public.in_app_notifications.actions end
  returning id into _id;
  return _id;
end $$;

revoke all on function public.inbox_record(uuid, text, text, text, text, text, text, uuid, jsonb, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.inbox_record(uuid, text, text, text, text, text, text, uuid, jsonb, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.inbox_record(uuid, text, text, text, text, text, text, uuid, jsonb, jsonb) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.inbox_record(uuid, text, text, text, text, text, text, uuid, jsonb, jsonb) to service_role;
  end if;
end $$;

-- Instant delivery to an open app: stream inbox rows over Supabase Realtime
-- (RLS still limits every user to their own rows).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'in_app_notifications') then
    alter publication supabase_realtime add table public.in_app_notifications;
  end if;
end $$;
