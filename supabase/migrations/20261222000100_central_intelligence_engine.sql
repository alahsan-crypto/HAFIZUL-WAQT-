-- HAFIZUL WAQT Central Intelligence Engine, Dual AI Bridge, admin scheduling policy,
-- self-monitoring / recovery and the Live Neural Network monitor.
--
-- Built on the existing architecture, nothing is replaced:
--   * notification_jobs / notification_logs stay the one queue and the delivery receipts,
--   * the namaz scheduler, the hw-planner (24-hour routine engine) and the dispatcher stay the only schedulers,
--   * system_health_logs and ops_incidents stay the health records and the incident log,
--   * admin_audit_logs stays the admin audit trail.
-- New here: the AI agent registry, the AI-to-AI bridge log, a knowledge base, engine state/memory,
-- request traces (real measured latencies), decisions, dead letters, AI-proposed actions that only an
-- admin can approve, the dynamic delivery policy and its enforcement, and the admin read models.
-- Every number returned is measured from real rows; anything not measurable is returned as null and the
-- admin pages show "NOT AVAILABLE". No secret, token or message text is ever stored in these tables.
-- Safe to run again.

-- ---------------------------------------------------------------- helpers
create or replace function public.ce_scrub(_t text, _max int default 300)
returns text language sql immutable set search_path = public as $$
  select left(
    regexp_replace(
      regexp_replace(coalesce(_t, ''), '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
      '[A-Za-z0-9_\-\.]{32,}', '…', 'g'),
    greatest(coalesce(_max, 300), 1))
$$;

-- ---------------------------------------------------------------- AI agent registry
create table if not exists public.ce_agents (
  id text primary key check (id ~ '^[a-z_]{2,40}$'),
  name text not null,
  role text not null,
  description text,
  model text,
  last_heartbeat_at timestamptz,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  details jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.ce_agents (id, name, role, description) values
  ('central_engine', 'Central Intelligence Engine', 'orchestrator',
   'Main brain: watches every engine, recovers stuck work, analyses failures, answers the admin from real data and proposes actions an admin must approve.'),
  ('gemini_live', 'Google Gemini Live Voice Agent', 'voice_agent',
   'Talks with users and the admin on voice calls; asks the central engine for real status and reports problems back.'),
  ('ai_bridge', 'Dual AI Communication Bridge', 'bridge',
   'Structured, logged messages between the central engine and the Gemini agent. Secrets and personal data are not passed.')
on conflict (id) do update set name = excluded.name, role = excluded.role, description = excluded.description;

-- ---------------------------------------------------------------- bridge log (AI <-> AI <-> admin)
create table if not exists public.ce_bridge_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null check (source in ('central_engine', 'gemini_live', 'ai_bridge', 'admin', 'system')),
  destination text not null check (destination in ('central_engine', 'gemini_live', 'ai_bridge', 'admin', 'system')),
  kind text not null check (kind in ('query', 'answer', 'report', 'alert', 'decision', 'summary', 'tool_call', 'tool_result', 'health')),
  topic text check (topic is null or char_length(topic) <= 120),
  payload jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 16000),
  status text not null default 'sent' check (status in ('sent', 'delivered', 'answered', 'failed')),
  latency_ms numeric(12, 1) check (latency_ms is null or latency_ms >= 0),
  error text check (error is null or char_length(error) <= 400),
  correlation_id uuid,
  actor_id uuid references auth.users(id) on delete set null,
  call_id uuid
);
create index if not exists idx_ce_bridge_time on public.ce_bridge_messages (created_at desc);
create index if not exists idx_ce_bridge_corr on public.ce_bridge_messages (correlation_id);

-- ---------------------------------------------------------------- knowledge base (shared by both AIs)
create table if not exists public.ce_knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9_-]{1,79}$'),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null check (char_length(body) <= 20000),
  tags text[] not null default '{}',
  audience text not null default 'both' check (audience in ('both', 'central_engine', 'gemini_live')),
  is_active boolean not null default true,
  version int not null default 1,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.ce_knowledge_docs (slug, title, body, tags) values
('architecture', 'HAFIZUL WAQT architecture',
 'Web portal (Vite + React) on Vercel, Supabase (Postgres, Auth, Storage, Edge Functions, pg_cron) and two Android apps (Capacitor WebView): HAFIZUL WAQT (org.alahsan.hafizulwaqt) and AL AHSAN MESSAGE (bd.org.alahsan.message). ' ||
 'One queue: public.notification_jobs. Planners write jobs into it, the dispatcher sends them, notification_logs keeps every provider answer. ' ||
 'Timers (pg_cron): namaz-scheduler every 10 minutes (prayer, jamaat, attendance and brain messages), hw-planner every 5 minutes (24-hour routine engine, SQL hw_tick), namaz-dispatcher every 10 seconds (delivery), messenger-flush every minute, ops-health and ops-alerts every minute (probes and alert rules), central-engine and ce-watchdog every minute (this engine). All times are planned in Asia/Dhaka and stored in UTC.',
 array['architecture', 'engines']),
('prayer-engine', 'Five daily prayer and attendance engine',
 'Prayer times come from the adhan library per user location (default Dhaka, Karachi method, Hanafi). Mosque jamaat times and the jamaat calendar decide the reminder window. When the central brain setting is on, the brain owns the prayer message stream: step messages from the waqt start to the jamaat, an attendance question after the jamaat, a gentle missed-prayer alert and weekly/monthly reports. Attendance answers are stored in attendance_responses and prayer_tracking.',
 array['prayer', 'attendance']),
('routine-engine', '24-hour personal routine and reminder engine',
 'Users create routine items (hw_activities) with a start time, repeat rules, advance reminders, repeat-every minutes, a maximum reminder count, start/end questions, follow-ups, channels and optional AI voice calls with custom call times. hw_tick plans occurrences (hw_occurrences) and their notification jobs; answers come back through signed one-tap links (activity-action) or the voice assistant. The admin policy (platform_settings.delivery_policy) limits items per user, reminders per item, minimum gaps and follow-ups.',
 array['routine', 'reminders']),
('delivery', 'Notification, Gmail and voice delivery',
 'Channels: push (Android FCM to the native apps and Web Push to browsers), in_app (portal inbox mirrored into the official HAFIZUL WAQT chat), email (Gmail API from the owner account, global daily limit email_limits.daily_limit) and AI voice calls (hw_call jobs ring the HAFIZUL WAQT app). Every job has an idempotency key (no duplicates), attempts/max_attempts, next_attempt_at for retries, sent_at, device_received_at (push receipt from the phone) and logs with provider status and error. The admin delivery policy adds per-user day/week/month limits per channel, global quiet hours, urgent kinds and the retry interval.',
 array['delivery', 'gmail', 'push', 'voice']),
('monitoring', 'Self-monitoring, recovery and incidents',
 'Probes (ops-health) measure the website API, Auth, database REST, Storage and Edge Functions every minute. Alert rules (ops_evaluate_alerts) and the central engine open incidents in ops_incidents and resolve them automatically when healthy again. The central engine releases jobs stuck in processing for over 5 minutes, moves permanently failed jobs into the dead letter list (ce_dead_letters), detects duplicate deliveries and stopped timers, and records its decisions in ce_decisions. ce-watchdog raises a critical incident when the central engine itself stops.',
 array['monitoring', 'recovery']),
('ai-rules', 'Rules for both AIs',
 'Answer only from the facts the central engine returns and from this knowledge base; if a number is missing say NOT AVAILABLE. Never invent status. Never reveal keys, tokens, passwords, emails or phone numbers. The AIs cannot change scheduling policy, user data or settings: they may only propose an action (ce_actions), which an admin approves or rejects in the Intelligence Center. Admin status questions are allowed only on calls started by a signed-in admin (role checked on the server for every tool call).',
 array['security', 'ai'])
on conflict (slug) do nothing;

-- ---------------------------------------------------------------- engine state / context memory
create table if not exists public.ce_engine_state (
  key text primary key check (key ~ '^[a-z0-9_:.-]{2,80}$'),
  value jsonb not null default '{}'::jsonb check (octet_length(value::text) <= 64000),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- request traces (real latencies)
create table if not exists public.ce_traces (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null check (source ~ '^[a-z_]{2,40}$'),
  target text not null check (target ~ '^[a-z_]{2,40}$'),
  operation text not null check (char_length(operation) between 1 and 60),
  status text not null check (status in ('ok', 'slow', 'failed')),
  duration_ms numeric(12, 1) check (duration_ms is null or duration_ms >= 0),
  network_ms numeric(12, 1) check (network_ms is null or network_ms >= 0),
  processing_ms numeric(12, 1) check (processing_ms is null or processing_ms >= 0),
  queue_ms numeric(14, 1) check (queue_ms is null or queue_ms >= 0),
  error text check (error is null or char_length(error) <= 300),
  details jsonb not null default '{}'::jsonb check (octet_length(details::text) <= 4000),
  trace_id uuid
);
create index if not exists idx_ce_traces_edge on public.ce_traces (source, target, created_at desc);
create index if not exists idx_ce_traces_time on public.ce_traces (created_at desc);
create index if not exists idx_ce_traces_failed on public.ce_traces (created_at desc) where status = 'failed';

-- ---------------------------------------------------------------- decisions (audit of what the engine decided)
create table if not exists public.ce_decisions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null check (source in ('central_engine', 'gemini_live', 'admin', 'watchdog')),
  kind text not null check (kind in ('recovery', 'alert', 'suggestion', 'answer', 'policy', 'action', 'report')),
  subject text not null check (char_length(subject) <= 200),
  reasoning text check (reasoning is null or char_length(reasoning) <= 4000),
  evidence jsonb not null default '{}'::jsonb check (octet_length(evidence::text) <= 16000),
  outcome text check (outcome is null or char_length(outcome) <= 400),
  actor_id uuid references auth.users(id) on delete set null
);
create index if not exists idx_ce_decisions_time on public.ce_decisions (created_at desc);

