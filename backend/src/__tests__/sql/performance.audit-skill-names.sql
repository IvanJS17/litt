-- The organization audit page filters by the skill names and also returns the rows
-- recorded under the names from before the rename (audit_events is insert-only; see
-- 20261215_02_litt_audit_skill_names.sql and ledger §43). Synthetic data, rolled back.
begin;
do $$
declare org uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid(); r jsonb;
begin
  insert into auth.users(id,email) values(owner_id,owner_id||'@example.test');
  insert into public.organizations(id,name,created_by,kind) values(org,'Synthetic firm',owner_id,'team');
  insert into public.org_members(org_id,user_id,role) values(org,owner_id,'owner');
  insert into public.audit_events(org_id,user_id,action,surface,title) values
    (org,owner_id,'workflow.applied','workflows','Recorded before the rename'),
    (org,owner_id,'skill.applied','skills','Recorded after'),
    (org,owner_id,'document.edited','project','Unrelated');
  r := public.organization_audit_events_page(org,owner_id,null,'{"action":"skill.applied"}'::jsonb);
  assert (r->>'total')::int = 2, 'action skill.applied returns old and new rows, got ' || (r->>'total');
  r := public.organization_audit_events_page(org,owner_id,null,'{"surface":"skills"}'::jsonb);
  assert (r->>'total')::int = 2, 'surface skills returns old and new rows, got ' || (r->>'total');
  r := public.organization_audit_events_page(org,owner_id,null,'{"action":"document.edited"}'::jsonb);
  assert (r->>'total')::int = 1, 'another action still matches by equality, got ' || (r->>'total');
  r := public.organization_audit_events_page(org,owner_id,null,'{"surface":"workflows"}'::jsonb);
  assert (r->>'total')::int = 1, 'the legacy value alone still matches its own rows, got ' || (r->>'total');
end $$;
rollback;
