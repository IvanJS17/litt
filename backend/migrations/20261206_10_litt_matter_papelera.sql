-- Migration date: 2026-12-06
--
-- The matter's «Papelera» (design: «Claude como LiTT», decision Q5).
--
-- A document of a matter that a person (or Claude, for them) takes away is not
-- deleted: it is marked as in the Papelera and hidden from every list, search,
-- conversation, review and connected application until it is restored. Nothing
-- here deletes anything and nothing ever empties the Papelera by itself: the
-- «30 days» are only the window in which the person can undo with one click; after
-- them the document stays here until a person deletes it for good (the web's
-- existing delete, from the Papelera). No job reads these columns to purge.
--
-- documents.trashed_at / trashed_by / trashed_via ('web' or 'mcp', where it was
--   done) / trashed_from_folder_id: when, by whom, from where and from which
--   folder. The folder is kept here and folder_id is cleared, so deleting that
--   folder later does not touch what is in the Papelera and a restore goes back
--   to the folder if it still exists (the top level if not).
-- The text and directory search functions, and the matter's document count,
--   leave out what is in the Papelera. The storage the document uses is still
--   counted: the Papelera does not free space by itself.
--
-- Re-runnable: columns and the index use if not exists; the constraint is dropped
-- before it is created; the functions are replaced.

alter table public.documents add column if not exists trashed_at timestamptz;
alter table public.documents add column if not exists trashed_by uuid references auth.users(id) on delete set null;
alter table public.documents add column if not exists trashed_via text;
alter table public.documents add column if not exists trashed_from_folder_id uuid references public.project_subfolders(id) on delete set null;
alter table public.documents drop constraint if exists documents_trash_check;
alter table public.documents add constraint documents_trash_check check (
  (trashed_at is null and trashed_by is null and trashed_via is null and trashed_from_folder_id is null)
  or (trashed_at is not null and trashed_via is not null and trashed_via in ('web', 'mcp'))
);
create index if not exists idx_documents_project_trashed
  on public.documents(project_id, trashed_at desc) where trashed_at is not null;

create or replace function public.document_text_access(p_document_id uuid,p_user_id text,p_user_email text)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from public.documents d
    left join public.projects p on p.id=d.project_id
    left join public.workflows w on w.id=d.workflow_id
    where d.id=p_document_id and d.archived_at is null and d.trashed_at is null and public.org_is_active(d.org_id)
      and case
        when d.project_id is not null then public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
        when d.workflow_id is not null then public.workflow_access_role(w.id,w.user_id,w.org_id,p_user_id,p_user_email) is not null
        else (d.user_id::text=p_user_id and (d.org_id is null or exists(
          select 1 from public.org_members m where m.org_id=d.org_id and m.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))))
          or public.org_private_document_access(d.org_id,d.id,p_user_id)
      end);
$$;

