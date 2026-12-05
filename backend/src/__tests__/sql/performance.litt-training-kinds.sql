-- LiTT training, "Tu postura": the kind of a pasante's turn
-- (backend/migrations/20261205_10_litt_training_turn_kinds.sql).
--
--   1. The shapes lib/trainingTurn writes are accepted: a criterion turn that
--      owed and gave an approach, one under an urgency pass that owed none, and
--      a verification task that owes and reads none.
--   2. What the server never writes is rejected: an unknown kind, a
--      verification that owed or read an approach, findings on a criterion
--      turn, no chat, a level other than 1 or 2, signals that are not a small
--      object, a second row for the same message, a person outside the firm.
--   3. The option of verification tasks starts on for a pupil.
--   4. The rows go with the chat, and with the pupil's membership (they are
--      learning data).
--
-- Runs in CI with the performance.*.sql loop on a fresh schema.sql, and
-- locally through trainingKinds.postgres.test.ts.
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

-- One insert statement for the pupil's chat, with the columns the checks read.
create function pg_temp.kind_row(
  p_kind text, p_proposed text, p_via text, p_owed boolean, p_given boolean,
  p_level int default 1, p_findings text default 'none', p_signals text default '{}'
) returns text language sql as $$
  select format(
    'insert into public.training_turn_kinds(org_id,trainee_user_id,chat_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given,level,findings_status,signals) values (%L,%L,%L,gen_random_uuid(),%L,%L,%L,%L,%L,%L,%L,%L)',
    current_setting('litt.org'), current_setting('litt.pupil'), current_setting('litt.chat'),
    p_kind, p_proposed, p_via, p_owed, p_given, p_level, p_findings, p_signals);
$$;

