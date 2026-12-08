-- Migration date: 2026-12-08
-- The text of a Word file now ends with its comments, footnotes and endnotes
-- (backend/src/lib/docxNotes.ts); until now it held the body only. Text already
-- published for a .docx was extracted without them, so record those rows as
-- pending, exactly as queue_document_text would: readers treat a pending row as
-- a miss and read the file again, and backfill_document_text (every 10 minutes
-- from the maintenance sweep, 100 versions at a time, current versions first)
-- extracts it again. The body part of the text does not change.
update public.document_version_texts t
   set status='pending',text_content=null,source_sha256=null,textless_page_count=null,
       error_code=null,updated_at=now()
  from public.document_versions v
 where v.id=t.version_id and v.deleted_at is null and v.storage_path is not null
   and t.status='ready' and t.source_revision=v.text_revision
   and lower(coalesce(v.file_type,'')) = 'docx';
