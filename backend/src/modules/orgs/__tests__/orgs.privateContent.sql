-- Run against a migrated LOCAL database with psql -v ON_ERROR_STOP=1 -f ... .
-- All fixtures are rolled back, even on error.
begin;
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception '%',message; end if; end; $$;

do $$
declare
  owner_id uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); member_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); personal_org uuid;
  project uuid:=gen_random_uuid(); workflow uuid:=gen_random_uuid(); chat uuid:=gen_random_uuid(); review uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
  personal_doc uuid:=gen_random_uuid(); foreign_doc uuid:=gen_random_uuid(); attached_doc uuid:=gen_random_uuid();
  item record; before_count integer;
begin
  insert into auth.users(id,email) values(owner_id,owner_id||'@example.test'),(admin_id,admin_id||'@example.test'),(member_id,member_id||'@example.test'),(outsider_id,outsider_id||'@example.test');
  insert into public.organizations(id,name,created_by,kind) values(org,'Private access test',owner_id,'team'),(other_org,'Other organization',outsider_id,'team');
  insert into public.org_members(org_id,user_id,role) values(org,owner_id,'owner'),(org,admin_id,'admin'),(org,member_id,'member'),(other_org,outsider_id,'owner');
  select id into personal_org from public.organizations where kind='personal' and created_by=member_id limit 1;
  perform pg_temp.assert_true(personal_org is not null,'fixture has a personal workspace');
  insert into public.projects(id,org_id,user_id,name) values(project,org,member_id,'Private project');
  insert into public.workflows(id,org_id,user_id,title,type) values(workflow,org,member_id,'Private workflow','assistant');
  insert into public.chats(id,org_id,user_id,title) values(chat,org,member_id,'Private chat');
  insert into public.documents(id,org_id,user_id) values(doc,org,member_id),(personal_doc,personal_org,member_id),(foreign_doc,other_org,outsider_id),(attached_doc,org,member_id);
  insert into public.tabular_reviews(id,org_id,user_id,title,document_ids) values(review,org,member_id,'Private review',jsonb_build_array(attached_doc::text,personal_doc::text,foreign_doc::text));

  -- LiTT (C2, 20261023_10): no standing owner or admin access to members' private content. Upstream's opening, listing and audit
  -- features were removed on purpose, so this asserts the refusal on the final schema. Nothing here is replayed from a migration.
  perform pg_temp.assert_true(not can_access_org_private_content(org,owner_id),'owners have no standing access');
  perform pg_temp.assert_true(not can_access_org_private_content(org,admin_id),'admins have no standing access');
  perform pg_temp.assert_true(not can_access_org_private_content(org,member_id),'members excluded');
  perform pg_temp.assert_true(not can_access_org_private_content(personal_org,member_id),'personal owners excluded');
  perform pg_temp.assert_true(project_access_role(project,member_id,org,owner_id::text,'') is null,'an owner has no role on a member private project');
  perform pg_temp.assert_true(org_private_access_role(org,'project',project,owner_id::text) is null,'no opening grants a role');
  perform pg_temp.assert_true(not org_private_document_access(org,doc,owner_id::text),'no standing document access');
  begin perform list_org_private_content(org,owner_id); raise exception 'owner listed private content'; exception when insufficient_privilege then null; end;
  begin perform open_org_private_content(org,owner_id,'document',doc); raise exception 'owner opened private content'; exception when insufficient_privilege then null; end;

  -- Even the recorded permission flag (set by the owner, or directly) does not turn the feature on.
  perform set_org_private_content_permission(org,owner_id,admin_id,true);
  update org_members set can_access_private_content=true where org_id=org and user_id=owner_id;
  perform pg_temp.assert_true(not can_access_org_private_content(org,admin_id),'a granted permission flag opens nothing (admin)');
  perform pg_temp.assert_true(not can_access_org_private_content(org,owner_id),'a granted permission flag opens nothing (owner)');
  begin perform open_org_private_content(org,admin_id,'project',project); raise exception 'admin opened private content'; exception when insufficient_privilege then null; end;
  perform pg_temp.assert_true((select count(*)=0 from org_private_content_access where org_id=org),'no opening was recorded');
  perform pg_temp.assert_true((select count(*)=0 from audit_events where org_id=org and action='org.private_content.opened'),'no opening was audited');

  perform pg_temp.assert_true(not has_table_privilege('authenticated','org_private_content_access','INSERT'),'browser cannot self grant');
  perform pg_temp.assert_true(not has_function_privilege('authenticated','open_org_private_content(uuid,uuid,text,uuid)','EXECUTE'),'browser cannot impersonate actor');
  perform pg_temp.assert_true(not has_function_privilege('anon','list_org_private_content(uuid,uuid,integer,integer,text)','EXECUTE'),'anonymous cannot list');
end; $$;
rollback;
