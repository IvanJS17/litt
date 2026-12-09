-- Migration date: 2026-12-09
--
-- Nobody who carries an asunto (projects.user_id) or holds a matter_owner seat on
-- an iguala is put in training. Assigning a pupil and writing a first stage are
-- refused by the database itself (SQLSTATE LT005), in the statement that would
-- write the row, after taking the organization lock that carrier changes
-- (change_project_carrier) and departures take: a check and a write cannot be
-- torn apart by a concurrent handover. The asunto is handed over first (Editar
-- detalles > Quién lleva el asunto); nothing is moved automatically.
create or replace function public.refuse_trainee_who_carries_asunto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.organizations where id = new.org_id for update;
  if exists (select 1 from public.projects p
             where p.org_id = new.org_id and p.user_id = new.trainee_user_id and p.archived_at is null)
     or exists (select 1
                from public.matter_memberships mm
                join public.matters mt on mt.id = mm.matter_id
                join public.workspaces w on w.id = mt.workspace_id
                where w.organization_id = new.org_id and mm.user_id = new.trainee_user_id
                  and mm.role = 'matter_owner' and mm.status = 'active') then
    raise exception 'Someone who carries an asunto cannot be put in training: hand it to another person first'
      using errcode = 'LT005';
  end if;
  -- A mentor is not put in training either: assign their pupils to another mentor first.
  if exists (select 1 from public.training_mentors tm
             where tm.org_id = new.org_id and tm.user_id = new.trainee_user_id) then
    raise exception 'A mentor cannot be put in training: assign their pupils another mentor first'
      using errcode = 'LT006';
  end if;
  return new;
end;
$$;

-- And nobody in training is made a mentor (the pupils' new projects are carried by their mentor).
create or replace function public.refuse_trainee_as_mentor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.organizations where id = new.org_id for update;
  if public.matter_member_in_training(new.org_id, new.user_id) then
    raise exception 'A person in training cannot be a mentor' using errcode = 'LT007';
  end if;
  return new;
end;
$$;

revoke all on function public.refuse_trainee_as_mentor() from public, anon, authenticated;

drop trigger if exists training_mentors_not_trainee on public.training_mentors;
create trigger training_mentors_not_trainee
  before insert on public.training_mentors
  for each row execute function public.refuse_trainee_as_mentor();

revoke all on function public.refuse_trainee_who_carries_asunto() from public, anon, authenticated;

drop trigger if exists training_pupils_not_carrier on public.training_pupils;
create trigger training_pupils_not_carrier
  before insert on public.training_pupils
  for each row execute function public.refuse_trainee_who_carries_asunto();

drop trigger if exists training_stages_not_carrier on public.training_stages;
create trigger training_stages_not_carrier
  before insert on public.training_stages
  for each row execute function public.refuse_trainee_who_carries_asunto();
