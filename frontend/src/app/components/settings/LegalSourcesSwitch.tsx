"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, ToggleSwitchUI } from "@mike/ui";
import { GuideTrigger } from "@/app/components/guides/GuideTrigger";
import { MfaVerificationPopup } from "@/app/components/popups/MfaVerificationPopup";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription, SettingsLabel } from "@/app/components/settings/SettingsText";
import { useLegalSources } from "@/app/hooks/useLegalSources";
import { isMfaRequiredError } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * The switch for legal sources (ContextLex MX) of one workspace, off until
 * someone turns it on. In a firm it is drawn only for owners and
 * administrators, in the firm's own settings; in the person's own space it is
 * theirs. Nothing is drawn where the deployment offers no source.
 */
export function LegalSourcesSwitch({
    workspace,
    firmName,
}: {
    /** A firm's id, or undefined for the person's own space. */
    workspace?: string;
    firmName?: string;
}) {
    const t = useTranslations();
    const { settings, saving, setEnabled } = useLegalSources(workspace);
    const [pendingMfa, setPendingMfa] = useState<boolean | null>(null);
    if (!settings || settings.sources.length === 0 || !settings.can_manage) return null;

    async function save(next: boolean) {
        try {
            await setEnabled(next);
        } catch (error) {
            if (isMfaRequiredError(error)) setPendingMfa(next);
            else
                notifyError(error, {
                    action: t("legalSources.settings.saveFailed"),
                    onRetry: () => void save(next),
                });
        }
    }

    return (
        <section aria-labelledby="legal-sources-switch" className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3">
                <SettingsHeading id="legal-sources-switch">
                    {t("legalSources.settings.title")}
                </SettingsHeading>
                <GuideTrigger id="legal_sources" />
            </div>
            <GlassCardUI>
                <SettingsRow>
                    <div className="min-w-0 space-y-2">
                        <SettingsLabel>{t("legalSources.settings.enabled")}</SettingsLabel>
                        <SettingsDescription>
                            {workspace
                                ? t("legalSources.settings.firmHelp", { firm: firmName ?? "" })
                                : t("legalSources.settings.personalHelp")}
                        </SettingsDescription>
                    </div>
                    <ToggleSwitchUI
                        checked={settings.enabled}
                        aria-label={t("legalSources.settings.enabled")}
                        disabled={saving}
                        onCheckedChange={(checked) => void save(checked)}
                        className="shrink-0"
                    />
                </SettingsRow>
            </GlassCardUI>
            <MfaVerificationPopup
                open={pendingMfa !== null}
                onCancel={() => setPendingMfa(null)}
                onVerified={() => {
                    const next = pendingMfa;
                    setPendingMfa(null);
                    if (next !== null) void save(next);
                }}
                title={t("organizations.organizationPrivacyData.twoFactorVerificationRequired")}
                message={t("organizations.organizationPrivacyData.thisSettingIsSensitiveEnterA")}
            />
        </section>
    );
}
