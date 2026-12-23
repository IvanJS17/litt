-- Migration date: 2026-12-21
-- LiTT: a skill records whether its instructions are known to be its creator's
-- own. A skill that came from an import, a catalog add-on, or that someone
-- other than its creator has changed is not: a person running it is running
-- a colleague's template, and a connector write it asks for waits for that
-- person's approval. Existing skills start as not proven (default false), so
-- nothing is trusted by default. Additive and re-runnable; server-only (the
-- table is not readable by anon or authenticated).
alter table public.skills
  add column if not exists creator_authored boolean not null default false;
