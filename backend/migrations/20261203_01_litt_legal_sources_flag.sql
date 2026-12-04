-- Migration date: 2026-12-03
--
-- Legal sources (docs/connectors.md, "ContextLex MX"): a per-workspace switch,
-- off until someone turns it on. In a firm's workspace the owner or an
-- administrator decides (organizations.legal_sources_enabled); in a person's
-- own space the person does (user_profiles.legal_sources_enabled). While it is
-- off, the legal source's connector is not offered in Settings > Connectors
-- and its tools are not offered to the assistant or run.

alter table public.organizations
  add column if not exists legal_sources_enabled boolean not null default false;

alter table public.user_profiles
  add column if not exists legal_sources_enabled boolean not null default false;
