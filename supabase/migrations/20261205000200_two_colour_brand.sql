-- The site uses two colours only: the brand blue and white.
-- Older installs seeded a gold accent (#C9A227) for portal emails; switch it to
-- the darker brand blue. An accent an admin set on purpose is left alone.
update public.platform_settings
set value = jsonb_set(value, '{accent}', '"#1E5FAF"'::jsonb)
where key = 'branding'
  and coalesce(value->>'accent', '') in ('', '#C9A227');
