-- Automatic prayer calls (15 min before), sounds, admin Gmail (20261217000100).
-- Run after supabase_stub.sql + all migrations (see run_db_tests.sh).
\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'pc-a@example.com', '{"full_name":"Prayer A"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'pc-b@example.com', '{"full_name":"Prayer B"}')
on conflict do nothing;

do $$
declare r jsonb; _c public.hw_voice_calls; _a uuid := '00000000-0000-0000-0000-0000000000d1'; _b uuid := '00000000-0000-0000-0000-0000000000d2';
        _asr timestamptz := date_trunc('minute', now()) + interval '16 minutes';
        _isha timestamptz := date_trunc('minute', now()) + interval '5 hours';
        _today date := (now() at time zone 'Asia/Dhaka')::date;
        _calls jsonb;
begin
  -- defaults: prayer call and every sound on
  assert (select prayer_voice_call from public.notification_preferences where user_id = _a), 'prayer call on by default';
  -- B switched the prayer call off
  update public.notification_preferences set prayer_voice_call = false where user_id = _b;
  _calls := jsonb_build_array(
    jsonb_build_object('user_id', _a, 'prayer', 'asr', 'prayer_date', _today, 'planned_start', _asr, 'timezone', 'Asia/Dhaka', 'language', 'bn'),
    jsonb_build_object('user_id', _a, 'prayer', 'isha', 'prayer_date', _today, 'planned_start', _isha, 'timezone', 'Asia/Dhaka', 'language', 'bn'),
    jsonb_build_object('user_id', _b, 'prayer', 'asr', 'prayer_date', _today, 'planned_start', _asr, 'timezone', 'Asia/Dhaka', 'language', 'bn'),
    jsonb_build_object('user_id', _a, 'prayer', 'sunrise', 'prayer_date', _today, 'planned_start', _asr));
  r := public.hw_voice_plan_prayer(_calls, 15);
  assert (r->>'added')::int = 2 and (r->>'switched_off')::int = 1, 'A gets Asr + Isha, B (off) none, sunrise ignored: ' || r::text;
  select * into _c from public.hw_voice_calls where user_id = _a and prayer = 'asr';
  assert _c.call_kind = 'prayer' and _c.scheduled_at = _asr - interval '15 minutes' and _c.title = 'আসর নামাজ' and _c.minutes_before = 15, 'rings 15 minutes before';
  assert (select count(*) from public.notification_jobs where kind = 'hw_call' and payload->>'call_id' = _c.id::text and status = 'pending') = 1, 'one dispatcher job';

  -- idempotent
  r := public.hw_voice_plan_prayer(_calls, 15);
  assert (r->>'added')::int = 0 and (r->>'kept')::int = 2, 'second run adds nothing: ' || r::text;
  assert (select count(*) from public.hw_voice_calls where user_id = _a and call_kind = 'prayer') = 2, 'no duplicate calls';

  -- the task planner never cancels prayer calls
  perform public.hw_plan(null, null, 36);
  assert (select status from public.hw_voice_calls where id = _c.id) = 'scheduled', 'hw_plan leaves prayer calls alone';

  -- prayer time moved by 3 minutes: old call cancelled, one new call
  r := public.hw_voice_plan_prayer(jsonb_build_array(jsonb_build_object('user_id', _a, 'prayer', 'isha', 'prayer_date', _today,
         'planned_start', _isha + interval '3 minutes', 'timezone', 'Asia/Dhaka', 'language', 'bn')), 15);
  assert (r->>'moved')::int = 1 and (r->>'added')::int = 1, 'moved prayer replaced: ' || r::text;
  assert (select count(*) from public.hw_voice_calls where user_id = _a and prayer = 'isha' and status = 'scheduled') = 1, 'still one live Isha call';
  assert (select count(*) from public.notification_jobs j join public.hw_voice_calls c on j.payload->>'call_id' = c.id::text
           where c.user_id = _a and c.prayer = 'isha' and j.status = 'pending') = 1, 'one pending job for Isha';

  -- ring: the dispatcher and the phone together ring once
  r := public.hw_voice_ring(_c.id, 'dispatcher');
  assert (r->>'ring')::boolean and r->'call'->>'call_kind' = 'prayer' and r->'call'->>'caller_id' = '09000000000', 'prayer call rings: ' || r::text;
  r := public.hw_voice_ring(_c.id, 'android');
  assert (r->>'already')::boolean, 'same call, not a second one';
  assert (select ring_attempts from public.hw_voice_calls where id = _c.id) = 1, 'rung once';
  r := public.hw_voice_answer(_c.id, _b, 'x');
  assert not (r->>'ok')::boolean, 'another user cannot answer';
  r := public.hw_voice_answer(_c.id, _a, 'android:1');
  assert (r->>'ok')::boolean and r->'task'->>'kind' = 'prayer' and r->'task'->>'prayer' = 'asr' and (r->'task'->>'minutes_before')::int = 15, 'prayer context for the voice: ' || r::text;
  r := public.hw_voice_finish(_c.id, _a, '{"ready":true}', 'প্রস্তুত', '[]', 'ended');
  assert (r->>'ok')::boolean and r->'call'->>'status' = 'completed', 'finished';

  -- switching off cancels waiting prayer calls and their jobs
  update public.notification_preferences set prayer_voice_call = false where user_id = _a;
  assert (select count(*) from public.hw_voice_calls where user_id = _a and call_kind = 'prayer' and status = 'scheduled') = 0, 'switch off stops waiting calls';
  assert (select count(*) from public.notification_jobs j join public.hw_voice_calls c on j.payload->>'call_id' = c.id::text
           where c.user_id = _a and c.call_kind = 'prayer' and c.status = 'cancelled' and j.status = 'pending') = 0, 'and their jobs';
  update public.notification_preferences set prayer_voice_call = true where user_id = _a;
  raise notice 'PASS prayer calls';
