"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { MfaVerificationPopup } from "@/app/components/popups/MfaVerificationPopup";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { ApiKeyField } from "@/app/components/settings/ApiKeyField";
import { ByokProviderModal } from "@/app/components/settings/ByokProviderModal";
import { ConnectorCard } from "@/app/components/settings/ConnectorCard";
import { ScanReadingCard } from "@/app/components/settings/ScanReadingCard";
import { VoiceNotesCard, type TranscriptionProviderName } from "@/app/components/settings/VoiceNotesCard";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import {
  SettingsDescription,
  SettingsLabel,
  SettingsTag,
  SettingsTagRow,
} from "@/app/components/settings/SettingsText";
import {
  MODEL_API_KEY_FIELDS,
  ModelProviderIcon,
  byokProvider,
  providerName,
  type ModelApiKeyField,
} from "@/app/components/settings/modelProviders";
import { OrganizationMemberKeyLimits } from "./OrganizationMemberKeyLimits";
import { ApiKeyUsageSection } from "@/app/components/usage/ApiKeyUsageSection";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { routerSelectionsFromLists } from "@/app/hooks/useModelRouterSelections";
import {
  MikeApiError,
  getOrgApiKeys,
  isMfaRequiredError,
  saveOrgApiKey,
  saveOrgRouterModels,
  setOrgApiKeyEnabled,
  setOrgPersonalApiKeysAllowed,
  WEB_SEARCH_BACKENDS,
  type ApiKeyProvider,
  type KeyCapability,
  type ApiKeySettings,
  type OrgApiKeySettings,
  type OrgRole,
} from "@/app/lib/mikeApi";
import { isOrgOwner } from "@/app/lib/permissions";
import { userFacingApiError } from "@/app/lib/userFacingError";
import type { RouterSlug } from "@mike/client";
import { GlassCardUI, PillButtonUI, ToggleSwitchUI } from "@mike/ui";
import { useTranslations } from "next-intl";

// An organization's model providers: the keys its work runs on, the models
// each may run, and whether a member's own key may stand in where it has
// none. These are the sections of the Organization page, which is
// its owners' and admins' alone; they manage it with the same cards and the
// same key dialog as a person's Bring Your Own Keys page.
//
// `can_manage` is the server's word on the caller. Somebody demoted while
// the page was open is shown what is set up and offered nothing to change.

type PendingMfa =
  | { kind: "toggle"; provider: ApiKeyProvider; enabled: boolean }
  | { kind: "policy"; capability: KeyCapability; allowed: boolean }
  | { kind: "models"; provider: RouterSlug; models: string[] };