-- ---------------------------------------------------------------- dead letter queue
create table if not exists public.ce_dead_letters (
  job_id uuid primary key references public.notification_jobs(id) on delete cascade,
  user_id uuid,
  channel text,
  kind text,
  attempts int,
  last_error text,
  failed_at timestamptz,
  status text not null default 'dead' check (status in ('dead', 'requeued', 'dismissed')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_ce_dead_status on public.ce_dead_letters (status, created_at desc);

-- ---------------------------------------------------------------- actions proposed by an AI, approved by an admin
create table if not exists public.ce_actions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  proposed_by text not null check (proposed_by in ('central_engine', 'gemini_live', 'admin')),
  proposer_user uuid references auth.users(id) on delete set null,
  action text not null check (action in ('requeue_dead_letters', 'release_stale_jobs', 'resolve_incident', 'run_health_check', 'pause_notifications', 'resume_notifications')),
  params jsonb not null default '{}'::jsonb check (octet_length(params::text) <= 2000),
  reason text check (reason is null or char_length(reason) <= 1000),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'executed', 'failed', 'expired')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  result jsonb,
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index if not exists idx_ce_actions_open on public.ce_actions (created_at desc) where status = 'proposed';

-- Fast per-user counts for the delivery policy.
create index if not exists idx_jobs_user_sent_at on public.notification_jobs (user_id, sent_at) where status = 'sent';

-- ---------------------------------------------------------------- RLS: admin read, service writes
do $$
declare _t text;
begin
  foreach _t in array array['ce_agents', 'ce_bridge_messages', 'ce_knowledge_docs', 'ce_engine_state', 'ce_traces', 'ce_decisions', 'ce_dead_letters', 'ce_actions'] loop
    execute format('alter table public.%I enable row level security', _t);
    execute format('drop policy if exists %I on public.%I', _t || '_admin_read', _t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_admin(auth.uid()))', _t || '_admin_read', _t);
  end loop;
end $$;
-- Knowledge base: admins edit it directly (RLS); both AIs read it on the server.
drop policy if exists ce_knowledge_docs_admin_write on public.ce_knowledge_docs;
create policy ce_knowledge_docs_admin_write on public.ce_knowledge_docs for all to authenticated
  using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));

do $$
declare _t text;
begin
  foreach _t in array array['ce_agents', 'ce_bridge_messages', 'ce_knowledge_docs', 'ce_engine_state', 'ce_traces', 'ce_decisions', 'ce_dead_letters', 'ce_actions'] loop
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on table public.%I from anon', _t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on table public.%I from authenticated', _t);
      execute format('grant select on table public.%I to authenticated', _t);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant all on table public.%I to service_role', _t); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant insert, update, delete on table public.ce_knowledge_docs to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- Keep the knowledge base version/updated fields honest.
create or replace function public.ce_knowledge_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if tg_op = 'UPDATE' and (new.body is distinct from old.body or new.title is distinct from old.title) then
    new.version := old.version + 1;
  end if;
  return new;
end $$;
drop trigger if exists trg_ce_knowledge_touch on public.ce_knowledge_docs;
create trigger trg_ce_knowledge_touch before insert or update on public.ce_knowledge_docs
  for each row execute function public.ce_knowledge_touch();

-- ================================================================ admin delivery & scheduling policy
-- Stored in platform_settings.delivery_policy; missing values fall back to these defaults.
-- 0 means "no limit" for the day/week/month counters.
create or replace function public.ce_policy_defaults()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'routine', jsonb_build_object('max_active_per_user', 50, 'max_reminders_per_item', 20, 'max_advance_reminders', 12,
                                  'min_repeat_minutes', 5, 'max_followups', 10, 'min_followup_minutes', 5),
    'limits', jsonb_build_object(
      'push',   jsonb_build_object('day', 300, 'week', 2100, 'month', 9000),
      'in_app', jsonb_build_object('day', 500, 'week', 3500, 'month', 15000),
      'email',  jsonb_build_object('day', 20,  'week', 100,  'month', 300),
      'voice',  jsonb_build_object('day', 30,  'week', 200,  'month', 800)),
    'gmail', jsonb_build_object('global_daily', 500),
    'retry', jsonb_build_object('interval_seconds', 60, 'backoff', 2, 'max_interval_seconds', 3600, 'max_attempts', 4),
    'quiet_hours', jsonb_build_object('enabled', false, 'start', '23:00', 'end', '04:00', 'mode', 'skip'),
    'urgent_kinds', jsonb_build_array('chat_call', 'hw_call', 'attendance'),
    'exempt_kinds', jsonb_build_array('chat_message', 'chat_call', 'rule_test', 'test'),
    'timezone', 'Asia/Dhaka')
$$;

create or replace function public.ce_jsonb_merge(_a jsonb, _b jsonb)
returns jsonb language sql immutable as $$
  select case
    when jsonb_typeof(_a) = 'object' and jsonb_typeof(_b) = 'object' then
      (select coalesce(jsonb_object_agg(k, case when _a ? k and _b ? k then public.ce_jsonb_merge(_a->k, _b->k) when _b ? k then _b->k else _a->k end), '{}'::jsonb)
         from (select jsonb_object_keys(_a) k union select jsonb_object_keys(_b)) keys)
    when _b is null or _b = 'null'::jsonb then _a
    else _b end
$$;

create or replace function public.ce_policy()
returns jsonb language sql stable security definer set search_path = public as $$
  select public.ce_jsonb_merge(public.ce_policy_defaults(),
           coalesce((select value from public.platform_settings where key = 'delivery_policy'), '{}'::jsonb))
         || jsonb_build_object('gmail', jsonb_build_object('global_daily',
              coalesce((select (value->>'daily_limit')::int from public.platform_settings where key = 'email_limits'), 500)))
$$;

