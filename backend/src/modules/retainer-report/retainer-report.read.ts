/**
 * Reads what the report needs from the modules that own it (requests, client
 * profile, radar) and hands it to the pure builder. Only an owner or editor of
 * a private retainer matter generates a report; anyone else gets the 404 of the
 * rest of the matter's routes (or a 403 for a member who may only read).
 */

import type { RetainerReport, RetainerReportLocale } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { resolveTrainingStage } from "../../lib/training";
import type { Db } from "../../lib/supabase";
import { loadFacts } from "../client-profile/client-profile.service";
import { authorizeMatterMember, type MatterAccess } from "../matters/matters.service";
import { getMatterRadar } from "../radar/radar.service";
import { listMatterRequests } from "../requests/requests.service";
import { buildReport } from "./retainer-report.build";
import { REPORT_TRAINEE_CODE, todayInMexicoCity, type ReportPeriodSpec } from "./retainer-report.shared";

export type ReportActor = {
  userId: string;
  userEmail?: string | null;
  projectId: unknown;
  matterId: unknown;
  /** Injected by tests; the real clock otherwise. */
  now?: Date;
};

const NOT_FOUND = "Not found";

/**
 * A person in training (the training module's one definition, as for assigning
 * requests) does not generate the report: refused before anything is read.
 */
export async function isInTraining(db: Db, userId: string, access: MatterAccess): Promise<boolean> {
  return (await resolveTrainingStage(db, userId, { orgId: access.organizationId, projectId: access.projectId })) !== null;
}

export const traineeFailure = () =>
  failure("forbidden", "People in training do not generate the retainer report.", REPORT_TRAINEE_CODE);

/** The caller as an owner or editor of a private retainer matter who is not in training, or the failure. */
export async function authorizeReportWriter(db: Db, actor: ReportActor): Promise<ServiceResult<MatterAccess>> {
  const access = await authorizeMatterMember(db, { ...actor, write: true });
  if (!access.ok) return access;
  if (!access.data.isRetainer) return failure("not_found", NOT_FOUND);
  if (await isInTraining(db, actor.userId, access.data)) return traineeFailure();
  return access;
}

export async function getRetainerReport(
  db: Db,
  actor: ReportActor & { period: ReportPeriodSpec; locale: RetainerReportLocale },
): Promise<ServiceResult<RetainerReport>> {
  try {
    const access = await authorizeReportWriter(db, actor);
    if (!access.ok) return access;
    const now = actor.now ?? new Date();

    const { data: matter, error } = await db.from("matters").select("name").eq("id", access.data.matterId).maybeSingle();
    if (error) return internalFailure(error);

    const requests = await listMatterRequests(db, actor);
    if (!requests.ok) return requests;
    const facts = await loadFacts(db, access.data);
    if (!facts.ok) return facts;
    const radar = await getMatterRadar(db, { ...actor, now });
    if (!radar.ok) return radar;

    return ok(
      buildReport({
        today: todayInMexicoCity(now),
        days: actor.period.kind === "days" ? actor.period.days : 90,
        ...(actor.period.kind === "quarter" ? { quarter: actor.period.which } : {}),
        locale: actor.locale,
        matterName: (matter as { name?: string | null } | null)?.name ?? null,
        requests: requests.data.requests,
        types: requests.data.types,
        facts: facts.data,
        radarItems: radar.data.items,
      }),
    );
  } catch (error) {
    return internalFailure(error);
  }
}
