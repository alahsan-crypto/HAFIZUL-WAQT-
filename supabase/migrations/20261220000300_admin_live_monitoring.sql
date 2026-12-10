-- Admin Monitoring Center: live operational numbers measured from the real tables, an incident log and
-- alert rules. No number is invented: a metric that cannot be measured from here is returned as null and
-- the admin page shows "NOT AVAILABLE". No message text, token, key or secret is ever returned.

create table if not exists public.ops_incidents (
  id uuid primary key default gen_random_uuid(),
  rule_key text not null,
  service text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  opened_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  occurrences int not null default 1,
  acknowledged_by uuid references auth.users(id) on delete set null,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 2000),
  auto_resolved boolean not null default false
);
create unique index if not exists uq_ops_incident_open on public.ops_incidents (rule_key) where status <> 'resolved';
create index if not exists idx_ops_incidents_time on public.ops_incidents (opened_at desc);
alter table public.ops_incidents enable row level security;
drop policy if exists ops_incidents_admin_read on public.ops_incidents;
create policy ops_incidents_admin_read on public.ops_incidents for select to authenticated using (public.is_admin(auth.uid()));

-- Probe results posted by the ops-health Edge Function (API, auth, storage, functions, providers).
create index if not exists idx_health_probe on public.system_health_logs (created_at desc) where component like 'probe:%';

create or replace function public.ops_require_admin()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare _me uuid := auth.uid();
begin
  if _me is null or not public.is_admin(_me) then raise exception 'admin only' using errcode = '42501'; end if;
  return _me;
end $$;

-- Scheduler state from pg_cron when this database exposes it (Supabase does); null otherwise.
create or replace function public.ops_cron_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb;
begin
  if to_regclass('cron.job') is null then return null; end if;
  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
               'job', j.jobname, 'schedule', j.schedule, 'active', j.active,
               'last_start', r.start_time, 'last_end', r.end_time, 'last_status', r.status,
               'last_ms', round(extract(epoch from (r.end_time - r.start_time)) * 1000),
               'failed_24h', (select count(*) from cron.job_run_details f where f.jobid = j.jobid and f.status = 'failed' and f.start_time > now() - interval '24 hours'),
               'runs_24h', (select count(*) from cron.job_run_details f where f.jobid = j.jobid and f.start_time > now() - interval '24 hours')
             ) order by j.jobname), '[]'::jsonb)
        from cron.job j
        left join lateral (select * from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) r on true
    $q$ into _out;
  else
    execute $q$ select coalesce(jsonb_agg(jsonb_build_object('job', jobname, 'schedule', schedule, 'active', active) order by jobname), '[]'::jsonb) from cron.job $q$ into _out;
  end if;
  return _out;
exception when insufficient_privilege or undefined_table then
  return null;
end $$;

-- One snapshot for the admin page. _minutes: 5, 15, 60, 1440 or 10080.
create or replace function public.ops_monitor_snapshot(_minutes int default 60)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _t0 timestamptz := clock_timestamp();
  _win interval;
  _since timestamptz;
  _notif jsonb; _msg jsonb; _calls jsonb; _sched jsonb; _probes jsonb; _incidents jsonb; _devices jsonb;
  _db_ms numeric;
