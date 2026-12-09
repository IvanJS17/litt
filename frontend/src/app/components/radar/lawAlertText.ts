"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { LawAlertClassification, LawAlertItem } from "@mike/contracts";

/** The words of a law alert: its dates as plain text, and its mark from Jev. */
export function useLawAlertWords() {
  const t = useTranslations();
  const format = useFormatter();
  // Calendar days are shown at noon UTC so no zone moves them.
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const moment = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" });
  const mark = (classification: LawAlertClassification) => t(`lawAlerts.card.mark.${classification}`);
  const materia = (value: NonNullable<LawAlertItem["materia"]>) => t(`clientProfile.line.materia.${value}`);
  return { day, moment, mark, materia };
}

/** The id of an alert's card in the iguala's screen: the target of a link from «Hoy». */
export const LAW_ALERT_ANCHOR = "aviso-";

/** With an alert id the link lands on that alert; without it, on the block. */
export const lawAlertsHref = (projectId: string, matterId: string, alertId?: string) =>
  `/projects/${encodeURIComponent(projectId)}/matters/${encodeURIComponent(matterId)}/radar#${alertId ? `${LAW_ALERT_ANCHOR}${encodeURIComponent(alertId)}` : "cambios-de-ley"}`;
