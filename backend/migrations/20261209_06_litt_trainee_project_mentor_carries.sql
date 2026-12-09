-- Migration date: 2026-12-09
--
-- A person in training who creates a project of the firm does not carry it: their
-- mentor does, and the pupil keeps editor access. The row is changed before it is
-- written, after taking the organization lock that setStage / assignPupil
-- (20261209_05) and carrier changes take, so creating and putting in training
-- cannot race. Personal projects (no organization) are untouched.
create or replace function public.project_created_by_trainee_goes_to_mentor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare mentor uuid;
begin
  if new.org_id is null or new.user_id is null then return new; end if;
  perform 1 from public.organizations where id = new.org_id for update;
  if not public.matter_member_in_training(new.org_id, new.user_id) then return new; end if;
  select tp.mentor_user_id into mentor from public.training_pupils tp
  where tp.org_id = new.org_id and tp.trainee_user_id = new.user_id;
  -- Guard only: a stage needs a pupil row, which has a mentor, and a mentor is never in
  -- training (20261209_05), so neither case is reachable today.
  if mentor is null then return new; end if;
  if public.matter_member_in_training(new.org_id, mentor) then
    raise exception 'The mentor of a person in training cannot carry an asunto' using errcode = 'LT006';
  end if;
  perform set_config('mike.trainee_project_creator', new.user_id::text, true);
  new.user_id := mentor;
  return new;
end;
$$;

create or replace function public.project_created_by_trainee_gives_editor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare pupil uuid := nullif(current_setting('mike.trainee_project_creator', true), '')::uuid;
begin
  if pupil is null then return null; end if;
  perform set_config('mike.trainee_project_creator', '', true);
  insert into public.project_org_access_overrides(project_id, org_id, user_id, role, assigned_by)
  values (new.id, new.org_id, pupil, 'editor', new.user_id)
  on conflict (project_id, user_id) do nothing;
  return null;
end;
$$;

revoke all on function public.project_created_by_trainee_goes_to_mentor() from public, anon, authenticated;
revoke all on function public.project_created_by_trainee_gives_editor() from public, anon, authenticated;

drop trigger if exists projects_trainee_to_mentor on public.projects;
create trigger projects_trainee_to_mentor
  before insert on public.projects
  for each row execute function public.project_created_by_trainee_goes_to_mentor();

drop trigger if exists projects_trainee_editor on public.projects;
create trigger projects_trainee_editor
  after insert on public.projects
  for each row execute function public.project_created_by_trainee_gives_editor();
