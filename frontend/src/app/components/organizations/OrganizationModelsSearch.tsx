"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { GlassCardUI, ToggleSwitchUI } from "@mike/ui";
import {
  MODELS,
  SETTINGS_MODELS,
  allRouterModelOptions,
  canonicalModelId,
} from "@mike/client";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { OrganizationSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { mergeConfiguredModelOptions } from "@/app/components/assistant/ModelToggle";
import { ModelPreferenceDropdown } from "@/app/components/settings/ModelPreferenceDropdown";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsSelectRow } from "@/app/components/settings/SettingsSelectRow";
import {
  SettingsDescription,
  SettingsLabel,
  SettingsNoticeLine,
} from "@/app/components/settings/SettingsText";
import { searchServiceOptions } from "@/app/components/settings/webSearchServices";
import { EmptyState } from "@/app/components/ui/empty-state";
import { useConfiguredModels } from "@/app/hooks/useConfiguredModels";
import { useFirmModelDefaults } from "@/app/hooks/useFirmModelDefaults";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import {
  getOrgOfferedModels,
  updateOrgModelDefaults,
  WEB_SEARCH_BACKENDS,
  type OrgModelDefaultsPatch,
  type OrgModelField,
  type WebSearchBackend,
} from "@/app/lib/mikeApi";
import { isOrgAdmin } from "@/app/lib/permissions";
import { notifyError } from "@/app/lib/userFacingError";
import { PillButtonUI } from "@mike/ui";
import {
  organizationSettingsHref,
  useOrganizationSettings,
} from "./OrganizationSettingsShell";

const MEMBER_CHOICE = "member";

/**
 * «Modelos y búsqueda del despacho»: the default model for each internal task
 * (titles, tabular reviews, memory) and whether the web is searched
 * in the firm's workspace, and with which service. Members keep choosing, but
 * only among the models the firm offers; the personal pages say what the firm
 * limits. Owners and admins only; a member who follows a link is told why.
 * The models listed are the ones the firm's keys can run, as the pickers show
 * them; the server checks again and says when one is not on offer.
 */
