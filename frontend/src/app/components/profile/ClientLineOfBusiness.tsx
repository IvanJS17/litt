"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import type { ClientLineOfBusiness as LineOfBusiness, ClientMateria } from "@mike/contracts";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { FormTextInput } from "@/app/components/ui/form-field";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientLineOfBusiness, saveClientLineOfBusiness } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/** The closed list of ContextLex MX, in its order. */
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

/**
 * «Giro y materias» of the ficha (docs/client-profile.md): what the client does
 * and the areas of law that matter to it, written by the lawyer by hand. The
 * matter's owners and editors save it; a person in training, a viewer or
 * anyone else on the team only reads it. Saving is one click, undoing is
 * Cancel (it puts back what is saved, with no message): nothing here warns in
 * red after a click.
 */
export function ClientLineOfBusiness({ projectId, matterId }: { projectId: string; matterId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const id = useId();
  const [saved, setSaved] = useState<LineOfBusiness | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [giro, setGiro] = useState("");
  const [materias, setMaterias] = useState<ReadonlySet<ClientMateria>>(new Set());
  const [saving, setSaving] = useState(false);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  const adopt = (next: LineOfBusiness) => {
    setSaved(next);
    setGiro(next.giro ?? "");
    setMaterias(new Set(next.materias));
  };

  useEffect(() => {
    let current = true;
    setSaved(null);
    setLoadFailed(false);
    getClientLineOfBusiness(projectId, matterId).then(
      (next) => {
        if (!current) return;
        setSaved(next);
        setGiro(next.giro ?? "");
        setMaterias(new Set(next.materias));
      },
      () => {
        if (current) setLoadFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, matterId, reload]);

  async function save() {
    setSaving(true);
    try {
      adopt(await saveClientLineOfBusiness(projectId, matterId, { giro: giro.trim(), materias: MATERIAS.filter((m) => materias.has(m)) }));
    } catch (error) {
      notifyError(error, { action: t("clientProfile.line.couldNotSave") });
    } finally {
      setSaving(false);
    }
  }

  const heading = (
    <div className="space-y-1">
      <h2 id={`${id}-title`} className="font-serif text-lg text-gray-900">
        {t("clientProfile.line.title")}
      </h2>
      <p className="text-sm text-gray-600">{t("clientProfile.line.description")}</p>
    </div>
  );

  if (loadFailed)
    return (
      <section aria-labelledby={`${id}-title`} className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-4 md:p-5`}>
        {heading}
        <p className="text-xs text-gray-500">{t("clientProfile.line.couldNotLoad")}</p>
        <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" onClick={() => setReload((value) => value + 1)}>
          {t("clientProfile.retry")}
        </TextButtonUI>
      </section>
    );
  if (!saved)
    return (
      <section
        aria-labelledby={`${id}-title`}
        aria-busy="true"
        className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-4 md:p-5`}
      >
        {heading}
        <div className="h-10 w-full animate-pulse rounded bg-app-surface" aria-hidden="true" />
      </section>
    );

  const sameAsSaved =
    giro.trim() === (saved.giro ?? "") &&
    materias.size === saved.materias.length &&
    saved.materias.every((materia) => materias.has(materia));
  const when = saved.captured_at
    ? format.dateTime(new Date(saved.captured_at), { dateStyle: "medium", timeStyle: "short" })
    : null;
  const person = saved.captured_by?.name ?? t("clientProfile.history.unknownPerson");
  const capturedLine = when ? t("clientProfile.line.captured", { name: person, date: when }) : t("clientProfile.line.notCaptured");
  const readiness = saved.has_law_alert_profile ? t("clientProfile.line.ready") : t("clientProfile.line.missing");

  if (!saved.can_write)
    return (
      <section aria-labelledby={`${id}-title`} className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-4 md:p-5`}>
        {heading}
        <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-gray-500">{t("clientProfile.line.giroLabel")}</dt>
          <dd className="min-w-0 break-words text-gray-900">{saved.giro ?? t("clientProfile.line.empty")}</dd>
          <dt className="text-gray-500">{t("clientProfile.line.materiasLegend")}</dt>
          <dd className="min-w-0 break-words text-gray-900">
            {saved.materias.length > 0
              ? saved.materias.map((materia) => t(`clientProfile.line.materia.${materia}`)).join(", ")
              : t("clientProfile.line.empty")}
          </dd>
        </dl>
        <p className="text-xs text-gray-500">{capturedLine}</p>
        <p className="text-xs text-gray-500">{t("clientProfile.line.readOnly")}</p>
      </section>
    );

  return (
    <section id="giro-y-materias" aria-labelledby={`${id}-title`} className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} p-4 md:p-5`}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!sameAsSaved && !saving) void save();
        }}
      >
        {heading}
        <div className="space-y-1">
          <label htmlFor={`${id}-giro`} className="block text-sm font-medium text-gray-900">
            {t("clientProfile.line.giroLabel")}
          </label>
          <FormTextInput
            id={`${id}-giro`}
            type="text"
            value={giro}
            maxLength={GIRO_MAX}
            disabled={saving}
            placeholder={t("clientProfile.line.giroPlaceholder")}
            aria-describedby={`${id}-giro-help`}
            onChange={(event) => setGiro(event.target.value)}
          />
          <p id={`${id}-giro-help`} className="text-xs text-gray-500">
            {t("clientProfile.line.giroHelp", { max: GIRO_MAX })}
          </p>
        </div>
        <fieldset className="space-y-2" disabled={saving}>
          <legend className="text-sm font-medium text-gray-900">{t("clientProfile.line.materiasLegend")}</legend>
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 md:grid-cols-3">
            {MATERIAS.map((materia) => (
              <label key={materia} className="flex min-h-6 items-center text-sm text-gray-900 pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  className={TABLE_CHECKBOX_CLASS}
                  checked={materias.has(materia)}
                  onChange={(event) =>
                    setMaterias((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(materia);
                      else next.delete(materia);
                      return next;
                    })
                  }
                />
                {t(`clientProfile.line.materia.${materia}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs text-gray-500">{capturedLine}</p>
            <p className="text-xs text-gray-500">{readiness}</p>
          </div>
          <div className="flex items-center gap-2">
            {!sameAsSaved ? (
              <TextButtonUI
                type="button"
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={saving}
                onClick={() => {
                  setGiro(saved.giro ?? "");
                  setMaterias(new Set(saved.materias));
                }}
              >
                {t("clientProfile.line.cancel")}
              </TextButtonUI>
            ) : null}
            <PillButtonUI
              type="submit"
              tone="black"
              size="normal"
              className="pointer-coarse:min-h-11"
              disabled={sameAsSaved || saving}
              aria-busy={saving}
            >
              {saving ? t("clientProfile.line.saving") : t("clientProfile.line.save")}
            </PillButtonUI>
          </div>
        </div>
      </form>
    </section>
  );
}
