-- Migration date: 2026-12-09
--
-- Who carries an asunto (projects.user_id) can change while the person stays in
-- the firm: a firm owner or admin names another current member. One database
-- call, under the organization lock departures and membership changes take, so
-- the carrier, the matter's team and the access of the previous carrier move
-- together or not at all.
--
-- A matter (iguala or any asunto with a matters row): the new carrier ends as
-- matter_owner and the previous carrier stays on the team as editor; the
-- triggers on matter_memberships keep the project's access in step.
-- Any other asunto: the new carrier is the creator, which is what ownership
-- gives; the previous carrier keeps the access grants they had and, when the
-- asunto is private and they had none, becomes editor (nobody is removed).
-- Chats and documents are not touched.
--
-- Errors: P0002 the asunto is unknown to the actor; 42501 the actor is a member
-- but neither owner nor admin; LT004 the target is in training; 22023 the target is not a current member (or is
-- deleting their account) or already carries the asunto.
create or replace function public.change_project_carrier(
  p_actor_id uuid,
  p_project_id uuid,
  p_target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  project_org uuid; previous uuid; project_visibility text; archived timestamptz;
  actor_role text; previous_role text; matter uuid;
begin
  select p.org_id, p.user_id, p.visibility, p.archived_at
    into project_org, previous, project_visibility, archived
  from public.projects p where p.id = p_project_id;
  if project_org is null or archived is not null then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  perform 1 from public.organizations
  where id = project_org and deleted_at is null and kind = 'team' for update;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  select m.role into actor_role from public.org_members m
  where m.org_id = project_org and m.user_id = p_actor_id;
  if actor_role is null then raise exception 'Not found' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'admin') then
    raise exception 'Only an organization owner or admin can change who carries an asunto'
      using errcode = '42501';
  end if;
  -- The actor must be able to open the asunto (a private one, or an iguala's, is not
  -- opened by a role alone) and must not be in training: the service asks the same.
  if public.project_access_role(p_project_id, previous, project_org, p_actor_id::text,
       (select p.email from public.user_profiles p where p.user_id = p_actor_id)) is null then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if public.matter_member_in_training(project_org, p_actor_id) then
    raise exception 'Only an organization owner or admin can change who carries an asunto'
      using errcode = '42501';
  end if;
  if p_target_user_id is null
     or not exists (select 1 from public.org_members m
                    where m.org_id = project_org and m.user_id = p_target_user_id)
     or exists (select 1 from public.user_profiles p
                where p.user_id = p_target_user_id and p.account_deletion_requested_at is not null)
     or p_target_user_id is not distinct from previous then
    raise exception 'The new carrier must be another current member of the organization'
      using errcode = '22023';
  end if;
  if public.matter_member_in_training(project_org, p_target_user_id) then
    raise exception 'A person in training cannot carry an asunto' using errcode = 'LT004';
  end if;
  perform 1 from public.projects where id = p_project_id for update;
  select mt.id into matter from public.matters mt where mt.project_id = p_project_id for update;

  update public.projects set user_id = p_target_user_id where id = p_project_id;
  -- The creator is always an owner: an override of theirs is redundant now.
  delete from public.project_org_access_overrides
  where project_id = p_project_id and user_id = p_target_user_id;

  if matter is not null then
    insert into public.matter_memberships(matter_id, user_id, role, status)
    values (matter, p_target_user_id, 'matter_owner', 'active')
    on conflict (matter_id, user_id) do update set role = 'matter_owner', status = 'active';
    if previous is not null then
      insert into public.matter_memberships(matter_id, user_id, role, status)
      values (matter, previous, 'editor', 'active')
      on conflict (matter_id, user_id) do update set role = 'editor', status = 'active';
    end if;
  elsif previous is not null and project_visibility is distinct from 'organization' then
    select m.role into previous_role from public.org_members m
    where m.org_id = project_org and m.user_id = previous;
    if previous_role is not null
       and not exists (select 1 from public.project_org_access_overrides o
                       where o.project_id = p_project_id and o.user_id = previous) then
      insert into public.project_org_access_overrides(project_id, org_id, user_id, role, assigned_by)
      values (p_project_id, project_org, previous, 'editor', p_actor_id);
    end if;
  end if;

  insert into public.audit_events(user_id, org_id, action, surface, project_id, detail)
  values (p_actor_id, project_org, 'project.owner_changed', 'project', p_project_id,
    jsonb_build_object('org_id', project_org, 'project_id', p_project_id,
      'matter_id', matter, 'previous_user_id', previous, 'target_user_id', p_target_user_id));

  return jsonb_build_object('project_id', p_project_id, 'matter_id', matter,
    'previous_user_id', previous, 'owner_user_id', p_target_user_id);
end;
$$;

revoke all on function public.change_project_carrier(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.change_project_carrier(uuid, uuid, uuid) to service_role;
