"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import { OrganizationSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { EmptyState } from "@/app/components/ui/empty-state";
import { WhatsappSettings } from "@/app/components/whatsapp/WhatsappSettings";
import { isOrgAdmin } from "@/app/lib/permissions";
import { organizationSettingsHref, useOrganizationSettings } from "./OrganizationSettingsShell";

/**
 * «WhatsApp» in a firm's settings (docs/whatsapp.md): owners and admins only; a member who
 * follows a link is told why.
 */
export function OrganizationWhatsapp() {
  const t = useTranslations();
  const router = useRouter();
  const { orgId, org } = useOrganizationSettings();

  if (org && !isOrgAdmin(org.role))
    return (
      <EmptyState
        icon={<OrganizationSkeuoIcon />}
        title={t("settings.map.firmTab.whatsapp.title")}
        description={t("organizations.organizationProvidersSettings.onlyThisOrganizationsOwnersAndAdmins")}
        action={
          <PillButtonUI tone="white" size="sm" onClick={() => router.push(organizationSettingsHref(orgId))}>
            {t("organizations.organizationProvidersSettings.backToGeneral")}
          </PillButtonUI>
        }
      />
    );
  // The role is known once the firm has loaded: until then nothing is asked of the server.
  if (!org) return null;
  return <WhatsappSettings orgId={orgId} />;
}