begin
  perform public.ops_require_admin();
  _minutes := case when _minutes in (5, 15, 60, 1440, 10080) then _minutes else 60 end;
  _win := make_interval(mins => _minutes);
  _since := now() - _win;

  select jsonb_build_object(
    'generated', count(*),
    'sent', count(*) filter (where status = 'sent'),
    'failed', count(*) filter (where status = 'failed'),
    'skipped', count(*) filter (where status = 'skipped'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'retrying', count(*) filter (where status = 'retry'),
    'by_channel', (select coalesce(jsonb_object_agg(ch, n), '{}'::jsonb) from (
        select channel::text ch, count(*) n from public.notification_jobs where created_at >= _since group by 1) x),
    'avg_dispatch_ms', round(avg(extract(epoch from (sent_at - scheduled_at)) * 1000) filter (where status = 'sent' and sent_at >= scheduled_at)),
    'p95_dispatch_ms', round((percentile_cont(0.95) within group (order by extract(epoch from (sent_at - scheduled_at)) * 1000) filter (where status = 'sent' and sent_at >= scheduled_at))::numeric),
    'push_sent', count(*) filter (where status = 'sent' and channel = 'push'),
    'push_receipts', count(*) filter (where channel = 'push' and device_received_at is not null),
    'avg_device_ms', round(avg(extract(epoch from (device_received_at - sent_at)) * 1000) filter (where device_received_at is not null and sent_at is not null))
  ) into _notif
  from public.notification_jobs where created_at >= _since;

  _notif := _notif || jsonb_build_object(
    'pending_now', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now()),
    'overdue_now', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now() - interval '2 minutes'),
    'oldest_overdue_s', (select round(extract(epoch from (now() - min(scheduled_at)))) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now()),
    'retry_queue', (select count(*) from public.notification_jobs where status = 'retry'),
    'web_push_active', (select count(*) from public.push_subscriptions where is_active),
    'web_push_inactive', (select count(*) from public.push_subscriptions where not is_active),
    'users_with_push', (select count(distinct user_id) from public.push_subscriptions where is_active),
    'provider_errors', (select coalesce(jsonb_agg(x order by x->>'last' desc), '[]'::jsonb) from (
        select jsonb_build_object('provider', coalesce(provider, 'queue'), 'error', left(regexp_replace(coalesce(error, ''), '[A-Za-z0-9_\-]{32,}', '…', 'g'), 160),
                                  'count', count(*), 'last', max(created_at)) x
          from public.notification_logs where created_at >= _since and status = 'failed'
         group by provider, left(regexp_replace(coalesce(error, ''), '[A-Za-z0-9_\-]{32,}', '…', 'g'), 160)
         order by max(created_at) desc limit 12) y)
  );

  select jsonb_build_object(
    'linked_phones', count(*),
    'with_fcm', count(*) filter (where fcm_token is not null),
    'hafizul_waqt', count(*) filter (where app = 'hafizul_waqt'),
    'al_ahsan_message', count(*) filter (where app = 'al_ahsan_message'),
    'seen_24h', count(*) filter (where last_seen_at > now() - interval '24 hours')
  ) into _devices from public.hw_call_devices where revoked_at is null;

  select jsonb_build_object(
    'registered_users', (select count(*) from auth.users),
    'active_users', (select count(*) from public.chat_settings where last_seen_at >= _since),
    'online_users', (select count(*) from public.chat_settings where last_seen_at >= now() - interval '2 minutes'),
    'messages', count(*),
    'messages_per_min', round(count(*)::numeric / _minutes, 2),
    'active_conversations', count(distinct m.conversation_id),
    'read', count(*) filter (where exists (select 1 from public.chat_members cm where cm.conversation_id = m.conversation_id
                                              and cm.user_id is distinct from m.sender_id and cm.last_read_at >= m.created_at)),
    'delivered', count(*) filter (where exists (select 1 from public.chat_members cm where cm.conversation_id = m.conversation_id
                                              and cm.user_id is distinct from m.sender_id and greatest(cm.last_delivered_at, cm.last_read_at) >= m.created_at)),
    'system_outbox_pending', (select count(*) from public.chat_system_outbox where status = 'pending'),
    'system_outbox_failed', (select count(*) from public.chat_system_outbox where status = 'failed' and created_at >= _since),
    'chat_push_failed', (select count(*) from public.notification_jobs where kind = 'chat_message' and status = 'failed' and created_at >= _since)
  ) into _msg
  from public.chat_messages m where m.created_at >= _since;

  select jsonb_build_object(
    'started', count(*),
    'active_now', (select count(*) from public.chat_calls where status in ('ringing', 'active') and started_at > now() - interval '6 hours'),
    'completed', count(*) filter (where status = 'ended' and answered_at is not null),
    'missed', count(*) filter (where status = 'missed'),
    'declined', count(*) filter (where status = 'declined'),
    'failed', count(*) filter (where status = 'failed'),
    'video', count(*) filter (where kind = 'video'),
    'avg_connect_ms', round(avg(extract(epoch from (answered_at - started_at)) * 1000) filter (where answered_at is not null)),
    'avg_duration_s', round(avg(extract(epoch from (ended_at - answered_at))) filter (where answered_at is not null and ended_at is not null)),
    'signals', (select count(*) from public.chat_call_signals s where s.created_at >= _since)
  ) into _calls
  from public.chat_calls where started_at >= _since;

  select jsonb_build_object(
    'active_routines', (select count(*) from public.hw_activities where status = 'active'),
    'voice_tasks', (select count(*) from public.hw_activities where status = 'active' and voice_call),
    'scheduled_reminders', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at > now()),
    'completed_jobs', (select count(*) from public.notification_jobs where status = 'sent' and updated_at >= _since),
    'failed_jobs', (select count(*) from public.notification_jobs where status = 'failed' and updated_at >= _since),
    'scheduled_ai_calls', (select count(*) from public.hw_voice_calls where status = 'scheduled' and scheduled_at > now()),
    'heartbeat', (select coalesce(jsonb_object_agg(component, jsonb_build_object('at', at, 'status', st, 'message', msg)), '{}'::jsonb) from (
        select distinct on (component) component, created_at at, status st, left(message, 160) msg
          from public.system_health_logs where component in ('scheduler', 'dispatcher', 'hw-planner', 'messenger', 'push')
         order by component, created_at desc) h),
    'last_dispatch', (select max(sent_at) from public.notification_jobs where status = 'sent'),
    'next_job_at', (select min(scheduled_at) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at > now()),
    'throughput_per_min', round((select count(*) from public.notification_jobs where status in ('sent', 'failed', 'skipped') and updated_at >= _since)::numeric / _minutes, 2),
    'cron', public.ops_cron_state()
  ) into _sched;

  select coalesce(jsonb_object_agg(component, jsonb_build_object('at', at, 'status', st, 'message', msg, 'details', details)), '{}'::jsonb)
    into _probes from (
      select distinct on (component) component, created_at at, status st, left(message, 200) msg, details
        from public.system_health_logs where component like 'probe:%' order by component, created_at desc) p;

  select coalesce(jsonb_agg(to_jsonb(i) - 'acknowledged_by' - 'resolved_by' order by i.opened_at desc), '[]'::jsonb) into _incidents
    from (select * from public.ops_incidents where status <> 'resolved' or opened_at >= _since order by opened_at desc limit 50) i;

  _db_ms := round(extract(epoch from (clock_timestamp() - _t0)) * 1000, 1);

  return jsonb_build_object(
    'window_minutes', _minutes, 'generated_at', now(), 'db_snapshot_ms', _db_ms,
    'notifications', _notif, 'devices', _devices, 'messaging', _msg, 'calls', _calls,
    'scheduler', _sched, 'probes', _probes, 'incidents', _incidents,
    'recent_events', (select coalesce(jsonb_agg(e order by e->>'at' desc), '[]'::jsonb) from (
        select jsonb_build_object('at', created_at, 'component', component, 'status', status, 'message', left(message, 200)) e
          from public.system_health_logs where created_at >= _since and component not like 'probe:%'
         order by created_at desc limit 40) z)
  );
