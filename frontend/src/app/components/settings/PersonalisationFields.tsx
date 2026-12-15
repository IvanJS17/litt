"use client";

import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  authInputUIClassName,
  InputUI,
  TextButtonUI,
  Dropdown,
  DropdownCheckboxItem,
  DropdownContent,
  DropdownItem,
  DropdownLabel,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownTrigger,
} from "@mike/ui";
import { FieldLabel } from "@/app/components/ui/form-field";
import { cn } from "@/app/lib/utils";
import type { PersonalisationDetails } from "@/app/lib/mikeApi";
import {
  COUNTRY_OPTIONS,
  MAX_PRACTICE_AREAS,
  PRACTICE_AREA_OPTIONS,
  PRACTICE_SETTING_OPTIONS,
  PROFESSIONAL_TITLE_LABEL_KEYS,
  PROFESSIONAL_TITLE_OPTIONS,
  countryLabel,
  practiceAreaLabel,
  type PracticeSetting,
  type ProfessionalTitle,
} from "@/app/onboarding/options";
import { useLocale, useTranslations } from "next-intl";

const COMMON_PRACTICE_AREAS = PRACTICE_AREA_OPTIONS.filter(
  (area) => area !== "Other",
);
const NOT_SET_OPTION = "__not_set__";

/**
 * Stored practice areas as the field holds them: a listed area in the list's
 * own spelling, whatever capitals it was stored with (or the interface
 * language's name for it), and every area once. A stored "litigation" is then
 * the ticked Litigation, not a typed area beside it that typing "Litigation"
 * again would double.
 */
function splitPracticeAreas(
  areas: readonly string[],
  labelOf: (area: string) => string,
) {
  const listed: string[] = [];
  const other: string[] = [];
  for (const stored of areas) {
    const area = stored.trim();
    if (!area) continue;
    const same = (candidate: string) =>
      candidate.toLowerCase() === area.toLowerCase();
    const common = COMMON_PRACTICE_AREAS.find(
      (candidate) => same(candidate) || same(labelOf(candidate)),
    );
    if (common) {
      if (!listed.includes(common)) listed.push(common);
    } else if (!other.some(same)) {
      other.push(area);
    }
  }
  return { listed, other };
}

export type PersonalisationField =
  | "professionalTitle"
  | "practiceSetting"
  | "jurisdiction"
  | "practiceAreas";

export type PersonalisationFieldGroup =
  "professionalTitle" | "practiceSetting" | "jurisdiction" | "practiceAreas";

export interface PersonalisationInitialValues {
  jurisdiction: string;
  practiceSetting: PracticeSetting | null;
  professionalTitle: ProfessionalTitle | null;
  practiceAreas: string[];
}

export function personalisationInitialValues(profile: {
  jurisdiction: string | null;
  practiceSetting: PracticeSetting | null;
  professionalTitle: ProfessionalTitle | null;
  practiceAreas: string[];
}): PersonalisationInitialValues {
  return {
    jurisdiction: profile.jurisdiction ?? "",
    practiceSetting: profile.practiceSetting ?? null,
    professionalTitle: profile.professionalTitle ?? null,
    practiceAreas: profile.practiceAreas,
  };
}

