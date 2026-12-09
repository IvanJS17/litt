-- Migration date: 2026-12-09
--
-- Nobody in training ends up carrying an asunto by any path. Every handover of a
-- project (a member's departure, the recovery of archived work with `assign_to`,
-- account deletion) goes through assign_org_departure_item, which now refuses a
-- person with a training stage in the organization (SQLSTATE LT004). Workflows,
-- chats, reviews and documents are handed over as before. change_project_carrier
-- (20261209_03) refuses them the same way.
create or replace function public.assign_org_departure_item(p_org_id uuid,p_kind text,p_item_id uuid,p_to_user_id uuid,p_actor_id uuid)
returns void language plpgsql set search_path = public as $$
declare target_email text; target_role text; visibility text;
begin
  select m.role,p.email into target_role,target_email from public.org_members m
    join public.user_profiles p on p.user_id=m.user_id where m.org_id=p_org_id and m.user_id=p_to_user_id;
  if not found then raise exception 'Choose a current organization member' using errcode='23514'; end if;
  if p_kind='project' then
    -- A person in training never ends up carrying an asunto (SQLSTATE LT004).
    if exists(select 1 from public.training_stages ts where ts.org_id=p_org_id and ts.trainee_user_id=p_to_user_id) then
      raise exception 'A person in training cannot carry an asunto' using errcode='LT004'; end if;
    select p.visibility into visibility from public.projects p where p.id=p_item_id and p.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.project_org_access_overrides(project_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(project_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='workflow' then
    select w.visibility into visibility from public.workflows w where w.id=p_item_id and w.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.workflow_org_access_overrides(workflow_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(workflow_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='chat' then
    insert into public.chat_access_grants(chat_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(chat_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='tabular_review' then
    insert into public.tabular_review_access_grants(tabular_review_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(tabular_review_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='document' then
    update public.documents set user_id=p_to_user_id,library_folder_id=null where id=p_item_id and org_id=p_org_id;
  else raise exception 'Unknown item kind' using errcode='23514'; end if;
end;
$$;