end $$;

-- Open (or refresh) an incident for a rule; resolve it automatically when the rule is healthy again.
create or replace function public.ops_raise(_rule text, _service text, _severity text, _title text, _details jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.ops_incidents (rule_key, service, severity, title, details)
  values (_rule, _service, _severity, _title, coalesce(_details, '{}'::jsonb))
  on conflict (rule_key) where status <> 'resolved'
  do update set last_seen_at = now(), occurrences = public.ops_incidents.occurrences + 1,
                details = excluded.details, severity = excluded.severity, title = excluded.title;
end $$;

create or replace function public.ops_clear(_rule text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.ops_incidents set status = 'resolved', resolved_at = now(), auto_resolved = true,
         resolution_note = coalesce(resolution_note, 'Recovered automatically: the rule is healthy again.')
   where rule_key = _rule and status <> 'resolved';
end $$;

-- Alert rules, evaluated every minute by pg_cron (job "ops-alerts").
create or replace function public.ops_evaluate_alerts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _n int; _m int; _last timestamptz; _raised int := 0;
begin
  -- 1) Scheduler stopped: no "scheduler" heartbeat for 25 minutes (it runs every 10).
  select max(created_at) into _last from public.system_health_logs where component = 'scheduler';
  if _last is null or _last < now() - interval '25 minutes' then
    perform public.ops_raise('scheduler_stalled', 'scheduler', 'critical', 'Prayer scheduler has not reported for over 25 minutes',
      jsonb_build_object('last_heartbeat', _last)); _raised := _raised + 1;
  else perform public.ops_clear('scheduler_stalled'); end if;

  -- 2) Dispatcher backlog: jobs due more than 3 minutes ago still waiting.
  select count(*), extract(epoch from now() - min(scheduled_at))::int into _n, _m
    from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now() - interval '3 minutes';
  if _n >= 5 then
    perform public.ops_raise('dispatch_backlog', 'notifications', case when _n >= 100 or _m > 900 then 'critical' else 'warning' end,
      format('%s notification(s) are overdue (oldest %s s)', _n, _m), jsonb_build_object('overdue', _n, 'oldest_s', _m)); _raised := _raised + 1;
  else perform public.ops_clear('dispatch_backlog'); end if;

  -- 3) Push delivery failing repeatedly: at least 5 failed push attempts and under 50 % success in 15 minutes.
  select count(*) filter (where status = 'failed'), count(*) into _n, _m
    from public.notification_logs where created_at > now() - interval '15 minutes' and provider in ('webpush', 'fcm', 'push');
  if _n >= 5 and _n * 2 > _m then
    perform public.ops_raise('push_failing', 'push', 'critical', format('%s of %s push attempts failed in 15 minutes', _n, _m),
      jsonb_build_object('failed', _n, 'attempts', _m)); _raised := _raised + 1;
  else perform public.ops_clear('push_failing'); end if;

  -- 4) Chat notifications that found no device at all (users silently unreachable).
  select count(*) into _n from public.notification_jobs
   where kind in ('chat_message', 'chat_call') and status = 'failed' and last_error = 'no active push devices' and updated_at > now() - interval '1 hour';
  if _n >= 3 then
    perform public.ops_raise('chat_unreachable', 'messaging', 'warning', format('%s chat notification(s) in the last hour had no device to go to', _n),
      jsonb_build_object('count', _n)); _raised := _raised + 1;
  else perform public.ops_clear('chat_unreachable'); end if;

  -- 5) Messenger official-account outbox backlog.
  select count(*) into _n from public.chat_system_outbox where status = 'pending' and created_at < now() - interval '5 minutes';
  if _n >= 10 then
    perform public.ops_raise('outbox_backlog', 'messaging', 'warning', format('%s official messages waiting over 5 minutes', _n), jsonb_build_object('count', _n)); _raised := _raised + 1;
  else perform public.ops_clear('outbox_backlog'); end if;

  -- 6) Calls failing: 3+ failed calls and over 30 % of calls in the last hour.
  select count(*) filter (where status = 'failed'), count(*) into _n, _m from public.chat_calls where started_at > now() - interval '1 hour';
  if _n >= 3 and _n * 10 > _m * 3 then
    perform public.ops_raise('calls_failing', 'calls', 'warning', format('%s of %s calls failed in the last hour', _n, _m), jsonb_build_object('failed', _n, 'calls', _m)); _raised := _raised + 1;
  else perform public.ops_clear('calls_failing'); end if;

  -- 7) Probe failures reported by the ops-health function (API, auth, storage, functions, realtime).
  perform public.ops_raise('probe:' || p.component, split_part(p.component, ':', 2), case when p.status = 'error' then 'critical' else 'warning' end,
          coalesce(p.message, p.component || ' probe failed'), coalesce(p.details, '{}'::jsonb))
     from (select distinct on (component) component, status, message, details, created_at
             from public.system_health_logs where component like 'probe:%' and created_at > now() - interval '30 minutes'
            order by component, created_at desc) p
    where p.status <> 'ok';
  perform public.ops_clear('probe:' || p.component)
     from (select distinct on (component) component, status
             from public.system_health_logs where component like 'probe:%' and created_at > now() - interval '30 minutes'
            order by component, created_at desc) p
    where p.status = 'ok';

  -- Keep the health log small: probe rows older than 7 days are not needed for the 7-day view.
  delete from public.system_health_logs where component like 'probe:%' and created_at < now() - interval '8 days';
  return jsonb_build_object('raised', _raised, 'at', now());
