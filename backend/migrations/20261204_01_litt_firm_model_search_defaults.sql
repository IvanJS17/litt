-- Migration date: 2026-12-04
--
-- What the firm sets for the models behind the internal tasks (titles,
-- tabular reviews, memory curation, subagents) and for web search in the
-- firm's workspace. One backend-written column on the firm's own row, so it
-- reads and changes with the firm's other settings and needs no new table,
-- policy or grant (organizations keeps its existing row-level security and
-- grants):
--
--   {
--     "title_model": "<model id>",            -- each optional; absent: none
--     "tabular_model": "...",
--     "memory_curator_model": "...",
--     "subagent_model": "...",
--     "web_search": { "enabled": false,       -- absent: the firm does not restrict it
--                     "backend": "brave" }    -- absent: each person's own choice
--   }
--
-- An empty object (the default) changes nothing for any firm that exists.
-- Each change is written to the insert-only event log by the backend.

alter table public.organizations
  add column if not exists model_search_defaults jsonb not null default '{}'::jsonb;
alter table public.organizations
  drop constraint if exists organizations_model_search_defaults_check;
alter table public.organizations
  add constraint organizations_model_search_defaults_check
  check (
    jsonb_typeof(model_search_defaults) = 'object'
    and octet_length(model_search_defaults::text) <= 4000
  );
