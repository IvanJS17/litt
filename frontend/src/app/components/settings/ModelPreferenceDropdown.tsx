"use client";

import { useId, useState } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import {
  DROPDOWN_ROWS_CLASS,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownLabel,
  DropdownSeparator,
  DropdownTrigger,
  orderedModelGroups,
} from "@mike/ui";
import { type ApiKeyState } from "@/app/lib/mikeApi";
import { type ModelOption } from "@mike/client";
import { isModelAvailable } from "@/app/lib/modelAvailability";
import { SETTINGS_CONTROL_CLASS } from "@/app/components/settings/SettingsTextInput";
import { useTranslations } from "next-intl";

/** A model picker for the Settings preferences: only the models these keys can run. */
export function ModelPreferenceDropdown({
  labelId,
  value,
  onChange,
  apiKeys,
  offeredIds,
  options,
  isSaving,
  isSaved,
  emptyOptionLabel,
}: {
  /** The id of the visible label of this setting: the button is named by it plus the chosen value. */
  labelId: string;
  value: string;
  onChange: (id: string) => void;
  apiKeys?: ApiKeyState;
  /** When given, exactly these models are listed (the firm's list, as the server decides it). */
  offeredIds?: readonly string[];
  options: ModelOption[];
  isSaving?: boolean;
  isSaved?: boolean;
  emptyOptionLabel: string;
}) {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  const availableOptions = options.filter((model) => {
    if (offeredIds) return offeredIds.includes(model.id);
    if (model.source === "Configured") return true;
    if (model.group === "Local") return true;
    return apiKeys ? isModelAvailable(model.id, apiKeys) : false;
  });
  const selected = availableOptions.find((model) => model.id === value);
  const availableGroups = orderedModelGroups(availableOptions).flatMap(
    (group) => {
      const items = availableOptions.filter((model) => model.group === group);
      return items.length ? [{ group, items }] : [];
    },
  );
  const routeCounts = availableOptions.reduce((counts, model) => {
    const key = `${model.group}\u0000${model.label.toLocaleLowerCase()}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());

  return (
    <Dropdown onOpenChange={setIsOpen}>
      <PreferenceTrigger
        labelId={labelId}
        label={
          !value ? emptyOptionLabel : (selected?.label ?? t("settings.models.selectAModel"))
        }
        isOpen={isOpen}
        isSaving={isSaving}
        isSaved={isSaved}
      />
      <DropdownContent
        style={{ width: "var(--radix-dropdown-menu-trigger-width)" }}
        align="start"
      >
        <DropdownItem
          className="cursor-pointer"
          onSelect={() => onChange("")}
        >
          <span className="flex-1">{emptyOptionLabel}</span>
          {!value && <Check className="h-3.5 w-3.5 text-gray-600 ml-1" />}
        </DropdownItem>
        {availableGroups.length > 0 && <DropdownSeparator />}
        {availableGroups.map(({ group, items }, groupIndex) => {
          return (
            <div key={group} className={DROPDOWN_ROWS_CLASS}>
              {groupIndex > 0 && <DropdownSeparator />}
              <DropdownLabel>
                {group}
              </DropdownLabel>
              {items.map((m) => {
                return (
                  <DropdownItem
                    key={m.id}
                    className="cursor-pointer"
                    onSelect={() => onChange(m.id)}
                  >
                    <span className="flex-1">{m.label}</span>
                    {m.source &&
                      (routeCounts.get(
                        `${m.group}\u0000${m.label.toLocaleLowerCase()}`,
                      ) ?? 0) > 1 && (
                        <span className="text-[0.5625rem] font-medium text-gray-400">
                          {m.source}
                        </span>
                      )}
                    {m.id === value && (
                      <Check className="h-3.5 w-3.5 text-gray-600 ml-1" />
                    )}
                  </DropdownItem>
                );
              })}
            </div>
          );
        })}
      </DropdownContent>
    </Dropdown>
  );
}

export function PreferenceTrigger({
  labelId,
  label,
  isOpen,
  isSaving,
  isSaved,
}: {
  /** The visible label of the setting; with the value it names the button. */
  labelId?: string;
  label: string;
  isOpen: boolean;
  isSaving?: boolean;
  isSaved?: boolean;
}) {
  const valueId = useId();
  return (
    <DropdownTrigger asChild>
      <button
        type="button"
        aria-labelledby={labelId ? `${labelId} ${valueId}` : undefined}
        disabled={isSaving}
        className={`flex h-9 items-center justify-between gap-2 hover:bg-gray-200/70 ${SETTINGS_CONTROL_CLASS}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span id={valueId} className="truncate text-gray-900">{label}</span>
        </span>
        {isSaving ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-gray-500" />
        ) : isSaved ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-green-600" />
        ) : (
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-gray-500 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
          />
        )}
      </button>
    </DropdownTrigger>
  );
}
