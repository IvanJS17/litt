-- Migration date: 2026-12-09
--
-- An iguala (retainer) can be created from the app.
--
-- Until now no application path inserted a row in public.matters (nor in
-- public.workspaces): the retainer features hung from a matter that only test
-- SQL could create. A person says "asunto" for a project; an iguala is that
-- project bound to a PRIVATE matter with a team, marked as a retainer.
--
-- 1. create_retainer_matter(actor, project, team): one transaction that
--    finds (or creates, once per firm) the firm's workspace, inserts the
--    private retainer matter bound to the project, writes the team and
--    records the audit events. The existing triggers make the project private
--    and write each member's project role (20261107_70, 20261126_01).
--    Who: an organization owner or admin who reaches the project, or the
--    project's owner; never a person in training. Errors:
--      P0002 unknown to the actor; 42501 not allowed (hint retainer_forbidden
--      or retainer_trainee); 55000 the project already has a matter (hint
--      matter_exists); 22023 the team is not valid (hint matter_team_invalid
--      or matter_team_owner_missing or matter_team_project_owner_missing or
--      matter_team_trainee_owner: a person in training is never Responsable).
-- 2. set_matter_team(actor, matter, team): the matter's active owner replaces
--    the team (people added, changed, removed) in one transaction; the matter
--    keeps at least one active owner. Errors as above; 42501 hint
--    matter_owner_required.
--
-- Both take the organization fence that departures and membership changes
-- take, are callable by service_role only, and write insert-only audit
-- events (matter.created, matter.retainer_marked, matter.team_changed) with
-- ids only: no title.
-- Re-runnable: create or replace.