export function usePersonalisationFields(
  initial: PersonalisationInitialValues,
  onFieldChange?: (field: PersonalisationField) => void,
) {
  const t = useTranslations();
  const locale = useLocale();
  const [initialAreas] = useState(() =>
    splitPracticeAreas(initial.practiceAreas, (area) =>
      practiceAreaLabel(area, t),
    ),
  );
  // A listed country, or one the person typed under Other.
  const [jurisdiction, setJurisdictionState] = useState(initial.jurisdiction);
  const [practiceSetting, setPracticeSettingState] =
    useState<PracticeSetting | null>(initial.practiceSetting);
  const [professionalTitle, setProfessionalTitleState] =
    useState<ProfessionalTitle | null>(initial.professionalTitle);
  const [selectedAreas, setSelectedAreas] = useState(initialAreas.listed);
  // The areas the person typed under Other.
  const [otherAreas, setOtherAreas] = useState(initialAreas.other);

  const practiceAreas = useMemo(
    () => [...selectedAreas, ...otherAreas],
    [otherAreas, selectedAreas],
  );
  const details = useMemo<PersonalisationDetails>(
    () => ({
      jurisdiction: jurisdiction || null,
      practiceSetting,
      professionalTitle,
      practiceAreas,
    }),
    [jurisdiction, practiceAreas, practiceSetting, professionalTitle],
  );

  const changed = (field: PersonalisationField) => onFieldChange?.(field);
  // Listed and typed areas count together: the server refuses a longer list
  // whole, and with it every later save that resends the list.
  const areasFull = practiceAreas.length >= MAX_PRACTICE_AREAS;

  return {
    jurisdiction,
    practiceSetting,
    professionalTitle,
    selectedAreas,
    otherAreas,
    practiceAreas,
    /** No further area can be chosen until one is removed. */
    areasFull,
    details,
    /**
     * A listed country (one typed under Other is matched to it, whatever
     * its capitals), one typed under Other, or "" for not set.
     */
    setJurisdiction(value: string) {
      const typed = value.trim();
      setJurisdictionState(
        COUNTRY_OPTIONS.find(
          (country) =>
            country.toLowerCase() === typed.toLowerCase() ||
            countryLabel(country, locale).toLowerCase() ===
              typed.toLowerCase(),
        ) ?? typed,
      );
      changed("jurisdiction");
    },
    setPracticeSetting(value: PracticeSetting | null) {
      setPracticeSettingState(value);
      changed("practiceSetting");
    },
    setProfessionalTitle(value: ProfessionalTitle | null) {
      setProfessionalTitleState(value);
      changed("professionalTitle");
    },
    toggleArea(area: string) {
      if (areasFull && !selectedAreas.includes(area)) return;
      setSelectedAreas((current) =>
        current.includes(area)
          ? current.filter((item) => item !== area)
          : [...current, area],
      );
      changed("practiceAreas");
    },
    /**
     * Adds an area typed under Other. One already in the list is ticked
     * instead of added twice, whatever its capitals; one already chosen, or
     * one past the most a profile holds, changes nothing.
     */
    addOtherArea(value: string) {
      const area = value.trim();
      if (!area) return;
      const same = (candidate: string) =>
        candidate.toLowerCase() === area.toLowerCase();
      // Saved values stay the English identifiers: a listed area typed in
      // the interface language is that area, not a second one.
      const listed = COMMON_PRACTICE_AREAS.find(
        (candidate) =>
          same(candidate) ||
          practiceAreaLabel(candidate, t).toLowerCase() === area.toLowerCase(),
      );
      const chosen = listed
        ? selectedAreas.includes(listed)
        : otherAreas.some(same);
      if (chosen || areasFull) return;
      if (listed) {
        setSelectedAreas((current) =>
          current.includes(listed) ? current : [...current, listed],
        );
      } else {
        setOtherAreas((current) =>
          current.some(same) ? current : [...current, area],
        );
      }
      changed("practiceAreas");
    },
    removeOtherArea(area: string) {
      setOtherAreas((current) => current.filter((item) => item !== area));
      changed("practiceAreas");
    },
  };
}

export type PersonalisationFieldsState = ReturnType<
  typeof usePersonalisationFields
>;

