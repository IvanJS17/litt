"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, ToggleSwitchUI } from "@mike/ui";
import { MfaVerificationPopup } from "@/app/components/popups/MfaVerificationPopup";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription, SettingsLabel } from "@/app/components/settings/SettingsText";
import {
  MikeApiError,
  getOrgClientAccounts,
  isMfaRequiredError,
  setOrgClientAccounts,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * «Cuentas de cliente» (docs/client-accounts.md): the firm's switch, off until an owner or admin turns it on.
 * Drawn only for them (the caller decides); the server refuses anyone else. Changing it asks for a second factor
 * when the account has one. The server's answer is what is shown: nothing is assumed before it arrives.
 */
export function ClientAccountsSetting({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  // A change the server asked a second factor for, to send again after it.
  const [pendingMfa, setPendingMfa] = useState<boolean | null>(null);
  // The client terms are not written yet (legal review): the server refuses to turn the switch ON, and this says why.
  const [termsPending, setTermsPending] = useState(false);

  const load = useCallback(async () => {
    try {
      setEnabled((await getOrgClientAccounts(orgId)).client_accounts);
    } catch (error) {
      notifyError(error, {
        action: t("orgSettings.clientAccounts.loadFailed"),
        onRetry: () => void load(),
      });
    }
  }, [orgId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(next: boolean) {
    setSaving(true);
    setTermsPending(false);
    try {
      setEnabled((await setOrgClientAccounts(orgId, next)).client_accounts);
    } catch (error) {
      if (isMfaRequiredError(error)) setPendingMfa(next);
      else if (error instanceof MikeApiError && error.code === "client_terms_pending") setTermsPending(true);
      else
        notifyError(error, {
          action: t("orgSettings.clientAccounts.saveFailed"),
          onRetry: () => void save(next),
        });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="org-client-accounts" className="space-y-3">
      <SettingsHeading id="org-client-accounts">
        {t("orgSettings.clientAccounts.label")}
      </SettingsHeading>
      <GlassCardUI>
        <SettingsRow>
          <div className="min-w-0 space-y-2">
            <SettingsLabel>{t("orgSettings.clientAccounts.label")}</SettingsLabel>
            <SettingsDescription>{t("orgSettings.clientAccounts.help")}</SettingsDescription>
            {termsPending && (
              <p role="alert" className="text-sm font-medium text-gray-900">
                {t("orgSettings.clientAccounts.termsPending")}
              </p>
            )}
          </div>
          {enabled === null ? (
            <div
              data-testid="client-accounts-loading"
              aria-hidden="true"
              className="h-6 w-11 shrink-0 animate-pulse rounded-full bg-gray-100"
            />
          ) : (
            <ToggleSwitchUI
              checked={enabled}
              aria-label={t("orgSettings.clientAccounts.label")}
              disabled={saving}
              onCheckedChange={(checked) => void save(checked)}
              className="shrink-0"
            />
          )}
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
