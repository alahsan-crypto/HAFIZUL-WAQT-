-- =====================================================================
-- Explicit table privileges (fixes "permission denied for table ...").
--
-- The core migrations enable RLS and create policies, but never GRANT
-- table privileges. They relied on Supabase's default privileges on the
-- public schema. Projects without those defaults (or where they were
-- removed) answer every API call on these tables with
-- "permission denied for table push_subscriptions" (and the same for
-- profiles, notification_jobs, ...), before RLS is even checked.
--
-- This migration grants exactly what the existing RLS policies expect,
-- and nothing that an earlier migration deliberately revoked:
--   * user_roles, notification_jobs, notification_logs, admin_audit_logs,
--     system_health_logs, prayer_history, guardian_links: read only
--   * profiles: read + update only (no insert/delete)
--   * in_app_notifications: read only (its column-level UPDATE grant on
--     read_at/starred_at/deleted_at from earlier migrations is kept)
--   * hw_occurrences / hw_feedback: unchanged (read only, set earlier)
-- RLS still decides which rows each user can see or change.
--
-- Additive and idempotent: only GRANT statements, safe to run again.
-- Tables that do not exist yet are skipped.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

do $$
declare
  t text;
  r record;
begin
  -- anon: public reference data only (matches the *_public_read / read policies)
  foreach t in array array[
    'prayer_calculation_methods', 'prayer_times', 'prayer_time_overrides',
    'platform_settings', 'announcements', 'mosques', 'mosque_jamaat_calendar']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on public.%I to anon', t);
    end if;
  end loop;

  -- authenticated: full CRUD where RLS policies allow writes
  -- (owner-only tables, admin-managed reference data, super-admin settings)
  foreach t in array array[
    'user_locations', 'prayer_settings', 'prayer_tracking',
    'notification_preferences', 'push_subscriptions',
    'jamaat_preferences', 'jamaat_responses',
    'prayer_calculation_methods', 'prayer_times', 'prayer_time_overrides',
    'email_templates', 'notification_templates',
    'platform_settings', 'announcements',
    'mosques', 'mosque_jamaat_calendar']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end if;
  end loop;

  -- authenticated: read + update only (insert/delete were revoked on purpose)
  if to_regclass('public.profiles') is not null then
    grant select, update on public.profiles to authenticated;
  end if;

  -- authenticated: read only (writes go through SECURITY DEFINER functions / service role)
  foreach t in array array[
    'user_roles', 'prayer_history', 'notification_jobs', 'notification_logs',
    'admin_audit_logs', 'system_health_logs', 'in_app_notifications', 'guardian_links']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;

  -- service_role (Edge Functions, cron): needs table privileges even though it bypasses RLS
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    foreach t in array array[
      'profiles', 'user_roles', 'prayer_calculation_methods', 'user_locations',
      'prayer_settings', 'prayer_times', 'prayer_time_overrides', 'prayer_tracking',
      'prayer_history', 'notification_preferences', 'push_subscriptions',
      'email_templates', 'notification_templates', 'notification_jobs',
      'notification_logs', 'in_app_notifications', 'platform_settings',
      'announcements', 'admin_audit_logs', 'system_health_logs',
      'mosques', 'jamaat_preferences', 'jamaat_responses', 'mosque_jamaat_calendar',
      'mosque_managers', 'notification_rules', 'notification_sections',
      'attendance_schedules', 'attendance_responses', 'contact_messages',
      'user_jamaat_schedules', 'user_brain_state', 'brain_messages', 'guardian_links',
      'hw_preferences', 'hw_activities', 'hw_occurrences', 'hw_feedback']
    loop
      if to_regclass('public.' || t) is not null then
        execute format('grant select, insert, update, delete on public.%I to service_role', t);
      end if;
    end loop;

    -- Functions: several queue/engine functions (claim_notification_jobs,
    -- claim_notification_jobs_window, refresh_prayer_history, hw_* helpers ...)
    -- are revoked from PUBLIC so only the backend may call them. Without
    -- Supabase's default grants the service role then can't call them either,
    -- and the dispatcher / planner fail. The service role is backend-only, so
    -- it gets EXECUTE on every function here; anon/authenticated are untouched.
    grant execute on all functions in schema public to service_role;

    -- sequences (none today; keeps future serial columns working for the service role)
    for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'S'
    loop
      execute format('grant usage, select on sequence public.%I to service_role', r.relname);
    end loop;
  end if;
end $$;