export function PersonalisationFields({
  form,
  order = [
    "professionalTitle",
    "practiceSetting",
    "jurisdiction",
    "practiceAreas",
  ],
  statusFor,
  className,
  renderGroup,
}: {
  form: PersonalisationFieldsState;
  order?: readonly PersonalisationFieldGroup[];
  statusFor?: (field: PersonalisationField) => string | null;
  className?: string;
  renderGroup?: (
    group: PersonalisationFieldGroup,
    content: ReactNode,
  ) => ReactNode;
}) {
  const t = useTranslations();
  const groups: Record<PersonalisationFieldGroup, ReactNode> = {
    professionalTitle: (
      <ProfileDropdown
        id="professional-title"
        label={t("settings.personalisationFields.title")}
        status={statusFor?.("professionalTitle")}
        value={form.professionalTitle}
        placeholder={t("settings.personalisationFields.selectATitle")}
        options={PROFESSIONAL_TITLE_OPTIONS.map((title) => ({
          value: title,
          label: t(PROFESSIONAL_TITLE_LABEL_KEYS[title]),
        }))}
        onChange={(value) =>
          form.setProfessionalTitle(value ? (value as ProfessionalTitle) : null)
        }
      />
    ),
    practiceSetting: (
      <ProfileDropdown
        id="practice-setting"
        label={t("settings.personalisationFields.professionalSetting")}
        status={statusFor?.("practiceSetting")}
        value={form.practiceSetting}
        placeholder={t("settings.personalisationFields.selectAProfessionalSetting")}
        options={PRACTICE_SETTING_OPTIONS.map((option) => ({
          value: option.value,
          label: t(option.labelKey),
        }))}
        onChange={(value) =>
          form.setPracticeSetting(value ? (value as PracticeSetting) : null)
        }
      />
    ),
    jurisdiction: (
      <JurisdictionDropdown
        jurisdiction={form.jurisdiction}
        status={statusFor?.("jurisdiction")}
        onChange={form.setJurisdiction}
      />
    ),
    practiceAreas: (
      <PracticeAreasField form={form} status={statusFor?.("practiceAreas")} />
    ),
  };

  return (
    <div className={className}>
      {order.map((group) => (
        <Fragment key={group}>
          {renderGroup ? (
            renderGroup(group, groups[group])
          ) : (
            <div>{groups[group]}</div>
          )}
        </Fragment>
      ))}
    </div>
  );
}

