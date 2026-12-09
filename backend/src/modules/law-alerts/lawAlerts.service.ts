// Facade of the law-alerts module («Cambios de ley», docs/law-alerts.md).
// N1: one run of ContextLex MX's Diario Oficial notices query with a person's
// own account. N3: the per-iguala switch with its titular, the daily sweep, the
// stored notices and alerts, Jev's closed «¿le afecta?» and the status a screen
// reads. N4: the routes and the reads the screen and «Hoy» use.

export { fetchDofNotices } from "./lawAlerts.dofNotices";
export type { DofNoticesRun, FetchDofNoticesInput } from "./lawAlerts.dofNotices";
export { LAW_ALERT_FAILURE_CODES, LAW_ALERT_FAILURE_LABEL } from "./lawAlerts.shared";
export type { DofNotice, DofNoticeQuery, LawAlertFailureCode } from "./lawAlerts.shared";
export { disableLawAlerts, enableLawAlerts, getLawAlertSettings } from "./lawAlerts.settings";
export type { LawAlertActor, LawAlertSettings } from "./lawAlerts.settings";
export { acceptLawAlert, dismissLawAlert } from "./lawAlerts.decide";
export type { DecidedAlert } from "./lawAlerts.decide";
export { lawAlertStatusFor } from "./lawAlerts.status";
export type { LawAlertState, LawAlertStatus } from "./lawAlerts.status";
export { runLawAlertSweep } from "./lawAlerts.sweep";
export type { SweepDeps, SweepSummary, TitularOutcome } from "./lawAlerts.sweep";
export { enqueueDueLawAlertSweeps, handleLawAlertSweep, LAW_ALERT_SWEEP_JOB, LAW_ALERT_SWEEP_TICK_MS } from "./lawAlerts.schedule";
export { SWEEP_FAILURE_CODES } from "./lawAlerts.sweepShared";
export type { AlertClassification, AlertStatus, SweepFailureCode } from "./lawAlerts.sweepShared";
export { getMatterLawAlerts } from "./lawAlerts.read";
export { getLawAlertsToday } from "./lawAlerts.today";
