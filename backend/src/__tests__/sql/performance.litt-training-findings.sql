-- LiTT training, "Tu postura": the findings of a verification task
-- (backend/migrations/20261205_12_litt_training_verification_findings.sql).
--
--   1. The shapes lib/trainingTurn/verification.ts and the decision route
--      write are accepted: a finding with no decision, each decision with and
--      without a note, and a dismissed finding the mentor answered.
--   2. What the server never writes is rejected: no chat or two, an ordinal
--      outside 1..50, an empty or too long finding, an unknown decision, a
--      decision without its date (or a date without a decision), a note
--      without a decision or over 500 characters, a mentor verdict on a
--      finding that was not dismissed, a second row for the same ordinal, a
--      person outside the firm.
--   3. The statuses of a turn: `parsed` and `unparsed` are accepted, the old
--      `ready` and a findings status on a criterion turn are not.
--   4. The rows go with their turn, with the chat and with the pupil's
--      membership (they are learning data).
--
-- Runs in CI with the performance.*.sql loop on a fresh schema.sql, and
-- locally through trainingFindings.postgres.test.ts.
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
create function pg_temp.finding_row(
  p_turn uuid, p_ordinal int, p_finding text default 'Dice RUTM850412HK3',
  p_decision text default null, p_decided text default null, p_note text default null,
  p_verdict text default null, p_verdict_at text default null
) returns text language sql as $$
  select format(
    'insert into public.training_verification_findings(turn_kind_id,org_id,trainee_user_id,chat_id,message_id,ordinal,finding,decision,decided_at,note,mentor_verdict,mentor_at) values (%L,%L,%L,%L,gen_random_uuid(),%L,%L,%L,%L,%L,%L,%L)',
    p_turn, current_setting('litt.org'), current_setting('litt.pupil'), current_setting('litt.chat'),
    p_ordinal, p_finding, p_decision, p_decided, p_note, p_verdict, p_verdict_at);
$$;

