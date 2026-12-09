// Facade of the law-alerts module («Cambios de ley», docs/connectors.md,
// "System tools"). N1 holds only the connection: one run of ContextLex MX's
// Diario Oficial notices query with a person's own account. The sweep, the filter and the
// screen come in later slices.

export { fetchDofNotices } from "./lawAlerts.dofNotices";
export type { DofNoticesRun, FetchDofNoticesInput } from "./lawAlerts.dofNotices";
export { LAW_ALERT_FAILURE_CODES, LAW_ALERT_FAILURE_LABEL } from "./lawAlerts.shared";
export type { DofNotice, DofNoticeQuery, LawAlertFailureCode } from "./lawAlerts.shared";
