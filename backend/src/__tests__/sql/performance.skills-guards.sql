-- LiTT guards that upstream's 20261210_02_rename_workflows_to_skills.sql
-- re-creates without (negative controls for 20261215_01_litt_skills_guards.sql).
--
-- Upstream's migration recreates 34 functions from upstream's own text. Nine
-- of them carry LiTT changes upstream does not have. Each block below builds a
-- synthetic fixture inside a rolled-back transaction and checks one guard:
--
--   A. On the schema as it is: every guard holds.
--   B. Upstream's migration run over it: every guard is GONE (so the fixture
--      really exercises it; a guard that cannot be seen to go would let this
--      file pass without it).
--   C. LiTT's guards migration run after it: every guard holds again.
--
-- Runs in CI with the performance.*.sql loop (.github/workflows/schema-drift.yml);
-- skillsGuards.postgres.test.ts runs the same file against a disposable
-- container. Synthetic data only; everything rolls back.

create function pg_temp.skills_fixture() returns void language plpgsql as $$
declare
  org uuid := gen_random_uuid(); ws uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid(); creator uuid := gen_random_uuid();
  teammate uuid := gen_random_uuid(); pupil uuid := gen_random_uuid();
  gone uuid := gen_random_uuid();
  matter_project uuid := gen_random_uuid(); gone_project uuid := gen_random_uuid(); matter uuid;
  doc_project uuid := gen_random_uuid(); doc uuid := gen_random_uuid(); v1 uuid; revision uuid;
  purge_org uuid := gen_random_uuid(); purge_project uuid := gen_random_uuid();
begin
  insert into auth.users(id,email) values
    (owner_id,owner_id||'@example.test'),(creator,creator||'@example.test'),
    (teammate,teammate||'@example.test'),(pupil,pupil||'@example.test'),(gone,gone||'@example.test');
  insert into public.organizations(id,name,created_by,kind) values(org,'Synthetic firm',owner_id,'team');
  insert into public.org_members(org_id,user_id,role) values
    (org,owner_id,'owner'),(org,creator,'member'),(org,teammate,'member'),(org,pupil,'member');
  insert into public.workspaces(id,organization_id,name) values(ws,org,'Synthetic workspace');
  -- A private matter whose project the organization's owner is not on.
  insert into public.projects(id,user_id,org_id,name,visibility)
    values(matter_project,creator,org,'Matter','organization');
  insert into public.matters(workspace_id,project_id,name,visibility)
    values(ws,matter_project,'Private matter','private') returning id into matter;
  insert into public.matter_memberships(matter_id,user_id,role) values
    (matter,creator,'matter_owner'),(matter,teammate,'editor');
  set local session_replication_role = replica;
  update public.projects set visibility='organization' where id=matter_project;
  set local session_replication_role = origin;
  -- A matter whose creator is no longer a member.
  insert into public.projects(id,user_id,org_id,name,visibility) values(gone_project,gone,org,'Former member matter','private');
  insert into public.matters(workspace_id,project_id,name,visibility) values(ws,gone_project,'Former member matter','private');
  -- A person in training.
  insert into public.training_mentors(org_id,user_id) values(org,teammate);
  insert into public.training_pupils(org_id,trainee_user_id,mentor_user_id) values(org,pupil,teammate);
  -- A document with text, in a plain project.
  insert into public.projects(id,org_id,user_id,name) values(doc_project,org,owner_id,'Plain project');
  insert into public.documents(id,org_id,project_id,user_id,status) values(doc,org,doc_project,owner_id,'ready');
  v1 := (public.create_document_version(doc,'{"filename":"convenio-sintetico.docx","storage_path":"a.docx","file_type":"docx"}',true)->>'id')::uuid;
  select text_revision into revision from public.document_versions where id=v1;
  perform public.publish_document_text(v1,revision,'Cláusula de confidencialidad sintética','hash',0);
  -- An organization past its purge date, with a project.
  insert into public.organizations(id,name,created_by,kind) values(purge_org,'Synthetic expired firm',owner_id,'team');
  insert into public.projects(id,org_id,user_id,name) values(purge_project,purge_org,owner_id,'Expired firm project');
  update public.organizations set deleted_at=now()-interval '40 days',purge_after=now()-interval '1 day' where id=purge_org;
  perform set_config('litt.org',org::text,true);
  perform set_config('litt.owner',owner_id::text,true);
  perform set_config('litt.creator',creator::text,true);
  perform set_config('litt.pupil',pupil::text,true);
  perform set_config('litt.matter_project',matter_project::text,true);
  perform set_config('litt.gone_project',gone_project::text,true);
  perform set_config('litt.doc',doc::text,true);
  perform set_config('litt.doc_project',doc_project::text,true);
  perform set_config('litt.purge_org',purge_org::text,true);
  perform set_config('litt.purge_project',purge_project::text,true);
