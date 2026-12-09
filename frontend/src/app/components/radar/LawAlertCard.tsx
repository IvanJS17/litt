"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import type { LawAlertItem } from "@mike/contracts";
import { FormTextInput } from "@/app/components/ui/form-field";
import { REASON_MAX } from "./radarOptions";
import { LAW_ALERT_ANCHOR, useLawAlertWords } from "./lawAlertText";

/**
 * One law alert: what the Diario Oficial published, with its official link only
 * when it is official, Jev's mark, and what the team did with it. Text from the
 * notice is data, shown as text. States are plain words. «Revisar» accepts;
 * «Descartar» asks for a reason, and cancelling it changes nothing. A notice the
 * filter set aside can only be reviewed: dismissing what is already set aside
 * decides nothing.
 */
export function LawAlertCard({
  item,
  names,
  canWrite,
  setAside,
  busy,
  highlighted = false,
  onAccept,
  onDismiss,
}: {
  item: LawAlertItem;
  names: ReadonlyMap<string, string | null>;
  canWrite: boolean;
  /** In the folded list «Descartados por el filtro». */
  setAside: boolean;
  busy: boolean;
  /** The alert the person came for from «Hoy»: marked and focused by the list. */
  highlighted?: boolean;
  onAccept: () => void;
  onDismiss: (reason: string) => void;
}) {
  const t = useTranslations();
  const id = useId();
  const { day, moment, mark, materia } = useLawAlertWords();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [missingReason, setMissingReason] = useState(false);
  const pending = item.status === "pending";
  // Opening «Descartar» moves the focus to its field; cancelling gives it back to the button that opened it.
  const wasDismissing = useRef(false);
  useEffect(() => {
    if (dismissing) document.getElementById(`${id}-reason`)?.focus();
    else if (wasDismissing.current) document.getElementById(`${id}-dismiss`)?.focus();
    wasDismissing.current = dismissing;
  }, [dismissing, id]);
  const who = (item.decided_by ? names.get(item.decided_by) : null) ?? t("lawAlerts.history.unknownPerson");
  const history =
    pending || !item.decided_at
      ? null
      : [
          t(`lawAlerts.history.${item.status === "accepted" ? "accepted" : "dismissed"}`, { name: who, date: moment(item.decided_at) }),
          item.decision_reason ? t("lawAlerts.history.reason", { reason: item.decision_reason }) : null,
        ]
          .filter(Boolean)
          .join(" · ");

  function dismiss() {
    if (!reason.trim()) {
      setMissingReason(true);
      return;
    }
    onDismiss(reason.trim());
  }

  return (
    <article
      id={`${LAW_ALERT_ANCHOR}${item.id}`}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className={`min-w-0 scroll-mt-4 space-y-2 rounded-xl bg-app-surface/60 p-4 focus-visible:outline-none ${highlighted ? "ring-2 ring-focus ring-offset-2" : ""}`}
    >
      <header className="space-y-1">
        <p className="text-xs font-medium text-gray-700">
          {mark(item.classification)}
          {item.outside_materias ? <span className="font-normal text-gray-500"> · {t("lawAlerts.card.outside")}</span> : null}
        </p>
        <h3 id={`${id}-title`} className="min-w-0 break-words text-sm font-medium text-gray-900">
          {item.title}
        </h3>
        <p className="text-xs text-gray-600">{t("lawAlerts.card.published", { date: day(item.published_at) })}</p>
      </header>
      <div className="space-y-0.5 text-xs text-gray-600">
        {item.work ? <p className="break-words">{t("lawAlerts.card.work", { work: item.work })}</p> : null}
        {item.materia ? <p>{t("lawAlerts.card.materia", { materia: materia(item.materia) })}</p> : null}
        {item.effective_from ? <p>{t("lawAlerts.card.effectiveFrom", { date: day(item.effective_from) })}</p> : null}
        {item.effective_rule ? <p className="break-words">{t("lawAlerts.card.rule", { rule: item.effective_rule })}</p> : null}
        <p>
          {item.official && item.notice_url ? (
            <a
              href={item.notice_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded underline hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              {t("lawAlerts.card.officialLink")}
            </a>
          ) : (
            <span className="text-gray-500">{t("lawAlerts.card.unofficial")}</span>
          )}
        </p>
      </div>
      <p className="text-xs text-gray-500">{t("lawAlerts.fixedNotice")}</p>
      {history ? <p className="break-words text-xs text-gray-500">{history}</p> : null}
      {canWrite && pending ? (
        <div className="space-y-2">
          {dismissing ? (
            <div className="space-y-1">
              <label htmlFor={`${id}-reason`} className="block text-xs font-medium text-gray-900">
                {t("lawAlerts.actions.reasonLabel")}
              </label>
              <FormTextInput
                id={`${id}-reason`}
                value={reason}
                maxLength={REASON_MAX}
                disabled={busy}
                aria-invalid={missingReason || undefined}
                aria-describedby={missingReason ? `${id}-reason-error` : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setMissingReason(false);
                }}
              />
              {missingReason ? (
                <p id={`${id}-reason-error`} role="alert" className="text-xs text-gray-700">
                  {t("lawAlerts.actions.reasonRequired")}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {dismissing ? (
              <TextButtonUI
                type="button"
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => {
                  setDismissing(false);
                  setReason("");
                  setMissingReason(false);
                }}
              >
                {t("lawAlerts.actions.cancel")}
              </TextButtonUI>
            ) : null}
            {!setAside ? (
              <PillButtonUI
                id={`${id}-dismiss`}
                type="button"
                tone="white"
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => (dismissing ? dismiss() : setDismissing(true))}
              >
                {busy && dismissing ? t("lawAlerts.actions.dismissing") : dismissing ? t("lawAlerts.actions.dismissConfirm") : t("lawAlerts.actions.dismiss")}
              </PillButtonUI>
            ) : null}
            {!dismissing ? (
              <PillButtonUI
                type="button"
                tone="black"
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={busy}
                aria-busy={busy}
                onClick={onAccept}
              >
                {busy ? t("lawAlerts.actions.accepting") : t("lawAlerts.actions.accept")}
              </PillButtonUI>
            ) : null}
          </div>
        </div>
      ) : null}
    </article>
  );
}
