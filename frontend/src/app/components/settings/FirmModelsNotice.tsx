"use client";

import { useTranslations } from "next-intl";
import { MODELS, SETTINGS_MODELS } from "@mike/client";
import { SettingsManagedByFirm } from "@/app/components/settings/SettingsCrossLink";
import { SettingsNoticeLine } from "@/app/components/settings/SettingsText";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import type { OrgModelDefaults } from "@/app/lib/mikeApi";
import { isOrgAdmin } from "@/app/lib/permissions";
import { firmSettingsHref } from "@/app/lib/settingsMap";
import { searchServices } from "@/app/components/settings/webSearchServices";

/**
 * What the active firm limits in the person's own Settings, said as the first
 * row of the card it affects («Lo administra tu despacho»): the models of the
 * internal tasks (`kind="models"`, only when the firm set one) or web search (`kind="search"`). Nothing
 * outside a firm's workspace and nothing until the firm's settings are known.
 * Owners and administrators get a link to «Modelos y búsqueda del despacho»;
 * everyone else is told whom to ask. Never a copy of the firm's form.
 */
export function FirmModelsNotice({
    kind,
    settings,
}: {
    kind: "models" | "search";
    settings: OrgModelDefaults | null;
}) {
    const t = useTranslations();
    const { activeOrganization } = useWorkspace();
    if (!activeOrganization || !settings) return null;
    const admin = isOrgAdmin(activeOrganization.role);
    const values = { name: activeOrganization.name };
    const href = admin ? firmSettingsHref(activeOrganization.id, "models-search") : undefined;
    if (kind === "models") {
        // Nothing to say about models when the firm set none.
        if (Object.values(settings.models).every((model) => !model)) return null;
        return (
            <SettingsManagedByFirm
                messageKey={admin ? "firmModels.managed.modelsAdmin" : "firmModels.managed.modelsMember"}
                href={href}
                values={values}
            />
        );
    }
    if (!settings.web_search.enabled)
        return (
            <SettingsManagedByFirm
                messageKey={admin ? "firmModels.managed.searchOffAdmin" : "firmModels.managed.searchOffMember"}
                href={href}
                values={values}
            />
        );
    const backend = settings.web_search.backend;
    if (!backend) return null;
    return (
        <SettingsManagedByFirm
            messageKey={admin ? "firmModels.managed.serviceAdmin" : "firmModels.managed.serviceMember"}
            href={href}
            values={{ ...values, service: searchServices(t)[backend].label }}
        />
    );
}

/** «Por defecto del despacho: …», under a task whose model the firm set. */
export function FirmDefaultLine({ model }: { model: string | null | undefined }) {
    const t = useTranslations();
    if (!model) return null;
    const label = [...MODELS, ...SETTINGS_MODELS].find((option) => option.id === model)?.label ?? model;
    return <SettingsNoticeLine icon="info">{t("firmModels.managed.default", { model: label })}</SettingsNoticeLine>;
}
