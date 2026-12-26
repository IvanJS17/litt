"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI, TextButtonUI } from "@mike/ui";
import type { DownloadNaming, DownloadNamingElement, DownloadNamingSettings } from "@mike/contracts";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsSelectRow } from "@/app/components/settings/SettingsSelectRow";
import { SettingsDescription, SettingsLabel, SettingsMoreInfo } from "@/app/components/settings/SettingsText";
import { showToast } from "@/app/components/ui/toast";
import {
  DEFAULT_DOWNLOAD_NAMING,
  DEFAULT_NAMING_PRESET,
  NAMING_DATE_FORMATS,
  NAMING_ELEMENTS,
  NAMING_PRESETS,
  NAMING_SEPARATORS,
  downloadName,
  moveElement,
  namingDate,
  presetOf,
  sameNaming,
} from "@/app/lib/downloadNaming";
import { notifyError } from "@/app/lib/userFacingError";

/** The invented version the examples name: version 3, 26 December 2026. */
const SAMPLE_INSTANT = "2026-12-26T18:00:00Z";

// The radio keeps the base focus outline: a ring offset paints its gap white on the dark theme.
const RADIO_CLASS = "mt-0.5 h-4 w-4 shrink-0 accent-interactive";
/** On a phone a row's action shows its icon alone, in a 32 px target; its accessible name says what it acts on. */
const ROW_ACTION_CLASS = "max-sm:size-8 max-sm:px-0";
/**
 * «Save» goes off without leaving the tab order (`aria-disabled`, not `disabled`), so the focus stays on it after a
 * save. These are the pill's own off-state classes, said for that attribute.
 */
const SAVE_CLASS =
  "ml-auto aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:active:scale-100 aria-disabled:hover:bg-gray-950/88 dark:aria-disabled:hover:bg-primary";

const SEPARATOR_KEYS = { "_": "underscore", "-": "hyphen", " ": "space" } as const;
const DATE_KEYS = {
  "DDMMYYYY": "dayMonthYear",
  "YYYY-MM-DD": "isoDashed",
  "YYYYMMDD": "isoCompact",
  "DD-MM-YYYY": "dayMonthYearDashed",
} as const;

/**
 * The file name convention of a person or a firm: ready-made options, or one
 * built element by element, with a live example. Buttons move the elements, so
 * nothing depends on dragging.
 */
