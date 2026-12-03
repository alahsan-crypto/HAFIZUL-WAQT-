-- RLS / permission tests. Run against a scratch database after supabase_stub.sql + migrations.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), false);
  perform set_config('request.jwt.claim.role', case when _uid is null then 'anon' else 'authenticated' end, false);
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com', '{"full_name":"User A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com', '{"full_name":"User B"}'),
  ('00000000-0000-0000-0000-0000000000ff', 'owner@example.com', '{"full_name":"Owner"}');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000ff', 'super_admin');
insert into public.user_locations (user_id, label, source, latitude, longitude, timezone, is_default)
  values ('00000000-0000-0000-0000-00000000000b', 'B home', 'manual', 23.8, 90.4, 'Asia/Dhaka', true);
insert into public.in_app_notifications (user_id, kind, title, body)
  values ('00000000-0000-0000-0000-00000000000b', 'test', 'hi B', 'x'), ('00000000-0000-0000-0000-00000000000a', 'test', 'hi A', 'x');

do $$ begin
  assert (select count(*) from public.profiles) = 3, 'signup trigger created profiles';
  assert (select count(*) from public.notification_preferences) = 3, 'signup trigger created prefs';
  raise notice 'PASS signup bootstrap';
end $$;

-- ---------- User A ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$
declare n int;
begin
  assert (select count(*) from public.profiles) = 1, 'A sees only own profile';
  assert (select count(*) from public.user_locations) = 0, 'A cannot see B locations';
  assert (select count(*) from public.in_app_notifications) = 1, 'A sees only own notifications';
  assert (select count(*) from public.admin_audit_logs) = 0, 'A cannot read audit logs';
  assert (select count(*) from public.user_roles) = 1, 'A sees only own role';
  begin
    insert into public.user_locations (user_id, label, source, latitude, longitude, timezone)
      values ('00000000-0000-0000-0000-00000000000b', 'evil', 'manual', 1, 1, 'UTC');
    raise exception 'FAIL: A inserted location for B';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'super_admin');
    raise exception 'FAIL: A self-promoted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_set_role('00000000-0000-0000-0000-00000000000a', 'admin', true);
    raise exception 'FAIL: A granted admin';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_list_users();
    raise exception 'FAIL: A listed users';
  exception when insufficient_privilege then null; end;
  begin
    perform * from public.claim_notification_jobs(10);
    raise exception 'FAIL: A claimed jobs';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key)
      values ('00000000-0000-0000-0000-00000000000a', 'email', 'test', 'test', now(), 'x');
    raise exception 'FAIL: A inserted job';
  exception when insufficient_privilege then null; end;
  update public.notification_preferences set admin_paused = false, email_enabled = true where user_id = auth.uid();
  update public.profiles set is_active = false, full_name = 'A2' where id = auth.uid();
  update public.in_app_notifications set read_at = now() where title = 'hi B';
  get diagnostics n = row_count;
  assert n = 0, 'A cannot mark B notification';
  update public.platform_settings set value = '{"paused":true}' where key = 'notifications_global';
  get diagnostics n = row_count;
  assert n = 0, 'A cannot change platform settings';
  assert public.mark_notifications_read() = 1, 'A marks own notification read';
  insert into public.prayer_tracking (user_id, prayer_date, prayer, status) values (auth.uid(), current_date, 'fajr', 'on_time');
  raise notice 'PASS user A isolation';
end $$;
reset role;
do $$ begin
  assert (select is_active from public.profiles where email = 'a@example.com'), 'A could not deactivate self (guard)';
  assert (select full_name from public.profiles where email = 'a@example.com') = 'A2', 'A can edit own name';
  assert (select email_consent_at is not null from public.notification_preferences np join public.profiles p on p.id = np.user_id where p.email = 'a@example.com'), 'consent recorded';
  assert (select prayed_count from public.prayer_history where user_id = '00000000-0000-0000-0000-00000000000a') = 1, 'history trigger';
  raise notice 'PASS guards and history';
end $$;

-- ---------- anon ----------
select pg_temp.as_user(null);
set role anon;
do $$ begin
  assert (select count(*) from public.profiles) = 0, 'anon sees no profiles';
  assert (select count(*) from public.prayer_calculation_methods) > 0, 'anon reads methods';
  assert (select count(*) from public.platform_settings where key = 'scheduler') = 0, 'anon cannot read private settings';
  assert (select count(*) from public.platform_settings where key = 'branding') = 1, 'anon reads public settings';
  begin
    perform 1 from public.user_locations;
    raise exception 'FAIL: anon read user_locations';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anon';
end $$;
reset role;