create or replace function public.find_document_text(
  p_user_id text,p_user_email text,p_workspace text,p_scope text,p_query text,
  p_project_id uuid default null,p_document_id uuid default null,p_version_id uuid default null,
  p_limit integer default 10,p_offset integer default 0
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb; project_allowed boolean; page_limit integer:=least(greatest(coalesce(p_limit,10),1),20);
  cov jsonb; elig jsonb; el jsonb; hits jsonb:='[]'::jsonb; found_n integer:=0; seen integer:=0; stopped boolean:=false;
  blob bytea; nbytes integer; b0 integer; b1 integer; w1 integer; chars_before integer; hit_at integer;
  needle text:=lower(p_query); needle_len integer:=char_length(lower(p_query));
  piece constant integer:=65536;
  budget_ms integer:=least(greatest(coalesce(nullif(current_setting('litt.text_search_budget_ms',true),'')::integer,3000),0),3000);
  deadline timestamptz;
begin
  if p_scope is null or p_scope not in ('project','library','templates','document') or p_query is null
    or char_length(trim(p_query))<2 or char_length(p_query)>500
    or p_offset is null or p_offset<0 or p_offset>100000
    or (p_scope='project' and p_project_id is null)
    or (p_scope='document' and p_document_id is null)
    or (p_version_id is not null and p_scope<>'document') then
    raise exception 'Invalid document search' using errcode='22023';
  end if;
  deadline:=clock_timestamp()+make_interval(secs=>budget_ms/1000.0);
  if p_scope='project' then
    select public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
      into project_allowed from public.projects p where p.id=p_project_id;
  end if;
  with eligible as materialized (
    select d.id document_id,d.library_kind,v.id version_id,v.version_number,v.filename,v.file_type,
      v.storage_path,v.text_revision
    from public.documents d join public.document_versions v on v.document_id=d.id
    where d.archived_at is null and d.trashed_at is null and v.deleted_at is null
      and (case when p_version_id is null then v.id=d.current_version_id else v.id=p_version_id end)
      and (case when coalesce(p_workspace,'personal')='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
      and case p_scope
        when 'project' then d.project_id=p_project_id
        when 'library' then d.project_id is null and d.workflow_id is null and d.library_kind='file' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'templates' then d.project_id is null and d.workflow_id is null and d.library_kind='template' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'document' then d.id=p_document_id
        else false end
      and case when p_scope='project' then coalesce(project_allowed,false) and public.org_is_active(d.org_id)
        else public.document_text_access(d.id,p_user_id,p_user_email) end
  ), coverage as (
    select count(*) total_versions,
      count(*) filter(where t.status='ready') indexed_versions,
      count(*) filter(where t.status='failed') failed_versions,
      count(*) filter(where t.status is null or t.status in ('pending','processing')) pending_versions,
      count(*) filter(where t.status='ready' and t.textless_page_count>0) versions_needing_ocr
    -- Each eligible version's text is one primary-key probe (OFFSET 0 keeps
    -- the subquery from being flattened). Joined freely, a reused generic
    -- plan scanned the text table, or its trigram index, across all tenants.
    from eligible e left join lateral (
      select item.status,item.textless_page_count from public.document_version_texts item
      where item.version_id=e.version_id and item.source_revision=e.text_revision and item.extractor_version=1
      offset 0
    ) t on true
  )
  select (select to_jsonb(coverage) from coverage),
    (select coalesce(jsonb_agg(to_jsonb(e) order by e.document_id,e.version_id),'[]'::jsonb) from eligible e)
    into cov, elig;

  -- The text of each eligible version is scanned in pieces of 64 KiB, each
  -- extended by the phrase's length so a match across two pieces is found, and
  -- the clock is checked between pieces: the cost of a search is bounded
  -- whatever the stored text and the phrase.
  for el in select value from jsonb_array_elements(elig) loop
    exit when stopped or found_n>page_limit;
    if clock_timestamp()>deadline then stopped:=true; exit; end if;
    select convert_to(item.text_content,'UTF8') into blob from public.document_version_texts item
      where item.version_id=(el->>'version_id')::uuid and item.source_revision=(el->>'text_revision')::uuid
        and item.status='ready' and item.extractor_version=1;
    if not found or blob is null then continue; end if;
    nbytes:=octet_length(blob); b0:=0; chars_before:=0; hit_at:=null;
    while b0<nbytes loop
      if clock_timestamp()>deadline then stopped:=true; exit; end if;
      b1:=least(b0+piece,nbytes);
      while b1<nbytes and (get_byte(blob,b1)&192)=128 loop b1:=b1+1; end loop;
      w1:=least(b1+4*needle_len,nbytes);
      while w1<nbytes and (get_byte(blob,w1)&192)=128 loop w1:=w1+1; end loop;
      hit_at:=strpos(lower(convert_from(substring(blob from b0+1 for w1-b0),'UTF8') collate "default"),needle);
      if hit_at>0 then hit_at:=chars_before+hit_at; exit; end if;
      hit_at:=null;
      chars_before:=chars_before+char_length(lower(convert_from(substring(blob from b0+1 for b1-b0),'UTF8') collate "default"));
      b0:=b1;
    end loop;
    if hit_at is not null then
      seen:=seen+1;
      if seen>p_offset then
        hits:=hits||jsonb_build_array(el||jsonb_build_object('pos',hit_at));
        found_n:=found_n+1;
      end if;
    end if;
  end loop;

  select jsonb_build_object('coverage',cov||jsonb_build_object('search_incomplete',stopped),
    'next_offset',case when found_n>page_limit then p_offset+page_limit else null end,
    'matches',coalesce((select jsonb_agg(jsonb_build_object(
      'document_id',m.value->>'document_id','version_id',m.value->>'version_id',
      'version_number',m.value->'version_number','revision',m.value->>'text_revision',
      'filename',m.value->>'filename','file_type',m.value->>'file_type','storage_path',m.value->>'storage_path',
      'library_kind',m.value->>'library_kind','start_char',(m.value->>'pos')::integer-1,
      'end_char',(m.value->>'pos')::integer-1+char_length(p_query),
      'excerpt_start_char',greatest((m.value->>'pos')::integer-161,0),
      'excerpt',(select substring(item.text_content from greatest((m.value->>'pos')::integer-160,1) for char_length(p_query)+320)
        from public.document_version_texts item where item.version_id=(m.value->>'version_id')::uuid
          and item.source_revision=(m.value->>'text_revision')::uuid)
    ) order by m.ordinality) from jsonb_array_elements(hits) with ordinality m where m.ordinality<=page_limit),'[]'::jsonb)) into result;
  return result;
end;
$$;

create or replace function public.search_project_directory(
  p_user_id text,p_user_email text,p_search_term text,p_limit integer,p_offset integer,p_workspace text default null
) returns jsonb language sql stable set search_path=public,pg_temp as $$
  with search as materialized (
    select lower(coalesce(p_search_term,'')) term,
      '%'||replace(replace(replace(coalesce(p_search_term,''),'\','\\'),'%','\%'),'_','\_')||'%' pattern
  ), reachable as materialized (
    select p.* from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
  ), page as materialized (
    select p.* from reachable p cross join search s
    where strpos(lower(coalesce(p.name,'')),s.term)>0 or strpos(lower(coalesce(p.cm_number,'')),s.term)>0
      or exists(select 1 from public.documents d join public.document_versions v on v.id=d.current_version_id and v.deleted_at is null
        where d.project_id=p.id and d.trashed_at is null and v.filename ilike s.pattern escape '\')
    order by p.updated_at desc nulls last,p.id
    limit greatest(coalesce(p_limit,20),1)+1 offset greatest(coalesce(p_offset,0),0)
  ), page_documents as materialized (
    select d.* from page p cross join search s
    cross join lateral (
      select item.* from public.documents item
      join public.document_versions v on v.id=item.current_version_id and v.deleted_at is null
      where item.project_id=p.id and item.trashed_at is null and v.filename ilike s.pattern escape '\'
      offset 0
    ) d
  ), grouped_documents as (
    select d.project_id,jsonb_agg(to_jsonb(d) order by d.id) documents from page_documents d group by d.project_id
  )
  select coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object(
    'is_owner',coalesce(p.user_id::text=p_user_id,false),'documents',coalesce(d.documents,'[]'::jsonb),'folders','[]'::jsonb
  ) order by p.updated_at desc nulls last,p.id),'[]'::jsonb)
  from page p left join grouped_documents d on d.project_id=p.id;
$$;
revoke all on function public.search_project_directory(text,text,text,integer,integer,text) from public,anon,authenticated;
grant execute on function public.search_project_directory(text,text,text,integer,integer,text) to service_role;

create or replace function public.get_projects_overview(
  p_user_id text,
  p_user_email text default null
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  name text,
  cm_number text,
  practice text,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  owner_display_name text,
  owner_email text,
  access_role text,
  document_count integer,
  chat_count integer,
  review_count integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_projects as (
    select p.*, access.role as list_access_role
    from public.project_list_access(p_user_id,p_user_email,null) access
    join public.projects p on p.id=access.project_id
    where true
  ),
  document_counts as (
    select d.project_id, count(*)::integer as document_count
    from public.documents d
    where d.project_id in (select vp.id from visible_projects vp) and d.trashed_at is null
    group by d.project_id
  ),
  chat_counts as (
    select c.project_id, count(*)::integer as chat_count
    from public.chats c
    where c.project_id in (select vp.id from visible_projects vp)
    group by c.project_id
  ),
  review_counts as (
    select tr.project_id, count(*)::integer as review_count
    from public.tabular_reviews tr
    where tr.project_id in (select vp.id from visible_projects vp)
    group by tr.project_id
  )
  select
    vp.id,
    vp.user_id::text as user_id,
    vp.org_id,
    public.project_access_scope(vp.id, vp.org_id, vp.visibility) as access_scope,
    (
      select nullif(trim(o.name), '')
      from public.organizations o
      where o.id = vp.org_id
    ) as organization_name,
    vp.name,
    vp.cm_number,
    vp.practice,
    vp.created_at,
    vp.updated_at,
    coalesce(vp.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end), false) as is_owner,
    nullif(trim(up.display_name), '') as owner_display_name,
    -- Populated at last. The column has always been declared and always
    -- returned NULL, so the UI's "ask the project admin" line had no address
    -- to render and silently collapsed to nothing.
    up.email as owner_email,
    vp.list_access_role as access_role,
    coalesce(dc.document_count, 0) as document_count,
    coalesce(cc.chat_count, 0) as chat_count,
    coalesce(rc.review_count, 0) as review_count
  from visible_projects vp
  left join public.user_profiles up
    on up.user_id = vp.user_id
  left join document_counts dc
    on dc.project_id = vp.id
  left join chat_counts cc
    on cc.project_id = vp.id
  left join review_counts rc
    on rc.project_id = vp.id
  order by vp.created_at desc;
$$;

create or replace function public.get_projects_overview(
  p_user_id text,
  p_user_email text,
  p_scope text,
  p_limit integer,
  p_offset integer,
  p_search_term text,
  p_sort_key text,
  p_sort_direction text,
  p_practice text,
  p_owner_user_id text,
  p_workspace text default null,
  p_participating_only boolean default false
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  name text,
  cm_number text,
  practice text,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  owner_display_name text,
  owner_email text,
  access_role text,
  document_count integer,
  chat_count integer,
  review_count integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_projects as (
    select p.*, access.role as list_access_role
    from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
    where (
        p_participating_only is not true
        or p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        or (p.org_id is null and exists (
          select 1 from public.project_access_grants participation
          where participation.project_id=p.id and participation.email=lower(trim(p_user_email))
        ))
        or (p.org_id is not null and exists (
          select 1 from public.project_org_access_overrides participation
          where participation.project_id=p.id
            and participation.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
            and participation.role in ('owner','editor','viewer')
        ))
      )
      and public.workspace_matches(p_workspace, p.org_id)
      and (
        coalesce(p_scope, 'all') = 'all'
        or (p_scope = 'mine' and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))
        or (p_scope = 'shared' and (p.user_id is null or p.user_id::text <> p_user_id))
        or (
          p_scope = 'collaborative'
          and (
            p.user_id is null
            or p.user_id::text <> p_user_id
            or public.project_access_scope(p.id, p.org_id, p.visibility) <> 'private'
          )
        )
        or (
          p_scope = 'private'
          and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
          and public.project_access_scope(p.id, p.org_id, p.visibility) = 'private'
        )
        -- The Public and Private tabs: public is open to the whole
        -- organization; everything else, shared with individuals or not, is
        -- private.
        or (
          p_scope = 'public'
          and public.project_access_scope(p.id, p.org_id, p.visibility) = 'organization'
        )
        or (
          p_scope = 'nonpublic'
          and public.project_access_scope(p.id, p.org_id, p.visibility) <> 'organization'
        )
      )
      and (
        p_search_term is null
        or p_search_term = ''
        or lower(coalesce(p.name, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
        or lower(coalesce(p.cm_number, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
        or lower(coalesce(p.practice, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
      )
      and (p_practice is null or p.practice = p_practice)
      and (p_owner_user_id is null or p.user_id = (case when p_owner_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_owner_user_id::uuid end))
  ),
  -- Page first. Counts are computed for every visible project only when the
  -- caller sorts by one (it orders the whole list); otherwise only for the
  -- page's rows. CASE evaluates a count subquery only when its key is chosen.
  page as materialized (
    select * from (
      select vp.*,
        case when p_sort_key = 'files' then (select count(*)::integer from public.documents d where d.project_id = vp.id and d.trashed_at is null) end as sort_document_count,
        case when p_sort_key = 'chats' then (select count(*)::integer from public.chats c where c.project_id = vp.id) end as sort_chat_count,
        case when p_sort_key = 'reviews' then (select count(*)::integer from public.tabular_reviews tr where tr.project_id = vp.id) end as sort_review_count
      from visible_projects vp
    ) vp
    order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vp.name, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vp.name, '')) else null end desc,
    case when p_sort_key = 'cm' and p_sort_direction = 'asc' then lower(coalesce(vp.cm_number, '')) else null end asc,
    case when p_sort_key = 'cm' and p_sort_direction = 'desc' then lower(coalesce(vp.cm_number, '')) else null end desc,
    case when p_sort_key = 'files' and p_sort_direction = 'asc' then vp.sort_document_count else null end asc,
    case when p_sort_key = 'files' and p_sort_direction = 'desc' then vp.sort_document_count else null end desc,
    case when p_sort_key = 'chats' and p_sort_direction = 'asc' then vp.sort_chat_count else null end asc,
    case when p_sort_key = 'chats' and p_sort_direction = 'desc' then vp.sort_chat_count else null end desc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'asc' then vp.sort_review_count else null end asc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'desc' then vp.sort_review_count else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vp.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vp.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then vp.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then vp.updated_at else null end desc,
    vp.created_at desc,
    vp.id asc
    limit greatest(coalesce(p_limit, 20), 1)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    vp.id,
    vp.user_id::text as user_id,
    vp.org_id,
    public.project_access_scope(vp.id, vp.org_id, vp.visibility) as access_scope,
    (
      select nullif(trim(o.name), '')
      from public.organizations o
      where o.id = vp.org_id
    ) as organization_name,
    vp.name,
    vp.cm_number,
    vp.practice,
    vp.created_at,
    vp.updated_at,
    coalesce(vp.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end), false) as is_owner,
    nullif(trim(up.display_name), '') as owner_display_name,
    -- Populated at last. The column has always been declared and always
    -- returned NULL, so the UI's "ask the project admin" line had no address
    -- to render and silently collapsed to nothing.
    up.email as owner_email,
    vp.list_access_role as access_role,
    coalesce(vp.sort_document_count, (select count(*)::integer from public.documents d where d.project_id = vp.id and d.trashed_at is null)) as document_count,
    coalesce(vp.sort_chat_count, (select count(*)::integer from public.chats c where c.project_id = vp.id)) as chat_count,
    coalesce(vp.sort_review_count, (select count(*)::integer from public.tabular_reviews tr where tr.project_id = vp.id)) as review_count
  from page vp
  left join public.user_profiles up
    on up.user_id = vp.user_id
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vp.name, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vp.name, '')) else null end desc,
    case when p_sort_key = 'cm' and p_sort_direction = 'asc' then lower(coalesce(vp.cm_number, '')) else null end asc,
    case when p_sort_key = 'cm' and p_sort_direction = 'desc' then lower(coalesce(vp.cm_number, '')) else null end desc,
    case when p_sort_key = 'files' and p_sort_direction = 'asc' then vp.sort_document_count else null end asc,
    case when p_sort_key = 'files' and p_sort_direction = 'desc' then vp.sort_document_count else null end desc,
    case when p_sort_key = 'chats' and p_sort_direction = 'asc' then vp.sort_chat_count else null end asc,
    case when p_sort_key = 'chats' and p_sort_direction = 'desc' then vp.sort_chat_count else null end desc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'asc' then vp.sort_review_count else null end asc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'desc' then vp.sort_review_count else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vp.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vp.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then vp.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then vp.updated_at else null end desc,
    vp.created_at desc,
    vp.id asc;
$$;
revoke all on function public.get_projects_overview(text,text,text,integer,integer,text,text,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.get_projects_overview(text,text,text,integer,integer,text,text,text,text,text,text,boolean) to service_role;
