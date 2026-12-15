"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSeparator,
  REASONING_LEVELS,
  REASONING_LEVEL_LABEL_KEYS,
  GlassCardUI,
} from "@mike/ui";
import {
  useUserProfile,
  type PreferenceField,
} from "@/app/contexts/UserProfileContext";
import { mergeConfiguredModelOptions } from "@/app/components/assistant/ModelToggle";
import {
  MODELS,
  SETTINGS_MODELS,
  allRouterModelOptions,
  canonicalModelId,
  routerSelections,
} from "@mike/client";
import { isModelAvailable } from "@/app/lib/modelAvailability";
import {
  SettingsDescription,
  SettingsLabel,
} from "@/app/components/settings/SettingsText";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { useOllamaModels } from "@/app/hooks/useOllamaModels";
import { useConfiguredModels } from "@/app/hooks/useConfiguredModels";
import { SubagentRoutesSection } from "@/app/components/settings/SubagentRoutesSection";
import { useTranslations } from "next-intl";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { useFirmModelDefaults } from "@/app/hooks/useFirmModelDefaults";
import {
  FirmDefaultLine,
  FirmModelsNotice,
} from "@/app/components/settings/FirmModelsNotice";
import {
  ModelPreferenceDropdown,
  PreferenceTrigger,
} from "@/app/components/settings/ModelPreferenceDropdown";

