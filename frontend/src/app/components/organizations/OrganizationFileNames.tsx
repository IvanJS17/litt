"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { DownloadNamingCard } from "@/app/components/settings/DownloadNamingCard";
import { OrganizationSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { EmptyState } from "@/app/components/ui/empty-state";
import { getOrgDownloadNaming, saveOrgDownloadNaming } from "@/app/lib/mikeApi";
import { isOrgAdmin } from "@/app/lib/permissions";
import {
  organizationSettingsHref,
  useOrganizationSettings,
} from "./OrganizationSettingsShell";

/**
 * «File names» in a firm's settings: the convention that names what leaves
 * LiTT from the firm's space. Owners and admins only; a member who follows a
 * link is told why.
 */
export function OrganizationFileNames() {
  const t = useTranslations();
  const router = useRouter();
  const { orgId, org } = useOrganizationSettings();
  const mfa = useMfaStepUp();

  if (org && !isOrgAdmin(org.role))
    return (
      <EmptyState
        icon={<OrganizationSkeuoIcon />}
        title={t("settings.map.firmTab.fileNames.title")}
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

  return (
    <>
      <DownloadNamingCard
        title={t("settings.downloadNaming.title")}
        intro={t("settings.downloadNaming.orgIntro")}
        load={() => getOrgDownloadNaming(orgId)}
        save={(naming) => mfa.run(() => saveOrgDownloadNaming(orgId, naming))}
      />
      {mfa.popup}
    </>
  );
}
