-- Migration date: 2026-12-13
--
-- LiTT: service_role could not run the recovery of an archived project of a departed member in production.
-- resolve_org_departure_archive (called by the backend as service_role, orgs.retention.ts) calls assign_org_departure_item, and
-- assign_org_member_items calls it too; both are SECURITY INVOKER, so they run as service_role. assign_org_departure_item calls
-- matter_member_in_training, whose EXECUTE was revoked from public, anon and authenticated (20261209_01, 20261209_09) and never
-- granted to service_role: "permission denied for function matter_member_in_training" (production: has_function_privilege = f,
-- proacl {postgres=X/postgres}).
--
-- The class: a function revoked from public that a non-definer function calls must be executable by the role that runs the caller.
-- The guard backend/src/__tests__/integration/serviceRoleCallees.postgres.test.ts scans a database built from schema.sql and found
-- this function as the only one. Nothing is granted to anon or authenticated; no function changes its security definer setting.
--
-- Re-runnable: grant is idempotent.

grant execute on function public.matter_member_in_training(uuid, uuid) to service_role;