end;
$$;

-- What each guard is, as one function returning the names of the guards that
-- do NOT hold right now. Empty = every guard holds.
create function pg_temp.skills_guards_broken() returns text[] language plpgsql as $$
declare
  org uuid := current_setting('litt.org')::uuid; owner_id uuid := current_setting('litt.owner')::uuid;
  creator uuid := current_setting('litt.creator')::uuid; pupil uuid := current_setting('litt.pupil')::uuid;
  doc uuid := current_setting('litt.doc')::uuid; doc_project uuid := current_setting('litt.doc_project')::uuid;
  broken text[] := '{}'; r jsonb; failed boolean; purged integer; n integer; sig text;
  stamp timestamptz; inv uuid; share uuid; pb uuid; old_mail text; new_mail text; uid uuid;
begin
  -- purge_expired_organizations: no organization is ever deleted.
  -- Upstream's version deletes the firm's content and then the firm; the
  -- organizations_no_team_delete trigger (C5) refuses the last step, so it
  -- raises instead of returning 0 and the purge job fails on every run.
  begin purged := public.purge_expired_organizations(10);
  exception when others then purged := -1; end;
  if purged <> 0 or not exists(select 1 from public.organizations where id=current_setting('litt.purge_org')::uuid)
     or not exists(select 1 from public.projects where id=current_setting('litt.purge_project')::uuid) then
    broken := broken || 'purge_expired_organizations: a firm past its purge date is not deleted, and the purge returns 0 without failing'::text; end if;

  -- document_text_access / find_document_text: a document in the papelera has no readable text.
  update public.documents set trashed_at=now(),trashed_by=owner_id,trashed_via='web' where id=doc;
  if public.document_text_access(doc,owner_id::text,'') then
    broken := broken || 'document_text_access: the text of a trashed document is not readable'::text; end if;
  r := public.find_document_text(owner_id::text,'',org::text,'project','confidencialidad',doc_project);
  if jsonb_array_length(r->'matches') <> 0 then
    broken := broken || 'find_document_text: a trashed document is not found by text search'::text; end if;
  update public.documents set trashed_at=null,trashed_by=null,trashed_via=null where id=doc;
  r := public.find_document_text(owner_id::text,'',org::text,'project','confidencialidad',doc_project);
  if jsonb_array_length(r->'matches') <> 1 or not (r->'coverage') ? 'search_incomplete' then
    broken := broken || 'find_document_text: bounded search reports whether it finished (coverage.search_incomplete)'::text; end if;

  -- org_members_departure_items (read before the assignment below, which gives the matter a new owner): a departing creator's private matter is not a departure item.
  if exists(select 1 from public.org_members_departure_items(org,array[creator])
            where kind='project' and item_id=current_setting('litt.matter_project')::uuid) then
    broken := broken || 'org_members_departure_items: the matter stays with its team when its creator leaves'::text; end if;

  -- assign_org_departure_item: a pupil is not handed a departing member's matter.
  failed := false;
  begin
    perform public.assign_org_departure_item(org,'project',current_setting('litt.matter_project')::uuid,pupil,owner_id);
  exception when sqlstate 'LT004' then failed := true; end;
  if not failed then broken := broken || 'assign_org_departure_item: a person in training is not assigned a matter (LT004)'::text; end if;

  -- ownerless_org_item_ids: a private matter is never offered as an ownerless item.
  if exists(select 1 from public.ownerless_org_item_ids(array[org]) where kind='project' and item_id=current_setting('litt.gone_project')::uuid) then
    broken := broken || 'ownerless_org_item_ids: a former member''s private matter is not offered as ownerless'::text; end if;

  -- handle_user_email_updated: a changed address cancels pending invitations and its playbook shares follow it.
  uid := gen_random_uuid(); old_mail := uid||'-old@example.test'; new_mail := uid||'-new@example.test';
  insert into auth.users(id,email) values(uid,old_mail);
  insert into public.org_invitations(org_id,email,invited_by,status) values(org,new_mail,owner_id,'pending') returning id into inv;
  insert into public.playbooks(user_id,name,content_json) values(owner_id,'Synthetic playbook','{}'::jsonb) returning id into pb;
  insert into public.playbook_shares(playbook_id,shared_by_user_id,shared_with_email,role) values(pb,owner_id,old_mail,'viewer');
  update auth.users set email = new_mail where id = uid;
  if exists(select 1 from public.org_invitations where id=inv and status='pending') then
    broken := broken || 'handle_user_email_updated: a pending invitation to the new address is cancelled'::text; end if;
  if not exists(select 1 from public.playbook_shares where playbook_id=pb and shared_with_email=new_mail) then
    broken := broken || 'handle_user_email_updated: playbook shares follow the changed address'::text; end if;

  -- replace_mike_skills: each entry keeps its own source commit, source and approval provenance.
  perform public.replace_mike_skills(repeat('a',40),
    jsonb_build_array(jsonb_build_object('skill_key','guard-skill','distribution','addon','title','Guard skill','type','assistant',
      'source_commit',repeat('b',40),'source','owned','approval_provenance','firm approval','prompt_md','x','content_hash',repeat('c',64))));
  if not exists(select 1 from public.mike_skills where skill_key='guard-skill'
                and source_commit=repeat('b',40) and source='owned' and approval_provenance='firm approval') then
    broken := broken || 'replace_mike_skills: an entry keeps its own source commit, source and approval provenance'::text; end if;

  -- create_upload_session: only the quota-aware signature exists (no 7-argument overload).
  select count(*) into n from pg_proc p join pg_namespace s on s.oid=p.pronamespace
    where s.nspname='public' and p.proname='create_upload_session';
  if n <> 1 then broken := broken || 'create_upload_session: only the storage-quota signature exists'::text; end if;
  return broken;
