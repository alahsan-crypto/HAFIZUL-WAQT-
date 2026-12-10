-- =====================================================================
-- HAFIZUL WAQT: support assistant on a voice call (function calling) + notification fix.
--
-- 1. "নোটিফিকেশন চালু করুন" failed with
--      new row violates row-level security policy (USING expression) for table "push_subscriptions"
--    when the browser's push endpoint was still saved for another account (two accounts used on
--    one phone/browser): the upsert turned into an UPDATE of the other user's row, which RLS
--    rightly refuses. push_subscription_save() hands the endpoint to the signed-in user (a
--    browser endpoint only ever delivers to whoever is signed in on it now).
-- 2. Assistant calls (call_kind = 'assistant') on the existing call table and state machine:
--      * the headset button starts a call at once (hw_voice_assistant_start, already answered);
--      * "১ মিনিট পরে আবার কল করো" plans a real call (scheduled row + one 'hw_call' dispatcher job,
--        rung by the same dispatcher / Android alarm / Realtime screen as every other call).
-- 3. hw_assistant_tool(): every action the assistant takes (prayer attendance, reminders,
--    routine, reports, call back, request to the admin) runs here, on the server, for the call's
--    own user only. Deleting needs two steps with a pause between them (the user must say yes).
--    Every action is logged in hw_assistant_actions (the user can read their own log).
-- Service role only (the voice-call Edge Function, after it checked the user's session/device).
-- Idempotent; existing data is kept.
-- =====================================================================

-- ---------- 1. push subscription: the signed-in user takes over this browser's endpoint ----------
create or replace function public.push_subscription_save(_endpoint text, _p256dh text, _auth text,
  _user_agent text default null, _device_label text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _id uuid;
begin
  if _me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if coalesce(_endpoint, '') !~ '^https://' or char_length(_endpoint) > 1000 then
    raise exception 'invalid push endpoint' using errcode = '22023';
  end if;
  if coalesce(btrim(_p256dh), '') = '' or coalesce(btrim(_auth), '') = '' or char_length(_p256dh) > 300 or char_length(_auth) > 300 then
    raise exception 'invalid push keys' using errcode = '22023';
  end if;
  -- The same browser was subscribed for another account before: it now belongs to this user.
  delete from public.push_subscriptions where endpoint = _endpoint and user_id <> _me;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, device_label, is_active, failure_count)
  values (_me, _endpoint, _p256dh, _auth, left(_user_agent, 300), left(_device_label, 120), true, 0)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent,
        device_label = excluded.device_label, is_active = true, failure_count = 0, updated_at = now()
  returning id into _id;
  return _id;
end $$;

-- ---------- 2. assistant calls on the call table ----------
alter table public.hw_voice_calls
  add column if not exists purpose text,
  add column if not exists assistant_state jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hw_voice_calls_purpose_check') then
    alter table public.hw_voice_calls add constraint hw_voice_calls_purpose_check check (purpose is null or char_length(purpose) <= 300);
  end if;
end $$;
alter table public.hw_voice_calls drop constraint if exists hw_voice_calls_kind_check;
alter table public.hw_voice_calls add constraint hw_voice_calls_kind_check check (
  (call_kind = 'task')
  or (call_kind = 'prayer' and prayer in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah') and prayer_date is not null
      and activity_id is null and occurrence_id is null and minutes_before between 1 and 60)
  or (call_kind = 'assistant' and activity_id is null and occurrence_id is null and prayer is null));
create index if not exists idx_hw_voice_assistant on public.hw_voice_calls (user_id, created_at desc) where call_kind = 'assistant';

-- What the assistant did: one row per action (audit + the user's own history).
create table if not exists public.hw_assistant_actions (
  id uuid primary key default gen_random_uuid(),
  call_id uuid references public.hw_voice_calls(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (char_length(tool) <= 60),
  args jsonb not null default '{}'::jsonb,
  ok boolean not null default false,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_hw_assistant_actions_user on public.hw_assistant_actions (user_id, created_at desc);
alter table public.hw_assistant_actions enable row level security;
drop policy if exists hw_assistant_actions_own on public.hw_assistant_actions;
create policy hw_assistant_actions_own on public.hw_assistant_actions for select to authenticated using (user_id = auth.uid());
do $$ begin
  revoke all on public.hw_assistant_actions from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on public.hw_assistant_actions from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.hw_assistant_actions from authenticated;
    grant select on public.hw_assistant_actions to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.hw_assistant_actions to service_role;
  end if;
end $$;

create or replace function public.hw_voice_json(_c public.hw_voice_calls)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', _c.id, 'status', _c.status, 'title', _c.title, 'planned_start', _c.planned_start,
    'scheduled_at', _c.scheduled_at, 'timezone', _c.timezone, 'language', _c.language,
    'ring_started_at', _c.ring_started_at, 'ring_expires_at', _c.ring_started_at + interval '60 seconds',
    'answered_at', _c.answered_at, 'ended_at', _c.ended_at,
    'call_kind', _c.call_kind, 'prayer', _c.prayer, 'minutes_before', _c.minutes_before, 'purpose', _c.purpose,
    'caller_name', 'HAFIZUL WAQT', 'caller_id', '09000000000')
$$;

-- The user's time zone: routine settings, then profile, then Bangladesh.
create or replace function public.hw_user_timezone(_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select h.timezone from public.hw_preferences h where h.user_id = _user and exists (select 1 from pg_timezone_names z where z.name = h.timezone)),
    (select p.timezone from public.profiles p where p.id = _user and exists (select 1 from pg_timezone_names z where z.name = p.timezone)),
    'Asia/Dhaka')
$$;

-- What the assistant knows at the start of a call (the Edge Function builds the AI setup from it).
create or replace function public.hw_assistant_task(_c public.hw_voice_calls)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'kind', 'assistant', 'title', _c.title, 'language', _c.language, 'timezone', _c.timezone,
    'origin', case when _c.ring_started_at is not null then 'callback' else 'direct' end,
    'purpose', _c.purpose, 'planned_start', _c.planned_start,
    'now_local', to_char(now() at time zone _c.timezone, 'YYYY-MM-DD HH24:MI (Day)'),
    'user_name', (select full_name from public.profiles where id = _c.user_id),
    'member_id', (select member_id from public.profiles where id = _c.user_id))
$$;

create or replace function public.hw_assistant_task_for(_call uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.hw_assistant_task(c) from public.hw_voice_calls c where c.id = _call and c.call_kind = 'assistant'
$$;

-- Headset button: a call that starts right away (no ringing, the user called).
create or replace function public.hw_voice_assistant_start(_user uuid, _device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _lang text; _tz text;
begin
  if _user is null then return jsonb_build_object('ok', false, 'reason', 'sign in first'); end if;
  if (select count(*) from public.hw_voice_calls where user_id = _user and call_kind = 'assistant' and created_at > now() - interval '1 day') >= 60 then
    return jsonb_build_object('ok', false, 'reason', 'too many calls today');
  end if;
  -- An older open help call of this user (page closed without hanging up) ends now.
  update public.hw_voice_calls set status = 'completed', ended_at = now(), end_reason = 'replaced by a new call'
   where user_id = _user and call_kind = 'assistant' and status = 'answered';
  select case when preferred_language = 'en' then 'en' else 'bn' end into _lang from public.profiles where id = _user;
  _tz := public.hw_user_timezone(_user);
  insert into public.hw_voice_calls (user_id, call_kind, title, planned_start, scheduled_at, timezone, language,
                                     status, answered_at, answered_device, ring_source)
  values (_user, 'assistant', case when _lang = 'en' then 'HAFIZUL WAQT help' else 'HAFIZUL WAQT সহায়তা' end,
          now(), now(), _tz, coalesce(_lang, 'bn'), 'answered', now(), left(coalesce(_device, 'web'), 120), 'user')
  returning * into _c;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c), 'task', public.hw_assistant_task(_c));
end $$;

-- ring / answer: assistant calls get their own checks; prayer and task calls keep theirs.
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'hw_voice_ring_base' and pronamespace = 'public'::regnamespace) then
    alter function public.hw_voice_ring(uuid, text) rename to hw_voice_ring_base;
  end if;
  if not exists (select 1 from pg_proc where proname = 'hw_voice_answer_base' and pronamespace = 'public'::regnamespace) then
    alter function public.hw_voice_answer(uuid, uuid, text) rename to hw_voice_answer_base;
  end if;
