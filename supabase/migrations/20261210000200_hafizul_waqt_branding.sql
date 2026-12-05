-- =====================================================================
-- HAFIZUL WAQT — rename the portal. Only names still equal to the old
-- defaults are changed; anything the admin typed is left as it is.
-- Safe to run more than once.
-- =====================================================================

update public.platform_settings
set value = value
  || case when coalesce(value->>'portal_name_bn', '') in ('', 'আল আহসান নামাজ পোর্টাল', 'আল-আহসান নামাজ পোর্টাল')
          then '{"portal_name_bn":"HAFIZUL WAQT"}'::jsonb else '{}'::jsonb end
  || case when coalesce(value->>'portal_name_en', '') in ('', 'Al Ahsan Namaz Portal', 'Al-Ahsan Namaz Portal')
          then '{"portal_name_en":"HAFIZUL WAQT"}'::jsonb else '{}'::jsonb end
  || case when coalesce(value->>'portal_name_ar', '') in ('', 'بوابة الأحسن للصلاة')
          then '{"portal_name_ar":"حافظ الوقت – HAFIZUL WAQT"}'::jsonb else '{}'::jsonb end
where key = 'branding';

-- Public website settings (legacy table, may not exist on a fresh database).
do $$
begin
  if to_regclass('public.site_settings') is null then return; end if;
  begin
    execute $q$
      update public.site_settings
      set value = jsonb_set(value::jsonb, '{siteName}', '"HAFIZUL WAQT"'::jsonb)
      where key = 'settings'
        and jsonb_typeof(value::jsonb) = 'object'
        and coalesce(value::jsonb->>'siteName', '') in ('আল-আহসান নামাজ পোর্টাল', 'আল আহসান নামাজ পোর্টাল', 'Al Ahsan Namaz Portal', 'Al-Ahsan Namaz Portal')
    $q$;
  exception when others then
    raise notice 'site_settings rename skipped: %', sqlerrm;
  end;
end $$;