end $$;

-- already prayed: the call is not rung
do $$
declare r jsonb; _c public.hw_voice_calls; _a uuid := '00000000-0000-0000-0000-0000000000d1';
        _today date := (now() at time zone 'Asia/Dhaka')::date; _at timestamptz := date_trunc('minute', now()) + interval '16 minutes';
begin
  perform public.hw_voice_plan_prayer(jsonb_build_array(jsonb_build_object('user_id', _a, 'prayer', 'maghrib', 'prayer_date', _today,
           'planned_start', _at, 'timezone', 'Asia/Dhaka')), 15);
  select * into _c from public.hw_voice_calls where user_id = _a and prayer = 'maghrib' and status = 'scheduled';
  insert into public.prayer_tracking (user_id, prayer_date, prayer, status) values (_a, _today, 'maghrib', 'on_time');
  r := public.hw_voice_ring(_c.id, 'dispatcher');
  assert not (r->>'ring')::boolean and r->>'reason' = 'user already prayed', 'no call after the prayer is marked: ' || r::text;
  raise notice 'PASS prayed = no call';
end $$;

-- task calls still work through the renamed function; settings and RLS
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
do $$ begin
  assert (public.chat_get_settings()->>'sound_call')::boolean, 'call ringtone on by default';
  assert (public.chat_update_settings('{"sound_call":false}'::jsonb)->>'sound_call')::boolean = false, 'user turns the call ringtone off';
  assert (public.chat_get_settings()->>'sound')::boolean, 'message sound unchanged';
  update public.notification_preferences set prayer_voice_call = false where user_id = '00000000-0000-0000-0000-0000000000d2';
  assert (select not prayer_voice_call from public.notification_preferences where user_id = '00000000-0000-0000-0000-0000000000d2'), 'user switches own prayer call';
  assert (select count(*) from public.hw_voice_calls) = 0, 'B sees none of A''s prayer calls';
  begin
    perform public.hw_voice_plan_prayer('[]'::jsonb, 15);
    raise exception 'users cannot plan calls';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hw_admin_call_stats(7);
    raise exception 'non-admin read call stats';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hw_claim_owner_admin();
    raise exception 'users cannot claim admin';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS settings and RLS';
end $$;
reset role;

-- admin Gmail becomes the super admin on the server, only when confirmed and only if none exists
do $$
declare _had boolean := exists (select 1 from public.user_roles where role = 'super_admin'); _uid uuid := '00000000-0000-0000-0000-0000000000d9';
begin
  insert into auth.users (id, email) values (_uid, 'AlAhsanFoundationBangladesh@gmail.com');
  assert not public.is_super_admin(_uid), 'unconfirmed email is not admin';
  update auth.users set email_confirmed_at = now() where id = _uid;
  if _had then
    assert not public.is_super_admin(_uid), 'an existing super admin is never replaced automatically';
  else
    assert public.is_super_admin(_uid), 'confirmed admin Gmail becomes super admin';
  end if;
  raise notice 'PASS admin Gmail';
end $$;

do $$ begin raise notice 'PRAYER CALL TESTS PASSED'; end $$;