end $$;

create or replace function public.hw_voice_ring(_call uuid, _source text default 'server')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _now timestamptz := now(); _why text;
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found then return jsonb_build_object('ring', false, 'reason', 'not found'); end if;
  if _c.call_kind <> 'assistant' then return public.hw_voice_ring_base(_call, _source); end if;
  if _c.status = 'ringing' then
    if _c.ring_started_at > _now - interval '60 seconds' then
      return jsonb_build_object('ring', true, 'already', true, 'call', public.hw_voice_json(_c));
    end if;
    return jsonb_build_object('ring', false, 'reason', 'ring timed out', 'call', public.hw_voice_json(_c));
  end if;
  if _c.status <> 'scheduled' then return jsonb_build_object('ring', false, 'reason', _c.status, 'call', public.hw_voice_json(_c)); end if;
  _why := case
    when exists (select 1 from public.notification_preferences p where p.user_id = _c.user_id and p.admin_paused) then 'user paused by administrator'
    when _now < _c.scheduled_at - interval '2 minutes' then 'too early'
    when _now > _c.scheduled_at + interval '3 minutes' then 'too late'
  end;
  if _why = 'too early' then return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c)); end if;
  if _why is not null then
    update public.hw_voice_calls set status = case when _why = 'too late' then 'expired' else 'cancelled' end,
           end_reason = _why, ended_at = _now where id = _c.id returning * into _c;
    return jsonb_build_object('ring', false, 'reason', _why, 'call', public.hw_voice_json(_c));
  end if;
  update public.hw_voice_calls set status = 'ringing', ring_started_at = _now, ring_source = left(coalesce(_source, 'server'), 60),
         ring_attempts = ring_attempts + 1 where id = _c.id returning * into _c;
  perform public.hw_voice_notice(_c, 'ring', case when _c.language = 'en'
    then '📞 HAFIZUL WAQT is calling you back, as you asked.' || coalesce(' (' || _c.purpose || ')', '')
    else '📞 HAFIZUL WAQT আপনাকে কল করছে — আপনি আবার কল করতে বলেছিলেন।' || coalesce(' (' || _c.purpose || ')', '') end);
  return jsonb_build_object('ring', true, 'call', public.hw_voice_json(_c));
