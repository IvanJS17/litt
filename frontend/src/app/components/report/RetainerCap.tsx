"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import type { RetainerPanel } from "@mike/contracts";
import { FormTextInput } from "@/app/components/ui/form-field";
import { setRetainerCap } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

const MIN_CAP = 1;
const MAX_CAP = 500;

/**
 * The retainer's optional cap of requests per quarter and what the quarter
 * shown has used of it, inside the partner's panel. The firm's own figure for
 * renegotiating: it never goes into the report the client receives. Owners and
 * editors read it; only the matter owner changes it (the server decides, the
 * form is only shown to the owner), and every change is recorded.
 */
export function RetainerCap({
  projectId,
  matterId,
  cap,
  onChanged,
}: {
  projectId: string;
  matterId: string;
  cap: RetainerPanel["cap"];
  /** Called after the cap was saved, so the panel reads it again. */
  onChanged: () => void;
}) {
  const t = useTranslations();
  const inputId = useId();
  // The text of the field, kept with the cap it started from so a new cap resets it.
  const [draft, setDraft] = useState<{ from: number | null; text: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const text = draft && draft.from === cap.included_requests ? draft.text : cap.included_requests === null ? "" : String(cap.included_requests);

  async function save(value: number | null) {
    setSaving(true);
    try {
      await setRetainerCap(projectId, matterId, value);
      setDraft(null);
      onChanged();
    } catch (error) {
      notifyError(error, { action: t("retainerPanel.cap.couldNotSave") });
    } finally {
      setSaving(false);
    }
  }

  function submit() {
    const value = Number(text);
    if (text.trim() === "" || !Number.isInteger(value) || value < MIN_CAP || value > MAX_CAP) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void save(value);
  }

  const summary =
    cap.included_requests === null
      ? cap.used_requests === null
        ? t("retainerPanel.cap.noneNoData")
        : t("retainerPanel.cap.none", { used: cap.used_requests })
      : cap.used_requests === null
        ? t("retainerPanel.cap.noUsed", { included: cap.included_requests })
        : t("retainerPanel.cap.used", { used: cap.used_requests, included: cap.included_requests });

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-800">{summary}</p>
      <p className="text-xs text-gray-600">{t("retainerPanel.cap.internal")}</p>
      {cap.can_set ? (
        <form
          className="space-y-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor={inputId} className="block text-xs font-medium text-gray-900">
            {t("retainerPanel.cap.label")}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <FormTextInput
              id={inputId}
              type="number"
              inputMode="numeric"
              min={MIN_CAP}
              max={MAX_CAP}
              step={1}
              className="w-32"
              value={text}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${inputId}-error` : undefined}
              onChange={(event) => {
                setInvalid(false);
                setDraft({ from: cap.included_requests, text: event.target.value });
              }}
            />
            <PillButtonUI type="submit" tone="black" size="sm" disabled={saving}>
              {t("retainerPanel.cap.save")}
            </PillButtonUI>
            {cap.included_requests !== null ? (
              <TextButtonUI type="button" size="sm" disabled={saving} onClick={() => void save(null)}>
                {t("retainerPanel.cap.remove")}
              </TextButtonUI>
            ) : null}
          </div>
          {invalid ? (
            <p id={`${inputId}-error`} role="alert" className="text-sm text-red-700">
              {t("retainerPanel.cap.invalid", { min: MIN_CAP, max: MAX_CAP })}
            </p>
          ) : null}
        </form>
      ) : (
        <p className="text-xs text-gray-600">{t("retainerPanel.cap.ownerOnly")}</p>
      )}
    </div>
  );
}
