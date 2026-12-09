/**
 * The client's line of business (giro) and materias in the ficha of an iguala
 * (docs/client-profile.md): what a lawyer knows about the client and writes by
 * hand, so the law-change radar can later tell which notices may touch it.
 *
 * The giro is a short text the lawyer wrote; the materias are ticks from the
 * closed list ContextLex MX uses for its laws. Nothing here asks a model for
 * anything. If the giro ever goes into a prompt it goes through `promptLine`
 * with a maximum, never raw.
 */

import type { ClientLineOfBusiness, ClientMateria } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { resolveTrainingStage } from "../../lib/training";
import { authorizeMatterMember, refuseTrainee } from "../matters/matters.service";
import { cleanText, isRecord, NOT_A_RETAINER_CODE, type Parsed } from "./client-profile.shared";

/** The closed list, in ContextLex MX's order (packages/norma_ficha, key `materias`). */
export const MATERIAS: readonly ClientMateria[] = [
  "penal",
  "civil",
  "mercantil",
  "fiscal",
  "laboral",
  "administrativo",
  "electoral",
  "constitucional",
  "ambiental",
  "salud",
  "educacion",
];
export const GIRO_MAX = 120;
export const INVALID_LINE_OF_BUSINESS_CODE = "invalid_line_of_business";
export const LINE_OF_BUSINESS_AUDIT_ACTION = "client_profile.line_of_business_set";

export type LineOfBusinessValue = { giro: string | null; materias: ClientMateria[] };

const invalid = (detail: string): { ok: false; detail: string; code: string } => ({
  ok: false,
  detail,
  code: INVALID_LINE_OF_BUSINESS_CODE,
});

/** The giro and at least one materia: what the radar needs before it runs. */
export function hasLawAlertProfile(value: LineOfBusinessValue): boolean {
  return value.giro !== null && value.giro.length > 0 && value.materias.length > 0;
}

export function parseLineOfBusiness(body: unknown): Parsed<LineOfBusinessValue> {
  if (!isRecord(body)) return invalid("A request body is required.");
  for (const key of Object.keys(body)) if (key !== "giro" && key !== "materias") return invalid(`${key} is not a field.`);
  let giro: string | null = null;
  if (body.giro !== undefined && body.giro !== null) {
    if (typeof body.giro !== "string") return invalid(`giro must be text of at most ${GIRO_MAX} characters.`);
    if (body.giro.trim() !== "") {
      giro = cleanText(body.giro, GIRO_MAX);
      if (!giro) return invalid(`giro must be at most ${GIRO_MAX} characters.`);
    }
  }
  if (!Array.isArray(body.materias)) return invalid("materias must be a list.");
  if (body.materias.length > MATERIAS.length * 4) return invalid("materias has too many entries.");
  const chosen = new Set<string>();
  for (const item of body.materias) {
    if (typeof item !== "string" || !(MATERIAS as readonly string[]).includes(item))
      return invalid(`materias takes only: ${MATERIAS.join(", ")}.`);
    chosen.add(item);
  }
  return { ok: true, value: { giro, materias: MATERIAS.filter((materia) => chosen.has(materia)) } };
}

type Actor = { userId: string; userEmail?: string | null; projectId: unknown; matterId: unknown };
type Row = { giro: string | null; materias: string[] | null; updated_by: string | null; updated_at: string };
const COLUMNS = "giro, materias, updated_by, updated_at";

async function present(db: Db, row: Row | null, canWrite: boolean): Promise<ServiceResult<ClientLineOfBusiness>> {
  const value: LineOfBusinessValue = {
    giro: row?.giro ?? null,
    materias: MATERIAS.filter((materia) => (row?.materias ?? []).includes(materia)),
  };
  let capturedBy: ClientLineOfBusiness["captured_by"] = null;
  if (row?.updated_by) {
    const profiles = await loadCreatorProfiles(db, [{ user_id: row.updated_by }]);
    const profile = profiles.get(row.updated_by);
    capturedBy = { user_id: row.updated_by, name: profile?.display_name ?? profile?.email ?? null };
  }
  return ok({
    retainer: true,
    can_write: canWrite,
    ...value,
    has_law_alert_profile: hasLawAlertProfile(value),
    captured_by: capturedBy,
    captured_at: row?.updated_at ?? null,
  });
}

/** Read by the whole iguala team; a person in training reads it and cannot write. */
export async function getLineOfBusiness(db: Db, actor: Actor): Promise<ServiceResult<ClientLineOfBusiness>> {
  try {
    const access = await authorizeMatterMember(db, actor);
    if (!access.ok) return access;
    if (!access.data.isRetainer)
      return ok({
        retainer: false,
        can_write: false,
        giro: null,
        materias: [],
        has_law_alert_profile: false,
        captured_by: null,
        captured_at: null,
      });
    const { data, error } = await db
      .from("matter_client_line_of_business")
      .select(COLUMNS)
      .eq("matter_id", access.data.matterId)
      .maybeSingle();
    if (error) return internalFailure(error);
    const training = access.data.canWrite
      ? await resolveTrainingStage(db, actor.userId, { orgId: access.data.organizationId, projectId: access.data.projectId })
      : null;
    return present(db, (data as unknown as Row | null) ?? null, access.data.canWrite && training === null);
  } catch (error) {
    return internalFailure(error);
  }
}

/** Replaces the giro and materias. Matter owner or editor who is not in training; audited. */
export async function saveLineOfBusiness(
  db: Db,
  actor: Actor & { body: unknown },
): Promise<ServiceResult<ClientLineOfBusiness>> {
  try {
    const access = await authorizeMatterMember(db, { ...actor, write: true });
    if (!access.ok) return access;
    const trainee = await refuseTrainee(db, actor.userId, access.data);
    if (trainee) return trainee;
    if (!access.data.isRetainer) return failure("conflict", "The matter is not a retainer.", NOT_A_RETAINER_CODE);
    const parsed = parseLineOfBusiness(actor.body);
    if (!parsed.ok) return failure("validation", parsed.detail, parsed.code);
    const { data, error } = await db
      .from("matter_client_line_of_business")
      .upsert(
        {
          matter_id: access.data.matterId,
          giro: parsed.value.giro,
          materias: parsed.value.materias,
          updated_by: actor.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "matter_id" },
      )
      .select(COLUMNS)
      .single();
    if (error || !data) return internalFailure(error);
    // The history is this trail: the table keeps only the latest save. Ids and codes, not the giro's text.
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: access.data.organizationId,
      action: LINE_OF_BUSINESS_AUDIT_ACTION,
      surface: "client_profile",
      projectId: access.data.projectId,
      detail: {
        matter_id: access.data.matterId,
        materias: parsed.value.materias,
        giro_length: parsed.value.giro ? [...parsed.value.giro].length : 0,
      },
    });
    return present(db, data as unknown as Row, true);
  } catch (error) {
    return internalFailure(error);
  }
}
