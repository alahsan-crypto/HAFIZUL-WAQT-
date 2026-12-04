-- Security fix: the original supabase/schema.sql gave everyone (even visitors
-- holding only the public anon key) full read/write access to site_settings,
-- donations and expenses. The donation system is retired, so:
--   * site_settings: anyone may read; only portal admins may write.
--   * donations / expenses (legacy, if present): no public access at all.
-- The serverless API writes with the service-role key (bypasses RLS) or, when
-- that key is not configured, with the signed-in admin's own session.

do $$ begin
  if to_regclass('public.site_settings') is not null then
    drop policy if exists "Allow all for site_settings" on public.site_settings;
    drop policy if exists "Public can view site settings" on public.site_settings;
    drop policy if exists site_settings_public_read on public.site_settings;
    drop policy if exists site_settings_admin_write on public.site_settings;
    create policy site_settings_public_read on public.site_settings for select using (true);
    create policy site_settings_admin_write on public.site_settings for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
    revoke insert, update, delete, truncate on public.site_settings from anon;
  end if;

  if to_regclass('public.donations') is not null then
    drop policy if exists "Allow all for donations" on public.donations;
    revoke all on public.donations from anon, authenticated;
  end if;

  if to_regclass('public.expenses') is not null then
    drop policy if exists "Allow all for expenses" on public.expenses;
    revoke all on public.expenses from anon, authenticated;
  end if;
end $$;
