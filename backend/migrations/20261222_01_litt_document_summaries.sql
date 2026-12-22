-- Migration date: 2026-12-22
-- LiTT: the automatic summary of a document version («Resumen» tab of the
-- document panel, docs/document-summary.md).
--
--   document_version_summaries   one row per document version: the summary the
--                                person's own tabular-review model wrote from
--                                the version's text, already checked against
--                                that text (every citation found, the rest
--                                dropped), with the model, whose key paid, and
--                                the state of the job that writes it.
--
-- It is content derived from the document, not evidence: generating again
-- replaces the row (no history). It is served only after the reader's access
-- to the document is checked when it is read (keepReadableDerived). Only the
-- backend reads or writes it (service role, no policy for the browser).
--
-- Re-runnable: create ... if not exists, drop ... if exists, restated grants.

create table if not exists public.document_version_summaries (
  version_id uuid primary key references public.document_versions(id) on delete cascade,
  -- The text_revision of the bytes that were summarized: a summary of other bytes is ignored.
  source_revision uuid not null,
  -- waiting_scan: a scanned PDF opened before its reading finished; the summary starts when it does.
  status text not null default 'generating'
    check (status in ('waiting_scan', 'generating', 'ready', 'failed')),
  -- {about, key_data, points, ...}: written by the server after the check, never by the model alone.
  content jsonb,
  model text check (model is null or length(model) between 1 and 200),
  -- Whose key paid: the person's own, the firm's, or the deployment's.
  key_source text check (key_source is null or key_source in ('user', 'org', 'env')),
  -- A short code (summary_model_failed, summary_bad_answer, ...), never provider text.
  error_kind text check (error_kind is null or length(error_kind) between 1 and 80),
  requested_by uuid references auth.users(id) on delete set null,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_version_summaries_ready check (status <> 'ready' or content is not null)
);

alter table public.document_version_summaries enable row level security;
revoke all on public.document_version_summaries from public, anon, authenticated;
grant select, insert, update, delete on public.document_version_summaries to service_role;