function ProfileDropdown({
  id,
  label,
  status,
  value,
  placeholder,
  options,
  onChange,
}: {
  id: string;
  label: string;
  status?: string | null;
  value: string | null;
  placeholder: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const t = useTranslations();
  const labelId = useId();
  const valueId = useId();
  return (
    <div>
      <FieldLabelRow label={label} htmlFor={id} labelId={labelId} status={status} />
      <Dropdown>
        <DropdownTrigger asChild>
          <button
            id={id}
            type="button"
            aria-labelledby={`${labelId} ${valueId}`}
            className={cn(
              "flex h-9 w-full items-center justify-between text-left text-sm outline-none",
              authInputUIClassName,
              !value && "text-gray-400",
            )}
          >
            <span id={valueId} className="truncate">
              {options.find((option) => option.value === value)?.label ??
                placeholder}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
          </button>
        </DropdownTrigger>
        <DropdownContent
          align="start"
          sideOffset={6}
          className="w-[var(--radix-dropdown-menu-trigger-width)]"
        >
          <DropdownRadioGroup
            value={value ?? ""}
            onValueChange={(nextValue) =>
              onChange(nextValue === NOT_SET_OPTION ? "" : nextValue)
            }
          >
            <DropdownRadioItem value={NOT_SET_OPTION}>
              {t("settings.personalisationFields.notSet")}
            </DropdownRadioItem>
            {options.map((option) => (
              <DropdownRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownRadioItem>
            ))}
          </DropdownRadioGroup>
        </DropdownContent>
      </Dropdown>
    </div>
  );
}

function FieldLabelRow({
  label,
  htmlFor,
  labelId,
  status,
}: {
  label: string;
  htmlFor?: string;
  /** The id of the label, for the control that is named by it and its value. */
  labelId?: string;
  status?: string | null;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      {htmlFor ? (
        <FieldLabel id={labelId} htmlFor={htmlFor}>{label}</FieldLabel>
      ) : (
        <FieldLabel as="p" id={labelId}>{label}</FieldLabel>
      )}
      {status !== undefined && (
        <span className="text-xs text-gray-400" aria-live="polite">
          {status ?? ""}
        </span>
      )}
    </div>
  );
}

/**
 * The practice areas, chosen in one dropdown: the field says how many are
 * chosen. Other turns the dropdown to a screen of its own, with a box for
 * the person's own area, added with Enter or the arrow in the box. Each area
 * added this way joins the list ticked, above Other, and unticking it
 * removes it; Other stays, for the next one.
 */
function PracticeAreasField({
  form,
  status,
}: {
  form: PersonalisationFieldsState;
  status?: string | null;
}) {
  const t = useTranslations();
  const labelId = useId();
  return (
    <div>
      <FieldLabelRow
        label={t("settings.personalisationFields.practiceAreas")}
        labelId={labelId}
        status={status}
      />
      <PracticeAreasDropdown form={form} labelId={labelId} />
    </div>
  );
}

function PracticeAreasDropdown({
  form,
  labelId,
}: {
  form: PersonalisationFieldsState;
  labelId: string;
}) {
  const t = useTranslations();
  const valueId = useId();
  const areaLabel = (area: string) => practiceAreaLabel(area, t);
  const [screen, setScreen] = useState<"areas" | "other">("areas");
  const count = form.practiceAreas.length;

  return (
    <Dropdown
      onOpenChange={(open) => {
        if (!open) setScreen("areas");
      }}
    >
      <DropdownTrigger asChild>
        <button
          type="button"
          aria-labelledby={`${labelId} ${valueId}`}
          className={cn(
            "flex h-9 w-full items-center justify-between text-left text-sm outline-none",
            authInputUIClassName,
            count === 0 && "text-gray-400",
          )}
        >
          <span id={valueId} className="truncate">
            {count
              ? t("settings.personalisationFields.lengthSelected", {
                  length: count,
                })
              : t("settings.personalisationFields.selectPracticeAreas")}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </DropdownTrigger>
      <DropdownContent
        align="start"
        sideOffset={6}
        className="max-h-72 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        {screen === "other" ? (
          <OtherEntryScreen
            placeholder={t("settings.personalisationFields.otherPracticeArea")}
            addLabel={t("settings.personalisationFields.addPracticeArea")}
            onBack={() => setScreen("areas")}
            onAdd={(area) => {
              form.addOtherArea(area);
              setScreen("areas");
            }}
          />
        ) : (
          <>
            {form.areasFull ? (
              <DropdownLabel className="whitespace-normal text-xs normal-case tracking-normal text-gray-500">
                {t("settings.personalisationFields.practiceAreasFull", {
                  max: MAX_PRACTICE_AREAS,
                })}
              </DropdownLabel>
            ) : null}
            {COMMON_PRACTICE_AREAS.map((area) => {
              const checked = form.selectedAreas.includes(area);
              return (
                <DropdownCheckboxItem
                  key={area}
                  checked={checked}
                  disabled={form.areasFull && !checked}
                  onCheckedChange={() => form.toggleArea(area)}
                  onSelect={(event) => event.preventDefault()}
                >
                  {areaLabel(area)}
                </DropdownCheckboxItem>
              );
            })}
            {form.otherAreas.map((area) => (
              <DropdownCheckboxItem
                key={area}
                checked
                onCheckedChange={() => form.removeOtherArea(area)}
                onSelect={(event) => event.preventDefault()}
              >
                {area}
              </DropdownCheckboxItem>
            ))}
            <DropdownItem
              disabled={form.areasFull}
              onSelect={(event) => {
                event.preventDefault();
                setScreen("other");
              }}
            >
              {t("settings.personalisationFields.other")}
              <ChevronRight
                aria-hidden="true"
                className="ml-auto h-3.5 w-3.5 text-gray-400"
              />
            </DropdownItem>
          </>
        )}
      </DropdownContent>
    </Dropdown>
  );
}

/**
 * The jurisdiction, one of the listed countries or one the person types:
 * Other turns the dropdown to a screen of its own, as the practice areas'
 * does, and what is typed there becomes the jurisdiction, shown ticked in
 * the list above Other.
 */