-- Validates and stores the policy (admin only). Gmail's global daily limit stays in email_limits
-- (the one the dispatcher already enforces), so there is one source of truth for it.
create or replace function public.ce_policy_save(_p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := public.ops_require_admin();
  _d jsonb := public.ce_policy_defaults();
  _in jsonb := public.ce_jsonb_merge(public.ce_policy(), coalesce(_p, '{}'::jsonb));
  _out jsonb; _ch text; _per text; _v int; _limits jsonb := '{}'::jsonb; _gmail int; _old jsonb;
  _qs text; _qe text;
  clamp constant text := 'clamp';
begin
  foreach _ch in array array['push', 'in_app', 'email', 'voice'] loop
    _limits := _limits || jsonb_build_object(_ch, '{}'::jsonb);
    foreach _per in array array['day', 'week', 'month'] loop
      _v := coalesce(nullif(_in->'limits'->_ch->>_per, '')::int, (_d->'limits'->_ch->>_per)::int);
      if _v < 0 or _v > 1000000 then raise exception 'limit %.% must be between 0 and 1000000', _ch, _per; end if;
      _limits := jsonb_set(_limits, array[_ch, _per], to_jsonb(_v));
    end loop;
  end loop;
  _qs := coalesce(_in->'quiet_hours'->>'start', '23:00'); _qe := coalesce(_in->'quiet_hours'->>'end', '04:00');
  if _qs !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or _qe !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'quiet hours must be HH:MM'; end if;
  if coalesce(_in->'quiet_hours'->>'mode', 'skip') not in ('skip', 'defer') then raise exception 'quiet hours mode must be skip or defer'; end if;
  _out := jsonb_build_object(
    'routine', jsonb_build_object(
      'max_active_per_user', least(greatest(coalesce((_in->'routine'->>'max_active_per_user')::int, 50), 1), 500),
      'max_reminders_per_item', least(greatest(coalesce((_in->'routine'->>'max_reminders_per_item')::int, 20), 1), 50),
      'max_advance_reminders', least(greatest(coalesce((_in->'routine'->>'max_advance_reminders')::int, 12), 0), 12),
      'min_repeat_minutes', least(greatest(coalesce((_in->'routine'->>'min_repeat_minutes')::int, 5), 1), 240),
      'max_followups', least(greatest(coalesce((_in->'routine'->>'max_followups')::int, 10), 0), 10),
      'min_followup_minutes', least(greatest(coalesce((_in->'routine'->>'min_followup_minutes')::int, 5), 1), 240)),
    'limits', _limits,
    'retry', jsonb_build_object(
      'interval_seconds', least(greatest(coalesce((_in->'retry'->>'interval_seconds')::int, 60), 10), 86400),
      'backoff', least(greatest(coalesce((_in->'retry'->>'backoff')::numeric, 2), 1), 10),
      'max_interval_seconds', least(greatest(coalesce((_in->'retry'->>'max_interval_seconds')::int, 3600), 10), 86400),
      'max_attempts', least(greatest(coalesce((_in->'retry'->>'max_attempts')::int, 4), 1), 20)),
    'quiet_hours', jsonb_build_object('enabled', coalesce((_in->'quiet_hours'->>'enabled')::boolean, false), 'start', _qs, 'end', _qe,
                                      'mode', coalesce(_in->'quiet_hours'->>'mode', 'skip')),
    'urgent_kinds', coalesce((select jsonb_agg(distinct k) from jsonb_array_elements_text(coalesce(_in->'urgent_kinds', '[]'::jsonb)) k where k ~ '^[a-z_]{2,40}$'), '[]'::jsonb),
    'exempt_kinds', coalesce((select jsonb_agg(distinct k) from jsonb_array_elements_text(coalesce(_in->'exempt_kinds', '[]'::jsonb)) k where k ~ '^[a-z_]{2,40}$'), '[]'::jsonb),
    'timezone', 'Asia/Dhaka');
  _gmail := coalesce(nullif(_in->'gmail'->>'global_daily', '')::int, 500);
  if _gmail < 0 or _gmail > 100000 then raise exception 'Gmail daily limit must be between 0 and 100000'; end if;
  select value into _old from public.platform_settings where key = 'delivery_policy';
  insert into public.platform_settings (key, value) values ('delivery_policy', _out)
    on conflict (key) do update set value = excluded.value;
  insert into public.platform_settings (key, value) values ('email_limits', jsonb_build_object('daily_limit', _gmail))
    on conflict (key) do update set value = public.platform_settings.value || jsonb_build_object('daily_limit', _gmail);
  insert into public.admin_audit_logs (actor_id, action, target_table, target_id, details)
    values (_me, 'delivery_policy.save', 'platform_settings', 'delivery_policy', jsonb_build_object('before', _old, 'after', _out, 'gmail_daily', _gmail));
  insert into public.ce_decisions (source, kind, subject, evidence, outcome, actor_id)
    values ('admin', 'policy', 'Delivery policy changed by an admin', jsonb_build_object('after', _out, 'gmail_daily', _gmail), 'saved', _me);
  return public.ce_policy();
end $$;

-- 24-hour routine items follow the admin policy (enforced in the database, so every client obeys it).
create or replace function public.ce_routine_policy_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare _r jsonb := public.ce_policy()->'routine'; _n int; _max int;
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    _max := (_r->>'max_active_per_user')::int;
    select count(*) into _n from public.hw_activities where user_id = new.user_id and status = 'active' and id is distinct from new.id;
    if _n >= _max then
      raise exception 'রুটিনের সীমা পূর্ণ: একজন ব্যবহারকারী সর্বোচ্চ %টি সক্রিয় কাজ রাখতে পারেন (routine limit reached: % active items)', _max, _max
        using errcode = 'P0001';
    end if;
  end if;
  new.max_reminders := least(new.max_reminders, (_r->>'max_reminders_per_item')::int);
  if cardinality(new.advance_minutes) > (_r->>'max_advance_reminders')::int then
    new.advance_minutes := new.advance_minutes[1:(_r->>'max_advance_reminders')::int];
  end if;
  if new.repeat_every_minutes > 0 and new.repeat_every_minutes < (_r->>'min_repeat_minutes')::int then
    new.repeat_every_minutes := (_r->>'min_repeat_minutes')::int;
  end if;
  new.followup_max := least(new.followup_max, (_r->>'max_followups')::int);
  if new.followup_every_minutes > 0 and new.followup_every_minutes < (_r->>'min_followup_minutes')::int then
    new.followup_every_minutes := (_r->>'min_followup_minutes')::int;
  end if;
  return new;
end $$;
drop trigger if exists trg_ce_routine_policy on public.hw_activities;
create trigger trg_ce_routine_policy before insert or update on public.hw_activities
  for each row execute function public.ce_routine_policy_guard();

-- Retry delay for the dispatcher: interval * backoff^(attempt-1), capped.
create or replace function public.ce_retry_delay_seconds(_attempts int)
returns int language sql stable security definer set search_path = public as $$
  select least(
    ((public.ce_policy()->'retry'->>'interval_seconds')::numeric
      * power((public.ce_policy()->'retry'->>'backoff')::numeric, greatest(coalesce(_attempts, 1), 1) - 1))::numeric,
    (public.ce_policy()->'retry'->>'max_interval_seconds')::numeric)::int
$$;

-- Local (Asia/Dhaka) quiet-hour window: is _t inside it, and when does it end.
create or replace function public.ce_quiet_state(_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _q jsonb := public.ce_policy()->'quiet_hours'; _tz text := 'Asia/Dhaka';
  _local timestamp := _now at time zone _tz; _s time; _e time; _t time; _in boolean; _end timestamp;
begin
  if not coalesce((_q->>'enabled')::boolean, false) then return jsonb_build_object('active', false); end if;
  _s := (_q->>'start')::time; _e := (_q->>'end')::time; _t := _local::time;
  _in := case when _s = _e then false when _s < _e then _t >= _s and _t < _e else _t >= _s or _t < _e end;
  if not _in then return jsonb_build_object('active', false); end if;
  _end := _local::date + _e;
  if _end <= _local then _end := _end + interval '1 day'; end if;
  return jsonb_build_object('active', true, 'until', (_end at time zone _tz), 'mode', coalesce(_q->>'mode', 'skip'));
end $$;

-- Delivery gate, called by the dispatcher right after it claims jobs. Applies the admin policy:
-- attempts beyond the policy, per-user day/week/month limits per channel (AI calls are limited when
-- they are planned, by hw_voice_policy_allows),
-- and global quiet hours (urgent kinds, the adhan and the jamaat stage pass). Held jobs are
-- updated here (skipped / failed / moved to after the quiet hours) and returned so the
-- dispatcher does not send them.
create or replace function public.ce_policy_gate(_ids uuid[])
returns table(id uuid, verdict text, reason text) language plpgsql security definer set search_path = public as $$
declare
  _p jsonb := public.ce_policy();
  _tz text := 'Asia/Dhaka';
  _day timestamptz := date_trunc('day', now() at time zone _tz) at time zone _tz;
  _week timestamptz := date_trunc('week', now() at time zone _tz) at time zone _tz;
  _month timestamptz := date_trunc('month', now() at time zone _tz) at time zone _tz;
  _quiet jsonb := public.ce_quiet_state(now());
  _maxatt int := (_p->'retry'->>'max_attempts')::int;
  _r record;
begin
  if _ids is null or cardinality(_ids) = 0 then return; end if;
  for _r in
    with j as (
      select nj.id, nj.user_id, nj.kind, nj.attempts, nj.scheduled_at, nj.payload,
             case when nj.kind = 'hw_call' then 'voice' else nj.channel::text end as cls
        from public.notification_jobs nj
       where nj.id = any(_ids) and nj.status = 'processing'),
    used as (
      select u.user_id, case when u.kind = 'hw_call' then 'voice' else u.channel::text end as cls,
             count(*) filter (where u.sent_at >= _day) d, count(*) filter (where u.sent_at >= _week) w, count(*) m
        from public.notification_jobs u
       where u.status = 'sent' and u.sent_at >= least(_week, _month) and u.user_id in (select j.user_id from j where j.user_id is not null)
         and not (u.kind = any(array(select jsonb_array_elements_text(_p->'exempt_kinds'))))
       group by 1, 2),
    ranked as (
      select j.*, coalesce(us.d, 0) d, coalesce(us.w, 0) w, coalesce(us.m, 0) m,
             row_number() over (partition by j.user_id, j.cls order by j.scheduled_at, j.id) rn,
             (_p->'limits'->j.cls->>'day')::int dl, (_p->'limits'->j.cls->>'week')::int wl, (_p->'limits'->j.cls->>'month')::int ml,
             not (j.kind = any(array(select jsonb_array_elements_text(_p->'exempt_kinds')))) and j.user_id is not null and j.cls <> 'voice' as limited,
             (j.kind = any(array(select jsonb_array_elements_text(_p->'urgent_kinds')))
               or coalesce(j.payload->>'adhan', '') = 'true' or coalesce(j.payload->>'stage', '') in ('adhan', 'urgent', 'jamaat')) as urgent
        from j left join used us on us.user_id = j.user_id and us.cls = j.cls)
    select r.id,
           case
             when r.attempts > _maxatt then 'fail'
             when r.limited and r.dl > 0 and r.d + r.rn > r.dl then 'skip'
             when r.limited and r.wl > 0 and r.w + r.rn > r.wl then 'skip'
             when r.limited and r.ml > 0 and r.m + r.rn > r.ml then 'skip'
             when coalesce((_quiet->>'active')::boolean, false) and not r.urgent and r.kind not in ('chat_message', 'chat_call')
               then case when _quiet->>'mode' = 'defer' then 'defer' else 'skip_quiet' end
             else 'ok' end as v,
           case
             when r.attempts > _maxatt then format('policy: attempts %s > max %s', r.attempts, _maxatt)
             when r.limited and r.dl > 0 and r.d + r.rn > r.dl then format('policy: daily %s limit %s reached', r.cls, r.dl)
             when r.limited and r.wl > 0 and r.w + r.rn > r.wl then format('policy: weekly %s limit %s reached', r.cls, r.wl)
             when r.limited and r.ml > 0 and r.m + r.rn > r.ml then format('policy: monthly %s limit %s reached', r.cls, r.ml)
             else 'policy: quiet hours' end as why
      from ranked r
  loop
    continue when _r.v = 'ok';
    if _r.v = 'fail' then
      update public.notification_jobs nj set status = 'failed', locked_at = null, last_error = _r.why where nj.id = _r.id;
    elsif _r.v = 'defer' then
      update public.notification_jobs nj set status = 'retry', locked_at = null, attempts = greatest(nj.attempts - 1, 0),
             next_attempt_at = (_quiet->>'until')::timestamptz, last_error = _r.why where nj.id = _r.id;
    else
      update public.notification_jobs nj set status = 'skipped', locked_at = null, last_error = _r.why where nj.id = _r.id;
    end if;
    id := _r.id; verdict := case when _r.v = 'skip_quiet' then 'skip' else _r.v end; reason := _r.why;
    return next;
  end loop;
end $$;

-- AI voice-call limits: the existing per-user rule (hw_voice_policy_allows, used by the routine
-- planner for every call series) now also obeys the admin's global day/week/month voice limits.
-- Same signature and behaviour otherwise, so nothing that calls it changes.
create or replace function public.hw_voice_policy_allows(_user uuid, _at timestamptz)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  p public.hw_preferences;
  _tz text := coalesce(public.hw_user_timezone(_user), 'Asia/Dhaka');
  _cap int := 20;
  _count int;
  _l jsonb := public.ce_policy()->'limits'->'voice';
  _local date;
begin
  select * into p from public.hw_preferences where user_id = _user;
  if found then
    if not p.voice_calls_enabled then return false; end if;
    _tz := coalesce(p.timezone, _tz);
    _cap := least(greatest(coalesce(p.daily_voice_call_limit, 20), 1), 50);
  end if;
  if coalesce((_l->>'day')::int, 0) > 0 then _cap := least(_cap, (_l->>'day')::int); end if;
  _local := (_at at time zone _tz)::date;
  select count(*) into _count
    from public.hw_voice_calls c
   where c.user_id = _user and c.call_kind = 'task' and c.ring_started_at is not null
     and (c.ring_started_at at time zone _tz)::date = _local;
  if _count >= _cap then return false; end if;
  if coalesce((_l->>'week')::int, 0) > 0 and (select count(*) from public.hw_voice_calls c
       where c.user_id = _user and c.call_kind = 'task' and c.ring_started_at is not null
         and (c.ring_started_at at time zone _tz)::date >= date_trunc('week', _local)::date
         and (c.ring_started_at at time zone _tz)::date <= _local) >= (_l->>'week')::int then return false; end if;
  if coalesce((_l->>'month')::int, 0) > 0 and (select count(*) from public.hw_voice_calls c
       where c.user_id = _user and c.call_kind = 'task' and c.ring_started_at is not null
         and (c.ring_started_at at time zone _tz)::date >= date_trunc('month', _local)::date
         and (c.ring_started_at at time zone _tz)::date <= _local) >= (_l->>'month')::int then return false; end if;
  return true;
end $$;

-- ================================================================ traces, agents, state (service side)
-- Edge Functions write measured traces here. Bad rows are dropped, never stored partially.
create or replace function public.ce_record_traces(_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if jsonb_typeof(_rows) <> 'array' then return 0; end if;
  insert into public.ce_traces (source, target, operation, status, duration_ms, network_ms, processing_ms, queue_ms, error, details, trace_id)
  select r.source, r.target, left(r.operation, 60),
         case when r.status in ('ok', 'slow', 'failed') then r.status else 'failed' end,
         case when r.duration_ms between 0 and 86400000 then round(r.duration_ms::numeric, 1) end,
         case when r.network_ms between 0 and 86400000 then round(r.network_ms::numeric, 1) end,
         case when r.processing_ms between 0 and 86400000 then round(r.processing_ms::numeric, 1) end,
         case when r.queue_ms between 0 and 864000000 then round(r.queue_ms::numeric, 1) end,
         nullif(public.ce_scrub(r.error, 300), ''),
         case when jsonb_typeof(r.details) = 'object' and octet_length(r.details::text) <= 4000 then r.details else '{}'::jsonb end,
         r.trace_id
    from (select * from jsonb_to_recordset(_rows) as x(source text, target text, operation text, status text, duration_ms float8,
           network_ms float8, processing_ms float8, queue_ms float8, error text, details jsonb, trace_id uuid) limit 1000) r
   where r.source ~ '^[a-z_]{2,40}$' and r.target ~ '^[a-z_]{2,40}$' and coalesce(r.operation, '') <> '';
  get diagnostics _n = row_count;
  return _n;
end $$;

-- The admin page reports its own round trip to the database (the only browser-side measurement).
create or replace function public.ce_client_trace(_operation text, _ms numeric, _ok boolean, _error text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ops_require_admin();
  if _ms is null or _ms < 0 or _ms > 120000 then return; end if;
  if (select count(*) from public.ce_traces where source = 'admin_panel' and created_at > now() - interval '1 minute') >= 30 then return; end if;
  insert into public.ce_traces (source, target, operation, status, duration_ms, error)
  values ('admin_panel', 'central_engine', left(coalesce(nullif(_operation, ''), 'snapshot'), 60),
          case when not _ok then 'failed' when _ms > 3000 then 'slow' else 'ok' end, round(_ms, 1), nullif(public.ce_scrub(_error, 300), ''));
end $$;

create or replace function public.ce_agent_seen(_id text, _ok boolean, _error text default null, _details jsonb default null, _model text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.ce_agents set
    last_heartbeat_at = now(),
    last_ok_at = case when _ok then now() else last_ok_at end,
    last_error_at = case when _ok then last_error_at else now() end,
    last_error = case when _ok then last_error else public.ce_scrub(_error, 300) end,
    details = case when _details is null then details else details || _details end,
    model = coalesce(_model, model),
    updated_at = now()
  where id = _id;
end $$;

create or replace function public.ce_state_set(_key text, _value jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.ce_engine_state (key, value, updated_at) values (_key, coalesce(_value, '{}'::jsonb), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
$$;

create or replace function public.ce_bridge_log(_source text, _destination text, _kind text, _topic text, _payload jsonb,
  _status text default 'delivered', _latency_ms numeric default null, _error text default null,
  _correlation uuid default null, _actor uuid default null, _call uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _p jsonb := coalesce(_payload, '{}'::jsonb);
begin
  if octet_length(_p::text) > 16000 then _p := jsonb_build_object('truncated', true, 'bytes', octet_length(_p::text)); end if;
  insert into public.ce_bridge_messages (source, destination, kind, topic, payload, status, latency_ms, error, correlation_id, actor_id, call_id)
  values (_source, _destination, _kind, left(_topic, 120), _p, coalesce(_status, 'delivered'),
          case when _latency_ms >= 0 then round(_latency_ms, 1) end, nullif(public.ce_scrub(_error, 400), ''), _correlation, _actor, _call)
  returning id into _id;
  update public.ce_agents set last_heartbeat_at = now(),
         last_ok_at = case when coalesce(_status, 'delivered') <> 'failed' then now() else last_ok_at end,
         last_error_at = case when _status = 'failed' then now() else last_error_at end,
         last_error = case when _status = 'failed' then public.ce_scrub(_error, 300) else last_error end
   where id = 'ai_bridge';
  return _id;
end $$;

-- ================================================================ central engine tick (recovery + detection)
-- Called every minute by the central-engine Edge Function. Returns what it did and how long the
-- database work took (db_ms), so the caller can split network time from processing time.
create or replace function public.ce_engine_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _t0 timestamptz := clock_timestamp();
  _stale int := 0; _dead int := 0; _dups int := 0; _calls int := 0; _expired int := 0; _cron jsonb := '[]'::jsonb;
  _job record; _last timestamptz; _ok boolean; _max interval; _purged int := 0;
begin
  -- 1) jobs a worker took but never finished (crash/timeout): put them back so they are retried.
  -- A job that already used all its attempts is failed (and becomes a dead letter below) instead of looping.
  with s as (
    update public.notification_jobs
       set status = case when attempts >= coalesce(max_attempts, 4) then 'failed'::public.job_status else 'retry'::public.job_status end,
           locked_at = null, next_attempt_at = case when attempts >= coalesce(max_attempts, 4) then null else now() end,
           last_error = left('recovered by the central engine: the worker stopped mid-send. ' || coalesce(last_error, ''), 500)
     where status = 'processing' and locked_at < now() - interval '5 minutes'
     returning id)
  select count(*) into _stale from s;

  -- 2) permanently failed jobs go to the dead letter list (kept 3 days back).
  with d as (
    insert into public.ce_dead_letters (job_id, user_id, channel, kind, attempts, last_error, failed_at)
    select j.id, j.user_id, j.channel::text, j.kind, j.attempts, public.ce_scrub(j.last_error, 300), j.updated_at
      from public.notification_jobs j
     where j.status = 'failed' and j.updated_at > now() - interval '3 days'
    on conflict (job_id) do nothing
    returning job_id)
  select count(*) into _dead from d;

  -- 3) duplicate deliveries (the same planned message sent twice in the last hour).
  select count(*) into _dups from (
    select 1 from public.notification_jobs
     where status = 'sent' and sent_at > now() - interval '1 hour' and user_id is not null
     group by user_id, channel, kind, template_key, date_trunc('minute', scheduled_at), coalesce(payload->>'dedupe', '') having count(*) > 1) x;
  if _dups > 0 then
    perform public.ops_raise('ce:duplicates', 'notifications', 'warning', format('%s message(s) were delivered twice in the last hour', _dups), jsonb_build_object('count', _dups));
  else perform public.ops_clear('ce:duplicates'); end if;

  -- 4) AI calls stuck "ringing" for over 10 minutes (the phone never answered or reported).
  select count(*) into _calls from public.hw_voice_calls where status = 'ringing' and ring_started_at < now() - interval '10 minutes';

  -- 5) every timer must keep running (pg_cron run history).
  if to_regclass('cron.job_run_details') is not null then
    for _job in execute $q$
      select j.jobname::text as jobname, max(d.start_time) filter (where d.status = 'succeeded') as last_ok,
             (array_agg(d.status order by d.start_time desc))[1] as last_status
        from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '2 hours'
       where j.active group by j.jobname $q$
    loop
      _max := case
        when _job.jobname ilike '%dispatch%' then interval '3 minutes'
        when _job.jobname ilike '%planner%' then interval '15 minutes'
        when _job.jobname ilike '%scheduler%' then interval '30 minutes'
        when _job.jobname in ('ops-health', 'ops-alerts', 'messenger-flush', 'ce-watchdog') then interval '5 minutes'
        else null end;
      continue when _max is null;
      _ok := _job.last_ok is not null and _job.last_ok > now() - _max;
      _cron := _cron || jsonb_build_object('job', _job.jobname, 'ok', _ok, 'last_ok', _job.last_ok, 'last_status', _job.last_status);
      if _ok then perform public.ops_clear('ce:cron:' || _job.jobname);
      else perform public.ops_raise('ce:cron:' || _job.jobname, 'scheduler', 'critical',
             format('Timer "%s" has not completed a run within %s', _job.jobname, _max),
             jsonb_build_object('last_ok', _job.last_ok, 'last_status', _job.last_status));
      end if;
    end loop;
  end if;

  -- 6) proposals nobody decided on expire after 24 hours.
  update public.ce_actions set status = 'expired' where status = 'proposed' and expires_at < now();
  get diagnostics _expired = row_count;

  -- 7) retention: traces 7 days, bridge log 30 days, decisions 90 days.
  delete from public.ce_traces where id in (select id from public.ce_traces where created_at < now() - interval '7 days' limit 20000);
  get diagnostics _purged = row_count;
  delete from public.ce_bridge_messages where created_at < now() - interval '30 days';
  delete from public.ce_decisions where created_at < now() - interval '90 days';

  if _stale > 0 or _dead > 0 then
    insert into public.ce_decisions (source, kind, subject, reasoning, evidence, outcome)
    values ('central_engine', 'recovery',
            format('Recovered %s stuck job(s); %s job(s) moved to dead letters', _stale, _dead),
            'Jobs locked in processing for over 5 minutes are released for retry (the worker stopped). Jobs that failed permanently are listed for an admin to requeue or dismiss.',
            jsonb_build_object('stale_released', _stale, 'dead_letters_added', _dead), 'done');
  end if;

  update public.ce_agents set last_heartbeat_at = now(), last_ok_at = now(), updated_at = now() where id = 'central_engine';
  perform public.ops_clear('ce:central_engine_down');

  return jsonb_build_object('stale_released', _stale, 'dead_letters_added', _dead, 'duplicates', _dups, 'stuck_ringing_calls', _calls,
    'actions_expired', _expired, 'traces_purged', _purged, 'timers', _cron,
    'db_ms', round((extract(epoch from clock_timestamp() - _t0) * 1000)::numeric, 1));
end $$;

-- Pure SQL watchdog (its own pg_cron job): notices when the central engine itself stops,
-- and when the Edge Function calls made by pg_cron start failing.
create or replace function public.ce_watchdog()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _hb timestamptz; _bad int := 0; _all int := 0;
begin
  select last_heartbeat_at into _hb from public.ce_agents where id = 'central_engine';
  if _hb is null or _hb < now() - interval '3 minutes' then
    perform public.ops_raise('ce:central_engine_down', 'central_engine', 'critical',
      'Central Intelligence Engine has not run for over 3 minutes', jsonb_build_object('last_heartbeat', _hb));
    if not exists (select 1 from public.ce_decisions where source = 'watchdog' and created_at > now() - interval '30 minutes') then
      insert into public.ce_decisions (source, kind, subject, evidence, outcome)
      values ('watchdog', 'alert', 'Central engine heartbeat missing', jsonb_build_object('last_heartbeat', _hb), 'critical incident opened');
    end if;
  end if;
  if to_regclass('net._http_response') is not null then
    execute $q$ select count(*) filter (where timed_out or status_code >= 500 or error_msg is not null), count(*)
                  from net._http_response where created > now() - interval '10 minutes' $q$ into _bad, _all;
    if _all >= 10 and _bad * 5 >= _all then
      perform public.ops_raise('ce:edge_calls_failing', 'functions', 'critical',
        format('%s of %s scheduled Edge Function calls failed or timed out in 10 minutes', _bad, _all), jsonb_build_object('failed', _bad, 'total', _all));
    elsif _bad = 0 then perform public.ops_clear('ce:edge_calls_failing'); end if;
  end if;
  return jsonb_build_object('heartbeat', _hb, 'edge_calls', _all, 'edge_calls_failed', _bad);
end $$;

-- ================================================================ read models
create or replace function public.ce_engine_of(_kind text)
returns text language sql immutable as $$
  select case
    when _kind like 'hw\_%' then 'routine_engine'
    when _kind like 'chat\_%' then 'messenger'
    when _kind like 'attendance%' or _kind in ('brain_ask', 'brain_missed') then 'attendance_engine'
    when _kind like 'brain\_%' or _kind in ('prayer_reminder', 'jumuah', 'sehri', 'iftar', 'announcement', 'prayer_call') then 'prayer_engine'
    else 'other' end
$$;

-- Compact, privacy-safe facts for the AIs and the admin (counts, states, short user references only;
-- no names, emails, phone numbers, message text, keys or tokens).
create or replace function public.ce_facts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _tz text := 'Asia/Dhaka'; _day timestamptz := date_trunc('day', now() at time zone _tz) at time zone _tz; _out jsonb;
begin
  if auth.role() is distinct from 'service_role' and not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'generated_at', now(),
    'timezone', _tz,
    'local_time', to_char(now() at time zone _tz, 'YYYY-MM-DD HH24:MI'),
    'agents', (select jsonb_object_agg(id, jsonb_build_object('last_heartbeat', last_heartbeat_at, 'last_ok', last_ok_at, 'last_error_at', last_error_at,
                 'last_error', last_error, 'model', model)) from public.ce_agents),
    'engines', (select coalesce(jsonb_object_agg(component, jsonb_build_object('at', at, 'status', st, 'message', msg)), '{}'::jsonb) from (
        select distinct on (component) component, created_at at, status st, left(message, 160) msg
          from public.system_health_logs where component in ('scheduler', 'dispatcher', 'hw-planner', 'messenger', 'push') or component like 'probe:%'
         order by component, created_at desc) h),
    'brain_enabled', coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'brain'), false),
    'notifications_paused', coalesce((select (value->>'paused')::boolean from public.platform_settings where key = 'notifications_global'), false),
    'today', (select jsonb_build_object(
        'sent', count(*) filter (where status = 'sent'),
        'failed', count(*) filter (where status = 'failed'),
        'skipped', count(*) filter (where status = 'skipped'),
        'pending', count(*) filter (where status in ('pending', 'retry')),
        'by_channel', (select coalesce(jsonb_object_agg(ch, jsonb_build_object('sent', s, 'failed', f)), '{}'::jsonb) from (
            select channel::text ch, count(*) filter (where status = 'sent') s, count(*) filter (where status = 'failed') f
              from public.notification_jobs where scheduled_at >= _day group by 1) c),
        'by_engine', (select coalesce(jsonb_object_agg(en, jsonb_build_object('sent', s, 'failed', f, 'pending', p)), '{}'::jsonb) from (
            select public.ce_engine_of(kind) en, count(*) filter (where status = 'sent') s, count(*) filter (where status = 'failed') f,
                   count(*) filter (where status in ('pending', 'retry')) p
              from public.notification_jobs where scheduled_at >= _day group by 1) e))
      from public.notification_jobs where scheduled_at >= _day and scheduled_at <= now() + interval '1 day'),
    'gmail_today', (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'failed', count(*) filter (where status = 'failed'),
        'daily_limit', coalesce((select (value->>'daily_limit')::int from public.platform_settings where key = 'email_limits'), 500),
        'last_error', (select public.ce_scrub(error, 160) from public.notification_logs where channel = 'email' and status = 'failed' and created_at >= _day order by created_at desc limit 1))
      from public.notification_logs where channel = 'email' and created_at >= _day),
    'pending_reminders', jsonb_build_object(
        'overdue_now', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now() - interval '2 minutes'),
        'next_hour', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at between now() and now() + interval '1 hour'),
        'top_users', (select coalesce(jsonb_agg(jsonb_build_object('user_ref', left(user_id::text, 8), 'pending', n, 'oldest', oldest) order by n desc), '[]'::jsonb) from (
            select user_id, count(*) n, min(scheduled_at) oldest from public.notification_jobs
             where status in ('pending', 'retry') and scheduled_at <= now() and user_id is not null group by 1 order by 2 desc limit 5) u)),
    'last_24h_failures', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select jsonb_build_object('provider', coalesce(provider, 'queue'), 'channel', channel::text, 'error', public.ce_scrub(error, 140), 'count', count(*), 'last', max(created_at)) x
          from public.notification_logs where status = 'failed' and created_at > now() - interval '24 hours'
         group by provider, channel, public.ce_scrub(error, 140) order by count(*) desc limit 8) f),
    'incidents_open', (select coalesce(jsonb_agg(jsonb_build_object('rule', rule_key, 'service', service, 'severity', severity, 'title', title,
        'since', opened_at, 'status', status) order by severity desc, opened_at), '[]'::jsonb) from public.ops_incidents where status <> 'resolved'),
    'incidents_24h', (select jsonb_build_object('opened', count(*), 'auto_resolved', count(*) filter (where auto_resolved)) from public.ops_incidents where opened_at > now() - interval '24 hours'),
    'slow_links', (select coalesce(jsonb_agg(jsonb_build_object('link', source || '>' || target, 'p95_ms', p95, 'calls', n, 'failed', f) order by p95 desc), '[]'::jsonb) from (
        select source, target, round((percentile_cont(0.95) within group (order by duration_ms))::numeric) p95, count(*) n, count(*) filter (where status = 'failed') f
          from public.ce_traces where created_at > now() - interval '1 hour' and duration_ms is not null group by 1, 2
        having percentile_cont(0.95) within group (order by duration_ms) > 1500 or count(*) filter (where status = 'failed') > 0
         order by 3 desc limit 6) s),
    'dead_letters', (select count(*) from public.ce_dead_letters where status = 'dead'),
    'proposals_open', (select count(*) from public.ce_actions where status = 'proposed'),
    'voice_calls_24h', (select jsonb_build_object('total', count(*), 'answered', count(*) filter (where answered_at is not null),
        'missed', count(*) filter (where status in ('missed', 'expired')), 'failed', count(*) filter (where status = 'failed'))
      from public.hw_voice_calls where created_at > now() - interval '24 hours'),
    'routine', jsonb_build_object('active_items', (select count(*) from public.hw_activities where status = 'active'),
        'occurrences_today', (select count(*) from public.hw_occurrences where planned_start >= _day and planned_start < _day + interval '1 day')),
    'devices', (select jsonb_build_object('linked', count(*), 'seen_24h', count(*) filter (where last_seen_at > now() - interval '24 hours'))
      from public.hw_call_devices where revoked_at is null),
    'policy', public.ce_policy()
  ) into _out;
  return _out;
