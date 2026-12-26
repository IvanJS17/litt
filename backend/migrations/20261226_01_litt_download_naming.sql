-- Migration date: 2026-12-26
--
-- The file name convention (docs/download-naming.md): what names every file
-- that leaves LiTT. One jsonb value, {elements, separator, date}, per person in
-- user_profiles.download_naming and per firm in organizations.download_naming;
-- NULL means "use the included one". The server validates the value and every
-- client role is already revoked from both tables.
--
-- Re-runnable: the constraints are dropped and re-added, the columns use
-- if not exists.

alter table public.user_profiles
  add column if not exists download_naming jsonb;
alter table public.user_profiles
  drop constraint if exists user_profiles_download_naming_check;
alter table public.user_profiles
  add constraint user_profiles_download_naming_check
  check (download_naming is null or (
    jsonb_typeof(download_naming) = 'object'
    and octet_length(download_naming::text) <= 1000
  ));

alter table public.organizations
  add column if not exists download_naming jsonb;
alter table public.organizations
  drop constraint if exists organizations_download_naming_check;
alter table public.organizations
  add constraint organizations_download_naming_check
  check (download_naming is null or (
    jsonb_typeof(download_naming) = 'object'
    and octet_length(download_naming::text) <= 1000
  ));