end $$;

create or replace function public.hw_voice_answer(_call uuid, _user uuid, _device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _c public.hw_voice_calls; _now timestamptz := now(); _dev text := left(coalesce(_device, 'web'), 120);
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'reason', 'not found'); end if;
  if _c.call_kind <> 'assistant' then return public.hw_voice_answer_base(_call, _user, _device); end if;
  if _c.status = 'answered' and _c.answered_device = _dev and _c.answered_at > _now - interval '2 minutes' then
    null;
  elsif _c.status <> 'ringing' then
    return jsonb_build_object('ok', false, 'reason', case when _c.status = 'answered' then 'answered on another device' else _c.status end, 'call', public.hw_voice_json(_c));
  elsif _c.ring_started_at < _now - interval '75 seconds' then
    update public.hw_voice_calls set status = 'missed', ended_at = _now, end_reason = 'answered too late' where id = _c.id returning * into _c;
    return jsonb_build_object('ok', false, 'reason', 'missed', 'call', public.hw_voice_json(_c));
  else
    update public.hw_voice_calls set status = 'answered', answered_at = _now, answered_device = _dev where id = _c.id returning * into _c;
  end if;
  return jsonb_build_object('ok', true, 'call', public.hw_voice_json(_c), 'task', public.hw_assistant_task(_c));
end $$;

-- ---------- 3. the assistant's actions ----------
-- Local "HH:MI" in a time zone, Bengali digits for Bengali calls.
create or replace function public.hw_assistant_clock(_ts timestamptz, _tz text, _lang text)
returns text language sql stable set search_path = public as $$
  select case when _lang = 'en' then to_char(_ts at time zone _tz, 'FMHH12:MI AM, DD Mon')
    else translate(to_char(_ts at time zone _tz, 'FMHH12:MI'), '0123456789', '০১২৩৪৫৬৭৮৯') || ' (' || to_char(_ts at time zone _tz, 'AM') || '), '
         || translate(to_char(_ts at time zone _tz, 'DD-MM'), '0123456789', '০১২৩৪৫৬৭৮৯') end