end $$;

-- Admin actions on incidents.
create or replace function public.ops_incident_update(_id uuid, _action text, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := public.ops_require_admin();
begin
  if _action = 'acknowledge' then
    update public.ops_incidents set status = 'acknowledged', acknowledged_by = _me, acknowledged_at = now()
     where id = _id and status = 'open';
  elsif _action = 'resolve' then
    update public.ops_incidents set status = 'resolved', resolved_by = _me, resolved_at = now(), auto_resolved = false,
           resolution_note = nullif(left(btrim(coalesce(_note, '')), 2000), '')
     where id = _id and status <> 'resolved';
  elsif _action = 'note' then
    update public.ops_incidents set resolution_note = nullif(left(btrim(coalesce(_note, '')), 2000), '') where id = _id;
  else
    raise exception 'unknown action';
  end if;
  return jsonb_build_object('ok', found);
end $$;

-- Probe rows from the ops-health Edge Function (service role only).
create or replace function public.ops_record_probe(_component text, _status text, _message text, _details jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _component !~ '^probe:[a-z_]{2,30}$' or _status not in ('ok', 'warning', 'error') then raise exception 'invalid probe'; end if;
  insert into public.system_health_logs (component, status, message, details)
  values (_component, _status, left(coalesce(_message, ''), 300), coalesce(_details, '{}'::jsonb));
end $$;

do $$ begin
  revoke all on function public.ops_require_admin() from public;
  revoke all on function public.ops_cron_state() from public;
  revoke all on function public.ops_monitor_snapshot(int) from public;
  revoke all on function public.ops_raise(text, text, text, text, jsonb) from public;
  revoke all on function public.ops_clear(text) from public;
  revoke all on function public.ops_evaluate_alerts() from public;
  revoke all on function public.ops_incident_update(uuid, text, text) from public;
  revoke all on function public.ops_record_probe(text, text, text, jsonb) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.ops_monitor_snapshot(int) from anon;
    revoke all on function public.ops_incident_update(uuid, text, text) from anon;
    revoke all on function public.ops_evaluate_alerts() from anon;
    revoke all on function public.ops_record_probe(text, text, text, jsonb) from anon;
    revoke all on table public.ops_incidents from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.ops_monitor_snapshot(int) to authenticated;
    grant execute on function public.ops_incident_update(uuid, text, text) to authenticated;
    revoke all on function public.ops_evaluate_alerts() from authenticated;
    revoke all on function public.ops_record_probe(text, text, text, jsonb) from authenticated;
    revoke all on table public.ops_incidents from authenticated;
    grant select on table public.ops_incidents to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ops_monitor_snapshot(int) to service_role;
    grant execute on function public.ops_evaluate_alerts() to service_role;
    grant execute on function public.ops_record_probe(text, text, text, jsonb) to service_role;
    grant all on table public.ops_incidents to service_role;
  end if;
end $$;

-- Live incident list in the admin page (Realtime), when the publication exists.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'ops_incidents') then
    alter publication supabase_realtime add table public.ops_incidents;
  end if;
end $$;

-- Every minute inside the existing pg_cron (no Vercel cron). Re-running the migration replaces the job.
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin perform cron.unschedule('ops-alerts'); exception when others then null; end;
    perform cron.schedule('ops-alerts', '* * * * *', 'select public.ops_evaluate_alerts()');
  end if;
exception when others then raise notice 'ops-alerts cron not scheduled: %', sqlerrm;
end $$;

-- Probes every minute through the same Vault secrets as the other Edge Function crons (see 20261203000400).
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') and exists (select 1 from pg_namespace where nspname = 'net') then
    begin perform cron.unschedule('ops-health'); exception when others then null; end;
    perform cron.schedule('ops-health', '* * * * *', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_project_url') || '/functions/v1/ops-health',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_cron_secret')),
        body := '{}'::jsonb, timeout_milliseconds := 30000);
    $job$);
  end if;
exception when others then raise notice 'ops-health cron not scheduled: %', sqlerrm;
end $$;
