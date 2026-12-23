-- Migration date: 2026-12-22
--
-- A scan reading is never claimed a second time while it can still be running.
--
-- claim_db_jobs treats a running row as abandoned once p_stale_seconds (600)
-- have passed since its claim. A scan reading (document.ocr) legitimately lives
-- longer: the send plus the polling may take 600 s + 1 s per MiB (700 s for a
-- 100 MiB file), after the download and the page scan and before the text merge.
-- Past 600 s the runner claimed the same job again, and once the first run had
-- ended as failed, the second one sent the file to the reader and paid again.
-- The owner's rule: a reading is never sent twice by itself; only the person's
-- "Volver a intentar" sends it again.
--
-- For kind document.ocr the stale threshold is never below 1800 s (30 min): the
-- longest reading (700 s) plus download, scan and merge, with more than twice
-- the margin. It applies to the three places that read it: the abandoned sweep,
-- the stale re-claim, and the per-owner "one parser row running" check. Other
-- kinds keep the caller's p_stale_seconds. A worker that dies mid-reading is
-- recovered after 30 minutes instead of 10.
--
-- Safe to re-run: create or replace function with the same signature, owner,
-- search_path and grants.

create or replace function public.claim_db_jobs(
  p_limit integer default 5,
  p_stale_seconds integer default 600,
  p_kind text default null,
  -- Free parser slots of the calling runner; null means no limit beyond p_limit.
  p_parser_limit integer default null
)
returns setof public.db_jobs
language sql set search_path = ''
as $$
  with abandoned as (
    update public.db_jobs
       set status = 'failed',
           finished_at = now(),
           last_error = coalesce(
             last_error,
             'abandoned: worker died mid-run and attempts are exhausted'
           )
     where status = 'running'
       and claimed_at < now() - make_interval(secs => case when kind = 'document.ocr' then greatest(p_stale_seconds, 1800) else p_stale_seconds end)
       and attempts >= max_attempts
       and kind not in ('storage.cleanup', 'document.cleanup')
    returning id
  ), candidates as (
    -- One arm per way a row can be claimable, each read in run_at order
    -- from its own partial index and stopped after p_limit unlocked rows,
    -- then merged. Each arm may lock up to p_limit rows it then does not
    -- claim; those stay locked only until this statement's transaction ends.
    select arms.id from (
      select * from (select id,run_at from public.db_jobs
        where p_kind is null and status = 'pending' and run_at <= now()
          and kind not in ('document.extract_text', 'document.precompute_text', 'document.ocr')
        order by run_at limit p_limit for update skip locked) pending_any
      union all
      select * from (select id,run_at from public.db_jobs
        -- Only a kind-scoped claim runs this arm: the body is planned without
        -- its argument values, and without `p_kind is not null` a poll could
        -- walk every pending row here to find that none matches.
        -- The parser-kind exclusion is stated on the argument, not the row, so
        -- the planner reads this arm from db_jobs_pending_kind_idx and never
        -- walks the whole queue in run_at order looking for one kind.
        where p_kind is not null and kind = p_kind and status = 'pending' and run_at <= now()
          and p_kind not in ('document.extract_text', 'document.precompute_text', 'document.ocr')
        order by run_at limit p_limit for update skip locked) pending_kind
      -- Parser-bound rows: the oldest due row of each owner that has none
      -- running, owners served least recently first, within the free slots.
      union all
      select * from (select id,run_at from public.db_jobs
        -- A kind-scoped claim of a kind that is not parser-bound has no
        -- parser rows to look at: the condition below is decided before any
        -- row is read.
        where (p_kind is null
               or p_kind in ('document.extract_text', 'document.precompute_text', 'document.ocr'))
          and id in (
          select first_rows.id from (
            -- The oldest due row of each owner that has none running. The
            -- owners are found by seeking from one owner to the next in
            -- db_jobs_parser_pending_owner_idx, then one seek per owner for
            -- its oldest due row: the rows read grow with the number of
            -- owners with due work, not with the number of rows queued.
            select due.id, due.owner, due.run_at
              from (
                with recursive owners(owner) as (
                  (select coalesce(p.owner_key, '') from public.db_jobs p
                    where p.status = 'pending' and p.run_at <= now()
                      and p.kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
                    order by coalesce(p.owner_key, '') limit 1)
                  union all
                  select (select coalesce(p.owner_key, '') from public.db_jobs p
                           where p.status = 'pending' and p.run_at <= now()
                             and p.kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
                             and coalesce(p.owner_key, '') > owners.owner
                           order by coalesce(p.owner_key, '') limit 1)
                    from owners where owners.owner is not null
                )
                select first_due.id, first_due.run_at, owners.owner
                  from owners
                  cross join lateral (
                    select p.id, p.run_at from public.db_jobs p
                     where p.status = 'pending' and p.run_at <= now()
                       and p.kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
                       and (p_kind is null or p.kind = p_kind)
                       and coalesce(p.owner_key, '') = owners.owner
                     order by p.run_at, p.id limit 1
                  ) first_due
                 where owners.owner is not null
              ) due
             where not exists (
               select 1 from public.db_jobs r
                where r.status = 'running'
                  and r.kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
                  and coalesce(r.owner_key, '') = due.owner
                  and r.claimed_at >= now() - make_interval(secs => case when r.kind = 'document.ocr' then greatest(p_stale_seconds, 1800) else p_stale_seconds end)
             )
          ) first_rows
          order by (
            select max(s.claimed_at) from public.db_jobs s
             where s.kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
               and coalesce(s.owner_key, '') = first_rows.owner
          ) nulls first, first_rows.run_at, first_rows.id
          limit greatest(0, least(p_limit, coalesce(p_parser_limit, p_limit)))
        )
          -- Repeated at the locking level: a row another session claimed
          -- after this statement began is re-checked against these.
          and status = 'pending' and run_at <= now()
          and kind in ('document.extract_text', 'document.precompute_text', 'document.ocr')
          and (p_kind is null or kind = p_kind)
        order by run_at for update skip locked) parser_pending
      -- Cleanup intents are retried forever, but politely: a revived
      -- `failed` row waits for its own run_at like everything else.
      union all
      select * from (select id,run_at from public.db_jobs
        where status = 'failed'
          and kind in ('storage.cleanup', 'document.cleanup')
          and run_at <= now()
          and (p_kind is null or kind = p_kind)
        order by run_at limit p_limit for update skip locked) failed_cleanup
      union all
      select * from (select id,run_at from public.db_jobs
        where status = 'running'
          and claimed_at < now() - make_interval(secs => case when kind = 'document.ocr' then greatest(p_stale_seconds, 1800) else p_stale_seconds end)
          and (
            attempts < max_attempts
            or kind in ('storage.cleanup', 'document.cleanup')
          )
          and (p_kind is null or kind = p_kind)
        order by run_at limit p_limit for update skip locked) stale_running
    ) arms
    order by arms.run_at
    limit p_limit
  )
  update public.db_jobs j
     set status = 'running',
         claimed_at = now(),
         finished_at = null,
         attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then least(j.attempts::bigint + 1, 2147483647)::integer
           else j.attempts + 1
         end,
         max_attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then 2147483647
           else j.max_attempts
         end,
         run_at = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then now() + least(
               interval '10 minutes',
               make_interval(secs => 30 * least(j.attempts::bigint + 1, 20))
             )
           else j.run_at
         end,
         dedupe_key = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then null
           else j.dedupe_key
         end
   where j.id = any (array(select id from candidates))
  returning j.*;
$$;
revoke all on function public.claim_db_jobs(integer, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_db_jobs(integer, integer, text, integer)
  to service_role;
