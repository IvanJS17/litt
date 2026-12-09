// The materia of a notice's law, from ContextLex MX's coverage list, with the
// titular's own connection (the same one the notices came with).
//
// A notice names its law (`work`) only when ContextLex MX resolved it. The
// coverage list gives each law's materia, one of the eleven values of the
// closed list. Anything that does not read cleanly (no connection, a failure,
// a law that is not on the list, a materia outside the eleven) is NO tag: the
// notice goes on without one and is never marked «fuera de sus materias» for
// it. Nothing is guessed. The payload's exact shape is read leniently because
// it has not been checked against the live service (docs/law-alerts.md).

import { CONTEXTLEX_SOURCE_ID, configuredLegalSources } from "../../lib/legalSources";
import { executeMcpToolOnServer } from "../../lib/mcpConnectors";
import type { Db } from "../../lib/supabase";
import type { DofNotice } from "./lawAlerts.shared";
import type { LawAlertMateria } from "./lawAlerts.sweepShared";

const COVERAGE_TOOL = "list_coverage";
const QUERY_MAX = 120;
const ANSWER_MAX_CHARS = 200_000;

export const LAW_ALERT_MATERIAS: readonly LawAlertMateria[] = [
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

export type MateriaLookup = (input: { db: Db; orgId: string; userId: string; notice: DofNotice }) => Promise<LawAlertMateria | null>;

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;

/** One of the eleven values, whatever its accents or case; else null. */
export function normalizeMateria(value: unknown): LawAlertMateria | null {
  if (typeof value !== "string") return null;
  const plain = value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLowerCase();
  return (LAW_ALERT_MATERIAS as readonly string[]).includes(plain) ? (plain as LawAlertMateria) : null;
}

function payloadOf(result: unknown): unknown {
  const root = record(result);
  const structured = record(root?.structuredContent) ?? (Array.isArray(root?.structuredContent) ? root?.structuredContent : null);
  if (structured) return structured;
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block);
    if (value?.type !== "text" || typeof value.text !== "string") continue;
    if (value.text.length > ANSWER_MAX_CHARS) return null;
    try {
      return JSON.parse(value.text);
    } catch {
      return null;
    }
  }
  return null;
}

function entriesOf(payload: unknown): RecordValue[] {
  const list = Array.isArray(payload)
    ? payload
    : (["laws", "items", "results", "coverage", "data"] as const)
        .map((key) => record(payload)?.[key])
        .find((candidate) => Array.isArray(candidate));
  return (Array.isArray(list) ? list : []).map(record).filter((entry): entry is RecordValue => entry !== null);
}

/** The materia of the entry that is exactly the notice's law, or null. Pure. */
export function materiaFromCoverage(payload: unknown, work: string): LawAlertMateria | null {
  for (const entry of entriesOf(payload)) {
    if (entry.work === work) return normalizeMateria(entry.materia);
  }
  return null;
}

export const coverageMateria: MateriaLookup = async ({ db, orgId, userId, notice }) => {
  if (!notice.work) return null;
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  if (!source) return null;
  const query = [...(notice.official_title ?? notice.work)].slice(0, QUERY_MAX).join("");
  try {
    const sent = await executeMcpToolOnServer(
      { userId, orgId },
      { serverUrl: source.url, toolName: COVERAGE_TOOL, arguments: { query }, systemInitiated: true },
      db,
    );
    if (!sent || sent.event.status !== "ok" || !sent.call || sent.call.truncated) return null;
    const payload = payloadOf(sent.call.result);
    return payload === null ? null : materiaFromCoverage(payload, notice.work);
  } catch {
    return null;
  }
};