function JurisdictionDropdown({
  jurisdiction,
  status,
  onChange,
}: {
  jurisdiction: string;
  status?: string | null;
  onChange: (value: string) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const labelId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<"countries" | "other">("countries");
  const typed =
    jurisdiction &&
    !COUNTRY_OPTIONS.includes(jurisdiction as (typeof COUNTRY_OPTIONS)[number])
      ? jurisdiction
      : null;
  const sortedCountries = COUNTRY_OPTIONS.map((country) => ({
    country,
    label: countryLabel(country, locale),
  })).sort((a, b) => a.label.localeCompare(b.label, locale));

  return (
    <div>
      <FieldLabelRow
        label={t("settings.personalisationFields.jurisdictionOfPractice")}
        htmlFor="jurisdiction"
        labelId={labelId}
        status={status}
      />
      <Dropdown
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setScreen("countries");
        }}
      >
        <DropdownTrigger asChild>
          <button
            id="jurisdiction"
            type="button"
            aria-labelledby={`${labelId} ${valueId}`}
            className={cn(
              "flex h-9 w-full items-center justify-between text-left text-sm outline-none",
              authInputUIClassName,
              !jurisdiction && "text-gray-400",
            )}
          >
            <span id={valueId} className="truncate">
              {jurisdiction
                ? countryLabel(jurisdiction, locale)
                : t("settings.personalisationFields.selectACountry")}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
          </button>
        </DropdownTrigger>
        <DropdownContent
          align="start"
          sideOffset={6}
          className="max-h-72 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
        >
          {screen === "other" ? (
            <OtherEntryScreen
              placeholder={t("settings.personalisationFields.otherJurisdiction")}
              addLabel={t("settings.personalisationFields.useThisJurisdiction")}
              onBack={() => setScreen("countries")}
              onAdd={(value) => {
                onChange(value);
                setOpen(false);
                setScreen("countries");
              }}
            />
          ) : (
            <>
              <DropdownRadioGroup
                value={jurisdiction || NOT_SET_OPTION}
                onValueChange={(next) =>
                  onChange(next === NOT_SET_OPTION ? "" : next)
                }
              >
                <DropdownRadioItem value={NOT_SET_OPTION}>
                  {t("settings.personalisationFields.notSet")}
                </DropdownRadioItem>
                {sortedCountries.map(({ country, label }) => (
                  <DropdownRadioItem key={country} value={country}>
                    {label}
                  </DropdownRadioItem>
                ))}
                {typed ? (
                  <DropdownRadioItem value={typed}>{typed}</DropdownRadioItem>
                ) : null}
              </DropdownRadioGroup>
              <DropdownItem
                onSelect={(event) => {
                  event.preventDefault();
                  setScreen("other");
                }}
              >
                {t("settings.personalisationFields.other")}
                <ChevronRight
                  aria-hidden="true"
                  className="ml-auto h-3.5 w-3.5 text-gray-400"
                />
              </DropdownItem>
            </>
          )}
        </DropdownContent>
      </Dropdown>
    </div>
  );
}

/**
 * A dropdown's Other screen, in place of its list: Back to the list, and a
 * box for the person's own value, given with Enter or the arrow in the box.
 */
function OtherEntryScreen({
  placeholder,
  addLabel,
  onBack,
  onAdd,
}: {
  /** Also the box's name. */
  placeholder: string;
  /** The arrow's name. */
  addLabel: string;
  onBack: () => void;
  /** Called with the trimmed value, never an empty one. */
  onAdd: (value: string) => void;
}) {
  const t = useTranslations();
  const [draft, setDraft] = useState("");
  const value = draft.trim();
  const add = () => {
    if (value) onAdd(value);
  };
  return (
    // The menu reads letters as a search of its items, and arrows as moves
    // between them: on this screen they belong to the box. Escape still
    // closes the menu.
    <div
      className="space-y-1.5 p-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
      }}
    >
      <TextButtonUI size="xs" className="-ml-0.5 min-h-7 pr-2" onClick={onBack}>
        <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
        {t("settings.personalisationFields.back")}
      </TextButtonUI>
      <div className="relative">
        <InputUI
          autoFocus
          aria-label={placeholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // Enter that picks an input method's candidate finishes the
            // word, not the entry. 229 is what browsers that do not set
            // isComposing on that keydown report instead.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            add();
          }}
          maxLength={100}
          placeholder={placeholder}
          className={cn("w-full pr-9", authInputUIClassName)}
        />
        <button
          type="button"
          aria-label={addLabel}
          disabled={!value}
          onClick={add}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-gray-500 transition-colors hover:text-gray-950 focus-visible:outline-none focus-visible:text-gray-950 disabled:cursor-default disabled:text-gray-300"
        >
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
