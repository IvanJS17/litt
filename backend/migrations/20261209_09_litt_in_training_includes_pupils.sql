-- Migration date: 2026-12-09
--
-- Owner decision (2026-12-09): having a mentor already counts as being in
-- training. «In training» is now a stage OR a training_pupils row (a mentor
-- assigned, stage or not), as one definition: this function in SQL and
-- listTrainingMemberIds / isTrainingMember in backend/src/lib/training.ts.
--
-- Every guard that asks the function follows it with no other change:
-- change_project_carrier, handover / assign_org_departure_item, the carrier-of-an-asunto
-- trigger (assigning a mentor to somebody who carries an asunto, holds an
-- iguala matter_owner seat or is a mentor is refused in the same statement,
-- under the organization lock, LT005 / LT006), the mentor designation (LT007)
-- and the project-create trigger (the mentor carries).
-- Production had no pupil without a stage when this was written. Re-runnable.
create or replace function public.matter_member_in_training(p_org_id uuid, p_user_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (select 1 from public.training_stages t
                 where t.org_id = p_org_id and t.trainee_user_id = p_user_id)
      or exists (select 1 from public.training_pupils tp
                 where tp.org_id = p_org_id and tp.trainee_user_id = p_user_id);
$$;

revoke all on function public.matter_member_in_training(uuid, uuid) from public, anon, authenticated;