$$;

-- A date the user said: 'today' | 'yesterday' | 'tomorrow' | 'YYYY-MM-DD' (null = today).
create or replace function public.hw_assistant_date(_v text, _today date)
returns date language plpgsql immutable as $$
begin
  if _v is null or btrim(_v) = '' or lower(_v) in ('today', 'আজ', 'আজকে') then return _today; end if;
  if lower(_v) in ('yesterday', 'গতকাল') then return _today - 1; end if;
  if lower(_v) in ('tomorrow', 'আগামীকাল') then return _today + 1; end if;
  if _v ~ '^\d{4}-\d{2}-\d{2}$' then return _v::date; end if;
  return null;
exception when others then return null;
end $$;

create or replace function public.hw_assistant_activity_json(_a public.hw_activities)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', _a.id, 'title', _a.title, 'date', _a.start_date, 'time', to_char(_a.start_time, 'HH24:MI'),
    'duration_minutes', _a.duration_minutes, 'repeat', _a.repeat_type, 'repeat_days', _a.repeat_days,
    'status', _a.status, 'voice_call', _a.voice_call, 'category', _a.category)
$$;

create or replace function public.hw_assistant_tool(_call uuid, _user uuid, _name text, _args jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _c public.hw_voice_calls; _a public.hw_activities; _args0 jsonb := case when jsonb_typeof(_args) = 'object' then _args else '{}'::jsonb end;
  _tz text; _lang text; _today date; _res jsonb; _ok boolean := true; _d date; _days int; _mins int; _ts timestamptz;
  _prayer text; _status text; _prev text; _title text; _time time; _id uuid; _cid uuid; _new public.hw_voice_calls; _txt text;
  _names jsonb := '{"fajr":"ফজর","dhuhr":"যোহর","asr":"আসর","maghrib":"মাগরিব","isha":"এশা"}';
  _cats text[] := array['wake', 'study', 'work', 'exercise', 'reading', 'meal', 'prayer', 'rest', 'sleep', 'review', 'personal', 'other'];
begin
  select * into _c from public.hw_voice_calls where id = _call for update;
  if not found or _c.user_id is distinct from _user then return jsonb_build_object('ok', false, 'error', 'call not found'); end if;
  if _c.call_kind <> 'assistant' or _c.status <> 'answered' then return jsonb_build_object('ok', false, 'error', 'this call is not active'); end if;
  if (select count(*) from public.hw_assistant_actions where call_id = _c.id) >= 80 then
    return jsonb_build_object('ok', false, 'error', 'too many actions in one call');
  end if;
  _tz := _c.timezone; _lang := _c.language; _today := (now() at time zone _tz)::date;

  begin
    case _name
    -- ---- today at a glance ----
    when 'get_overview' then
      _res := jsonb_build_object('ok', true,
        'now', public.hw_assistant_clock(now(), _tz, _lang), 'today', _today,
        'prayers_today', coalesce((select jsonb_object_agg(t.prayer::text, t.status) from public.prayer_tracking t
                                    where t.user_id = _user and t.prayer_date = _today), '{}'::jsonb),
        'routine_today', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'time', public.hw_assistant_clock(o.planned_start, _tz, _lang),
                                     'status', o.status, 'answer', o.start_response) order by o.planned_start)
                                    from public.hw_occurrences o join public.hw_activities a on a.id = o.activity_id
                                   where o.user_id = _user and (o.planned_start at time zone _tz)::date = _today), '[]'::jsonb),
        'active_reminders', (select count(*) from public.hw_activities where user_id = _user and status = 'active'),
        'callbacks_waiting', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', public.hw_assistant_clock(scheduled_at, _tz, _lang), 'reason', purpose))
                                       from public.hw_voice_calls where user_id = _user and call_kind = 'assistant' and status = 'scheduled'), '[]'::jsonb));

    -- ---- prayer attendance ----
    when 'mark_prayer' then
      _prayer := lower(coalesce(_args0->>'prayer', ''));
      if _prayer = 'jumuah' then _prayer := 'dhuhr'; end if;
      _status := lower(coalesce(_args0->>'status', ''));
      if _status in ('prayed', 'done', 'yes') then _status := 'on_time'; end if;
      _d := public.hw_assistant_date(_args0->>'date', _today);
      if _prayer not in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha') then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'prayer must be fajr, dhuhr, asr, maghrib or isha');
      elsif _status not in ('on_time', 'late', 'qada', 'missed', 'jamaat') then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'status must be on_time, jamaat, late, qada or missed');
      elsif _d is null or _d > _today or _d < _today - 30 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'date must be today or within the last 30 days');
      else
        select status into _prev from public.prayer_tracking where user_id = _user and prayer_date = _d and prayer = _prayer::public.prayer_name;
        insert into public.prayer_tracking (user_id, prayer_date, prayer, status, note)
        values (_user, _d, _prayer::public.prayer_name, _status, 'HAFIZUL WAQT call')
        on conflict (user_id, prayer_date, prayer) do update set status = excluded.status, updated_at = now();
        _res := jsonb_build_object('ok', true, 'done', true, 'prayer', _prayer, 'prayer_bn', _names->>_prayer, 'date', _d,
                                   'status', _status, 'previous', _prev, 'changed', _prev is not null);
      end if;

    when 'attendance_report' then
      _days := least(greatest(coalesce((_args0->>'days')::int, 7), 1), 90);
      _res := jsonb_build_object('ok', true, 'days', _days, 'from', _today - (_days - 1), 'to', _today,
        'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.prayer_tracking
                     where user_id = _user and prayer_date between _today - (_days - 1) and _today group by status) s), '{}'::jsonb),
        'by_prayer', coalesce((select jsonb_object_agg(prayer, n) from (select prayer::text, count(*) filter (where status <> 'missed') n from public.prayer_tracking
                     where user_id = _user and prayer_date between _today - (_days - 1) and _today group by prayer) s), '{}'::jsonb),
        'prayed', (select count(*) from public.prayer_tracking where user_id = _user and prayer_date between _today - (_days - 1) and _today and status <> 'missed'),
        'expected', _days * 5,
        'not_recorded', _days * 5 - (select count(*) from public.prayer_tracking where user_id = _user and prayer_date between _today - (_days - 1) and _today),
        'full_days', (select count(*) from (select prayer_date from public.prayer_tracking where user_id = _user and prayer_date between _today - (_days - 1) and _today
                      and status <> 'missed' group by prayer_date having count(*) = 5) f));

    -- ---- reminders / routine ----
    when 'list_reminders' then
      _res := jsonb_build_object('ok', true, 'timezone', _tz, 'reminders',
        coalesce((select jsonb_agg(public.hw_assistant_activity_json(a) order by a.status, a.start_time)
                    from (select * from public.hw_activities where user_id = _user and status <> 'archived' order by status, start_time limit 40) a), '[]'::jsonb));

    when 'create_reminder', 'update_reminder' then
      if _name = 'update_reminder' then
        begin _id := (_args0->>'id')::uuid; exception when others then _id := null; end;
        select * into _a from public.hw_activities where id = _id and user_id = _user and status <> 'archived' for update;
        if _a.id is null then
          _ok := false; _res := jsonb_build_object('ok', false, 'error', 'reminder not found; call list_reminders first');
        end if;
      elsif (select count(*) from public.hw_activities where user_id = _user and created_at > now() - interval '1 hour') >= 30 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'too many new reminders in one hour');
      elsif (select count(*) from public.hw_activities where user_id = _user and status <> 'archived') >= 200 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'too many reminders; remove some first');
      end if;
      if _ok then
        _title := nullif(btrim(left(coalesce(_args0->>'title', ''), 200)), '');
        if _name = 'create_reminder' and _title is null then
          _ok := false; _res := jsonb_build_object('ok', false, 'error', 'title is required');
        end if;
      end if;
      if _ok then
        _ts := null; _d := null; _time := null;
        if (_args0->>'minutes_from_now') ~ '^\d{1,5}$' then
          _mins := (_args0->>'minutes_from_now')::int;
          if _mins < 1 or _mins > 10080 then _ok := false; _res := jsonb_build_object('ok', false, 'error', 'minutes_from_now must be 1–10080'); end if;
          _ts := date_trunc('minute', now() + make_interval(mins => _mins) + interval '30 seconds');
          _d := (_ts at time zone _tz)::date; _time := (_ts at time zone _tz)::time;
        elsif coalesce(_args0->>'time', '') <> '' then
          if (_args0->>'time') !~ '^([01]?\d|2[0-3]):[0-5]\d$' then
            _ok := false; _res := jsonb_build_object('ok', false, 'error', 'time must be HH:MM (24 hour)');
          else
            _time := (_args0->>'time')::time;
            _d := public.hw_assistant_date(_args0->>'date', _today);
            if _d is null then _ok := false; _res := jsonb_build_object('ok', false, 'error', 'date must be today, tomorrow or YYYY-MM-DD');
            elsif _args0->>'date' is null and _name = 'create_reminder' and coalesce(_args0->>'repeat', 'none') = 'none'
                  and _time < (now() at time zone _tz)::time then _d := _today + 1;   -- "at 6" said in the evening: tomorrow
            end if;
          end if;
        elsif _name = 'create_reminder' then
          _ok := false; _res := jsonb_build_object('ok', false, 'error', 'say when: minutes_from_now or time (HH:MM)');
        end if;
      end if;
      if _ok and coalesce(_args0->>'repeat', '') <> '' and _args0->>'repeat' not in ('none', 'daily', 'weekly', 'days') then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'repeat must be none, daily, weekly or days');
      end if;
      if _ok and _name = 'create_reminder' then
        if _d is not null and _d < _today - 0 then _d := _today; end if;
        insert into public.hw_activities (user_id, title, description, category, start_date, start_time, duration_minutes, timezone,
              repeat_type, repeat_days, advance_minutes, channels, ask_on_start, ask_on_end, voice_call)
        values (_user, _title, nullif(left(coalesce(_args0->>'note', ''), 1000), ''),
                case when _args0->>'category' = any(_cats) then _args0->>'category' else 'personal' end,
                _d, _time, least(greatest(coalesce((_args0->>'duration_minutes')::int, 15), 1), 1440), _tz,
                coalesce(nullif(_args0->>'repeat', ''), 'none'),
                coalesce((select array_agg(distinct x::smallint) from jsonb_array_elements_text(case when jsonb_typeof(_args0->'repeat_days') = 'array' then _args0->'repeat_days' else '[]' end) x
                          where x ~ '^[0-6]$'), '{}'),
                -- Short notice: one reminder at the time itself; later: 15 and 5 minutes before too.
                case when _ts is not null and _mins < 20 then '{}'::int[] else '{15,5}'::int[] end,
                coalesce((select default_channels from public.hw_preferences where user_id = _user), '{push,in_app}'),
                true, false, coalesce((_args0->>'voice_call')::boolean, false))
        returning * into _a;
        begin perform public.hw_plan(_user, _a.id, 36); exception when others then raise warning 'plan: %', sqlerrm; end;
        _res := jsonb_build_object('ok', true, 'done', true, 'reminder', public.hw_assistant_activity_json(_a),
                                   'at', public.hw_assistant_clock((_a.start_date + _a.start_time) at time zone _tz, _tz, _lang));
      elsif _ok then
        update public.hw_activities set
          title = coalesce(_title, title),
          start_date = coalesce(_d, start_date), start_time = coalesce(_time, start_time),
          duration_minutes = coalesce(least(greatest((_args0->>'duration_minutes')::int, 1), 1440), duration_minutes),
          voice_call = coalesce((_args0->>'voice_call')::boolean, voice_call),
          repeat_type = coalesce(nullif(_args0->>'repeat', ''), repeat_type),
          repeat_days = case when jsonb_typeof(_args0->'repeat_days') = 'array'
            then coalesce((select array_agg(distinct x::smallint) from jsonb_array_elements_text(_args0->'repeat_days') x where x ~ '^[0-6]$'), '{}') else repeat_days end
         where id = _a.id returning * into _a;
        begin perform public.hw_plan(_user, _a.id, 36); exception when others then raise warning 'plan: %', sqlerrm; end;
        _res := jsonb_build_object('ok', true, 'done', true, 'reminder', public.hw_assistant_activity_json(_a));
      end if;

    when 'set_reminder_status' then
      begin _id := (_args0->>'id')::uuid; exception when others then _id := null; end;
      _status := lower(coalesce(_args0->>'status', ''));
      if _status not in ('active', 'paused') then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'status must be active or paused');
      else
        update public.hw_activities set status = _status where id = _id and user_id = _user and status <> 'archived' returning * into _a;
        if _a.id is null then _ok := false; _res := jsonb_build_object('ok', false, 'error', 'reminder not found; call list_reminders first');
        else
          if _status = 'active' then begin perform public.hw_plan(_user, _a.id, 36); exception when others then null; end; end if;
          _res := jsonb_build_object('ok', true, 'done', true, 'reminder', public.hw_assistant_activity_json(_a));
        end if;
      end if;

    when 'delete_reminder' then
      begin _id := (_args0->>'id')::uuid; exception when others then _id := null; end;
      select * into _a from public.hw_activities where id = _id and user_id = _user;
      if _a.id is null then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'reminder not found; call list_reminders first');
      elsif coalesce((_args0->>'confirmed')::boolean, false)
            and _c.assistant_state->>'pending_delete' = _a.id::text
            and (_c.assistant_state->>'pending_at')::timestamptz between now() - interval '5 minutes' and now() - interval '3 seconds' then
        delete from public.hw_activities where id = _a.id;
        update public.hw_voice_calls set assistant_state = assistant_state - 'pending_delete' - 'pending_at' where id = _c.id;
        _res := jsonb_build_object('ok', true, 'done', true, 'deleted', _a.title);
      else
        -- Step 1: nothing is deleted. The user must clearly agree, then the tool is called again with confirmed = true.
        update public.hw_voice_calls set assistant_state = assistant_state || jsonb_build_object('pending_delete', _a.id, 'pending_at', now()) where id = _c.id;
        _ok := false;
        _res := jsonb_build_object('ok', false, 'needs_confirmation', true, 'title', _a.title,
          'error', format('Not deleted yet. Ask the user: should "%s" really be deleted? Only after a clear yes, call delete_reminder again with confirmed = true.', _a.title));
      end if;

    when 'routine_report' then
      _days := least(greatest(coalesce((_args0->>'days')::int, 7), 1), 30);
      _res := jsonb_build_object('ok', true, 'days', _days,
        'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.hw_occurrences
                     where user_id = _user and (planned_start at time zone _tz)::date between _today - (_days - 1) and _today group by status) s), '{}'::jsonb),
        'total', (select count(*) from public.hw_occurrences where user_id = _user and (planned_start at time zone _tz)::date between _today - (_days - 1) and _today));

    -- ---- call back ----
    when 'schedule_callback' then
      _mins := case when (_args0->>'minutes') ~ '^\d{1,4}$' then (_args0->>'minutes')::int end;
      if _mins is null or _mins < 1 or _mins > 1440 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'minutes must be 1–1440');
      elsif (select count(*) from public.hw_voice_calls where user_id = _user and call_kind = 'assistant' and status = 'scheduled') >= 5 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'five call-backs are already waiting');
      else
        _ts := now() + make_interval(mins => _mins);
        _txt := nullif(btrim(left(coalesce(_args0->>'reason', ''), 200)), '');
        insert into public.hw_voice_calls (user_id, call_kind, title, planned_start, scheduled_at, timezone, language, purpose)
        values (_user, 'assistant', case when _lang = 'en' then 'Call back you asked for' else 'আপনার অনুরোধ করা কল' end,
                _ts, _ts, _tz, _lang, _txt)
        returning * into _new;
        insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key, payload, max_attempts)
        values (_user, 'in_app'::public.notification_channel, 'hw_call', 'hw_call', _ts,
                format('%s:in_app:hw:call:%s', _user, _new.id),
                jsonb_build_object('call_id', _new.id, 'call_kind', 'assistant', 'title', _new.title, 'purpose', _txt,
                                   'planned_start', _ts, 'timezone', _tz, 'language', _lang,
                                   -- planned minutes ahead: the Android app's 15-minute sync may not have it yet
                                   'quick', _mins < 20, 'dedupe', format('hw:call:%s', _new.id)),
                2)
        on conflict (idempotency_key) do nothing;
        _res := jsonb_build_object('ok', true, 'done', true, 'call_id', _new.id, 'in_minutes', _mins,
                                   'at', public.hw_assistant_clock(_ts, _tz, _lang));
      end if;

    when 'cancel_callback' then
      with gone as (
        update public.hw_voice_calls set status = 'cancelled', ended_at = now(), end_reason = 'cancelled by user'
         where user_id = _user and call_kind = 'assistant' and status = 'scheduled'
           and (coalesce(_args0->>'id', '') = '' or id::text = _args0->>'id')
        returning id)
      , jobs as (
        update public.notification_jobs j set status = 'cancelled', last_error = 'call-back cancelled'
          from gone where j.kind = 'hw_call' and j.status in ('pending', 'retry') and j.payload->>'call_id' = gone.id::text
        returning j.id)
      select jsonb_build_object('ok', true, 'done', (select count(*) from gone) > 0, 'cancelled', (select count(*) from gone)) into _res;

    -- ---- to the admin (HAFIZUL WAQT support inbox) ----
    when 'send_admin_request' then
      _txt := nullif(btrim(left(coalesce(_args0->>'message', ''), 1000)), '');
      if _txt is null or char_length(_txt) < 5 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'message is required (what the user needs)');
      elsif (select count(*) from public.hw_assistant_actions where user_id = _user and tool = 'send_admin_request' and ok and created_at > now() - interval '1 hour') >= 5 then
        _ok := false; _res := jsonb_build_object('ok', false, 'error', 'five requests were already sent this hour');
      else
        _cid := public.chat_system_conversation(_user);
        insert into public.chat_messages (conversation_id, sender_id, sender_kind, kind, body, meta)
        values (_cid, _user, 'user', 'text', case when _lang = 'en' then '🙋 Request (from a HAFIZUL WAQT call): ' else '🙋 অনুরোধ (HAFIZUL WAQT কল থেকে): ' end || _txt,
                jsonb_build_object('source', 'assistant', 'call_id', _c.id))
        returning id into _id;
        update public.chat_conversations set last_message_at = now(), last_message_preview = left('🙋 ' || _txt, 140), last_sender_id = _user,
               updated_at = now(), last_user_message_at = now(), support_status = 'open'
         where id = _cid;
        _res := jsonb_build_object('ok', true, 'done', true, 'request_id', _id);
      end if;

    else
      _ok := false; _res := jsonb_build_object('ok', false, 'error', 'unknown action');
    end case;
  exception when others then
    _ok := false; _res := jsonb_build_object('ok', false, 'error', left(sqlerrm, 300));
  end;

  _ok := coalesce((_res->>'ok')::boolean, false);
  insert into public.hw_assistant_actions (call_id, user_id, tool, args, ok, result)
  values (_c.id, _user, left(coalesce(_name, ''), 60), case when length(_args0::text) <= 4000 then _args0 else '{}'::jsonb end, _ok,
          case when length(_res::text) <= 8000 then _res else jsonb_build_object('ok', _ok) end);
  return _res;
