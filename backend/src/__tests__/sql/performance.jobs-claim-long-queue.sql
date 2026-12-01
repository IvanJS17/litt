-- A job claim reads in proportion to what it claims, not to the queue behind
-- it: with the same accounts and ten times the pending rows, the general claim
-- reads the same number of job rows, and a claim that names a kind which is
-- not parser-bound reads none of the parser-bound rows. The rows claimed are
-- the same ones either way: one per account, the account served least
-- recently first. Synthetic rows, rolled back; rows already in the table are
-- set aside first.
begin;
update public.db_jobs set run_at = now() + interval '1 day' where status in ('pending', 'failed');
update public.db_jobs set claimed_at = now() where status = 'running';
-- Live rows a statement read from a table: heap reads plus heap fetches
-- through its indexes (see performance.jobs.sql).
create function pg_temp.rel_work(rel regclass) returns bigint language sql as $$
  select (pg_stat_get_xact_tuples_returned(rel)+pg_stat_get_xact_tuples_fetched(rel)
    +coalesce((select sum(pg_stat_get_xact_tuples_fetched(indexrelid)) from pg_index where indrelid=rel),0))::bigint;
$$;
do $$
declare
  before bigint; small_reads bigint; large_reads bigint; kind_reads bigint;
  claimed text[]; claimed_kind text[];
begin
  -- 200 accounts, 20 due parser rows each, and as many rows of other kinds.
  insert into public.db_jobs(kind, payload, owner_key, run_at)
    select 'document.extract_text', '{}', 'long-queue-' || (n % 200), now() - interval '2 days' + n * interval '1 second'
      from generate_series(1, 4000) n;
  insert into public.db_jobs(kind, payload, run_at)
    select case when n % 100 = 0 then 'document.cleanup' else 'test.backlog' end, '{}',
           now() - interval '2 days' + n * interval '1 second'
      from generate_series(1, 4000) n;
  -- Account long-queue-7 was served last of all, account long-queue-0 never.
  update public.db_jobs set claimed_at = now() - interval '1 hour', status = 'done', finished_at = now()
    where id = (select id from public.db_jobs where owner_key = 'long-queue-7' order by run_at limit 1);
  analyze public.db_jobs;
  before := pg_temp.rel_work('public.db_jobs');
  select array_agg(owner_key order by owner_key) into claimed
    from public.claim_db_jobs(5, 600, null, 5);
  small_reads := pg_temp.rel_work('public.db_jobs') - before;
  assert cardinality(claimed) = 5, format('claimed %s', claimed);
  assert (select count(*) = count(distinct owner_key) and count(*) > 0 from public.db_jobs
           where status = 'running' and owner_key like 'long-queue-%'), 'one row per account';
  assert not coalesce('long-queue-7' = any(claimed), false), 'the account served last is not served first';

  -- Ten times the pending rows, the same 200 accounts.
  insert into public.db_jobs(kind, payload, owner_key, run_at)
    select 'document.extract_text', '{}', 'long-queue-' || (n % 200), now() - interval '2 days' + n * interval '1 second'
      from generate_series(4001, 40000) n;
  insert into public.db_jobs(kind, payload, run_at)
    select 'test.backlog', '{}', now() - interval '2 days' + n * interval '1 second'
      from generate_series(4001, 40000) n;
  analyze public.db_jobs;
  before := pg_temp.rel_work('public.db_jobs');
  select array_agg(owner_key order by owner_key) into claimed
    from public.claim_db_jobs(5, 600, null, 5);
  large_reads := pg_temp.rel_work('public.db_jobs') - before;
  assert cardinality(claimed) = 5, format('claimed %s', claimed);
  assert large_reads <= small_reads + 100,
    format('a claim read %s job rows over a queue ten times as long, %s before', large_reads, small_reads);
  assert large_reads < 2000, format('a claim read %s job rows', large_reads);

  -- A claim naming one kind reads that kind's rows, not the parser rows.
  before := pg_temp.rel_work('public.db_jobs');
  select array_agg(kind) into claimed_kind from public.claim_db_jobs(5, 600, 'document.cleanup');
  kind_reads := pg_temp.rel_work('public.db_jobs') - before;
  assert claimed_kind = array_fill('document.cleanup'::text, array[5]), format('kind claim %s', claimed_kind);
  assert kind_reads < 100, format('a claim naming one kind read %s job rows', kind_reads);
end;
$$;
rollback;