export default function ModelPreferencesPage() {
  const t = useTranslations();
  const labelBase = useId();
  const { profile, updateModelPreference } = useUserProfile();
  const ollamaModels = useOllamaModels();
  const configuredModels = useConfiguredModels();
  const { activeOrganization } = useWorkspace();
  const { settings: firm } = useFirmModelDefaults(activeOrganization?.id ?? null);
  const preferenceModelId = (id: string) =>
    configuredModels.some((model) => model.id === id) ? id : canonicalModelId(id);
  const [savingField, setSavingField] = useState<PreferenceField | null>(
    null,
  );
  const [savedField, setSavedField] = useState<PreferenceField | null>(
    null,
  );
  const [optimisticValues, setOptimisticValues] = useState<
    Partial<Record<PreferenceField, string>>
  >({});
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedRouterOptions = allRouterModelOptions(
    profile ? routerSelections(profile) : {},
  );

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const handlePreferenceChange = async (field: PreferenceField, id: string) => {
    setOptimisticValues((current) => ({ ...current, [field]: id }));
    setSavedField(null);
    setSavingField(field);
    const ok = await updateModelPreference(field, id || null);
    setSavingField((current) => (current === field ? null : current));
    if (ok) {
      setSavedField(field);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => {
        setSavedField((current) => (current === field ? null : current));
      }, 1600);
    } else {
      // The profile context classified the failure and raised the notice with
      // a Retry; here the dropdown only snaps back to the saved value, so the
      // page never shows a preference the server did not accept.
      setOptimisticValues((current) => {
        const next = { ...current };
        delete next[field];
        return next;
      });
    }
  };

  // LiTT: a route may only use a model with a connected key, like the chat's selector.
  const subagentModelOptions = mergeConfiguredModelOptions(configuredModels, [
    ...MODELS,
    ...selectedRouterOptions,
    ...ollamaModels,
  ]).filter(
    (model) =>
      model.source === "Configured" ||
      model.group === "Local" ||
      (profile?.apiKeys ? isModelAvailable(model.id, profile.apiKeys) : false),
  );

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <SettingsHeading id="model-preferences">{t("settings.models.modelPreferences")}</SettingsHeading>
        <GlassCardUI>
          <FirmModelsNotice kind="models" settings={firm} />
          <SettingsRow layout="stacked">
            <div className="space-y-1">
              <SettingsLabel id={`${labelBase}-title`}>{t("settings.models.chatTitleGeneration")}</SettingsLabel>
              <SettingsDescription>
                {t("settings.models.byDefaultTitlesUseALow")}
              </SettingsDescription>
              <FirmDefaultLine model={firm?.models.title_model} />
            </div>
            <ModelPreferenceDropdown
              labelId={`${labelBase}-title`}
              value={preferenceModelId(
                optimisticValues.titleModel ?? profile?.titleModel ?? "",
              )}
              options={mergeConfiguredModelOptions(configuredModels, [
                ...SETTINGS_MODELS,
                ...selectedRouterOptions,
                ...ollamaModels,
              ])}
              apiKeys={profile?.apiKeys}
              isSaving={savingField === "titleModel"}
              isSaved={savedField === "titleModel"}
              emptyOptionLabel={t("settings.models.automaticSameProviderAsChat")}
              onChange={(id) => handlePreferenceChange("titleModel", id)}
            />
          </SettingsRow>
          <SettingsRow layout="stacked">
            <div className="space-y-1">
              <SettingsLabel id={`${labelBase}-tabular`}>{t("settings.models.tabularReviewModel")}</SettingsLabel>
              <SettingsDescription>
                {t("settings.models.preselectedWhenCreatingAReviewEach")}
              </SettingsDescription>
              <FirmDefaultLine model={firm?.models.tabular_model} />
            </div>
            <ModelPreferenceDropdown
              labelId={`${labelBase}-tabular`}
              value={preferenceModelId(
                optimisticValues.tabularModel ?? profile?.tabularModel ?? "",
              )}
              options={mergeConfiguredModelOptions(configuredModels, [
                ...MODELS,
                ...selectedRouterOptions,
                ...ollamaModels,
              ])}
              apiKeys={profile?.apiKeys}
              isSaving={savingField === "tabularModel"}
              isSaved={savedField === "tabularModel"}
              emptyOptionLabel={t("settings.models.noDefaultModel")}
              onChange={(id) => handlePreferenceChange("tabularModel", id)}
            />
          </SettingsRow>
          <SettingsRow layout="stacked">
            <div className="space-y-1">
              <SettingsLabel id={`${labelBase}-memory`}>{t("settings.models.memoryCurationModel")}</SettingsLabel>
              <SettingsDescription>
                {t("settings.models.usedAfterConversationsToIdentifyDurable")}
              </SettingsDescription>
              <FirmDefaultLine model={firm?.models.memory_curator_model} />
            </div>
            <ModelPreferenceDropdown
              labelId={`${labelBase}-memory`}
              value={preferenceModelId(
                optimisticValues.memoryCuratorModel ??
                  profile?.memoryCuratorModel ??
                  "",
              )}
              options={mergeConfiguredModelOptions(configuredModels, [
                ...SETTINGS_MODELS,
                ...selectedRouterOptions,
                ...ollamaModels,
              ])}
              apiKeys={profile?.apiKeys}
              isSaving={savingField === "memoryCuratorModel"}
              isSaved={savedField === "memoryCuratorModel"}
              emptyOptionLabel={t("settings.models.automaticUseChatModel")}
              onChange={(id) =>
                handlePreferenceChange("memoryCuratorModel", id)
              }
            />
          </SettingsRow>
        </GlassCardUI>
      </section>

      <section className="space-y-3" aria-labelledby="subagents-heading">
        <SettingsHeading id="subagents-heading">{t("settings.models.subagentes")}</SettingsHeading>
        <SettingsDescription>
          {t("settings.models.littPuedePasarPartesDeUna")}
        </SettingsDescription>
        <SubagentRoutesSection
          models={subagentModelOptions}
          modelPicker={(value, onChange, labelId) => (
            <ModelPreferenceDropdown
              labelId={labelId}
              value={value}
              options={subagentModelOptions}
              apiKeys={profile?.apiKeys}
              emptyOptionLabel={t("settings.models.chooseAModel")}
              onChange={onChange}
            />
          )}
        />
      </section>
    </div>
  );
}

function ReasoningPreferenceDropdown({
  value,
  onChange,
  isSaving,
  isSaved,
  emptyOptionLabel,
}: {
  value: string;
  onChange: (level: string) => void;
  isSaving?: boolean;
  isSaved?: boolean;
  emptyOptionLabel: string;
}) {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  const selected = REASONING_LEVELS.find((level) => level === value);

  return (
    <Dropdown onOpenChange={setIsOpen}>
      <PreferenceTrigger
        label={selected ? t(REASONING_LEVEL_LABEL_KEYS[selected]) : emptyOptionLabel}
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
          {!selected && <Check className="h-3.5 w-3.5 text-gray-600 ml-1" />}
        </DropdownItem>
        <DropdownSeparator />
        {REASONING_LEVELS.map((level) => (
          <DropdownItem
            key={level}
            className="cursor-pointer"
            onSelect={() => onChange(level)}
          >
            <span className="flex-1">{t(REASONING_LEVEL_LABEL_KEYS[level])}</span>
            {level === selected && (
              <Check className="h-3.5 w-3.5 text-gray-600 ml-1" />
            )}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  );
}
