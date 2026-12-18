-- Migration date: 2026-12-17
-- LiTT: a scan reading keeps the words it read with their boxes, so the viewer
-- can draw an invisible, selectable text layer over a scanned page, and the job
-- reports how far along it is.
--   words    [{page, words:[[xmin,ymin,xmax,ymax,text],...]}], boxes normalized to
--            the page (0 to 1). Null for a reading made before this migration
--            (it is read once more, the first time the document is opened).
--   progress the service's own estimate while the job runs, whole percent.
-- document_ocr_state also says whether the words are there, how far along the
-- reading is and when its text was last published (so a tool can wait for it),
-- still without the text of the pages; document_ocr_words serves the words.
-- Re-runnable. Server-only.
alter table public.document_version_ocr add column if not exists words jsonb;
alter table public.document_version_ocr add column if not exists progress smallint;

create or replace function public.document_ocr_state(p_version_id uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  select jsonb_build_object('version_id',o.version_id,'source_revision',o.source_revision,'updated_at',o.updated_at,'status',o.status,
    'failed_pages',to_jsonb(o.failed_pages),'credits',o.credits,'page_count',o.page_count,
    'error_code',o.error_code,'model',o.model,
    'pages_read',case when jsonb_typeof(o.pages)='array' then jsonb_array_length(o.pages) end,
    'has_words',o.words is not null,'progress',o.progress,
    'text_updated_at',(select t.updated_at from public.document_version_texts t where t.version_id=o.version_id and t.status='ready'))
  from public.document_version_ocr o where o.version_id=p_version_id;
$$;
revoke all on function public.document_ocr_state(uuid) from public,anon,authenticated;
grant execute on function public.document_ocr_state(uuid) to service_role;

-- The words of the reading of exactly this byte revision (null when there are none),
-- for the viewer. Bounded when stored (OCR_WORDS_PAGE_MAX / OCR_WORDS_READING_MAX).
create or replace function public.document_ocr_words(p_version_id uuid,p_revision uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  select o.words from public.document_version_ocr o
  where o.version_id=p_version_id and o.source_revision=p_revision and jsonb_typeof(o.words)='array';
$$;
revoke all on function public.document_ocr_words(uuid,uuid) from public,anon,authenticated;
grant execute on function public.document_ocr_words(uuid,uuid) to service_role;