end $$;

-- Live Neural Network snapshot: one call returns agents, nodes, every measured link, infrastructure
-- figures and the recent event stream. Unmeasured values are null (shown as NOT AVAILABLE).
create or replace function public.ce_network_snapshot(_minutes int default 15)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _t0 timestamptz := clock_timestamp();
  _since timestamptz; _edges jsonb; _derived jsonb := '{}'::jsonb; _nodes jsonb; _infra jsonb; _events jsonb; _agents jsonb;
  _hb jsonb; _metrics record; _x jsonb;
begin
  perform public.ops_require_admin();
  _minutes := case when _minutes in (5, 15, 60, 360, 1440) then _minutes else 15 end;
  _since := now() - make_interval(mins => _minutes);

  -- measured links from traces
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into _edges from (
    select source || '>' || target k, jsonb_build_object(
      'source', source, 'target', target, 'kind', 'trace',
      'calls', count(*), 'ok', count(*) filter (where status = 'ok'), 'slow', count(*) filter (where status = 'slow'),
      'failed', count(*) filter (where status = 'failed'),
      'avg_ms', round(avg(duration_ms)), 'min_ms', round(min(duration_ms)), 'max_ms', round(max(duration_ms)),
      'p95_ms', round((percentile_cont(0.95) within group (order by duration_ms))::numeric),
      'avg_network_ms', round(avg(network_ms)), 'avg_processing_ms', round(avg(processing_ms)), 'avg_queue_ms', round(avg(queue_ms)),
      'last_at', max(created_at),
      'last_ms', (array_agg(duration_ms order by created_at desc))[1],
      'last_status', (array_agg(status order by created_at desc))[1],
      'last_fail_at', max(created_at) filter (where status = 'failed'),
      'last_error', (array_agg(error order by created_at desc) filter (where status = 'failed'))[1],
      'per_min', round(count(*)::numeric / _minutes, 2),
      'operations', (select jsonb_agg(distinct operation) from public.ce_traces t2 where t2.source = t.source and t2.target = t.target and t2.created_at >= _since)) v
    from public.ce_traces t where created_at >= _since group by source, target) e;

  -- links measured from existing tables
  -- push receipts: FCM/Web Push -> phone, measured by the receipt the app sends back
  select jsonb_build_object('source', 'push_service', 'target', 'android_app', 'kind', 'receipt',
      'calls', count(*), 'ok', count(*), 'slow', count(*) filter (where extract(epoch from (device_received_at - sent_at)) > 10), 'failed',
      (select count(*) from public.notification_logs where provider = 'fcm' and status = 'failed' and created_at >= _since),
      'avg_ms', round(avg(extract(epoch from (device_received_at - sent_at)) * 1000)),
      'min_ms', round(min(extract(epoch from (device_received_at - sent_at)) * 1000)),
      'max_ms', round(max(extract(epoch from (device_received_at - sent_at)) * 1000)),
      'p95_ms', round((percentile_cont(0.95) within group (order by extract(epoch from (device_received_at - sent_at)) * 1000))::numeric),
      'last_at', max(device_received_at), 'per_min', round(count(*)::numeric / _minutes, 2), 'operations', jsonb_build_array('push_receipt'))
    into _x
    from public.notification_jobs where channel = 'push' and device_received_at >= _since and sent_at is not null and device_received_at >= sent_at;
  if (_x->>'calls')::int > 0 or (_x->>'failed')::int > 0 then _derived := _derived || jsonb_build_object('push_service>android_app', _x); end if;

  -- each engine -> queue: jobs planned and how long they waited in the queue before sending
  for _metrics in
    select public.ce_engine_of(kind) en, count(*) n, count(*) filter (where status = 'failed') f, count(*) filter (where status = 'sent') s,
           round(avg(extract(epoch from (sent_at - scheduled_at)) * 1000) filter (where status = 'sent' and sent_at >= scheduled_at)) q,
           round((percentile_cont(0.95) within group (order by extract(epoch from (sent_at - scheduled_at)) * 1000) filter (where status = 'sent' and sent_at >= scheduled_at))::numeric) q95,
           max(created_at) last_at
      from public.notification_jobs where created_at >= _since group by 1
  loop
    continue when _metrics.en = 'other';
    _derived := _derived || jsonb_build_object(_metrics.en || '>notification_queue', jsonb_build_object(
      'source', _metrics.en, 'target', 'notification_queue', 'kind', 'queue', 'calls', _metrics.n, 'ok', _metrics.s, 'slow', 0, 'failed', _metrics.f,
      'avg_ms', null, 'avg_queue_ms', _metrics.q, 'p95_queue_ms', _metrics.q95, 'last_at', _metrics.last_at,
      'per_min', round(_metrics.n::numeric / _minutes, 2), 'operations', jsonb_build_array('plan_jobs')));
  end loop;

  -- routine engine run time (pg_cron run history of hw-planner = SQL hw_tick)
  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select jsonb_build_object('source', 'routine_engine', 'target', 'database', 'kind', 'cron', 'calls', count(*),
        'ok', count(*) filter (where d.status = 'succeeded'), 'slow', 0, 'failed', count(*) filter (where d.status = 'failed'),
        'avg_ms', round(avg(extract(epoch from (d.end_time - d.start_time)) * 1000)), 'min_ms', round(min(extract(epoch from (d.end_time - d.start_time)) * 1000)),
        'max_ms', round(max(extract(epoch from (d.end_time - d.start_time)) * 1000)),
        'p95_ms', round((percentile_cont(0.95) within group (order by extract(epoch from (d.end_time - d.start_time)) * 1000))::numeric),
        'last_at', max(d.start_time), 'last_status', (array_agg(case when d.status = 'succeeded' then 'ok' else 'failed' end order by d.start_time desc))[1],
        'last_error', (array_agg(left(d.return_message, 200) order by d.start_time desc) filter (where d.status = 'failed'))[1],
        'per_min', round(count(*)::numeric / $2, 2), 'operations', jsonb_build_array('hw_tick'))
        from cron.job j join cron.job_run_details d on d.jobid = j.jobid
       where j.jobname = 'hw-planner' and d.start_time >= $1 and d.end_time is not null $q$
      into _x using _since, _minutes;
    if (_x->>'calls')::int > 0 then _derived := _derived || jsonb_build_object('routine_engine>database', _x); end if;
  end if;

  -- messenger traffic
  select jsonb_build_object('source', 'messenger', 'target', 'database', 'kind', 'traffic', 'calls', count(*), 'ok', count(*), 'slow', 0, 'failed', 0,
      'avg_ms', null, 'last_at', max(created_at), 'per_min', round(count(*)::numeric / _minutes, 2), 'operations', jsonb_build_array('messages'))
    into _x from public.chat_messages where created_at >= _since;
  if (_x->>'calls')::int > 0 then _derived := _derived || jsonb_build_object('messenger>database', _x); end if;

  -- trace links win when both exist
  _edges := _derived || _edges;

  -- heartbeats
  select coalesce(jsonb_object_agg(component, jsonb_build_object('at', at, 'status', st, 'message', msg)), '{}'::jsonb) into _hb from (
    select distinct on (component) component, created_at at, status st, left(message, 160) msg
      from public.system_health_logs
     where created_at > now() - interval '1 day' and (component in ('scheduler', 'dispatcher', 'hw-planner', 'messenger', 'push') or component like 'probe:%')
     order by component, created_at desc) h;

  select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'model', model, 'last_heartbeat', last_heartbeat_at, 'last_ok', last_ok_at,
      'last_error_at', last_error_at, 'last_error', last_error,
      'status', case
        when id = 'central_engine' then case when last_heartbeat_at > now() - interval '3 minutes' then 'online' when last_heartbeat_at is null then 'unknown' else 'offline' end
        when last_ok_at is null and last_error_at is null then 'unknown'
        when last_error_at > coalesce(last_ok_at, '-infinity') and last_error_at > now() - interval '15 minutes' then 'failed'
        when last_ok_at > now() - interval '15 minutes' then 'online'
        else 'idle' end) order by id) into _agents from public.ce_agents;

  -- node states (one rule per node, measured inputs only)
  _nodes := jsonb_build_object(
    'admin_panel', jsonb_build_object('status', 'online', 'note', 'this browser'),
    'central_engine', jsonb_build_object('status', (select x->>'status' from jsonb_array_elements(_agents) x where x->>'id' = 'central_engine')),
    'ai_bridge', jsonb_build_object('status', (select x->>'status' from jsonb_array_elements(_agents) x where x->>'id' = 'ai_bridge'),
        'messages_window', (select count(*) from public.ce_bridge_messages where created_at >= _since)),
    'gemini_live', jsonb_build_object('status', (select x->>'status' from jsonb_array_elements(_agents) x where x->>'id' = 'gemini_live'),
        'calls_active', (select count(*) from public.hw_voice_calls where status = 'answered' and answered_at > now() - interval '30 minutes')),
    'database', jsonb_build_object('status', case when _hb->'probe:database'->>'status' = 'ok' then 'online' when _hb ? 'probe:database' then 'failed' else 'unknown' end),
    'auth', jsonb_build_object('status', case when _hb->'probe:auth'->>'status' = 'ok' then 'online' when _hb ? 'probe:auth' then 'failed' else 'unknown' end),
    'scheduler', jsonb_build_object('status', case when (_hb->'scheduler'->>'at')::timestamptz > now() - interval '25 minutes' then
        case when _hb->'scheduler'->>'status' = 'error' then 'failed' else 'online' end when _hb ? 'scheduler' then 'offline' else 'unknown' end,
        'last', _hb->'scheduler'),
    'prayer_engine', jsonb_build_object('status', case when (_hb->'scheduler'->>'at')::timestamptz > now() - interval '25 minutes' then 'online' when _hb ? 'scheduler' then 'offline' else 'unknown' end,
        'brain_enabled', coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'brain'), false)),
    'attendance_engine', jsonb_build_object('status', case when (_hb->'scheduler'->>'at')::timestamptz > now() - interval '25 minutes' then 'online' when _hb ? 'scheduler' then 'offline' else 'unknown' end,
        'answers_today', (select count(*) from public.attendance_responses where responded_at >= date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka')),
    'routine_engine', jsonb_build_object('status', case when (_hb->'hw-planner'->>'at')::timestamptz > now() - interval '15 minutes' then 'online' when _hb ? 'hw-planner' then 'offline' else 'unknown' end,
        'active_items', (select count(*) from public.hw_activities where status = 'active'), 'last', _hb->'hw-planner'),
    'notification_queue', jsonb_build_object('status', case
          when (_hb->'dispatcher'->>'at')::timestamptz is null and not exists (select 1 from public.notification_jobs where status = 'sent' and sent_at > now() - interval '1 day') then 'unknown'
          when (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now() - interval '5 minutes') > 20 then 'slow'
          else 'online' end,
        'due_now', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now()),
        'overdue_5m', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now() - interval '5 minutes'),
        'retrying', (select count(*) from public.notification_jobs where status = 'retry'),
        'processing', (select count(*) from public.notification_jobs where status = 'processing')),
    'gemini_api', jsonb_build_object('status', null, 'configured', _hb->'probe:providers'->'details'->'gemini'),
    'push_service', jsonb_build_object('status', null, 'fcm_configured', _hb->'probe:providers'->'details'->'fcm'),
    'gmail', jsonb_build_object('status', null, 'configured', _hb->'probe:providers'->'details'->'gmail'),
    'voice_call', jsonb_build_object('status', null, 'calls_window', (select count(*) from public.hw_voice_calls where created_at >= _since)),
    'messenger', jsonb_build_object('status', case when exists (select 1 from public.chat_messages where created_at >= _since) then 'online' else null end),
    'android_app', jsonb_build_object('status', case when exists (select 1 from public.hw_call_devices where revoked_at is null and last_seen_at > now() - interval '24 hours') then 'online' else 'unknown' end,
        'linked', (select count(*) from public.hw_call_devices where revoked_at is null),
        'seen_24h', (select count(*) from public.hw_call_devices where revoked_at is null and last_seen_at > now() - interval '24 hours')));

  -- infrastructure: Postgres figures are measured here; CPU/memory only when the central engine
  -- could read the project metrics endpoint (otherwise null -> NOT AVAILABLE).
  _infra := jsonb_build_object(
    'db_connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'db_active_queries', (select count(*) from pg_stat_activity where datname = current_database() and state = 'active'),
    'db_max_connections', current_setting('max_connections')::int,
    'db_size_bytes', pg_database_size(current_database()),
    'db_cache_hit_pct', (select round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) from pg_stat_database where datname = current_database()),
    'db_deadlocks', (select deadlocks from pg_stat_database where datname = current_database()),
    'queue_backlog', (select count(*) from public.notification_jobs where status in ('pending', 'retry') and scheduled_at <= now()),
    'throughput_per_min', round((select count(*) from public.notification_jobs where status in ('sent', 'failed', 'skipped') and updated_at >= _since)::numeric / _minutes, 2),
    'error_rate_pct', (select round(100.0 * count(*) filter (where status = 'failed') / nullif(count(*), 0), 2) from public.ce_traces where created_at >= _since),
    'api_avg_ms', (select round(avg((details->>'latency_ms')::numeric)) from public.system_health_logs where component like 'probe:%' and created_at >= _since and details ? 'latency_ms'),
    'edge_avg_ms', (select round(avg(duration_ms)) from public.ce_traces where created_at >= _since and source in ('central_engine', 'scheduler', 'notification_queue', 'voice_call', 'gemini_live')),
    'availability_pct', (select round(100.0 * count(*) filter (where status = 'ok') / nullif(count(*), 0), 2) from public.system_health_logs
                          where component in ('probe:website', 'probe:auth', 'probe:database', 'probe:storage', 'probe:functions') and created_at >= _since),
    'host', (select value || jsonb_build_object('captured_at', updated_at) from public.ce_engine_state where key = 'infra_metrics' and updated_at > now() - interval '10 minutes'));

  -- event stream
  select coalesce(jsonb_agg(e order by e->>'at' desc), '[]'::jsonb) into _events from (
    (select jsonb_build_object('at', created_at, 'type', 'trace', 'source', source, 'target', target, 'status', status, 'ms', duration_ms,
            'title', operation, 'error', error) e
       from public.ce_traces where created_at >= _since
      order by created_at desc limit 60)
    union all
    (select jsonb_build_object('at', created_at, 'type', 'bridge', 'source', source, 'target', destination, 'status', status, 'ms', latency_ms,
            'title', coalesce(topic, kind), 'error', error)
       from public.ce_bridge_messages where created_at >= _since order by created_at desc limit 40)
    union all
    (select jsonb_build_object('at', last_seen_at, 'type', 'incident', 'source', service, 'target', null, 'status', case when status = 'resolved' then 'ok' else severity end,
            'ms', null, 'title', title, 'error', null)
       from public.ops_incidents where last_seen_at >= _since or resolved_at >= _since order by last_seen_at desc limit 30)
    union all
    (select jsonb_build_object('at', created_at, 'type', 'decision', 'source', source, 'target', null, 'status', kind, 'ms', null, 'title', subject, 'error', null)
       from public.ce_decisions where created_at >= _since order by created_at desc limit 30)
  ) ev;

  return jsonb_build_object(
    'generated_at', now(), 'window_minutes', _minutes, 'agents', _agents, 'nodes', _nodes, 'edges', _edges, 'infra', _infra,
    'heartbeats', _hb, 'events', _events,
    'incidents_open', (select count(*) from public.ops_incidents where status <> 'resolved'),
    'db_ms', round((extract(epoch from clock_timestamp() - _t0) * 1000)::numeric, 1));