do $$
declare
  owner uuid := gen_random_uuid(); mentor uuid := gen_random_uuid(); pupil uuid := gen_random_uuid();
  org uuid := gen_random_uuid(); chat uuid := gen_random_uuid(); doomed_chat uuid := gen_random_uuid();
  other_chat uuid := gen_random_uuid(); msg uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values
    (owner, owner || '@example.test'), (mentor, mentor || '@example.test'), (pupil, pupil || '@example.test');
  insert into public.organizations(id, name, created_by) values (org, 'Synthetic firm', owner);
  insert into public.org_members(org_id, user_id, role) values
    (org, owner, 'owner'), (org, mentor, 'member'), (org, pupil, 'member');
  insert into public.training_mentors(org_id, user_id) values (org, mentor);
  insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (org, pupil, mentor);
  insert into public.chats(id, user_id, org_id) values (chat, pupil, org), (doomed_chat, pupil, org), (other_chat, owner, org);
  perform set_config('litt.org', org::text, true);
  perform set_config('litt.pupil', pupil::text, true);
  perform set_config('litt.chat', chat::text, true);

  -- 3. The option starts on.
  assert (select verification_allowed from public.training_pupils where trainee_user_id = pupil),
    'a pupil starts with the option of verification tasks';

  -- 1. The shapes the server writes.
  insert into public.training_turn_kinds(org_id, trainee_user_id, chat_id, message_id, kind, proposed_kind, proposed_via, signals, level, attempt_owed, attempt_given)
  values
    (org, pupil, chat, msg, 'criterion', 'criterion', 'rules', '{"files":0,"verbs":[],"objects":[],"judgment":["procede"]}', 1, true, true),
    (org, pupil, chat, gen_random_uuid(), 'criterion', 'verification', 'rules', '{"files":4,"verbs":["revisa"],"objects":["ortografia"],"judgment":[]}', 1, false, false),
    (org, pupil, chat, gen_random_uuid(), 'verification', 'verification', 'rules', '{"files":4,"verbs":["revisa"],"objects":["ortografia"],"judgment":[]}', 2, false, false),
    (org, pupil, doomed_chat, gen_random_uuid(), 'verification', 'criterion', 'scope', '{}', 1, false, false),
    -- A consultation of the tabular chat (20261205_16): no approach, no findings.
    (org, pupil, chat, gen_random_uuid(), 'consultation', 'consultation', 'rules', '{"files":3,"verbs":[],"objects":[],"judgment":[]}', 1, false, false),
    (org, pupil, chat, gen_random_uuid(), 'consultation', 'criterion', 'rules', '{"files":2,"verbs":[],"objects":[],"judgment":["riesgoso"]}', 1, false, false);
  update public.training_turn_kinds set findings_status = 'pending' where kind = 'verification' and chat_id = chat;

  -- 2. What the server never writes.
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'criterion', 'rules', true, true, 0), 'training_turn_kinds_level_check');
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'criterion', 'rules', true, true, 3), 'training_turn_kinds_level_check');
  perform pg_temp.rejects(pg_temp.kind_row('review', 'criterion', 'rules', false, false), 'training_turn_kinds_kind_check');
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'guess', 'rules', true, true), 'training_turn_kinds_kind_check');
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'criterion', 'model', true, true), 'training_turn_kinds_kind_check');
  perform pg_temp.rejects(pg_temp.kind_row('verification', 'verification', 'rules', true, false), 'training_turn_kinds_attempt_check');
  perform pg_temp.rejects(pg_temp.kind_row('verification', 'verification', 'rules', false, true), 'training_turn_kinds_attempt_check');
  perform pg_temp.rejects(pg_temp.kind_row('consultation', 'consultation', 'rules', true, false), 'training_turn_kinds_attempt_check');
  perform pg_temp.rejects(pg_temp.kind_row('consultation', 'consultation', 'rules', false, true), 'training_turn_kinds_attempt_check');
  perform pg_temp.rejects(pg_temp.kind_row('consultation', 'consultation', 'rules', false, false, 1, 'pending'), 'training_turn_kinds_findings_check');
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'criterion', 'rules', true, true, 1, 'pending'), 'training_turn_kinds_findings_check');
  perform pg_temp.rejects(pg_temp.kind_row('verification', 'verification', 'rules', false, false, 1, 'done'), 'training_turn_kinds_findings_check');
  perform pg_temp.rejects(pg_temp.kind_row('criterion', 'criterion', 'rules', true, true, 1, 'none', '[]'), 'training_turn_kinds_signals_check');
  perform pg_temp.rejects(
    pg_temp.kind_row('criterion', 'criterion', 'rules', true, true, 1, 'none', '{"free":"' || repeat('x', 2100) || '"}'),
    'training_turn_kinds_signals_check');
  -- The same message twice.
  perform pg_temp.rejects(
    format('insert into public.training_turn_kinds(org_id,trainee_user_id,chat_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given) values (%L,%L,%L,%L,''criterion'',''criterion'',''rules'',true,true)', org, pupil, chat, msg),
    'training_turn_kinds_message_key');
  -- No chat at all.
  perform pg_temp.rejects(
    format('insert into public.training_turn_kinds(org_id,trainee_user_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given) values (%L,%L,gen_random_uuid(),''criterion'',''criterion'',''rules'',true,true)', org, pupil),
    'training_turn_kinds_one_chat');
  -- A person who is not a member of the organization.
  perform pg_temp.rejects(
    format('insert into public.training_turn_kinds(org_id,trainee_user_id,chat_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given) values (%L,%L,%L,gen_random_uuid(),''criterion'',''criterion'',''rules'',true,true)', org, gen_random_uuid(), other_chat),
    'training_turn_kinds_member_fkey');

  assert (select count(*) from public.training_turn_kinds where trainee_user_id = pupil) = 6, 'six rows were written';

  -- 4a. A chat takes its rows with it.
  delete from public.chats where id = doomed_chat;
  assert (select count(*) from public.training_turn_kinds where trainee_user_id = pupil) = 5, 'the rows of a deleted chat go with it';
end;
$$;

-- 4b. The rows go with the membership.
select public.remove_org_member(current_setting('litt.org')::uuid, current_setting('litt.pupil')::uuid,
  current_setting('litt.pupil')::uuid, null);
do $$
begin
  assert (select count(*) from public.training_turn_kinds
    where trainee_user_id = current_setting('litt.pupil')::uuid) = 0,
    'the pupil''s turn kinds must go with the membership';
end;
$$;

rollback;