-- ---------- Super admin ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
set role authenticated;
do $$ begin
  -- Sub-admin roles are disabled: nobody, not even the super admin, can grant them.
  begin
    perform public.admin_set_role('00000000-0000-0000-0000-00000000000a', 'admin', true);
    raise exception 'FAIL: super admin granted a sub-admin role';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_set_role('00000000-0000-0000-0000-00000000000b', 'super_admin', true);
    raise exception 'FAIL: granted super_admin';
  exception when insufficient_privilege then null; end;
  update public.platform_settings set value = '{"paused":false,"email":true,"push":true,"in_app":true}' where key = 'notifications_global';
  assert (select count(*) from public.admin_audit_logs) >= 1, 'audit logs written';
  assert (select count(*) from public.admin_list_users()) = 3, 'super admin lists users';
  assert (select count(*) from public.profiles) = 3, 'super admin sees all profiles';
  raise notice 'PASS super admin';
end $$;
reset role;

-- ---------- Legacy sub-admin (A) has no admin access any more ----------
-- A row left over from before this change must not grant anything.
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'admin')
  on conflict do nothing;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ declare n int; begin
  assert not public.is_admin(), 'legacy sub-admin is not an admin';
  assert (select count(*) from public.profiles) = 1, 'legacy sub-admin sees only own profile';
  begin
    perform public.admin_list_users();
    raise exception 'FAIL: legacy sub-admin listed users';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_set_role('00000000-0000-0000-0000-00000000000b', 'admin', true);
    raise exception 'FAIL: legacy sub-admin granted admin';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_set_user_active('00000000-0000-0000-0000-0000000000ff', false);
    raise exception 'FAIL: legacy sub-admin deactivated owner';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_set_user_notification_pause('00000000-0000-0000-0000-00000000000b', true);
    raise exception 'FAIL: legacy sub-admin paused a user';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.announcements (title_bn, body_bn, is_published) values ('ঘোষণা', 'বিস্তারিত', true);
    raise exception 'FAIL: legacy sub-admin published an announcement';
  exception when insufficient_privilege then null; end;
  update public.platform_settings set value = '{}' where key = 'notifications_global';
  get diagnostics n = row_count;
  assert n = 0, 'legacy sub-admin cannot change platform settings';
  assert (select count(*) from public.admin_audit_logs) = 0, 'legacy sub-admin cannot read audit logs';
  raise notice 'PASS legacy sub-admin has no admin access';
end $$;
reset role;

-- ---------- Gmail: thanks + welcome are queued by the database ----------
do $$ begin
  assert (select count(*) from public.notification_jobs
           where user_id = '00000000-0000-0000-0000-00000000000a' and kind = 'prayed_thanks') = 1,
         'thanks email queued when A marked fajr on_time';
  assert (select count(*) from public.notification_jobs
           where user_id = '00000000-0000-0000-0000-00000000000b' and kind = 'prayed_thanks') = 0,
         'no thanks email without consent';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ begin
  assert public.claim_welcome_email(), 'first sign-in claims the welcome email';
  assert not public.claim_welcome_email(), 'welcome email is claimed only once';
  raise notice 'PASS gmail thanks and welcome queue';
end $$;
reset role;
-- Clear the Gmail jobs so the queue test below starts from an empty queue.
delete from public.notification_jobs;

-- ---------- Queue: duplicates + claim ----------
set role service_role;
do $$ declare n int; begin
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key)
    values ('00000000-0000-0000-0000-00000000000a', 'in_app', 'test', 'test', now() - interval '1 minute', 'dup-key');
  insert into public.notification_jobs (user_id, channel, kind, template_key, scheduled_at, idempotency_key)
    values ('00000000-0000-0000-0000-00000000000a', 'in_app', 'test', 'test', now() - interval '1 minute', 'dup-key')
    on conflict (idempotency_key) do nothing;
  assert (select count(*) from public.notification_jobs where idempotency_key = 'dup-key') = 1, 'duplicate prevented';
  select count(*) into n from public.claim_notification_jobs(10);
  assert n = 1, 'claimed one job';
  select count(*) into n from public.claim_notification_jobs(10);
  assert n = 0, 'job not claimed twice';
  raise notice 'PASS queue idempotency';
end $$;
-- ---------- Jamaat reminders: mosques public, preferences/answers private ----------
reset role;
insert into public.mosques (id, name, jamaat_times) values ('00000000-0000-0000-0000-0000000000a1', 'Baitul Test', '{"dhuhr":"13:30"}');
insert into public.jamaat_preferences (user_id, enabled, mosque_id) values ('00000000-0000-0000-0000-00000000000a', true, '00000000-0000-0000-0000-0000000000a1');
insert into public.jamaat_responses (user_id, prayer_date, prayer, response) values ('00000000-0000-0000-0000-00000000000a', '2026-12-03', 'dhuhr', 'going');
select pg_temp.as_user(null);
set role anon;
do $$ begin
  assert (select count(*) from public.mosques) = 1, 'anon reads active mosques';
  raise notice 'PASS mosques public read';