export function OrganizationModelsSearch() {
  const t = useTranslations();
  const labelBase = useId();
  const router = useRouter();
  const { orgId, org } = useOrganizationSettings();
  const { orgApiKeys } = useWorkspace();
  const configuredModels = useConfiguredModels();
  const mfa = useMfaStepUp();
  const { settings, setSettings } = useFirmModelDefaults(
    org && isOrgAdmin(org.role) ? orgId : null,
  );
  const [saving, setSaving] = useState<string | null>(null);
  // The one list the server checks a default against; the pickers show it as it is.
  const [offered, setOffered] = useState<{ models: string[]; donnaModels: string[] } | null>(null);
  const canManage = !!org && isOrgAdmin(org.role);
  const [offeredReload, setOfferedReload] = useState(0);
  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    getOrgOfferedModels(orgId, controller.signal)
      .then((models) => {
        if (!controller.signal.aborted) setOffered(models);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        notifyError(error, {
          action: t("firmModels.loadOfferedAction"),
          dedupeKey: "firm-offered-models",
          onRetry: () => setOfferedReload((key) => key + 1),
        });
      });
    return () => controller.abort();
  }, [canManage, orgId, offeredReload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (org && !isOrgAdmin(org.role))
    return (
      <EmptyState
        icon={<OrganizationSkeuoIcon />}
        title={t("settings.map.firmTab.modelsSearch.title")}
        description={t("organizations.organizationProvidersSettings.onlyThisOrganizationsOwnersAndAdmins")}
        action={
          <PillButtonUI
            tone="white"
            size="sm"
            onClick={() => router.push(organizationSettingsHref(orgId))}
          >
            {t("organizations.organizationProvidersSettings.backToGeneral")}
          </PillButtonUI>
        }
      />
    );

  const save = async (name: string, patch: OrgModelDefaultsPatch) => {
    setSaving(name);
    try {
      setSettings(await mfa.run(() => updateOrgModelDefaults(orgId, patch)));
    } catch (error) {
      notifyError(error, {
        action: t("firmModels.saveAction"),
        onRetry: () => void save(name, patch),
      });
    } finally {
      setSaving(null);
    }
  };

  const routerOptions = allRouterModelOptions(orgApiKeys?.router_models ?? {});
  const tasks: {
    field: OrgModelField;
    label: string;
    description: string;
    options: ReturnType<typeof mergeConfiguredModelOptions>;
  }[] = [
    {
      field: "title_model",
      label: t("settings.models.chatTitleGeneration"),
      description: t("firmModels.tasks.title"),
      options: mergeConfiguredModelOptions(configuredModels, [...SETTINGS_MODELS, ...routerOptions]),
    },
    {
      field: "tabular_model",
      label: t("settings.models.tabularReviewModel"),
      description: t("firmModels.tasks.tabular"),
      options: mergeConfiguredModelOptions(configuredModels, [...MODELS, ...routerOptions]),
    },
    {
      field: "memory_curator_model",
      label: t("settings.models.memoryCurationModel"),
      description: t("firmModels.tasks.memory"),
      options: mergeConfiguredModelOptions(configuredModels, [...SETTINGS_MODELS, ...routerOptions]),
    },
  ];

  // Only a service the firm has saved a key for can be the firm's choice.
  const firmServices = WEB_SEARCH_BACKENDS.filter(
    (backend) =>
      orgApiKeys?.keys?.sources?.[backend] === "org" && orgApiKeys?.keys?.enabled?.[backend] !== false,
  );
  const allServices = searchServiceOptions(t);
  // A service the firm saved but whose key is gone stays visible, marked
  // unavailable, so the choice can be seen and changed or cleared.
  const savedBackend = settings?.web_search.backend ?? null;
  const savedUnavailable = savedBackend !== null && !firmServices.includes(savedBackend);
  const serviceOptions = [
    {
      value: MEMBER_CHOICE,
      label: t("firmModels.search.memberChoice"),
      description: t("firmModels.search.memberChoiceHelp"),
    },
    ...allServices
      .filter((option) => firmServices.includes(option.value as WebSearchBackend)),
    ...allServices
      .filter((option) => savedUnavailable && option.value === savedBackend)
      .map((option) => ({
        ...option,
        label: t("firmModels.search.unavailable", { name: option.label }),
        description: t("firmModels.search.unavailableHelp"),
      })),
  ];

  const donnaOptions = mergeConfiguredModelOptions(configuredModels, [...MODELS, ...routerOptions]);
  const donnaModel = settings?.donna_model ?? "";
  const donnaNeedsKey =
    settings !== null && offered !== null && (settings.donna_status === "no_key" || offered.donnaModels.length === 0);

  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-labelledby="firm-donna-heading">
        <SettingsHeading id="firm-donna-heading">{t("firmModels.donna.heading")}</SettingsHeading>
        <GlassCardUI>
          <SettingsRow layout="stacked">
            <div className="space-y-1">
              <SettingsLabel id={`${labelBase}-donna`}>{t("firmModels.donna.label")}</SettingsLabel>
              <SettingsDescription>{t("firmModels.donna.what")}</SettingsDescription>
            </div>
            <ModelPreferenceDropdown
              labelId={`${labelBase}-donna`}
              value={
                donnaModel
                  ? configuredModels.some((model) => model.id === donnaModel)
                    ? donnaModel
                    : canonicalModelId(donnaModel)
                  : ""
              }
              options={donnaOptions}
              offeredIds={offered?.donnaModels ?? []}
              isSaving={saving === "donna_model" || settings === null || offered === null}
              emptyOptionLabel={t("firmModels.donna.none")}
              onChange={(id) => void save("donna_model", { donna_model: id || null })}
            />
            {donnaNeedsKey ? (
              <SettingsNoticeLine icon="info">{t("firmModels.donna.needsKey")}</SettingsNoticeLine>
            ) : settings?.donna_status === "no_model" ? (
              <SettingsNoticeLine icon="info">{t("firmModels.donna.noModel")}</SettingsNoticeLine>
            ) : null}
          </SettingsRow>
        </GlassCardUI>
      </section>

      <section className="space-y-3" aria-labelledby="firm-models-heading">
        <SettingsHeading id="firm-models-heading">{t("firmModels.models.heading")}</SettingsHeading>
        <SettingsDescription>{t("firmModels.models.intro")}</SettingsDescription>
        <GlassCardUI>
          {tasks.map(({ field, label, description, options }) => (
            <SettingsRow key={field} layout="stacked">
              <div className="space-y-1">
                <SettingsLabel id={`${labelBase}-${field}`}>{label}</SettingsLabel>
                <SettingsDescription>{description}</SettingsDescription>
              </div>
              <ModelPreferenceDropdown
                labelId={`${labelBase}-${field}`}
                value={
                  settings?.models[field]
                    ? configuredModels.some((model) => model.id === settings.models[field])
                      ? (settings.models[field] as string)
                      : canonicalModelId(settings.models[field] as string)
                    : ""
                }
                options={options}
                offeredIds={offered?.models ?? []}
                isSaving={saving === field || settings === null || offered === null}
                emptyOptionLabel={t("firmModels.models.none")}
                onChange={(id) => void save(field, { [field]: id || null })}
              />
            </SettingsRow>
          ))}
        </GlassCardUI>
      </section>

      <section className="space-y-3" aria-labelledby="firm-search-heading">
        <SettingsHeading id="firm-search-heading">{t("firmModels.search.heading")}</SettingsHeading>
        <GlassCardUI>
          <SettingsRow>
            <div className="min-w-0 space-y-1">
              <SettingsLabel>{t("firmModels.search.allow")}</SettingsLabel>
              <SettingsDescription>{t("firmModels.search.allowHelp")}</SettingsDescription>
            </div>
            <ToggleSwitchUI
              checked={settings?.web_search.enabled ?? true}
              disabled={settings === null || saving === "web_enabled"}
              aria-label={t("firmModels.search.allow")}
              onCheckedChange={(enabled) => void save("web_enabled", { web_search: { enabled } })}
              className="shrink-0"
            />
          </SettingsRow>
          {settings?.web_search.enabled !== false && (
            <SettingsSelectRow
              id="firm-search-service"
              label={t("firmModels.search.service")}
              options={serviceOptions.map((option) =>
                option.value === MEMBER_CHOICE && firmServices.length === 0
                  ? {
                      ...option,
                      notice: (
                        <SettingsNoticeLine icon="info">
                          {t("firmModels.search.noFirmKey")}
                        </SettingsNoticeLine>
                      ),
                    }
                  : option,
              )}
              value={settings ? (settings.web_search.backend ?? MEMBER_CHOICE) : null}
              onChange={(value) =>
                void save("web_service", {
                  web_search: { backend: value === MEMBER_CHOICE ? null : (value as WebSearchBackend) },
                })
              }
            />
          )}
        </GlassCardUI>
      </section>
      {mfa.popup}
    </div>
  );
}
