-- LiTT training, "Tu postura": a pasante's level per practice area
-- (backend/migrations/20261205_11_litt_training_stage_level.sql).
--
--   1. A stage starts at level 1, with no level date; level 2 is accepted.
--   2. A level other than 1 or 2, or null, is rejected.
--   3. A level update that leaves updated_at alone leaves it alone: the column
--      has its own date and author (the promotion counts from updated_at).
--
-- Runs in CI with the performance.*.sql loop on a fresh schema.sql, and
-- locally through trainingLevel.postgres.test.ts.
begin;

create function pg_temp.rejects(stmt text, expected text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    assert sqlerrm like '%' || expected || '%', 'expected ' || expected || ' but got: ' || sqlerrm;
    return;
  end;
  raise exception 'expected % to reject: %', expected, stmt;
end;
$$;

do $$
declare
  owner uuid := gen_random_uuid(); mentor uuid := gen_random_uuid(); pupil uuid := gen_random_uuid();
  org uuid := gen_random_uuid(); staged timestamptz := now() - interval '30 days';
  row_level smallint; row_updated timestamptz;
begin
  insert into auth.users(id, email) values
    (owner, owner || '@example.test'), (mentor, mentor || '@example.test'), (pupil, pupil || '@example.test');
  insert into public.organizations(id, name, created_by) values (org, 'Synthetic firm', owner);
  insert into public.org_members(org_id, user_id, role) values
    (org, owner, 'owner'), (org, mentor, 'member'), (org, pupil, 'member');
  insert into public.training_mentors(org_id, user_id) values (org, mentor);
  insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (org, pupil, mentor);

  -- 1. A new stage starts at level 1.
  insert into public.training_stages(org_id, trainee_user_id, practice, stage, updated_by, updated_at)
    values (org, pupil, null, 'pasante', mentor, staged);
  select level, updated_at into row_level, row_updated from public.training_stages where trainee_user_id = pupil;
  assert row_level = 1, 'a new stage starts at level 1';
  assert (select level_updated_at is null and level_updated_by is null from public.training_stages where trainee_user_id = pupil),
    'a level never changed has no date and no author';

  -- 3. The level moves on its own columns.
  update public.training_stages set level = 2, level_updated_at = now(), level_updated_by = mentor
    where trainee_user_id = pupil;
  assert (select level = 2 and updated_at = staged and updated_by = mentor from public.training_stages where trainee_user_id = pupil),
    'a level change leaves the stage date and author alone';

  -- 2. Nothing but 1 or 2.
  perform pg_temp.rejects(format('update public.training_stages set level = 0 where trainee_user_id = %L', pupil), 'training_stages_level_check');
  perform pg_temp.rejects(format('update public.training_stages set level = 3 where trainee_user_id = %L', pupil), 'training_stages_level_check');
  perform pg_temp.rejects(format('update public.training_stages set level = null where trainee_user_id = %L', pupil), 'level');

end;
$$;

rollback;