end;
$$;

-- A. The schema as it is: every guard holds.
begin;
select pg_temp.skills_fixture();
do $$
declare broken text[] := pg_temp.skills_guards_broken();
begin
  assert coalesce(array_length(broken,1),0) = 0, 'guarded schema: broken guards: ' || array_to_string(broken,'; ');
end;
$$;
rollback;

-- B + C. Upstream's migration run over it loses every guard; LiTT's guards
-- migration after it restores them all. find_document_text had its ten former
-- arguments then: the later signature goes first, or there would be two.
begin;
select pg_temp.skills_fixture();
drop function public.find_document_text(text,text,text,text,text,uuid,uuid,uuid,integer,integer,uuid[],uuid[]);
\ir ../../../migrations/20261210_02_rename_workflows_to_skills.sql
do $$
declare broken text[] := pg_temp.skills_guards_broken();
begin
  -- Each of these must be seen to go, or the fixture does not exercise it.
  assert array_length(broken,1) = 11, 'control: upstream 20261210_02 alone must lose all eleven guards, lost: ' || coalesce(array_to_string(broken,'; '),'none');
end;
$$;
\ir ../../../migrations/20261215_01_litt_skills_guards.sql
do $$
declare broken text[] := pg_temp.skills_guards_broken();
begin
  assert coalesce(array_length(broken,1),0) = 0, 'after 20261215_01: broken guards: ' || array_to_string(broken,'; ');
end;
$$;
-- The folder filter redefines find_document_text: its guards hold there too.
\ir ../../../migrations/20261224_04_litt_search_folder_filter.sql
do $$
declare broken text[] := pg_temp.skills_guards_broken();
begin
  assert coalesce(array_length(broken,1),0) = 0, 'after 20261224_04: broken guards: ' || array_to_string(broken,'; ');
end;
$$;
rollback;