end $$;
reset role;
-- user B (plain user)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  assert (select count(*) from public.jamaat_preferences) = 0, 'B cannot see A jamaat prefs';
  assert (select count(*) from public.jamaat_responses) = 0, 'B cannot see A answers';
  begin
    insert into public.mosques (name) values ('evil mosque');
    raise exception 'B should not create mosques';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.jamaat_responses (user_id, prayer_date, prayer, response) values ('00000000-0000-0000-0000-00000000000a', '2026-12-03', 'asr', 'going');
    raise exception 'B should not answer for A';
  exception when insufficient_privilege then null; end;
  insert into public.jamaat_preferences (user_id, enabled, lead_minutes) values ('00000000-0000-0000-0000-00000000000b', true, 60);
  assert (select count(*) from public.jamaat_preferences) = 1, 'B manages own jamaat prefs';
  raise notice 'PASS jamaat privacy';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
set role authenticated;
do $$ begin
  insert into public.mosques (name, jamaat_times) values ('Admin mosque', '{"maghrib":"+5"}');
  assert (select count(*) from public.mosques) = 2, 'admin manages mosques';
  assert (select count(*) from public.jamaat_responses) = 0, 'admins do not see who prayed';
  raise notice 'PASS jamaat admin';
end $$;
reset role;
-- ---------- Jamaat calendar, default mosque, "preparing" ----------
insert into public.mosque_jamaat_calendar (mosque_id, jamaat_date, jamaat_times, note)
  values ('00000000-0000-0000-0000-0000000000a1', '2026-12-05', '{"fajr":"05:45"}', 'winter');
insert into public.jamaat_responses (user_id, prayer_date, prayer, response) values ('00000000-0000-0000-0000-00000000000a', '2026-12-03', 'asr', 'preparing');
do $$ begin
  begin
    update public.mosques set is_default = true;  -- two mosques cannot both be default
    raise exception 'only one default mosque allowed';
  exception when unique_violation then null; end;
  raise notice 'PASS one default mosque';
end $$;
select pg_temp.as_user(null);
set role anon;
do $$ begin
  assert (select count(*) from public.mosque_jamaat_calendar) = 1, 'anon reads jamaat calendar';
  raise notice 'PASS jamaat calendar public read';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  begin
    insert into public.mosque_jamaat_calendar (mosque_id, jamaat_date) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-06');
    raise exception 'B should not edit the jamaat calendar';
  exception when insufficient_privilege then null; end;
  update public.mosque_jamaat_calendar set note = 'hacked';
  assert (select note from public.mosque_jamaat_calendar limit 1) = 'winter', 'B cannot change the calendar';
  raise notice 'PASS jamaat calendar admin only';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
set role authenticated;
do $$ begin
  insert into public.mosque_jamaat_calendar (mosque_id, jamaat_date, jamaat_times) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-06', '{"isha":"20:30"}');
  update public.mosques set is_default = true where id = '00000000-0000-0000-0000-0000000000a1';
  assert (select count(*) from public.mosque_jamaat_calendar) = 2, 'admin manages jamaat calendar';
  insert into public.prayer_time_overrides (location_key, prayer, start_date, end_date, fixed_time, from_calendar)
    values ('BD-dhaka', 'fajr', '2026-12-05', '2026-12-05', '05:10', true);
  delete from public.prayer_time_overrides where from_calendar and location_key = 'BD-dhaka';
  raise notice 'PASS jamaat calendar admin write';
end $$;
reset role;
-- ---------- mosque managers ----------
insert into public.mosques (id, name, jamaat_times) values ('00000000-0000-0000-0000-0000000000a2', 'Other Masjid', '{"dhuhr":"13:00"}')
  on conflict (id) do nothing;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  begin
    insert into public.mosque_managers (user_id, mosque_id) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a1');
    raise exception 'FAIL: B made themself a mosque manager';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS only the super admin assigns mosque managers';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
set role authenticated;
insert into public.mosque_managers (user_id, mosque_id) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a1');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  -- Mosque-manager rights are disabled: only the super admin edits mosques.
  update public.mosques set adhan_times = '{"dhuhr":"12:45"}', name = 'Renamed', is_default = false where id = '00000000-0000-0000-0000-0000000000a1';
  update public.mosques set adhan_times = '{"dhuhr":"12:00"}' where id = '00000000-0000-0000-0000-0000000000a2';
  begin
    insert into public.mosque_jamaat_calendar (mosque_id, jamaat_date, adhan_times) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-07', '{"dhuhr":"12:30"}');
    raise exception 'FAIL: legacy mosque manager wrote the calendar';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert coalesce((select adhan_times->>'dhuhr' from public.mosques where id = '00000000-0000-0000-0000-0000000000a1'), '') <> '12:45', 'legacy manager cannot change adhan time';
  assert (select name from public.mosques where id = '00000000-0000-0000-0000-0000000000a1') <> 'Renamed', 'manager cannot rename';
  assert (select is_default from public.mosques where id = '00000000-0000-0000-0000-0000000000a1'), 'manager cannot change default';
  assert (select adhan_times from public.mosques where id = '00000000-0000-0000-0000-0000000000a2') = '{}'::jsonb, 'manager cannot touch another mosque';
  raise notice 'PASS legacy mosque managers have no edit rights';
end $$;
select 'ALL RLS TESTS PASSED' as result;
