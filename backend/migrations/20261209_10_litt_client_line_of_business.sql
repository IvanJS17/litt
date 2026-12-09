-- Migration date: 2026-12-09
--
-- The client's line of business (giro) and the areas of law that matter to the
-- client (materias), in the iguala's client profile ("ficha del cliente").
--
-- A lawyer writes the giro by hand (short text, 120 characters at most) and ticks
-- the materias from a CLOSED list: the eleven values ContextLex MX uses for its
-- laws (packages/norma_ficha/vocabulario.json, key `materias`). One row per
-- iguala, replaced when the lawyer saves again (the history is the audit trail:
-- audit_events, action client_profile.line_of_business_set). The row says who
-- saved it and when. Nothing here is read by a model.
--
-- Only a private retainer matter takes a row (a public matter fails closed), as
-- with the profile facts (20261116_60). Row-level security: read by the people
-- who can open the matter; every write is the backend's (service_role), which
-- decides who may write (matter owner or editor who is not in training).
--
-- Re-runnable: the table uses if not exists; constraints, triggers and policies
-- are dropped before they are created; the function uses create or replace.

create table if not exists public.matter_client_line_of_business (
  matter_id uuid primary key references public.matters(id) on delete restrict,
  giro text check (giro is null or char_length(btrim(giro)) between 1 and 120),
  materias text[] not null default '{}'::text[],
  -- No foreign key to auth.users: erasing an account is never blocked by it.
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.matter_client_line_of_business
  drop constraint if exists matter_client_line_of_business_materias_closed;
alter table public.matter_client_line_of_business
  add constraint matter_client_line_of_business_materias_closed
  check (
    cardinality(materias) <= 11
    and materias <@ array[
      'penal', 'civil', 'mercantil', 'fiscal', 'laboral', 'administrativo',
      'electoral', 'constitucional', 'ambiental', 'salud', 'educacion'
    ]::text[]
  );

create or replace function public.matter_client_line_of_business_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'matter_client_line_of_business is replaced, never deleted' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and new.matter_id is distinct from old.matter_id then
    raise exception 'the matter of a line of business does not change' using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'a line of business belongs to a private retainer matter' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.matter_client_line_of_business_guard() from public, anon, authenticated;

drop trigger if exists matter_client_line_of_business_guard_trigger on public.matter_client_line_of_business;
create trigger matter_client_line_of_business_guard_trigger
  before insert or update or delete on public.matter_client_line_of_business
  for each row execute function public.matter_client_line_of_business_guard();

alter table public.matter_client_line_of_business enable row level security;

revoke all on public.matter_client_line_of_business from public, anon, authenticated;
grant select on public.matter_client_line_of_business to authenticated;
grant select, insert, update on public.matter_client_line_of_business to service_role;

drop policy if exists matter_client_line_of_business_select_member on public.matter_client_line_of_business;
create policy matter_client_line_of_business_select_member on public.matter_client_line_of_business
  for select to authenticated using (public.matter_role(matter_id) is not null);
