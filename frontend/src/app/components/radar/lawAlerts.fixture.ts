import type { LawAlertItem, LawAlertStatus, MatterLawAlerts } from "@mike/contracts";

// Synthetic law alerts for the screen's tests: titles and links are invented.
export const alertItem = (over: Partial<LawAlertItem> = {}): LawAlertItem => ({
  id: "alert-1",
  title: "DECRETO por el que se reforma la Ley del Impuesto sobre la Renta",
  published_at: "2026-12-08",
  effective_from: null,
  effective_rule: null,
  work: "Ley del Impuesto sobre la Renta",
  notice_url: "https://www.dof.gob.mx/nota/1",
  official: true,
  materia: "fiscal",
  outside_materias: false,
  classification: "probablemente",
  status: "pending",
  decision_reason: null,
  decided_by: null,
  decided_at: null,
  ...over,
});

export const lawStatus = (over: Partial<LawAlertStatus> = {}): LawAlertStatus => ({
  matter_id: "matter-1",
  state: "ok",
  titular_user_id: "user-ana",
  enabled_at: "2026-12-08T14:00:00Z",
  since_date: "2026-12-08",
  last_ok_day: "2026-12-09",
  unreviewed_since: null,
  last_failure: null,
  paused_reason: null,
  ...over,
});

export const lawAlerts = (over: Partial<MatterLawAlerts> = {}): MatterLawAlerts => ({
  retainer: true,
  status: lawStatus(),
  titular_name: "Ana Abogada",
  can_write: true,
  in_training: false,
  can_switch: true,
  profile_ready: true,
  connection: "connected",
  last_query: { since: "2026-12-08", consulted_at: "2026-12-09T14:00:05Z" },
  people: [
    { user_id: "user-ana", name: "Ana Abogada" },
    { user_id: "user-beto", name: "Beto Editor" },
  ],
  alerts: [],
  filtered: [],
  stats: { accepted: 0, dismissed: 0, pending: 0, filtered_out: 0, unclassified: 0 },
  truncated: false,
  ...over,
});