export function OrganizationProviderKeys({
  orgId,
  orgName,
  notice,
  viewerRole,
}: {
  orgId: string;
  orgName: string;
  /** The caller's role in the organization, once known. */
  viewerRole?: OrgRole;
  /** Said under the title in place of the scope line, e.g. why a member cannot add their own. */
  notice?: ReactNode;
}) {
  const t = useTranslations();
  const { refreshOrgApiKeys } = useWorkspace();
  const [settings, setSettings] = useState<OrgApiKeySettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ApiKeyProvider | "policy" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingMfa, setPendingMfa] = useState<PendingMfa | null>(null);
  const [selectedProvider, setSelectedProvider] =
    useState<ApiKeyProvider | null>(null);
  // The providers to add are a list of twelve: they open on request.
  const [providersOpen, setProvidersOpen] = useState(false);
  const providersId = useId();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setSettings(await getOrgApiKeys(orgId));
    } catch (error) {
      setLoadError(userFacingApiError(error, t("organizations.organizationProviderKeys.loadError")));
    }
  }, [orgId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // What was saved here is what the model pickers offer when this is the
  // active workspace, so they are told as soon as it changes.
  const applied = useCallback(
    (next: OrgApiKeySettings) => {
      setSettings(next);
      void refreshOrgApiKeys();
    },
    [refreshOrgApiKeys],
  );

  const loading = settings === null && loadError === null;
  const canManage = settings?.can_manage === true;
  const hasOrgKey = (provider: ApiKeyProvider) =>
    settings?.keys.sources?.[provider] === "org";
  const isEnabled = (provider: ApiKeyProvider) =>
    settings?.keys.enabled?.[provider] !== false;
  // The firm's key that transcribes voice notes, in the order LiTT tries them: OpenAI, Mistral, Groq (docs/media.md).
  const transcribingProvider: TranscriptionProviderName | null =
    (["openai", "mistral", "groq"] as const).find((provider) => hasOrgKey(provider) && isEnabled(provider)) ?? null;
  const selected =
    MODEL_API_KEY_FIELDS.find((field) => field.provider === selectedProvider) ??
    null;

  async function toggleProvider(provider: ApiKeyProvider, enabled: boolean) {
    setBusy(provider);
    try {
      applied(await setOrgApiKeyEnabled(orgId, provider, enabled));
    } catch (error) {
      if (isMfaRequiredError(error))
        setPendingMfa({ kind: "toggle", provider, enabled });
      else setActionError(userFacingApiError(error, t("organizations.organizationProviderKeys.updateError")));
    } finally {
      setBusy(null);
    }
  }

  async function setPersonalKeysAllowed(
    capability: KeyCapability,
    allowed: boolean,
  ) {
    setBusy("policy");
    try {
      applied(await setOrgPersonalApiKeysAllowed(orgId, capability, allowed));
    } catch (error) {
      if (isMfaRequiredError(error))
        setPendingMfa({ kind: "policy", capability, allowed });
      else setActionError(userFacingApiError(error, t("organizations.organizationProviderKeys.policyError")));
    } finally {
      setBusy(null);
    }
  }

  // The key dialog shows a rejected value's own reason and runs the MFA
  // prompt itself, so those two are passed up to it rather than swallowed.
  async function saveKey(
    provider: ApiKeyProvider,
    value: string | null,
    keySettings?: ApiKeySettings[keyof ApiKeySettings],
  ): Promise<boolean> {
    try {
      applied(
        await saveOrgApiKey(orgId, provider, value?.trim() || null, keySettings),
      );
      return true;
    } catch (error) {
      if (isMfaRequiredError(error)) throw error;
      if (error instanceof MikeApiError && error.status === 400) throw error;
      return false;
    }
  }

  // The model list field reports a save as done or not done. When the server
  // asks for MFA first, its answer waits here for the retry (or the cancel).
  const modelsAfterMfa = useRef<((saved: boolean) => void) | null>(null);
  async function saveModels(
    provider: RouterSlug,
    models: string[],
  ): Promise<boolean> {
    try {
      applied(await saveOrgRouterModels(orgId, provider, models));
      return true;
    } catch (error) {
      if (!isMfaRequiredError(error)) return false;
      return new Promise<boolean>((resolve) => {
        modelsAfterMfa.current = resolve;
        setPendingMfa({ kind: "models", provider, models });
      });
    }
  }

  const renderToggle = (field: ModelApiKeyField, label: string) => (
    <ToggleSwitchUI
      checked={isEnabled(field.provider)}
      disabled={busy !== null || pendingMfa !== null}
      aria-busy={busy === field.provider}
      aria-label={label}
      onCheckedChange={(enabled) => void toggleProvider(field.provider, enabled)}
    />
  );

  const renderCard = (field: ModelApiKeyField) => {
    const saved = hasOrgKey(field.provider);
    const blocked = loading || busy === field.provider;
    const open = () => {
      if (!blocked) setSelectedProvider(field.provider);
    };
    return (
      <ConnectorCard
        key={field.provider}
        kind="provider"
        name={providerName(t, field)}
        icon={<ModelProviderIcon field={field} loading={loading} />}
        onOpen={canManage && saved ? open : undefined}
        action={
          loading ? (
            // Whether this is a switch, an Add button or plain text depends
            // on the caller's role, which is not known yet.
            <span className="block h-5 w-9 animate-pulse rounded-full bg-gray-200" />
          ) : !canManage ? (
            // Read-only: say what the switch would say, as plain text.
            <span className="text-sm text-gray-500">
              {isEnabled(field.provider) ? t("organizations.organizationProviderKeys.on") : t("organizations.organizationProviderKeys.off")}
            </span>
          ) : saved ? (
            renderToggle(field, t("organizations.organizationProviderKeys.nameProvider", { name: providerName(t, field) }))
          ) : (
            <PillButtonUI
              tone="blue"
              size="sm"
              disabled={blocked}
              aria-label={t("organizations.organizationProviderKeys.addName", { name: providerName(t, field) })}
              aria-haspopup="dialog"
              onClick={open}
            >
              {t("organizations.organizationProviderKeys.add")}
            </PillButtonUI>
          )
        }
      />
    );
  };

  if (loadError)
    return (
      <div className="space-y-3" role="alert">
        <SettingsDescription>{loadError}</SettingsDescription>
        <PillButtonUI tone="white" size="sm" onClick={() => void load()}>
          {t("organizations.organizationProviderKeys.tryAgain")}
        </PillButtonUI>
      </div>
    );

  const savedFields = MODEL_API_KEY_FIELDS.filter(
    (field) => !loading && hasOrgKey(field.provider),
  );
  const availableFields = MODEL_API_KEY_FIELDS.filter(
    (field) => loading || !hasOrgKey(field.provider),
  );
  // Each switch is on unless the server says it was turned off.
  const allowPersonal = (capability: KeyCapability) =>
    settings?.allow_personal_keys?.[capability] !== false;
  const searchServices: Array<{ backend: (typeof WEB_SEARCH_BACKENDS)[number]; name: string }> = [
    { backend: "brave", name: "Brave Search" },
    { backend: "tavily", name: "Tavily" },
    { backend: "deepseek", name: "DeepSeek Search" },
  ];
  // The visible name is short under «Los miembros pueden usar sus propias
  // llaves de…»; the switch keeps the whole sentence as its name, which holds
  // the visible words.
  const personalKeyRows: Array<{ capability: KeyCapability; label: string; short: string }> = [
    {
      capability: "ai",
      label: t("organizations.organizationProviderKeys.memberKeysAi"),
      short: t("organizations.organizationProviderKeys.memberKeysAiShort"),
    },
    {
      capability: "web_search",
      label: t("organizations.organizationProviderKeys.memberKeysWebSearch"),
      short: t("organizations.organizationProviderKeys.memberKeysWebSearchShort"),
    },
    {
      capability: "scan",
      label: t("organizations.organizationProviderKeys.memberKeysScan"),
      short: t("organizations.organizationProviderKeys.memberKeysScanShort"),
    },
  ];

  return (
    <>
      <div className="@container space-y-8">
        {/* The policy leads: it decides what the keys below mean for the
            members. It is the managers' to change; a member already reads it
            in «Mis llaves». */}
        {loading || canManage ? (
          <section aria-labelledby="org-providers-personal" className="space-y-3">
            <SettingsTagRow>
              <SettingsHeading id="org-providers-personal">
                {t("organizations.organizationProviderKeys.membersOwnKeys")}
              </SettingsHeading>
              <SettingsTag kind="audience" icon="firm">
                {t("settings.signals.firmWide")}
              </SettingsTag>
            </SettingsTagRow>
            <SettingsDescription>
              {t("organizations.organizationProviderKeys.membersOwnKeysIntro")}
            </SettingsDescription>
            <GlassCardUI>
              <p className="px-4 pb-1 pt-3 text-sm font-semibold text-gray-900">
                {t("organizations.organizationProviderKeys.memberKeysLead")}
              </p>
              {personalKeyRows.map(({ capability, label, short }) => (
                <div
                  key={capability}
                  className="flex items-center justify-between gap-x-6 gap-y-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <SettingsLabel>{short}</SettingsLabel>
                  </div>
                  <div className="flex shrink-0 items-center">
                    {loading ? (
                      <span className="block h-5 w-9 animate-pulse rounded-full bg-gray-200" />
                    ) : canManage ? (
                      <ToggleSwitchUI
                        checked={allowPersonal(capability)}
                        disabled={busy !== null || pendingMfa !== null}
                        aria-busy={busy === "policy"}
                        aria-label={label}
                        onCheckedChange={(allowed) =>
                          void setPersonalKeysAllowed(capability, allowed)
                        }
                      />
                    ) : (
                      <span className="text-sm text-gray-500">
                        {allowPersonal(capability) ? t("organizations.organizationProviderKeys.on") : t("organizations.organizationProviderKeys.off")}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </GlassCardUI>
          </section>
        ) : null}

        <section
          aria-labelledby="org-providers-saved"
          className="space-y-3"
        >
          <SettingsHeading id="org-providers-saved">
            {t("organizations.organizationProviderKeys.organizationProviders", { name: orgName })}
          </SettingsHeading>
          {notice ?? (
            <SettingsDescription>
              {t("organizations.organizationProviderKeys.firmScope", { name: orgName })}
            </SettingsDescription>
          )}
          {loading ? (
            <span className="block h-5 w-56 max-w-full animate-pulse rounded bg-gray-200" />
          ) : savedFields.length === 0 ? (
            <SettingsDescription>
              {canManage
                ? t("organizations.organizationProviderKeys.noProvidersYetAddAnApi")
                : t("organizations.organizationProviderKeys.thisOrganizationHasNotSetUp")}
            </SettingsDescription>
          ) : (
            // A member only reads these, one full-width row each; a
            // manager's two columns match the list of providers to add.
            <div
              className={
                canManage
                  ? "grid grid-cols-1 gap-3 @min-[32rem]:grid-cols-2"
                  : "grid grid-cols-1 gap-3"
              }
            >
              {savedFields.map(renderCard)}
            </div>
          )}
        </section>

        {/* The monthly limit per member only means something once the firm
            has a key, and it is the managers' alone. */}
        {canManage && savedFields.length > 0 ? (
          <OrganizationMemberKeyLimits orgId={orgId} viewerIsOwner={isOrgOwner(viewerRole)} />
        ) : null}

        {/* How much the members use the firm's keys, in tokens: the managers'
            alone, below the limit it complements. */}
        {/* A firm with only a LandingAI key spends too (scan reading). */}
        {canManage && !loading && (savedFields.length > 0 || hasOrgKey("landingai")) ? (
          <ApiKeyUsageSection orgId={orgId} />
        ) : null}

        {/* Members cannot add a provider, so the list of ones to add is the
            managers' alone. The saved keys above are always in view; the
            twelve to add open with «Agregar proveedor». It stays up while
            loading so the page does not jump once the role is known. */}
        {loading || canManage ? (
          <section
            aria-labelledby="org-providers-available"
            className="space-y-3"
          >
            <SettingsHeading id="org-providers-available">
              {t("organizations.organizationProviderKeys.availableProviders")}
            </SettingsHeading>
            {availableFields.length === 0 ? (
              <SettingsDescription>
                {t("organizations.organizationProviderKeys.everyProviderHasAKeySaved")}
              </SettingsDescription>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <PillButtonUI
                    tone="white"
                    size="sm"
                    disabled={loading}
                    aria-expanded={providersOpen}
                    aria-controls={providersId}
                    onClick={() => setProvidersOpen((open) => !open)}
                  >
                    <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("organizations.organizationProviderKeys.addProvider")}
                  </PillButtonUI>
                  <span className="text-xs text-gray-500">
                    {t("organizations.organizationProviderKeys.availableCount", { count: availableFields.length })}
                  </span>
                </div>
                {providersOpen ? (
                  <div
                    id={providersId}
                    className="grid grid-cols-1 gap-3 @min-[32rem]:grid-cols-2"
                    aria-busy={loading}
                  >
                    {availableFields.map(renderCard)}
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {/* The firm's own web-search keys: the same keys a member may save in
            their own Features, kept for the whole firm. A member only needs
            them to exist, so the managers alone get the fields. */}
        {loading || canManage ? (
          <section aria-labelledby="org-search-keys" className="space-y-3">
            <SettingsTagRow>
              <SettingsHeading id="org-search-keys">
                {t("organizations.organizationProviderKeys.webSearchKeys")}
              </SettingsHeading>
              <SettingsTag kind="optional" />
            </SettingsTagRow>
            <SettingsDescription>
              {t("organizations.organizationProviderKeys.webSearchKeysIntro", { name: orgName })}
            </SettingsDescription>
            {!loading ? (
              <GlassCardUI>
                {searchServices.map(({ backend, name }) => (
                  <ApiKeyField
                    key={backend}
                    label={t("settings.modelProviders.apiKey", { name })}
                    hasSavedKey={hasOrgKey(backend)}
                    onSave={(value) => saveKey(backend, value)}
                    onRemove={() => saveKey(backend, null)}
                  />
                ))}
              </GlassCardUI>
            ) : null}
          </section>
        ) : null}

        {/* The firm's LandingAI key and switch, for those who manage them. The
            firm's document types are in «Lectura de escaneados». */}
        {loading || canManage ? (
        <ScanReadingCard
          loading={loading}
          canManage={canManage}
          hasSavedKey={hasOrgKey("landingai")}
          enabled={hasOrgKey("landingai") && isEnabled("landingai")}
          busy={busy !== null || pendingMfa !== null}
          onToggle={(enabled) => void toggleProvider("landingai", enabled)}
          onSaveKey={(value) => saveKey("landingai", value)}
          onRemoveKey={() => saveKey("landingai", null)}
        />
        ) : null}

        {/* Which of the firm's keys transcribes voice notes, or the 3 steps to add Groq (docs/media.md). */}
        {loading || canManage ? (
          <VoiceNotesCard
            loading={loading}
            canManage={canManage}
            provider={transcribingProvider}
            hasGroqKey={hasOrgKey("groq")}
            onSaveKey={(value) => saveKey("groq", value)}
            onRemoveKey={() => saveKey("groq", null)}
          />
        ) : null}
      </div>

      {canManage ? (
        <ByokProviderModal
          provider={selected ? byokProvider(t, selected) : null}
          store={{
            hasSavedKey: selected ? hasOrgKey(selected.provider) : false,
            settings: settings?.keys.settings,
            save: saveKey,
            breadcrumb: orgName,
            routerModels: {
              configured: hasOrgKey,
              selections: routerSelectionsFromLists(settings?.router_models),
              settings: settings?.keys.settings,
              save: saveModels,
              workspace: orgId,
              description:
                t("organizations.organizationProviderKeys.addTheModelsThisOrganizationsKey"),
            },
          }}
          enabledToggle={
            selected && hasOrgKey(selected.provider)
              ? renderToggle(selected, t("organizations.organizationProviderKeys.useName", { name: providerName(t, selected) }))
              : undefined
          }
          onClose={() => setSelectedProvider(null)}
        />
      ) : null}
      <MfaVerificationPopup
        open={pendingMfa !== null}
        onCancel={() => {
          setPendingMfa(null);
          modelsAfterMfa.current?.(false);
          modelsAfterMfa.current = null;
        }}
        onVerified={() => {
          if (!pendingMfa) return;
          const action = pendingMfa;
          setPendingMfa(null);
          if (action.kind === "toggle")
            void toggleProvider(action.provider, action.enabled);
          else if (action.kind === "policy")
            void setPersonalKeysAllowed(action.capability, action.allowed);
          else {
            const answer = modelsAfterMfa.current;
            modelsAfterMfa.current = null;
            void saveModels(action.provider, action.models).then((saved) =>
              answer?.(saved),
            );
          }
        }}
      />
      <WarningPopup
        open={actionError !== null}
        title={t("organizations.organizationProviderKeys.providerUpdateFailed")}
        message={actionError}
        onClose={() => setActionError(null)}
      />
    </>
  );
}
