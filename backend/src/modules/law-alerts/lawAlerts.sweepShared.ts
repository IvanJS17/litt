// «Cambios de ley», slice N3: the words and shapes the sweep, the decision and
// the screen's status share. No I/O here.

import type { LegalSourceFailure } from "@mike/contracts";
import { LAW_ALERT_FAILURE_CODES, LAW_ALERT_FAILURE_LABEL, type LawAlertFailureCode } from "./lawAlerts.shared";

/** Why a titular's sweep failed: the run's codes, plus two of the sweep's own. */
export const SWEEP_FAILURE_CODES = [...LAW_ALERT_FAILURE_CODES, "too_many_notices", "not_recorded", "internal"] as const;
export type SweepFailureCode = (typeof SWEEP_FAILURE_CODES)[number];

/** The kind of «no verificado: falla de ContextLex MX» line a failure is shown as. */
export function sweepFailureLabel(code: SweepFailureCode): LegalSourceFailure {
  return code === "too_many_notices" || code === "not_recorded" || code === "internal"
    ? "failed"
    : LAW_ALERT_FAILURE_LABEL[code as LawAlertFailureCode];
}

/** The most pages (of 100 notices) one titular's sweep reads; more is a failure, never a silent cut. */
export const SWEEP_MAX_PAGES = 20;
export const SWEEP_PAGE_SIZE = 100;
/** The most (notice × iguala) pairs one sweep sends to Jev; the rest are stored unclassified. */
export const SWEEP_MAX_JEV_CALLS = 300;

export const ALERT_CLASSIFICATIONS = ["probablemente", "tal_vez", "no", "unclassified"] as const;
export type AlertClassification = (typeof ALERT_CLASSIFICATIONS)[number];
export const JEV_ANSWERS = ["probablemente", "tal_vez", "no"] as const;

export const ALERT_STATUSES = ["pending", "accepted", "dismissed"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export const DECISION_REASON_MAX = 500;

export type LawAlertMateria =
  | "penal"
  | "civil"
  | "mercantil"
  | "fiscal"
  | "laboral"
  | "administrativo"
  | "electoral"
  | "constitucional"
  | "ambiental"
  | "salud"
  | "educacion";

/** What the lawyer wrote about the client; the only client data that ever leaves for Jev. */
export type ClientProfile = { giro: string; materias: readonly string[] };

export const LAW_ALERT_FORBIDDEN_CODE = "law_alert_forbidden";
export const LAW_ALERT_SWITCH_OFF_CODE = "law_alert_switch_off";
export const LAW_ALERT_PROFILE_MISSING_CODE = "law_alert_profile_missing";
export const LAW_ALERT_NOT_PENDING_CODE = "law_alert_not_pending";
export const LAW_ALERT_REASON_CODE = "law_alert_reason_required";
