-- =====================================================================
-- HAFIZUL WAQT — phase 1 live fixes (found on the live project, 11 Dec 2026)
--
-- 1) One canonical record per message. System notifications live only in the Notification
--    Center (in_app_notifications); personal and support messages live only in Chats.
--    * The bell -> official chat mirror is switched off for good (trigger removed).
--    * AI call notices ("AI কল শেষ হয়েছে") are notifications now, not chat messages.
--    * One-tap answers from a notification are no longer copied into the chat as the user's
--      reply (the answer is already stored in attendance / routine).
--    * The copies already made are hidden from the chat (not deleted; reversible), so the
--      user sees each message once. The notification itself is kept.
-- 2) Central engine tick timed out (statement timeout, 9–19 s): it scanned the whole pg_cron
--    run history (55,837 rows, never cleaned). It now reads only the newest records, and a
--    daily timer keeps 2 days of history.
-- 3) Old product name in live templates ("আল আহসান নামাজ পোর্টাল" / "Al Ahsan Namaz Portal").
-- Idempotent; existing data is kept.
-- =====================================================================

-- ---------- 1. canonical delivery ----------
update public.platform_settings
   set value = value || jsonb_build_object('engine_delivery', 'off', 'official_messenger_delivery', false, 'canonical_delivery', true),
       updated_at = now()
 where key = 'messenger';

drop trigger if exists trg_chat_mirror_inbox on public.in_app_notifications;

-- Kept for old callers; never copies a notification into a chat.
create or replace function public.chat_mirror_inbox()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;

-- A notification answer stays where it belongs (attendance / routine); no chat copy.
create or replace function public.chat_system_record_answer(_user uuid, _text text, _key text, _meta jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  return null;
end $$;

-- AI call notices go to the Notification Center (one row per call event, unique key).
create or replace function public.hw_voice_notice(_c public.hw_voice_calls, _event text, _text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  begin
    insert into public.in_app_notifications (user_id, kind, title, body, link, mirror_key, meta)
    values (_c.user_id, 'hw_call', 'HAFIZUL WAQT', left(coalesce(_text, ''), 4000), '/call/ai/' || _c.id::text,
            'aicall:' || _c.id::text || ':' || _event,
            jsonb_build_object('source_kind', 'hw_call', 'call_id', _c.id, 'event', _event, 'module', 'waqt'))
    on conflict (user_id, mirror_key) where mirror_key is not null do nothing
    returning id into _id;
    return _id;
  exception when others then
    raise warning 'AI call notice not saved: %', sqlerrm;   -- the call itself never fails because of a notice
    return null;
  end;
end $$;

-- Hide the copies already made (each one still exists once, as a notification).
insert into public.chat_hidden_messages (user_id, message_id)
select c.system_user_id, m.id
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id
 where c.kind = 'system' and c.system_user_id is not null
   and (m.notify_key like 'outbox:inbox:%' or m.notify_key like 'aicall:%' or m.notify_key like 'answer:%')
on conflict do nothing;

-- Mark those copies read so they no longer count as unread chat messages.
update public.chat_members cm
   set last_read_at = greatest(coalesce(cm.last_read_at, '-infinity'), x.last_copy)
  from (select c.id cid, c.system_user_id uid, max(m.created_at) last_copy
          from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
         where c.kind = 'system' and (m.notify_key like 'outbox:inbox:%' or m.notify_key like 'aicall:%' or m.notify_key like 'answer:%')
         group by 1, 2) x
 where cm.conversation_id = x.cid and cm.user_id = x.uid
   and not exists (select 1 from public.chat_messages m2
                    where m2.conversation_id = x.cid and m2.created_at > coalesce(cm.last_read_at, '-infinity')
                      and m2.created_at <= x.last_copy
                      and coalesce(m2.notify_key, '') not like 'outbox:inbox:%' and coalesce(m2.notify_key, '') not like 'aicall:%'
                      and coalesce(m2.notify_key, '') not like 'answer:%' and m2.sender_id is distinct from x.uid);

-- The chat list preview shows the newest real message of the official chat.
update public.chat_conversations c
   set last_message_preview = coalesce(r.preview, ''), last_message_at = coalesce(r.at, c.created_at), last_sender_id = r.sender
  from (select c2.id, x.preview, x.at, x.sender
          from public.chat_conversations c2
          left join lateral (
            select left(regexp_replace(m.body, '\s+', ' ', 'g'), 140) preview, m.created_at at, m.sender_id sender
              from public.chat_messages m
             where m.conversation_id = c2.id
               and coalesce(m.notify_key, '') not like 'outbox:inbox:%' and coalesce(m.notify_key, '') not like 'aicall:%'
               and coalesce(m.notify_key, '') not like 'answer:%'
             order by m.created_at desc limit 1) x on true
         where c2.kind = 'system') r
 where c.id = r.id;

-- ---------- 2. central engine tick: newest cron records only + history retention ----------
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
        from cron.job j
        left join cron.job_run_details d
          on d.jobid = j.jobid
         -- Only the newest run records (primary-key range = index scan). The history table has no
         -- start_time index and grows by ~15,000 rows a day; scanning it all made every tick time out.
         and d.runid > (select coalesce(max(runid), 0) - 6000 from cron.job_run_details)
         and d.start_time > now() - interval '2 hours'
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

create or replace function public.ce_cron_history_cleanup()
returns integer language plpgsql security definer set search_path = public as $$
declare _n int := 0;
begin
  if to_regclass('cron.job_run_details') is null then return 0; end if;
  execute $q$ delete from cron.job_run_details where end_time < now() - interval '2 days' $q$;
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke all on function public.ce_cron_history_cleanup() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.ce_cron_history_cleanup() from anon, authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.ce_cron_history_cleanup() to service_role; end if;
end $$;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform public.ce_cron_history_cleanup();
    begin perform cron.unschedule('cron-history-cleanup'); exception when others then null; end;
    perform cron.schedule('cron-history-cleanup', '17 * * * *', 'select public.ce_cron_history_cleanup()');
  end if;
exception when others then raise notice 'cron history cleanup not scheduled: %', sqlerrm;
end $$;

-- ---------- 3. product name in live templates ----------
create or replace function pg_temp.hw_rename(_t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(_t, ''),
    'আল[- ]?আহসান নামাজ পোর্টালে', 'HAFIZUL WAQT-এ', 'g'),
    'আল[- ]?আহসান নামাজ পোর্টাল', 'HAFIZUL WAQT', 'g'),
    'Al[- ]?Ahsan Namaz Portal', 'HAFIZUL WAQT', 'gi'),
    'Al[- ]?Ahsan Namaz', 'HAFIZUL WAQT', 'gi')
$$;
update public.notification_templates
   set title = pg_temp.hw_rename(title), body = pg_temp.hw_rename(body), updated_at = now()
 where (title || body) ~* '(আল[- ]?আহসান নামাজ|Al[- ]?Ahsan Namaz)';
update public.email_templates
   set subject = pg_temp.hw_rename(subject), html_body = pg_temp.hw_rename(html_body), text_body = pg_temp.hw_rename(text_body), updated_at = now()
 where (coalesce(subject, '') || coalesce(html_body, '') || coalesce(text_body, '')) ~* '(আল[- ]?আহসান নামাজ|Al[- ]?Ahsan Namaz)';
