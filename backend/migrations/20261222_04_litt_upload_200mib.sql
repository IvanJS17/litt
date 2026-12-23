-- Migration date: 2026-12-22
--
-- One stored file may now be 200 MiB (209715200 bytes), up from 100 MiB (104857600): the owner asked that PDFs
-- (scans, deeds) and WhatsApp files be taken up to 200 MB. The database checks only that largest size; the cap of
-- each type (Word, Excel, PowerPoint and Markdown 50 MiB, pictures 20, recordings 25) is the app's
-- (maxBytesForDocumentType). The database states the number twice: the check of upload_session_files and the
-- manifest validation of create_upload_session.
-- The function is rewritten from its own current definition, changing only that number (its grants and owner stay).
--
-- Safe to re-run: the constraint is dropped and re-added, and an already rewritten function is left as it is.

alter table public.upload_session_files drop constraint if exists upload_session_files_size_check;
alter table public.upload_session_files add constraint upload_session_files_size_check
  check (expected_size_bytes between 1 and 209715200);

do $$
declare
  definition text := pg_get_functiondef(
    'public.create_upload_session(uuid, uuid, text, jsonb, timestamptz, jsonb, integer, uuid, uuid, bigint, bigint, integer)'::regprocedure
  );
begin
  if position('104857600' in definition) > 0 then
    execute replace(definition, '104857600', '209715200');
  elsif position('209715200' in definition) = 0 then
    raise exception 'create_upload_session does not state the file size cap this migration raises';
  end if;
end;
$$;