export function DownloadNamingCard({
  title,
  intro,
  load,
  save,
}: {
  title: string;
  intro: string;
  load: () => Promise<DownloadNamingSettings>;
  /** Saves the convention; `null` restores the included one. */
  save: (naming: DownloadNaming | null) => Promise<DownloadNamingSettings>;
}) {
  const t = useTranslations();
  const id = useId();
  const [settings, setSettings] = useState<DownloadNamingSettings | null>(null);
  const [draft, setDraft] = useState<DownloadNaming>(DEFAULT_DOWNLOAD_NAMING);
  /** «Custom» stays chosen while building, even when the result equals a ready-made option. */
  const [custom, setCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  /** Where the focus goes after the next render, when the control that had it leaves the page or goes off. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    focusNext.current = null;
    document.getElementById(next)?.focus();
  });

  const apply = useCallback((next: DownloadNamingSettings) => {
    setSettings(next);
    setDraft(next.naming);
    setCustom(!presetOf(next.naming));
  }, []);

  useEffect(() => {
    let current = true;
    Promise.resolve().then(() => loadRef.current()).then(
      (next) => {
        if (current) apply(next);
      },
      (error) => {
        if (current) notifyError(error, { action: t("settings.downloadNaming.couldNotLoad") });
      },
    );
    return () => {
      current = false;
    };
    // Loaded once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  const canManage = settings?.can_manage !== false;
  const locked = !canManage || saving;
  const chosen = custom ? "custom" : (presetOf(draft)?.id ?? "custom");
  const changed = settings ? !sameNaming(draft, settings.naming) : false;

  const facts = {
    filename: `${t("settings.downloadNaming.sample.document")}.docx`,
    versionNumber: 3,
    createdAt: SAMPLE_INSTANT,
    label: t("settings.downloadNaming.sample.label"),
    matterNumber: "2026-014",
    matterName: t("settings.downloadNaming.sample.matter"),
    authorName: t("settings.downloadNaming.sample.author"),
  };

  async function persist() {
    if (!settings || saving || !changed) return;
    setSaving(true);
    try {
      apply(await save(sameNaming(draft, DEFAULT_DOWNLOAD_NAMING) ? null : draft));
      showToast({ tone: "success", title: t("settings.downloadNaming.saved") });
    } catch (error) {
      notifyError(error, { action: t("settings.downloadNaming.couldNotSave"), onRetry: () => void persist() });
    } finally {
      setSaving(false);
    }
  }

  const setElements = (elements: DownloadNamingElement[]) => setDraft((current) => ({ ...current, elements }));
  const elementName = (element: DownloadNamingElement) => t(`settings.downloadNaming.element.${element}`);

  const option = (value: string, name: string, example: string, checked: boolean, onChoose: () => void) => (
    <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-interactive-soft">
      <input
        id={`${id}-radio-${value}`}
        type="radio"
        name={`${id}-option`}
        value={value}
        checked={checked}
        disabled={locked}
        onChange={onChoose}
        aria-describedby={example ? `${id}-${value}` : undefined}
        aria-labelledby={`${id}-${value}-name`}
        className={RADIO_CLASS}
      />
      <span className="min-w-0 space-y-0.5">
        <span id={`${id}-${value}-name`} className="block text-sm font-medium text-gray-900">{name}</span>
        {example ? (
          <span id={`${id}-${value}`} className="block text-xs text-gray-500 [overflow-wrap:anywhere]">{example}</span>
        ) : null}
      </span>
    </label>
  );

  return (
    <section className="space-y-3" aria-labelledby={id}>
      <SettingsHeading id={id}>{title}</SettingsHeading>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <div className="min-w-0 space-y-1">
            <SettingsDescription>{t("settings.downloadNaming.appliesTo")}</SettingsDescription>
            <SettingsDescription>{t("settings.downloadNaming.firstVersion")}</SettingsDescription>
            {!canManage ? <SettingsDescription>{t("settings.downloadNaming.readOnly")}</SettingsDescription> : null}
            <SettingsMoreInfo>
              <p>{intro}</p>
            </SettingsMoreInfo>
          </div>
        </SettingsRow>
        {!settings ? (
          <SettingsRow layout="stacked">
            <div className="h-24 animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
          </SettingsRow>
        ) : (
          <>
            <SettingsRow layout="stacked">
              <div className="min-w-0 space-y-1">
                <SettingsLabel>{t("settings.downloadNaming.example")}</SettingsLabel>
                <output
                  aria-live="polite"
                  aria-label={t("settings.downloadNaming.example")}
                  className="block text-sm font-medium text-gray-900 [overflow-wrap:anywhere]"
                >
                  {downloadName(draft, facts)}
                </output>
              </div>
            </SettingsRow>
            <SettingsRow layout="stacked">
              <div role="radiogroup" aria-label={t("settings.downloadNaming.choose")} className="-mx-2 min-w-0">
                {NAMING_PRESETS.map((preset) =>
                  option(preset.id, t(`settings.downloadNaming.preset.${preset.id}`), downloadName(preset.naming, facts), chosen === preset.id, () => {
                    setDraft(preset.naming);
                    setCustom(false);
                  }),
                )}
                {option("custom", t("settings.downloadNaming.preset.custom"), chosen === "custom" ? downloadName(draft, facts) : t("settings.downloadNaming.customHint"), chosen === "custom", () => setCustom(true))}
              </div>
            </SettingsRow>
            {chosen === "custom" ? (
              <>
                <SettingsRow layout="stacked">
                  <div className="min-w-0 space-y-2">
                    <SettingsLabel id={`${id}-order`}>{t("settings.downloadNaming.order")}</SettingsLabel>
                    <SettingsDescription>{t("settings.downloadNaming.documentStays")}</SettingsDescription>
                    <ol aria-labelledby={`${id}-order`} className="divide-y divide-gray-100">
                      {draft.elements.map((element, index) => (
                        <li key={element} className="flex items-center gap-3 py-2">
                          <span className="min-w-0 flex-1 text-sm text-gray-900">{elementName(element)}</span>
                          {canManage ? (
                            <span className="ml-auto flex flex-wrap items-center gap-1">
                              <TextButtonUI
                                id={`${id}-part-${element}-up`}
                                size="sm"
                                type="button"
                                className={ROW_ACTION_CLASS}
                                disabled={saving || index === 0}
                                aria-label={t("settings.downloadNaming.moveUp", { name: elementName(element) })}
                                onClick={() => {
                                  focusNext.current = `${id}-part-${element}-${index === 1 ? "down" : "up"}`;
                                  setElements(moveElement(draft.elements, index, -1));
                                }}
                              >
                                <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
                                <span className="max-sm:sr-only">{t("settings.downloadNaming.up")}</span>
                              </TextButtonUI>
                              <TextButtonUI
                                id={`${id}-part-${element}-down`}
                                size="sm"
                                type="button"
                                className={ROW_ACTION_CLASS}
                                disabled={saving || index === draft.elements.length - 1}
                                aria-label={t("settings.downloadNaming.moveDown", { name: elementName(element) })}
                                onClick={() => {
                                  focusNext.current = `${id}-part-${element}-${index + 2 === draft.elements.length ? "up" : "down"}`;
                                  setElements(moveElement(draft.elements, index, 1));
                                }}
                              >
                                <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
                                <span className="max-sm:sr-only">{t("settings.downloadNaming.down")}</span>
                              </TextButtonUI>
                              <TextButtonUI
                                id={`${id}-part-${element}-remove`}
                                size="sm"
                                type="button"
                                className={ROW_ACTION_CLASS}
                                disabled={saving || element === "document"}
                                aria-label={t("settings.downloadNaming.removeNamed", { name: elementName(element) })}
                                onClick={() => {
                                  focusNext.current = `${id}-add-${element}`;
                                  setElements(draft.elements.filter((other) => other !== element));
                                }}
                              >
                                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                                <span className="max-sm:sr-only">{t("settings.downloadNaming.remove")}</span>
                              </TextButtonUI>
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                    {canManage && draft.elements.length < NAMING_ELEMENTS.length ? (
                      <div role="group" aria-label={t("settings.downloadNaming.available")} className="space-y-1">
                        <p className="text-xs font-medium text-gray-700">{t("settings.downloadNaming.available")}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          {NAMING_ELEMENTS.filter((element) => !draft.elements.includes(element)).map((element) => (
                            <TextButtonUI
                              key={element}
                              id={`${id}-add-${element}`}
                              size="sm"
                              type="button"
                              className="max-sm:min-h-8"
                              disabled={saving}
                              aria-label={t("settings.downloadNaming.addNamed", { name: elementName(element) })}
                              onClick={() => {
                                focusNext.current = `${id}-part-${element}-up`;
                                setElements([...draft.elements, element]);
                              }}
                            >
                              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                              {elementName(element)}
                            </TextButtonUI>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </SettingsRow>
                {canManage ? (
                  <>
                    <SettingsSelectRow
                      id={`${id}-separator`}
                      label={t("settings.downloadNaming.separator")}
                      value={draft.separator}
                      options={NAMING_SEPARATORS.map((separator) => ({
                        value: separator,
                        label: t(`settings.downloadNaming.separatorName.${SEPARATOR_KEYS[separator]}`),
                        description: t("settings.downloadNaming.separatorHelp"),
                      }))}
                      onChange={(separator) => setDraft((current) => ({ ...current, separator: separator as DownloadNaming["separator"] }))}
                    />
                    <SettingsSelectRow
                      id={`${id}-date`}
                      label={t("settings.downloadNaming.dateFormat")}
                      value={draft.date}
                      options={NAMING_DATE_FORMATS.map((format) => ({
                        value: format,
                        label: namingDate(SAMPLE_INSTANT, format),
                        description: t(`settings.downloadNaming.dateName.${DATE_KEYS[format]}`),
                      }))}
                      onChange={(date) => setDraft((current) => ({ ...current, date: date as DownloadNaming["date"] }))}
                    />
                  </>
                ) : null}
              </>
            ) : null}
            {canManage ? (
              <SettingsRow layout="stacked">
                <div className="flex flex-wrap items-center gap-2">
                  <TextButtonUI
                    size="sm"
                    type="button"
                    className="max-sm:min-h-8"
                    disabled={saving || sameNaming(draft, DEFAULT_DOWNLOAD_NAMING)}
                    onClick={() => {
                      focusNext.current = `${id}-radio-${DEFAULT_NAMING_PRESET.id}`;
                      setDraft(DEFAULT_DOWNLOAD_NAMING);
                      setCustom(false);
                    }}
                  >
                    <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("settings.downloadNaming.restore", { name: t(`settings.downloadNaming.preset.${DEFAULT_NAMING_PRESET.id}`) })}
                  </TextButtonUI>
                  <PillButtonUI
                    type="button"
                    tone="black"
                    size="normal"
                    className={SAVE_CLASS}
                    aria-disabled={!changed || saving || undefined}
                    aria-busy={saving}
                    onClick={() => void persist()}
                  >
                    {saving ? t("settings.downloadNaming.saving") : t("settings.downloadNaming.save")}
                  </PillButtonUI>
                </div>
              </SettingsRow>
            ) : null}
          </>
        )}
      </GlassCardUI>
    </section>
  );
}