end $$;

-- ---------- 4. privileges: server only (the Edge Function checks the session first) ----------
do $$
declare f text;
begin
  foreach f in array array['hw_voice_assistant_start(uuid, text)', 'hw_voice_ring(uuid, text)', 'hw_voice_answer(uuid, uuid, text)',
    'hw_voice_ring_base(uuid, text)', 'hw_voice_answer_base(uuid, uuid, text)',
    'hw_assistant_tool(uuid, uuid, text, jsonb)', 'hw_assistant_task(public.hw_voice_calls)', 'hw_assistant_task_for(uuid)', 'hw_user_timezone(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    begin execute format('revoke all on function public.%s from anon', f); exception when undefined_object then null; end;
    begin execute format('revoke all on function public.%s from authenticated', f); exception when undefined_object then null; end;
    begin execute format('grant execute on function public.%s to service_role', f); exception when undefined_object then null; end;
  end loop;
  revoke all on function public.push_subscription_save(text, text, text, text, text) from public;
  begin revoke all on function public.push_subscription_save(text, text, text, text, text) from anon; exception when undefined_object then null; end;
  begin grant execute on function public.push_subscription_save(text, text, text, text, text) to authenticated; exception when undefined_object then null; end;
  begin grant execute on function public.hw_plan(uuid, uuid, int) to service_role; exception when undefined_object then null; end;
end $$;