do $$
declare
  owner uuid := gen_random_uuid(); mentor uuid := gen_random_uuid(); pupil uuid := gen_random_uuid();
  org uuid := gen_random_uuid(); chat uuid := gen_random_uuid(); doomed_chat uuid := gen_random_uuid();
  turn uuid := gen_random_uuid(); doomed_turn uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values
    (owner, owner || '@example.test'), (mentor, mentor || '@example.test'), (pupil, pupil || '@example.test');
  insert into public.organizations(id, name, created_by) values (org, 'Synthetic firm', owner);
  insert into public.org_members(org_id, user_id, role) values
    (org, owner, 'owner'), (org, mentor, 'member'), (org, pupil, 'member');
  insert into public.training_mentors(org_id, user_id) values (org, mentor);
  insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (org, pupil, mentor);
  insert into public.chats(id, user_id, org_id) values (chat, pupil, org), (doomed_chat, pupil, org);
  insert into public.training_turn_kinds(id, org_id, trainee_user_id, chat_id, message_id, kind, proposed_kind, proposed_via, attempt_owed, attempt_given, findings_status)
  values
    (turn, org, pupil, chat, gen_random_uuid(), 'verification', 'verification', 'rules', false, false, 'pending'),
    (doomed_turn, org, pupil, doomed_chat, gen_random_uuid(), 'verification', 'verification', 'rules', false, false, 'pending');
  perform set_config('litt.org', org::text, true);
  perform set_config('litt.pupil', pupil::text, true);
  perform set_config('litt.chat', chat::text, true);
  perform set_config('litt.turn', turn::text, true);

  -- 3. The statuses of a turn.
  update public.training_turn_kinds set findings_status = 'parsed' where id = turn;
  update public.training_turn_kinds set findings_status = 'unparsed' where id = turn;
  update public.training_turn_kinds set findings_status = 'parsed' where id = turn;
  perform pg_temp.rejects(
    format('update public.training_turn_kinds set findings_status = ''ready'' where id = %L', turn),
    'training_turn_kinds_findings_check');
  perform pg_temp.rejects(
    format('insert into public.training_turn_kinds(org_id,trainee_user_id,chat_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given,findings_status) values (%L,%L,%L,gen_random_uuid(),''criterion'',''criterion'',''rules'',true,true,''parsed'')', org, pupil, chat),
    'training_turn_kinds_findings_check');

  -- 3b. The mentor's mark on a verification turn (20261205_13): the pair is set
  -- or cleared together, and a criterion turn cannot carry one.
  update public.training_turn_kinds set mentor_reviewed_at = now(), mentor_reviewed_by = mentor where id = turn;
  update public.training_turn_kinds set mentor_reviewed_at = null, mentor_reviewed_by = null where id = turn;
  perform pg_temp.rejects(
    format('update public.training_turn_kinds set mentor_reviewed_by = %L where id = %L', mentor, turn),
    'training_turn_kinds_reviewed_check');
  perform pg_temp.rejects(
    format('insert into public.training_turn_kinds(org_id,trainee_user_id,chat_id,message_id,kind,proposed_kind,proposed_via,attempt_owed,attempt_given,mentor_reviewed_at) values (%L,%L,%L,gen_random_uuid(),''criterion'',''criterion'',''rules'',true,true,now())', org, pupil, chat),
    'training_turn_kinds_reviewed_check');

  -- 1. The shapes the server writes.
  insert into public.training_verification_findings(turn_kind_id, org_id, trainee_user_id, chat_id, message_id, ordinal, location, finding, source)
  values
    (turn, org, pupil, chat, gen_random_uuid(), 1, 'Título 3', 'Dice RUTM850412HK3', 'Libro de registro'),
    (turn, org, pupil, chat, gen_random_uuid(), 2, '', 'Dice «Clásula»', ''),
    (turn, org, pupil, chat, gen_random_uuid(), 3, 'Título 4', 'Serie B', 'Estatutos'),
    (doomed_turn, org, pupil, doomed_chat, gen_random_uuid(), 1, '', 'Fecha', '');
  update public.training_verification_findings set decision = 'correct', decided_at = now() where turn_kind_id = turn and ordinal = 1;
  update public.training_verification_findings set decision = 'other', decided_at = now(), note = repeat('x', 500) where turn_kind_id = turn and ordinal = 2;
  update public.training_verification_findings set decision = 'not_error', decided_at = now(), note = 'Era el formato' where turn_kind_id = turn and ordinal = 3;
  update public.training_verification_findings set mentor_verdict = 'disagree', mentor_at = now(), mentor_note = 'Sí era error' where turn_kind_id = turn and ordinal = 3;

  -- 2. What the server never writes.
  perform pg_temp.rejects(pg_temp.finding_row(turn, 0), 'training_verification_findings_ordinal_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 51), 'training_verification_findings_ordinal_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, ''), 'training_verification_findings_text_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, repeat('x', 1001)), 'training_verification_findings_text_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'maybe', now()::text), 'training_verification_findings_decision_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'correct', null), 'training_verification_findings_decision_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', null, now()::text), 'training_verification_findings_decision_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', null, null, 'sola'), 'training_verification_findings_decision_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'other', now()::text, repeat('x', 501)), 'training_verification_findings_decision_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'other', now()::text, ''), 'training_verification_findings_decision_check');
  -- A mentor's verdict is on a dismissed finding only, and comes with its date.
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'correct', now()::text, null, 'agree', now()::text), 'training_verification_findings_mentor_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'not_error', now()::text, null, 'agree', null), 'training_verification_findings_mentor_check');
  perform pg_temp.rejects(pg_temp.finding_row(turn, 4, 'ok', 'not_error', now()::text, null, 'maybe', now()::text), 'training_verification_findings_mentor_check');
  -- The same ordinal twice.
  perform pg_temp.rejects(pg_temp.finding_row(turn, 1), 'training_verification_findings_ordinal_key');
  -- No chat at all, and two.
  perform pg_temp.rejects(
    format('insert into public.training_verification_findings(turn_kind_id,org_id,trainee_user_id,message_id,ordinal,finding) values (%L,%L,%L,gen_random_uuid(),4,''x'')', turn, org, pupil),
    'training_verification_findings_one_chat');
  -- A person who is not a member of the organization.
  perform pg_temp.rejects(
    format('insert into public.training_verification_findings(turn_kind_id,org_id,trainee_user_id,chat_id,message_id,ordinal,finding) values (%L,%L,%L,%L,gen_random_uuid(),4,''x'')', turn, org, gen_random_uuid(), chat),
    'training_verification_findings_member_fkey');

  assert (select count(*) from public.training_verification_findings where trainee_user_id = pupil) = 4, 'four rows were written';

  -- 4a. A chat takes its turn and its findings with it.
  delete from public.chats where id = doomed_chat;
  assert (select count(*) from public.training_verification_findings where trainee_user_id = pupil) = 3, 'the findings of a deleted chat go with it';
  -- 4b. A turn takes its findings with it.
  delete from public.training_turn_kinds where id = turn;
  assert (select count(*) from public.training_verification_findings where trainee_user_id = pupil) = 0, 'the findings of a deleted turn go with it';
  insert into public.training_turn_kinds(id, org_id, trainee_user_id, chat_id, message_id, kind, proposed_kind, proposed_via, attempt_owed, attempt_given, findings_status)
  values (turn, org, pupil, chat, gen_random_uuid(), 'verification', 'verification', 'rules', false, false, 'parsed');
  insert into public.training_verification_findings(turn_kind_id, org_id, trainee_user_id, chat_id, message_id, ordinal, finding)
  values (turn, org, pupil, chat, gen_random_uuid(), 1, 'Dice «Clásula»');
end;
$$;

-- 4c. The rows go with the membership.
select public.remove_org_member(current_setting('litt.org')::uuid, current_setting('litt.pupil')::uuid,
  current_setting('litt.pupil')::uuid, null);
do $$
begin
  assert (select count(*) from public.training_verification_findings
    where trainee_user_id = current_setting('litt.pupil')::uuid) = 0,
    'the pupil''s findings must go with the membership';
end;
$$;

rollback;
