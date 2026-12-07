"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { isOrgAdmin } from "@/app/lib/permissions";
import { firmSettingsHref } from "@/app/lib/settingsMap";

export type DonnaNotRunReason = "donna_model_missing" | "donna_key_missing";

/**
 * One plain line (no red, no popup) on a request a direct rule made that Donna did not
 * read, because the firm has not chosen her model or has no key of its own for it. Owners and
 * administrators get the link to the exact place; everyone else is told whom to ask.
 */
export function DonnaNotRunLine({ reason }: { reason: DonnaNotRunReason }) {
  const t = useTranslations();
  const { activeOrganization } = useWorkspace();
  const admin = !!activeOrganization && isOrgAdmin(activeOrganization.role);
  return (
    <p role="status" className="text-sm text-gray-900">
      {t(reason === "donna_key_missing" ? "donna.card.notRunKey" : "donna.card.notRunModel")}{" "}
      {admin && activeOrganization ? (
        <Link
          href={firmSettingsHref(activeOrganization.id, "models-search")}
          className="inline-flex min-h-11 items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus md:min-h-0"
        >
          {t(reason === "donna_key_missing" ? "donna.card.notRunKeyLink" : "donna.card.notRunModelLink")}
        </Link>
      ) : (
        t("donna.card.notRunAskAdmin")
      )}
    </p>
  );
}
