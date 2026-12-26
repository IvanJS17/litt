"use client";

import { GlassCardUI } from "@mike/ui";
import { useTranslations } from "next-intl";
import { DownloadNamingCard } from "@/app/components/settings/DownloadNamingCard";
import { useKeyScope } from "@/app/components/settings/KeyScope";
import { SettingsManagedByFirm } from "@/app/components/settings/SettingsCrossLink";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { getUserDownloadNaming, saveUserDownloadNaming } from "@/app/lib/mikeApi";
import { isOrgAdmin } from "@/app/lib/permissions";
import { firmSettingsHref } from "@/app/lib/settingsMap";

export default function FileNamesSettingsPage() {
  const t = useTranslations();
  const { activeOrganization } = useWorkspace();
  // The personal convention governs the personal workspace only (a firm's
  // space uses the firm's, in the firm's settings), and a firm-managed account
  // has no personal workspace. Where it does not apply the page points to the
  // firm's instead of repeating it.
  const { firmName, managed } = useKeyScope();

  if (firmName === null && !managed)
    return (
      <DownloadNamingCard
        title={t("settings.downloadNaming.title")}
        intro={t("settings.downloadNaming.personalIntro")}
        load={getUserDownloadNaming}
        save={saveUserDownloadNaming}
      />
    );
  if (!activeOrganization) return null;
  return (
    <div className="space-y-3">
      <SettingsHeading>{t("settings.downloadNaming.title")}</SettingsHeading>
      <GlassCardUI>
        {isOrgAdmin(activeOrganization.role) ? (
          <SettingsManagedByFirm
            messageKey="settings.map.fileNamesManagedByFirmAdmin"
            href={firmSettingsHref(activeOrganization.id, "file-names")}
            values={{ name: activeOrganization.name }}
          />
        ) : (
          <SettingsManagedByFirm
            messageKey="settings.map.managedByFirmMember"
            values={{ name: activeOrganization.name }}
          />
        )}
      </GlassCardUI>
    </div>
  );
}