end $$;

-- Details of one link: its recent requests, related incidents and retry counts.
create or replace function public.ce_edge_detail(_source text, _target text, _minutes int default 60)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _since timestamptz;
begin
  perform public.ops_require_admin();
  _minutes := least(greatest(coalesce(_minutes, 60), 5), 10080);
  _since := now() - make_interval(mins => _minutes);
  return jsonb_build_object(
    'traces', (select coalesce(jsonb_agg(t order by t.created_at desc), '[]'::jsonb) from (
        select created_at, operation, status, duration_ms, network_ms, processing_ms, queue_ms, error, details
          from public.ce_traces where source = _source and target = _target and created_at >= _since
         order by (status = 'failed') desc, created_at desc limit 60) t),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('error', error, 'count', n, 'last', last) order by n desc), '[]'::jsonb) from (
        select error, count(*) n, max(created_at) last from public.ce_traces
         where source = _source and target = _target and created_at >= _since and status = 'failed' group by error limit 10) e),
    'incidents', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'severity', severity, 'status', status, 'opened', opened_at, 'resolved', resolved_at) order by opened_at desc), '[]'::jsonb)
        from (select * from public.ops_incidents
               where (service in (_source, _target, replace(_target, '_service', ''), replace(_target, '_', ''))
                      or rule_key ilike '%' || _target || '%' or rule_key ilike '%' || _source || '%')
                 and (status <> 'resolved' or opened_at >= _since) order by opened_at desc limit 10) i),
    'retries', (select jsonb_build_object('retrying', count(*) filter (where status = 'retry'), 'failed', count(*) filter (where status = 'failed' and updated_at >= _since))
        from public.notification_jobs
       where _target in ('push_service', 'gmail', 'voice_call', 'messenger', 'notification_queue')
         and channel::text = case _target when 'push_service' then 'push' when 'gmail' then 'email' else 'in_app' end));
