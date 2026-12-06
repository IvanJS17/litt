-- Disposable local PostgreSQL only. Assertions and fixtures always roll back.
-- What is in a matter's Papelera is out of the text search, the text read, the
-- directory search and the matter's document count until it is restored.
begin;
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception '%',message; end if; end; $$;
do $$
declare
  owner_id uuid:=gen_random_uuid(); project uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  doc uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); folder uuid:=gen_random_uuid();
  v1 uuid; v2 uuid; revision uuid; r jsonb; overview_count integer; found boolean; failed boolean:=false;
begin
  insert into auth.users(id,email) values(owner_id,owner_id||'@example.test');
  insert into public.organizations(id,name,created_by,kind) values(org,'Papelera test',owner_id,'team');
  insert into public.org_members(org_id,user_id,role) values(org,owner_id,'owner');
  insert into public.projects(id,org_id,user_id,name) values(project,org,owner_id,'Asunto Papelera');
  insert into public.project_subfolders(id,project_id,user_id,name) values(folder,project,owner_id,'Contratos');
  insert into public.documents(id,org_id,project_id,user_id,status,folder_id) values(doc,org,project,owner_id,'ready',folder),(other,org,project,owner_id,'ready',null);
  v1:=(public.create_document_version(doc,'{"filename":"convenio-sintetico.docx","storage_path":"a.docx","file_type":"docx"}',true)->>'id')::uuid;
  select text_revision into revision from document_versions where id=v1;
  perform public.publish_document_text(v1,revision,'Cláusula de confidencialidad sintética','hash',0);
  v2:=(public.create_document_version(other,'{"filename":"otro-documento.docx","storage_path":"b.docx","file_type":"docx"}',true)->>'id')::uuid;
  select text_revision into revision from document_versions where id=v2;
  perform public.publish_document_text(v2,revision,'Texto de otro documento','hash2',0);

  -- Live: found, readable, listed and counted.
  r:=public.find_document_text(owner_id::text,'',org::text,'project','confidencialidad',project);
  perform pg_temp.assert_true(jsonb_array_length(r->'matches')=1,'a live document is found');
  perform pg_temp.assert_true(public.document_text_access(doc,owner_id::text,''),'a live document is readable');
  perform pg_temp.assert_true(public.read_document_text(owner_id::text,'',doc,v1,0,1000) is not null,'a live document is read');
  r:=public.search_project_directory(owner_id::text,'','convenio',10,0,org::text);
  perform pg_temp.assert_true(jsonb_array_length(r->0->'documents')=1,'the directory search finds a live document by name');
  select document_count into overview_count from public.get_projects_overview(owner_id::text,'') where id=project;
  perform pg_temp.assert_true(overview_count=2,'the matter counts its live documents');

  -- In the Papelera: out of all of them.
  update public.documents set trashed_at=now(),trashed_by=owner_id,trashed_via='mcp',trashed_from_folder_id=folder,folder_id=null where id=doc;
  r:=public.find_document_text(owner_id::text,'',org::text,'project','confidencialidad',project);
  perform pg_temp.assert_true(jsonb_array_length(r->'matches')=0 and (r#>>'{coverage,total_versions}')::int=1,'the text search leaves it out (only the other document is covered)');
  r:=public.find_document_text(owner_id::text,'',org::text,'document','confidencialidad',null,doc);
  perform pg_temp.assert_true(jsonb_array_length(r->'matches')=0 and (r#>>'{coverage,total_versions}')::int=0,'a search of that document alone finds nothing');
  perform pg_temp.assert_true(not public.document_text_access(doc,owner_id::text,''),'it is not readable');
  perform pg_temp.assert_true(public.read_document_text(owner_id::text,'',doc,v1,0,1000) is null,'its text is not read');
  r:=public.search_project_directory(owner_id::text,'','convenio',10,0,org::text);
  perform pg_temp.assert_true(coalesce(jsonb_array_length(r->0->'documents'),0)=0,'the directory search does not find it by name');
  select document_count into overview_count from public.get_projects_overview(owner_id::text,'') where id=project;
  perform pg_temp.assert_true(overview_count=1,'the matter does not count it');
  -- The bytes are still there and still counted: the Papelera frees no space.
  perform pg_temp.assert_true(exists(select 1 from document_versions where id=v1 and deleted_at is null and storage_path='a.docx'),'its version is untouched');

  -- Restored: back in every one of them.
  update public.documents set trashed_at=null,trashed_by=null,trashed_via=null,trashed_from_folder_id=null,folder_id=folder where id=doc;
  r:=public.find_document_text(owner_id::text,'',org::text,'project','confidencialidad',project);
  perform pg_temp.assert_true(jsonb_array_length(r->'matches')=1,'restored, it is found again');
  perform pg_temp.assert_true(public.document_text_access(doc,owner_id::text,''),'restored, it is readable again');

  -- The shape of the record: a Papelera row says where it was done.
  begin
    update public.documents set trashed_at=now() where id=doc;
  exception when check_violation then failed:=true;
  end;
  perform pg_temp.assert_true(failed,'a document cannot be in the Papelera without saying through which channel');
  -- The folder it came from may disappear: the document stays in the Papelera and its place is forgotten.
  update public.documents set trashed_at=now(),trashed_by=owner_id,trashed_via='web',trashed_from_folder_id=folder,folder_id=null where id=doc;
  delete from public.project_subfolders where id=folder;
  perform pg_temp.assert_true((select trashed_at is not null and trashed_from_folder_id is null from public.documents where id=doc),'deleting the old folder keeps the document in the Papelera');
end $$;
rollback;
