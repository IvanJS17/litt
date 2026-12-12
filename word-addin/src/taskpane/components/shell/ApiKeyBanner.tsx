import React, { useEffect, useState } from "react";
import { KeyRound, X } from "lucide-react";
import {
  hasUsableModelKey,
  missingKeyAudience,
  type MissingKeyAudience,
} from "@mike/client";
import { getWorkspaceKeys } from "../../api/mikeApi";
import { providerKeyStates } from "../../lib/modelCatalog";
import { useAddinWorkspace } from "../../lib/addinWorkspace";
import { WEB_APP_URL, openExternalUrl } from "../../lib/openExternalUrl";
import { useTranslations } from "use-intl";

const DISMISS_KEY = "apiKeyBannerDismissed";

// The web app hosts the API-keys settings page; the task pane only links to it.
const API_KEYS_PAGE_URL = `${WEB_APP_URL}/settings/byok`;

export function openApiKeysPage(): void {
  openExternalUrl(API_KEYS_PAGE_URL);
}

/** Where a firm's administrators add the firm's keys on the web. */
function openFirmKeysPage(orgId: string): void {
  openExternalUrl(
    `${WEB_APP_URL}/organizations/${encodeURIComponent(orgId)}/settings/providers`,
  );
}

// Dismissal is per workspace: closing the note for one firm must not hide the
// same fault in another.
function isDismissed(workspaceId: string): boolean {
  try {
    return sessionStorage.getItem(`${DISMISS_KEY}:${workspaceId}`) === "true";
  } catch {
    return false;
  }
}

/**
 * Banner shown under the header when the ACTIVE workspace has no AI provider
 * key the signed-in user can run on: the person's own keys in Personal; in a
 * firm, the firm's keys plus the person's own where the firm allows them (the
 * web picker's rule, answered by the server). Without one, every chat/action
 * errors out, so we say so up front, and say who can fix it: a firm member
 * who does not administer the firm is asked to ask whoever does.
 *
 * Only renders on a POSITIVE "no key" answer from the backend: while
 * loading, or if the status call fails, nothing is shown (the per-request
 * error paths already cover that). Dismissible per workspace for the session.
 */
export function ApiKeyBanner(): React.ReactElement | null {
  const t = useTranslations();
  const { workspaceId, ready } = useAddinWorkspace();
  const [missing, setMissing] = useState<{
    workspaceId: string;
    audience: MissingKeyAudience;
  } | null>(null);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    getWorkspaceKeys(workspaceId)
      .then((keys) => {
        if (cancelled) return;
        const usable = hasUsableModelKey(providerKeyStates(keys.status));
        setMissing(
          usable === false
            ? {
                workspaceId,
                audience: missingKeyAudience(
                  keys.inOrganization,
                  keys.canManage,
                ),
              }
            : null,
        );
      })
      .catch(() => {
        // Unknown status: stay hidden rather than nag on a network blip.
        if (!cancelled) setMissing(null);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, ready]);

  // Never an answer read for another workspace.
  if (!missing || missing.workspaceId !== workspaceId) return null;
  if (dismissedFor === workspaceId || isDismissed(workspaceId)) return null;

  const handleDismiss = (): void => {
    try {
      sessionStorage.setItem(`${DISMISS_KEY}:${workspaceId}`, "true");
    } catch {
      // Storage unavailable: dismiss still applies for this mount.
    }
    setDismissedFor(workspaceId);
  };
  const { audience } = missing;

  return (
    <div
      role="status"
      className="shrink-0 border-b border-warning-border bg-warning-surface px-3 py-2 text-xs text-warning"
    >
      <div className="flex items-start gap-2">
        <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">{t("word.noAiProviderKeyIsSet")}</span>{" "}
          <span className="text-warning">
            {audience === "firm-member"
              ? t("word.askFirmAdminForKey")
              : t("word.chatAndActionsWillFailUntil")}
          </span>
        </p>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={t("word.dismiss")}
          className="shrink-0 rounded p-0.5 text-warning transition-colors hover:bg-warning-border"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {audience !== "firm-member" && (
        <button
          type="button"
          onClick={
            audience === "firm-admin"
              ? () => openFirmKeysPage(workspaceId)
              : openApiKeysPage
          }
          className="mt-1.5 ml-[22px] rounded-md bg-warning-fill px-2 py-1 text-[11px] font-medium text-warning-fill-foreground transition-colors hover:bg-warning-fill-hover"
        >
          {audience === "firm-admin"
            ? t("word.setUpFirmApiKeys")
            : t("word.setUpApiKeys")}
        </button>
      )}
    </div>
  );
}