-- The one question «is this person in training in this firm?» in SQL. Every
-- function that writes role 'matter_owner' in matter_memberships asks it (a
-- guard in backend/src/__tests__ walks schema.sql and fails otherwise). Same
-- definition as resolveTrainingStage: a stage in the firm.
create or replace function public.matter_member_in_training(p_org_id uuid, p_user_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (select 1 from public.training_stages t
                 where t.org_id = p_org_id and t.trainee_user_id = p_user_id);
$$;

revoke all on function public.matter_member_in_training(uuid, uuid) from public, anon, authenticated;


create or replace function public.matter_team_validate(
  p_org_id uuid,
  p_team jsonb
)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  item jsonb; member uuid; member_role text; seen uuid[] := '{}';
  owners integer := 0; result jsonb := '[]'::jsonb;
begin
  if p_team is null or jsonb_typeof(p_team) <> 'array'
     or jsonb_array_length(p_team) = 0 or jsonb_array_length(p_team) > 60 then
    raise exception 'The team is not valid' using errcode = '22023', hint = 'matter_team_invalid';
  end if;
  for item in select * from jsonb_array_elements(p_team) loop
    begin
      member := (item ->> 'user_id')::uuid;
    exception when others then
      raise exception 'The team is not valid' using errcode = '22023', hint = 'matter_team_invalid';
    end;
    member_role := item ->> 'role';
    if member is null or member = any(seen)
       or member_role is null
       or member_role not in ('matter_owner', 'editor', 'viewer')
       or not exists (select 1 from public.org_members m
                      where m.org_id = p_org_id and m.user_id = member)
       or exists (select 1 from public.user_profiles p
                  where p.user_id = member and p.account_deletion_requested_at is not null) then
      raise exception 'The team is not valid' using errcode = '22023', hint = 'matter_team_invalid';
    end if;
    -- A person in training is never Responsable: their most is editing
    -- (the rule of adding a person from a request, assign_trainee).
    if member_role = 'matter_owner'
       and public.matter_member_in_training(p_org_id, member) then
      raise exception 'A person in training cannot be the owner of a retainer'
        using errcode = '22023', hint = 'matter_team_trainee_owner';
    end if;
    seen := seen || member;
    if member_role = 'matter_owner' then owners := owners + 1; end if;
    result := result || jsonb_build_array(jsonb_build_object('user_id', member, 'role', member_role));
  end loop;
  if owners = 0 then
    raise exception 'The team needs an owner' using errcode = '22023', hint = 'matter_team_owner_missing';
  end if;
  return result;
end;
$$;

revoke all on function public.matter_team_validate(uuid, jsonb) from public, anon, authenticated;

create or replace function public.create_retainer_matter(
  p_actor_id uuid,
  p_project_id uuid,
  p_team jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  proj record; actor_role text; workspace uuid; org_name text;
  new_matter uuid; team jsonb; member jsonb;
begin
  select p.id, p.user_id, p.org_id, p.name, p.cm_number, p.practice,
         p.visibility, p.archived_at
    into proj from public.projects p where p.id = p_project_id;
  if not found or proj.org_id is null or proj.archived_at is not null then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  -- The organization fence that departures and membership changes take.
  select o.name into org_name from public.organizations o
  where o.id = proj.org_id and o.deleted_at is null and o.kind = 'team' for update;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  select m.role into actor_role from public.org_members m
  where m.org_id = proj.org_id and m.user_id = p_actor_id;
  if actor_role is null then raise exception 'Not found' using errcode = 'P0002'; end if;

  if public.matter_member_in_training(proj.org_id, p_actor_id) then
    raise exception 'People in training cannot mark a retainer'
      using errcode = '42501', hint = 'retainer_trainee';
  end if;
  -- The project's owner, or an organization owner or admin who reaches the
  -- project: it is open to the firm, or they hold an owner/editor role on it.
  if proj.user_id is distinct from p_actor_id and not (
       actor_role in ('owner', 'admin')
       and not exists (select 1 from public.project_org_access_overrides o
                       where o.project_id = proj.id and o.user_id = p_actor_id
                         and o.role = 'deny')
       and (proj.visibility = 'organization'
            or exists (select 1 from public.project_org_access_overrides o
                       where o.project_id = proj.id and o.user_id = p_actor_id
                         and o.role in ('owner', 'editor')))
     ) then
    raise exception 'Only the owner of the project or a firm owner or admin can mark a retainer'
      using errcode = '42501', hint = 'retainer_forbidden';
  end if;

  perform 1 from public.projects where id = proj.id for update;
  if exists (select 1 from public.matters mt where mt.project_id = proj.id) then
    raise exception 'The project already has a matter'
      using errcode = '55000', hint = 'matter_exists';
  end if;

  team := public.matter_team_validate(proj.org_id, p_team);
  -- Whoever owns the project and is still in the firm stays on the team.
  if exists (select 1 from public.org_members m
             where m.org_id = proj.org_id and m.user_id = proj.user_id)
     and not exists (select 1 from jsonb_array_elements(team) e
                     where (e ->> 'user_id')::uuid = proj.user_id) then
    raise exception 'The owner of the project must be on the team'
      using errcode = '22023', hint = 'matter_team_project_owner_missing';
  end if;

  -- The firm's workspace: the app never created one, so the first iguala does.
  select w.id into workspace from public.workspaces w
  where w.organization_id = proj.org_id order by w.created_at, w.id limit 1;
  if workspace is null then
    insert into public.workspaces(organization_id, name, created_by)
    values (proj.org_id, coalesce(nullif(btrim(org_name), ''), 'Despacho'), p_actor_id)
    returning id into workspace;
  end if;

  insert into public.matters(workspace_id, project_id, name, cm_number, practice,
                             status, visibility, is_retainer, created_by)
  values (workspace, proj.id, proj.name, proj.cm_number, proj.practice,
          'open', 'private', true, p_actor_id)
  returning id into new_matter;

  -- Owners first, so the matter is never without one.
  for member in
    select e from jsonb_array_elements(team) e
    order by (e ->> 'role') <> 'matter_owner', e ->> 'user_id'
  loop
    insert into public.matter_memberships(matter_id, user_id, role, status)
    values (new_matter, (member ->> 'user_id')::uuid, member ->> 'role', 'active');
  end loop;

  insert into public.audit_events(user_id, org_id, action, surface, project_id, detail)
  values (p_actor_id, proj.org_id, 'matter.created', 'matter', proj.id,
    jsonb_build_object('matter_id', new_matter, 'project_id', proj.id, 'team', team));
  insert into public.audit_events(user_id, org_id, action, surface, project_id, detail)
  values (p_actor_id, proj.org_id, 'matter.retainer_marked', 'matter', proj.id,
    jsonb_build_object('matter_id', new_matter));

  return jsonb_build_object('matter_id', new_matter, 'project_id', proj.id,
    'is_retainer', true, 'workspace_id', workspace);
end;
$$;

revoke all on function public.create_retainer_matter(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_retainer_matter(uuid, uuid, jsonb) to service_role;

create or replace function public.set_matter_team(
  p_actor_id uuid,
  p_matter_id uuid,
  p_team jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  matter record; team jsonb; member jsonb;
  added jsonb := '[]'::jsonb; changed jsonb := '[]'::jsonb; removed jsonb := '[]'::jsonb;
  existing record;
begin
  select mt.id, mt.project_id, mt.visibility, w.organization_id as org_id
    into matter
  from public.matters mt join public.workspaces w on w.id = mt.workspace_id
  where mt.id = p_matter_id;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  perform 1 from public.organizations
  where id = matter.org_id and deleted_at is null and kind = 'team' for update;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  perform 1 from public.org_members m
  where m.org_id = matter.org_id and m.user_id = p_actor_id;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  perform 1 from public.matter_memberships mm
  where mm.matter_id = p_matter_id and mm.user_id = p_actor_id
    and mm.status = 'active';
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  if matter.visibility <> 'private' then
    raise exception 'Only a private matter has a team' using errcode = '55000', hint = 'matter_not_private';
  end if;
  if public.matter_member_in_training(matter.org_id, p_actor_id) then
    raise exception 'People in training cannot change the team of a retainer'
      using errcode = '42501', hint = 'retainer_trainee';
  end if;
  perform 1 from public.matter_memberships mm
  where mm.matter_id = p_matter_id and mm.user_id = p_actor_id
    and mm.status = 'active' and mm.role = 'matter_owner';
  if not found then
    raise exception 'Only the matter owner can change the team'
      using errcode = '42501', hint = 'matter_owner_required';
  end if;
  perform 1 from public.matters where id = p_matter_id for update;

  team := public.matter_team_validate(matter.org_id, p_team);

  -- Owners first (a new owner is written before an old one is demoted).
  for member in
    select e from jsonb_array_elements(team) e
    order by (e ->> 'role') <> 'matter_owner', e ->> 'user_id'
  loop
    select mm.role, mm.status into existing from public.matter_memberships mm
    where mm.matter_id = p_matter_id and mm.user_id = (member ->> 'user_id')::uuid;
    if not found or existing.status <> 'active' then
      added := added || jsonb_build_array(member);
    elsif existing.role <> member ->> 'role' then
      changed := changed || jsonb_build_array(member);
    end if;
    insert into public.matter_memberships(matter_id, user_id, role, status)
    values (p_matter_id, (member ->> 'user_id')::uuid, member ->> 'role', 'active')
    on conflict (matter_id, user_id) do update
      set role = excluded.role, status = 'active'
      where public.matter_memberships.role is distinct from excluded.role
         or public.matter_memberships.status is distinct from 'active';
  end loop;

  for existing in
    select mm.user_id from public.matter_memberships mm
    where mm.matter_id = p_matter_id and mm.status = 'active'
      and not exists (select 1 from jsonb_array_elements(team) e
                      where (e ->> 'user_id')::uuid = mm.user_id)
    order by mm.user_id
  loop
    update public.matter_memberships set status = 'revoked'
    where matter_id = p_matter_id and user_id = existing.user_id;
    removed := removed || jsonb_build_array(jsonb_build_object('user_id', existing.user_id));
  end loop;

  insert into public.audit_events(user_id, org_id, action, surface, project_id, detail)
  values (p_actor_id, matter.org_id, 'matter.team_changed', 'matter', matter.project_id,
    jsonb_build_object('matter_id', p_matter_id, 'added', added,
      'changed', changed, 'removed', removed));

  return jsonb_build_object('matter_id', p_matter_id, 'team', team);
end;
$$;

revoke all on function public.set_matter_team(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.set_matter_team(uuid, uuid, jsonb) to service_role;

-- Succession and naming a matter owner (20261107_70) now skip a person in
-- training: on a departure the next valid candidate is promoted, and with none
-- the matter stays without an owner and is listed for an admin; naming a pupil
-- is refused (matter_team_trainee_owner).
create or replace function public.matter_succession_on_departure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  active boolean; successor uuid; actor uuid; matter record; heir uuid; reason text;
begin
  if not public.org_is_team(old.org_id) then return old; end if;
  -- cleanup_removed_org_member_overrides has already locked this row.
  select deleted_at is null into active from public.organizations where id = old.org_id;
  if not found then return old; end if;
  if active then
    successor := coalesce(nullif(current_setting('mike.departure_successor', true), '')::uuid,
      public.org_default_departure_successor(old.org_id, array[old.user_id]));
    actor := coalesce(nullif(current_setting('mike.departure_actor', true), '')::uuid, successor);
  end if;
  for matter in
    select mt.id, mt.visibility
    from public.matters mt
    join public.workspaces w on w.id = mt.workspace_id
    join public.matter_memberships mm on mm.matter_id = mt.id
    where w.organization_id = old.org_id
      and mm.user_id = old.user_id
      and mm.status = 'active'
    order by mt.id
    for update of mt
  loop
    update public.matter_memberships set status = 'revoked'
    where matter_id = matter.id and user_id = old.user_id;
    -- Public matters keep their own rules.
    if matter.visibility <> 'private' or not active then continue; end if;
    if exists (
      select 1 from public.matter_memberships mm
      join public.org_members m on m.org_id = old.org_id and m.user_id = mm.user_id
      where mm.matter_id = matter.id and mm.role = 'matter_owner' and mm.status = 'active'
        and mm.user_id <> old.user_id
    ) then
      continue;
    end if;
    select mm.user_id into heir
    from public.matter_memberships mm
    join public.org_members m on m.org_id = old.org_id and m.user_id = mm.user_id
    where mm.matter_id = matter.id and mm.status = 'active'
      and mm.user_id <> old.user_id and mm.role in ('editor', 'viewer')
      and not public.matter_member_in_training(old.org_id, mm.user_id)
    order by case mm.role when 'editor' then 0 else 1 end, mm.created_at, mm.user_id
    limit 1;
    if heir is not null then
      reason := 'team_member_promoted';
      update public.matter_memberships set role = 'matter_owner'
      where matter_id = matter.id and user_id = heir;
    elsif successor is not null and successor <> old.user_id
          and not public.matter_member_in_training(old.org_id, successor)
          and exists (select 1 from public.org_members m
                      where m.org_id = old.org_id and m.user_id = successor) then
      heir := successor;
      reason := 'departure_successor';
      insert into public.matter_memberships(matter_id, user_id, role, status)
      values (matter.id, heir, 'matter_owner', 'active')
      on conflict (matter_id, user_id) do update set role = 'matter_owner', status = 'active';
    else
      -- Listed by list_matters_without_owner until someone is named.
      continue;
    end if;
    insert into public.audit_events(user_id, org_id, action, surface, detail)
    values (actor, old.org_id, 'matter.owner_succeeded', 'organization',
      jsonb_build_object('org_id', old.org_id, 'matter_id', matter.id,
        'target_user_id', heir, 'reason', reason));
    heir := null;
  end loop;
  return old;
end;
$$;

create or replace function public.assign_matter_owner(
  p_actor_id uuid,
  p_matter_id uuid,
  p_target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  matter_org uuid; actor_role text; last_owner uuid;
begin
  select w.organization_id into matter_org
  from public.matters mt join public.workspaces w on w.id = mt.workspace_id
  where mt.id = p_matter_id;
  if matter_org is null then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  -- The organization fence that departures and membership changes take.
  perform 1 from public.organizations
  where id = matter_org and deleted_at is null and kind = 'team' for update;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  select m.role into actor_role from public.org_members m
  where m.org_id = matter_org and m.user_id = p_actor_id;
  if actor_role is null then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if actor_role not in ('owner', 'admin') then
    raise exception 'Only an organization owner or admin can name a matter owner'
      using errcode = '42501';
  end if;
  if p_target_user_id is null
     or not exists (select 1 from public.org_members m
                    where m.org_id = matter_org and m.user_id = p_target_user_id)
     or exists (select 1 from public.user_profiles p
                where p.user_id = p_target_user_id and p.account_deletion_requested_at is not null) then
    raise exception 'The new matter owner must be a current member of the organization'
      using errcode = '22023';
  end if;
  -- A person in training is never Responsable (the rule of the team step).
  if public.matter_member_in_training(matter_org, p_target_user_id) then
    raise exception 'A person in training cannot be the owner of a retainer'
      using errcode = '22023', hint = 'matter_team_trainee_owner';
  end if;
  perform 1 from public.matters where id = p_matter_id for update;

  -- Only a matter left without an owner can be given one: naming never
  -- displaces an active owner, so it cannot take a matter from its team.
  if public.matter_has_active_owner(p_matter_id) then
    raise exception 'The matter already has an active owner'
      using errcode = '55000';
  end if;

  select mm.user_id into last_owner from public.matter_memberships mm
  where mm.matter_id = p_matter_id and mm.role = 'matter_owner'
  order by mm.created_at desc, mm.user_id
  limit 1;

  insert into public.matter_memberships(matter_id, user_id, role, status)
  values (p_matter_id, p_target_user_id, 'matter_owner', 'active')
  on conflict (matter_id, user_id) do update set role = 'matter_owner', status = 'active';

  insert into public.audit_events(user_id, org_id, action, surface, detail)
  values (p_actor_id, matter_org, 'matter.owner_assigned', 'organization',
    jsonb_build_object('org_id', matter_org, 'matter_id', p_matter_id,
      'target_user_id', p_target_user_id,
      'reason', case when p_target_user_id = p_actor_id then 'self_appointed' else 'appointed' end,
      'last_owner_user_id', last_owner));

  return jsonb_build_object('matter_id', p_matter_id, 'owner_user_id', p_target_user_id);
end;
$$;

