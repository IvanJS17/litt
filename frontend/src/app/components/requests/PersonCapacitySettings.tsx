"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import type { PersonCapacityPerson, PersonCapacityValues, PersonCapacityView, PersonOwnLoad } from "@mike/contracts";
import { ROW_CHECKBOX_ALIGN_CLASS, TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { FormTextInput } from "@/app/components/ui/form-field";
import { GuideTrigger } from "@/app/components/guides/GuideTrigger";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { getOwnLoad, getPersonCapacity, setPersonCapacity } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";

const CAPACITY_MAX = 50;
const AREAS_MAX = 5;

type Draft = { cap: string; areas: string[] };
const draftOf = (values: PersonCapacityValues): Draft => ({
  cap: values.open_cap === null ? "" : String(values.open_cap),
  areas: values.practice_areas,
});
const capOf = (draft: Draft): number | null | "invalid" => {
  if (draft.cap.trim() === "") return null;
  const value = Number(draft.cap);
  return Number.isInteger(value) && value >= 1 && value <= CAPACITY_MAX ? value : "invalid";
};
const unchanged = (person: PersonCapacityPerson, draft: Draft) =>
  capOf(draft) === person.open_cap &&
  draft.areas.length === person.practice_areas.length &&
  draft.areas.every((area) => person.practice_areas.includes(area));

/**
 * A person's capacity (open requests they can carry at once) and practice
 * areas, in Ajustes del despacho > General (docs/person-capacity.md). Every
 * member reads their own values and who changed them; they do not edit them.
 * An owner or admin edits anyone's, and a mentor their pupils'. Counts of
 * requests, never hours, and not a performance review.
 */
export function PersonCapacitySettings({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const headingId = useId();
  const manageId = useId();
  const [view, setView] = useState<PersonCapacityView | null>(null);
  const [failed, setFailed] = useState(false);
  const [load, setLoad] = useState<PersonOwnLoad | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const mfa = useMfaStepUp();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  useEffect(() => {
    let current = true;
    Promise.resolve()
      .then(() => getPersonCapacity(orgId))
      .then(
        (next) => {
          if (current) setView(next);
        },
        (error) => {
          if (!current) return;
          setFailed(true);
          notifyError(error, { action: tRef.current("requests.capacity.couldNotLoad") });
        },
      );
    Promise.resolve()
      .then(() => getOwnLoad(orgId))
      .then(
        (next) => {
          if (current) setLoad(next);
        },
        () => {
          if (current) setLoadFailed(true);
        },
      );
    return () => {
      current = false;
    };
  }, [orgId]);

  const nameOf = (person: Pick<PersonCapacityPerson, "display_name" | "email">) =>
    person.display_name ?? person.email ?? t("requests.capacity.unnamed");
  const areasText = (areas: string[]) => (areas.length ? areas.join(", ") : null);

  async function save(person: PersonCapacityPerson, draft: Draft) {
    const cap = capOf(draft);
    if (busy || cap === "invalid") return;
    setBusy(person.user_id);
    try {
      const saved = await mfa.run(() =>
        setPersonCapacity(orgId, person.user_id, { open_cap: cap, practice_areas: draft.areas }),
      );
      setView((current) =>
        current
          ? {
              ...current,
              people: current.people.map((entry) => (entry.user_id === saved.user_id ? { ...entry, ...saved } : entry)),
            }
          : current,
      );
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== person.user_id)));
      setAnnouncement(t("requests.capacity.saved", { name: nameOf(person) }));
    } catch (error) {
      notifyError(error, { action: tRef.current("requests.capacity.couldNotSave") });
    } finally {
      setBusy(null);
    }
  }

  const mine = view?.mine;
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      {mfa.popup}
      <div className="flex flex-wrap items-center gap-x-3">
        <SettingsHeading id={headingId}>{t("requests.capacity.title")}</SettingsHeading>
        <GuideTrigger id="donna_requests" />
      </div>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <div className="min-w-0 space-y-1">
            <SettingsDescription>{t("requests.capacity.intro")}</SettingsDescription>
            <SettingsDescription>{t("requests.capacity.fixedBy")}</SettingsDescription>
            <SettingsDescription>{t("requests.capacity.notReview")}</SettingsDescription>
          </div>
        </SettingsRow>
        {failed ? (
          <SettingsRow layout="stacked">
            <p role="alert" className="text-sm text-red-700">
              {t("requests.capacity.couldNotLoad")}
            </p>
          </SettingsRow>
        ) : !view || !mine ? (
          <SettingsRow layout="stacked">
            <div className="h-16 animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
          </SettingsRow>
        ) : (
          <>
            <SettingsRow layout="stacked">
              <dl className="min-w-0 space-y-1 text-sm text-gray-900">
                <div className="flex flex-wrap gap-x-2">
                  <dt className="font-medium">{t("requests.capacity.capacityLabel")}</dt>
                  <dd className="min-w-0 break-words">
                    {mine.open_cap === null
                      ? t("requests.capacity.capacityNone")
                      : t("requests.capacity.capacityValue", { count: mine.open_cap })}
                  </dd>
                </div>
                <div className="flex flex-wrap gap-x-2">
                  <dt className="font-medium">{t("requests.load.ownLabel")}</dt>
                  <dd className="min-w-0 break-words">
                    {load
                      ? [
                          t("requests.load.ownOpen", { count: load.open_count }),
                          load.status ? t(`requests.load.status.${load.status}`) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : loadFailed
                        ? t("requests.load.ownCouldNotLoad")
                        : "…"}
                  </dd>
                </div>
                <div className="flex flex-wrap gap-x-2">
                  <dt className="font-medium">{t("requests.capacity.areasLabel")}</dt>
                  <dd className="min-w-0 break-words">
                    {areasText(mine.practice_areas) ?? t("requests.capacity.areasNone")}
                  </dd>
                </div>
              </dl>
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-gray-900">{t("requests.capacity.historyHeading")}</p>
                {view.history.length === 0 ? (
                  <p className="text-xs text-gray-500">{t("requests.capacity.historyNone")}</p>
                ) : (
                  <ul className="space-y-0.5">
                    {view.history.map((change) => (
                      <li key={`${change.changed_at}-${change.open_cap}`} className="break-words text-xs text-gray-500">
                        {t("requests.capacity.historyEntry", {
                          when: format.dateTime(new Date(change.changed_at), { dateStyle: "medium" }),
                          name: change.changed_by_name ?? t("requests.capacity.historyUnknown"),
                          capacity: change.open_cap === null ? t("requests.capacity.historyCapacityNone") : change.open_cap,
                          areas: areasText(change.practice_areas) ?? t("requests.capacity.historyAreasNone"),
                        })}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </SettingsRow>
            {view.people.length > 0 ? (
              <SettingsRow layout="stacked">
                <div className="min-w-0 space-y-1">
                  <p id={manageId} className="text-sm font-medium text-gray-900">
                    {t("requests.capacity.manageHeading")}
                  </p>
                  <SettingsDescription>{t("requests.capacity.manageHelp", { max: AREAS_MAX })}</SettingsDescription>
                  {view.practice_area_options.length === 0 ? (
                    <SettingsDescription>{t("requests.capacity.noAreasInProfile")}</SettingsDescription>
                  ) : null}
                </div>
                <ul aria-labelledby={manageId} className="space-y-4">
                  {view.people.map((person) => {
                    const draft = drafts[person.user_id] ?? draftOf(person);
                    const name = nameOf(person);
                    const valid = capOf(draft) !== "invalid";
                    const rowBusy = busy !== null;
                    // An area the firm later took off its profile still shows, so it can be cleared.
                    const options = [
                      ...view.practice_area_options,
                      ...person.practice_areas.filter((area) => !view.practice_area_options.includes(area)),
                    ];
                    return (
                      <li key={person.user_id} className="min-w-0 space-y-2">
                        <p className="break-words text-sm text-gray-900">{name}</p>
                        <div className="flex flex-wrap items-end gap-2">
                          <FormTextInput
                            aria-label={t("requests.capacity.capacityInput", { name, max: CAPACITY_MAX })}
                            aria-invalid={!valid}
                            inputMode="numeric"
                            className="w-24"
                            value={draft.cap}
                            maxLength={2}
                            disabled={rowBusy}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [person.user_id]: { ...draft, cap: event.target.value },
                              }))
                            }
                          />
                          <PillButtonUI
                            type="button"
                            tone="black"
                            size="normal"
                            className="pointer-coarse:min-h-11"
                            disabled={rowBusy || !valid || unchanged(person, draft)}
                            onClick={() => void save(person, draft)}
                          >
                            {t("requests.capacity.save")}
                          </PillButtonUI>
                        </div>
                        {options.length > 0 ? (
                          <fieldset className="min-w-0 space-y-1">
                            <legend className="text-xs font-medium text-gray-900">
                              {t("requests.capacity.areasLegend", { name })}
                            </legend>
                            <ul className="space-y-1">
                              {options.map((area) => {
                                const checked = draft.areas.includes(area);
                                return (
                                  <li key={area}>
                                    <label className="flex min-w-0 items-start gap-2 text-sm text-gray-900 pointer-coarse:min-h-11 pointer-coarse:items-center">
                                      <input
                                        type="checkbox"
                                        className={`${TABLE_CHECKBOX_CLASS} ${ROW_CHECKBOX_ALIGN_CLASS}`}
                                        checked={checked}
                                        disabled={rowBusy || (!checked && draft.areas.length >= AREAS_MAX)}
                                        onChange={() =>
                                          setDrafts((current) => ({
                                            ...current,
                                            [person.user_id]: {
                                              ...draft,
                                              areas: checked
                                                ? draft.areas.filter((entry) => entry !== area)
                                                : [...draft.areas, area],
                                            },
                                          }))
                                        }
                                      />
                                      <span className="min-w-0 break-words">{area}</span>
                                    </label>
                                  </li>
                                );
                              })}
                            </ul>
                          </fieldset>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <p role="status" className="sr-only">
                  {announcement}
                </p>
              </SettingsRow>
            ) : null}
          </>
        )}
      </GlassCardUI>
    </section>
  );
}