end $$;

-- ================================================================ dead letters & actions (admin)
create or replace function public.ce_dead_letter_handle(_ids uuid[], _action text)
returns int language plpgsql security definer set search_path = public as $$
declare _me uuid := public.ops_require_admin(); _n int;
begin
  if _action not in ('requeue', 'dismiss') then raise exception 'action must be requeue or dismiss'; end if;
  if _action = 'requeue' then
    update public.notification_jobs j set status = 'retry', attempts = 0, next_attempt_at = now(), locked_at = null,
           last_error = left('requeued by an admin. ' || coalesce(j.last_error, ''), 500)
      from public.ce_dead_letters d
     where d.job_id = j.id and d.job_id = any(_ids) and d.status = 'dead' and j.status = 'failed';
  end if;
  update public.ce_dead_letters set status = case when _action = 'requeue' then 'requeued' else 'dismissed' end, handled_by = _me, handled_at = now()
   where job_id = any(_ids) and status = 'dead';
  get diagnostics _n = row_count;
  insert into public.admin_audit_logs (actor_id, action, target_table, details)
  values (_me, 'dead_letters.' || _action, 'ce_dead_letters', jsonb_build_object('count', _n));
  return _n;
end $$;

create or replace function public.ce_action_propose(_by text, _action text, _params jsonb, _reason text, _user uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    perform public.ops_require_admin(); _by := 'admin'; _user := auth.uid();
  end if;
  -- the same open proposal is not repeated
  select id into _id from public.ce_actions where status = 'proposed' and action = _action and params = coalesce(_params, '{}'::jsonb) limit 1;
  if _id is not null then return _id; end if;
  insert into public.ce_actions (proposed_by, proposer_user, action, params, reason)
  values (_by, _user, _action, coalesce(_params, '{}'::jsonb), public.ce_scrub(_reason, 1000)) returning id into _id;
  return _id;
end $$;

-- An admin approves (it runs now, inside the database, audited) or rejects a proposal.
create or replace function public.ce_action_decide(_id uuid, _approve boolean, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := public.ops_require_admin(); _a public.ce_actions; _res jsonb; _n int; _url text; _secret text;
begin
  select * into _a from public.ce_actions where id = _id for update;
  if _a.id is null then raise exception 'proposal not found'; end if;
  if _a.status <> 'proposed' then raise exception 'proposal already %', _a.status; end if;
  if not _approve then
    update public.ce_actions set status = 'rejected', decided_by = _me, decided_at = now(), result = jsonb_build_object('note', public.ce_scrub(_note, 400)) where id = _id;
    insert into public.admin_audit_logs (actor_id, action, target_table, target_id, details) values (_me, 'ce_action.reject', 'ce_actions', _id::text, jsonb_build_object('action', _a.action));
    return jsonb_build_object('status', 'rejected');
  end if;
  begin
    case _a.action
      when 'requeue_dead_letters' then
        update public.notification_jobs j set status = 'retry', attempts = 0, next_attempt_at = now(), locked_at = null
          from public.ce_dead_letters d where d.job_id = j.id and d.status = 'dead' and j.status = 'failed'
           and (coalesce(_a.params->>'channel', '') = '' or d.channel = _a.params->>'channel');
        get diagnostics _n = row_count;
        update public.ce_dead_letters set status = 'requeued', handled_by = _me, handled_at = now()
         where status = 'dead' and (coalesce(_a.params->>'channel', '') = '' or channel = _a.params->>'channel');
        _res := jsonb_build_object('requeued', _n);
      when 'release_stale_jobs' then
        update public.notification_jobs set status = 'retry', locked_at = null, next_attempt_at = now()
         where status = 'processing' and locked_at < now() - interval '2 minutes';
        get diagnostics _n = row_count; _res := jsonb_build_object('released', _n);
      when 'resolve_incident' then
        update public.ops_incidents set status = 'resolved', resolved_at = now(), resolved_by = _me,
               resolution_note = coalesce(public.ce_scrub(_note, 400), 'Resolved from an approved Central Engine proposal')
         where status <> 'resolved' and rule_key = _a.params->>'rule';
        get diagnostics _n = row_count; _res := jsonb_build_object('resolved', _n);
      when 'pause_notifications' then
        update public.platform_settings set value = value || '{"paused": true}'::jsonb where key = 'notifications_global';
        _res := jsonb_build_object('paused', true);
      when 'resume_notifications' then
        update public.platform_settings set value = value || '{"paused": false}'::jsonb where key = 'notifications_global';
        _res := jsonb_build_object('paused', false);
      when 'run_health_check' then
        if to_regclass('vault.decrypted_secrets') is not null and exists (select 1 from pg_namespace where nspname = 'net') then
          execute $q$ select (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_project_url'),
                             (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_cron_secret') $q$ into _url, _secret;
          if _url is not null and _secret is not null then
            execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 30000)'
              using _url || '/functions/v1/ops-health', jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', _secret), '{}'::jsonb;
            _res := jsonb_build_object('health_check', 'started');
          else _res := jsonb_build_object('health_check', 'not configured'); end if;
        else _res := jsonb_build_object('health_check', 'not available in this database'); end if;
    end case;
    update public.ce_actions set status = 'executed', decided_by = _me, decided_at = now(), result = _res where id = _id;
  exception when others then
    update public.ce_actions set status = 'failed', decided_by = _me, decided_at = now(), result = jsonb_build_object('error', public.ce_scrub(sqlerrm, 300)) where id = _id;
    _res := jsonb_build_object('error', sqlerrm);
  end;
  insert into public.admin_audit_logs (actor_id, action, target_table, target_id, details)
  values (_me, 'ce_action.approve', 'ce_actions', _id::text, jsonb_build_object('action', _a.action, 'params', _a.params, 'result', _res));
  insert into public.ce_decisions (source, kind, subject, evidence, outcome, actor_id)
  values ('admin', 'action', 'Approved: ' || _a.action, jsonb_build_object('proposal', _id, 'proposed_by', _a.proposed_by, 'reason', _a.reason), left(_res::text, 400), _me);
  return _res || jsonb_build_object('status', (select status from public.ce_actions where id = _id));
end $$;

-- ================================================================ production verification (real evidence)
-- Each check reads real rows and answers success / failed / not_tested with its evidence.
create or replace function public.ce_self_test()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb := '[]'::jsonb; _n int; _m int; _v numeric; _ts timestamptz;
begin
  perform public.ops_require_admin();

  select last_heartbeat_at into _ts from public.ce_agents where id = 'central_engine';
  _out := _out || jsonb_build_object('key', 'central_engine', 'label', 'Central Intelligence Engine is running',
    'status', case when _ts > now() - interval '3 minutes' then 'success' when _ts is null then 'not_tested' else 'failed' end, 'evidence', jsonb_build_object('last_heartbeat', _ts));

  select count(*) filter (where status <> 'failed'), count(*) filter (where status = 'failed') into _n, _m
    from public.ce_traces where target in ('gemini_live', 'gemini_api') and created_at > now() - interval '30 minutes';
  _out := _out || jsonb_build_object('key', 'gemini_connection', 'label', 'Gemini API reachable (server key)',
    'status', case when _n > 0 then 'success' when _m > 0 then 'failed' else 'not_tested' end, 'evidence', jsonb_build_object('ok_30m', _n, 'failed_30m', _m));

  select count(*) filter (where source = 'gemini_live' and destination = 'central_engine'), count(*) filter (where source = 'central_engine' and destination = 'gemini_live' and status <> 'failed')
    into _n, _m from public.ce_bridge_messages where created_at > now() - interval '7 days';
  _out := _out || jsonb_build_object('key', 'dual_ai_exchange', 'label', 'Both AIs exchanged information through the bridge',
    'status', case when _n > 0 and _m > 0 then 'success' else 'not_tested' end, 'evidence', jsonb_build_object('gemini_to_engine_7d', _n, 'engine_to_gemini_7d', _m));

  select count(*) into _n from public.ce_bridge_messages where topic = 'admin_voice_session' and created_at > now() - interval '7 days';
  _out := _out || jsonb_build_object('key', 'admin_voice', 'label', 'Admin recognised on a Gemini voice call (role checked on the server)',
    'status', case when _n > 0 then 'success' else 'not_tested' end, 'evidence', jsonb_build_object('admin_sessions_7d', _n));

  select max(created_at) into _ts from public.system_health_logs where component = 'scheduler' and status <> 'error';
  _out := _out || jsonb_build_object('key', 'prayer_scheduler', 'label', 'Prayer scheduler is running',
    'status', case when _ts > now() - interval '25 minutes' then 'success' when _ts is null then 'not_tested' else 'failed' end, 'evidence', jsonb_build_object('last_ok_run', _ts));

  select max(created_at) into _ts from public.system_health_logs where component = 'hw-planner' and status <> 'error';
  _out := _out || jsonb_build_object('key', 'routine_scheduler', 'label', '24-hour routine engine is running',
    'status', case when _ts > now() - interval '15 minutes' then 'success' when _ts is null then 'not_tested' else 'failed' end, 'evidence', jsonb_build_object('last_ok_run', _ts));

  select count(*), (percentile_cont(0.95) within group (order by extract(epoch from (sent_at - scheduled_at))))::numeric into _n, _v
    from public.notification_jobs where status = 'sent' and sent_at > now() - interval '24 hours' and sent_at >= scheduled_at;
  _out := _out || jsonb_build_object('key', 'on_time', 'label', 'Reminders sent on time (95% within 60 s)',
    'status', case when _n = 0 then 'not_tested' when _v <= 60 then 'success' else 'failed' end, 'evidence', jsonb_build_object('sent_24h', _n, 'p95_delay_s', round(_v, 1)));

  select count(*) filter (where status = 'sent'), count(*) filter (where status = 'failed') into _n, _m
    from public.notification_logs where channel = 'email' and created_at > now() - interval '24 hours';
  _out := _out || jsonb_build_object('key', 'gmail', 'label', 'Gmail delivers',
    'status', case when _n > 0 then 'success' when _m > 0 then 'failed' else 'not_tested' end, 'evidence', jsonb_build_object('sent_24h', _n, 'failed_24h', _m));

  select count(*) filter (where provider in ('fcm', 'webpush', 'push') and status = 'sent'), count(*) filter (where provider in ('fcm', 'webpush', 'push') and status = 'failed') into _n, _m
    from public.notification_logs where created_at > now() - interval '24 hours';
  _out := _out || jsonb_build_object('key', 'push', 'label', 'Push notifications deliver',
    'status', case when _n > 0 then 'success' when _m > 0 then 'failed' else 'not_tested' end, 'evidence', jsonb_build_object('sent_24h', _n, 'failed_24h', _m,
      'device_receipts_24h', (select count(*) from public.notification_jobs where device_received_at > now() - interval '24 hours')));

  select count(*) filter (where answered_at is not null), count(*) filter (where status = 'failed') into _n, _m
    from public.hw_voice_calls where created_at > now() - interval '7 days';
  _out := _out || jsonb_build_object('key', 'voice_call', 'label', 'AI voice calls are answered',
    'status', case when _n > 0 then 'success' when _m > 0 then 'failed' else 'not_tested' end, 'evidence', jsonb_build_object('answered_7d', _n, 'failed_7d', _m));

  select count(*) into _n from (select 1 from public.notification_jobs where status = 'sent' and sent_at > now() - interval '24 hours' and user_id is not null
     group by user_id, channel, kind, template_key, date_trunc('minute', scheduled_at), coalesce(payload->>'dedupe', '') having count(*) > 1) d;
  _out := _out || jsonb_build_object('key', 'no_duplicates', 'label', 'No duplicate notifications (24 h)',
    'status', case when _n = 0 then 'success' else 'failed' end, 'evidence', jsonb_build_object('duplicate_groups', _n));

  select count(*) into _n from public.ce_traces where created_at > now() - interval '5 minutes';
  _out := _out || jsonb_build_object('key', 'live_monitor', 'label', 'Live network receives real measurements',
    'status', case when _n > 0 then 'success' else 'failed' end, 'evidence', jsonb_build_object('traces_5m', _n));

  select count(*) into _n from public.ce_traces where status = 'failed' and created_at > now() - interval '7 days';
  select count(*) into _m from public.ops_incidents where opened_at > now() - interval '7 days';
  _out := _out || jsonb_build_object('key', 'failure_detection', 'label', 'Connection failures are detected and raised as incidents',
    'status', case when _n = 0 then 'not_tested' when _m > 0 then 'success' else 'failed' end, 'evidence', jsonb_build_object('failed_traces_7d', _n, 'incidents_7d', _m));

  select count(*) into _n from public.notification_logs l where l.status = 'sent' and l.attempt > 1 and l.created_at > now() - interval '7 days';
  _out := _out || jsonb_build_object('key', 'retry_recovery', 'label', 'Failed sends recover through retries',
    'status', case when _n > 0 then 'success' else 'not_tested' end, 'evidence', jsonb_build_object('sent_after_retry_7d', _n,
      'stale_released_7d', (select coalesce(sum((evidence->>'stale_released')::int), 0) from public.ce_decisions where kind = 'recovery' and created_at > now() - interval '7 days')));

  select count(*) into _n from public.hw_call_devices where revoked_at is null and last_seen_at > now() - interval '24 hours';
  _out := _out || jsonb_build_object('key', 'android', 'label', 'Android app checked in (24 h)',
    'status', case when _n > 0 then 'success' else 'not_tested' end, 'evidence', jsonb_build_object('devices_24h', _n));

  select count(*) into _n from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname like 'ce\_%' and c.relkind = 'r' and not c.relrowsecurity;
  select count(*) into _m from information_schema.role_table_grants where table_schema = 'public' and table_name like 'ce\_%' and grantee = 'anon';
  _out := _out || jsonb_build_object('key', 'security', 'label', 'Central Engine tables: RLS on, no anonymous access',
    'status', case when _n = 0 and _m = 0 then 'success' else 'failed' end, 'evidence', jsonb_build_object('tables_without_rls', _n, 'anon_grants', _m));

  return jsonb_build_object('generated_at', now(), 'checks', _out);
end $$;

-- ================================================================ grants
do $$
declare _f text;
  _service text[] := array['ce_record_traces(jsonb)', 'ce_agent_seen(text, boolean, text, jsonb, text)', 'ce_state_set(text, jsonb)',
    'ce_bridge_log(text, text, text, text, jsonb, text, numeric, text, uuid, uuid, uuid)', 'ce_engine_tick()', 'ce_watchdog()',
    'ce_policy_gate(uuid[])', 'ce_retry_delay_seconds(int)', 'ce_quiet_state(timestamptz)'];
  _admin text[] := array['ce_policy_save(jsonb)', 'ce_client_trace(text, numeric, boolean, text)', 'ce_network_snapshot(int)',
    'ce_edge_detail(text, text, int)', 'ce_dead_letter_handle(uuid[], text)', 'ce_action_decide(uuid, boolean, text)', 'ce_self_test()'];
  _both text[] := array['ce_policy()', 'ce_facts()', 'ce_action_propose(text, text, jsonb, text, uuid)'];
begin
  foreach _f in array _service || _admin || _both loop
    execute format('revoke all on function public.%s from public', _f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%s from anon', _f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function public.%s from authenticated', _f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function public.%s to service_role', _f); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    foreach _f in array _admin || _both loop execute format('grant execute on function public.%s to authenticated', _f); end loop;
  end if;
end $$;

-- Realtime for the admin pages (only admins can read these rows through RLS).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.ce_bridge_messages; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ce_actions; exception when duplicate_object then null; end;
  end if;
exception when others then raise notice 'realtime not enabled for ce tables: %', sqlerrm;
end $$;

-- ================================================================ timers (inside the existing pg_cron, same Vault secrets)
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin perform cron.unschedule('ce-watchdog'); exception when others then null; end;
    perform cron.schedule('ce-watchdog', '* * * * *', 'select public.ce_watchdog()');
  end if;
exception when others then raise notice 'ce-watchdog cron not scheduled: %', sqlerrm;
end $$;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') and exists (select 1 from pg_namespace where nspname = 'net') then
    begin perform cron.unschedule('central-engine'); exception when others then null; end;
    perform cron.schedule('central-engine', '* * * * *', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_project_url') || '/functions/v1/central-engine',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'namaz_cron_secret')),
        body := '{"action":"tick"}'::jsonb, timeout_milliseconds := 30000);
    $job$);
  end if;
exception when others then raise notice 'central-engine cron not scheduled: %', sqlerrm;
end $$;
