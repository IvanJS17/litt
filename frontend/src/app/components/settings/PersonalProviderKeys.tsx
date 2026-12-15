"use client";

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { ByokProviderModal } from "@/app/components/settings/ByokProviderModal";
import { ConnectorCard } from "@/app/components/settings/ConnectorCard";
import {
    MODEL_API_KEY_FIELDS,
    ModelProviderIcon,
    PROVIDER_GROUPS,
    PROVIDER_GROUP_ORDER,
    type ModelApiKeyField,
    byokProvider,
    providerName,
} from "@/app/components/settings/modelProviders";
import {
    Dropdown,
    DropdownContent,
    DropdownGroup,
    DropdownItem,
    DropdownLabel,
    DropdownSeparator,
    DropdownTrigger,
    PillButtonUI,
    ToggleSwitchUI,
} from "@mike/ui";
import { MfaVerificationPopup } from "@/app/components/popups/MfaVerificationPopup";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { useKeyScope, usePersonalKeysScope } from "@/app/components/settings/KeyScope";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { FieldLabel } from "@/app/components/ui/form-field";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { isMfaRequiredError, type ApiKeyProvider } from "@/app/lib/mikeApi";
import { reportFault } from "@/app/lib/userFacingError";
import { useTranslations } from "next-intl";

/**
 * A provider is listed as saved once the user has saved their own key for it. It
 * stays there while switched off, so the switch does not move under the
 * pointer and the provider can be switched back on.
 */
const PROVIDER_SECTIONS = [
    {
        id: "active",
        active: true,
        title: "settings.personalProviderKeys.savedProviders",
        empty: "settings.personalProviderKeys.noSavedProvidersYet",
    },
    {
        id: "available",
        active: false,
        title: "settings.personalProviderKeys.availableProviders",
        empty: "settings.personalProviderKeys.everyProviderHasAKeySaved",
    },
] as const;

/**
 * The caller's own model provider keys: the Saved and Available provider
 * grids (`variant="page"`) or the compact list of the last onboarding step
 * (`variant="step"`), the provider dialog and its on/off switches. Rendered
 * by Settings → My AI keys and by the last onboarding step, so a key saved in
 * either place goes through the same checks.
 */
export function PersonalProviderKeys(props: {
    intro?: ReactNode;
    variant?: "page" | "step";
}) {
    // A firm-managed account runs on the firm's keys: it has no personal ones
    // to add, and the server refuses them.
    const { managed } = useKeyScope();
    if (managed) return null;
    return <PersonalProviderKeysList {...props} />;
}

function PersonalProviderKeysList({
    intro,
    variant = "page",
}: {
    /** The sentence above the grids; `null` when the page says it already. */
    intro?: ReactNode;
    /**
     * "page" is the two grids of the settings page. "step" is the list as the
     * fields of a form card (the last onboarding step): the providers still to
     * add are a menu, grouped by kind, and the saved ones are rows above it
     * once there are any. Both open the same dialog.
     */
    variant?: "page" | "step";
}) {
    const t = useTranslations();
    const { profile, loading, updateApiKeyEnabled } = useUserProfile();
    const scope = usePersonalKeysScope();
    const [busyProvider, setBusyProvider] = useState<ApiKeyProvider | null>(null);
    const [toggleError, setToggleError] = useState<string | null>(null);
    const [pendingToggle, setPendingToggle] = useState<{ provider: ApiKeyProvider; enabled: boolean } | null>(null);
    const [selectedProvider, setSelectedProvider] = useState<string | null>(
        null,
    );
    const selected = MODEL_API_KEY_FIELDS.find(
        (field) => field.provider === selectedProvider,
    );
    const addMenuId = useId();
    const addLabelId = useId();
    const addValueId = useId();
    const savedLabelId = useId();
    const groupIdBase = useId();

    // A provider picked from the "Add a provider" menu opens its dialog while
    // the menu is still closing. The menu would then hand focus back to its
    // button, behind the open dialog, so that hand-back is skipped for a pick
    // and made when the dialog closes instead. A menu closed without a pick
    // still returns focus to its button itself.
    const addButtonRef = useRef<HTMLButtonElement | null>(null);
    const pickedFromMenu = useRef(false);
    const returnFocusToMenu = useRef(false);
    useEffect(() => {
        if (selectedProvider !== null || !returnFocusToMenu.current) return;
        returnFocusToMenu.current = false;
        addButtonRef.current?.focus();
    }, [selectedProvider]);

    async function toggleProvider(provider: ApiKeyProvider, enabled: boolean) {
        setBusyProvider(provider);
        setToggleError(null);
        try {
            const saved = await updateApiKeyEnabled(provider, enabled);
            if (!saved) setToggleError(t("settings.personalProviderKeys.theProviderCouldNotBeUpdated"));
        } catch (error) {
            if (isMfaRequiredError(error)) setPendingToggle({ provider, enabled });
            else {
                // The message is fixed; the report keeps the fault's identity.
                reportFault(error, { operation: "settings.keys" });
                setToggleError(t("settings.personalProviderKeys.theProviderCouldNotBeUpdated"));
            }
        } finally {
            setBusyProvider(null);
        }
    }

    const renderToggle = (field: ModelApiKeyField, label: string) => (
        <ToggleSwitchUI
            checked={profile?.apiKeys[field.provider]?.enabled !== false}
            disabled={busyProvider !== null || pendingToggle !== null}
            aria-busy={busyProvider === field.provider}
            aria-label={label}
            onCheckedChange={(enabled) =>
                void toggleProvider(field.provider, enabled)
            }
        />
    );

    const renderCard = (field: ModelApiKeyField) => {
        const hasSavedKey =
            profile?.apiKeys[field.provider]?.source === "user";
        const blocked = loading || busyProvider === field.provider;
        const open = () => {
            if (!blocked) setSelectedProvider(field.provider);
        };
        return (
            <ConnectorCard
                key={field.provider}
                kind="provider"
                name={providerName(t, field)}
                icon={<ModelProviderIcon field={field} loading={loading} />}
                // Like connectors: a saved provider opens from anywhere on
                // its card, an available one only from its Add button.
                onOpen={hasSavedKey ? open : undefined}
                action={
                    hasSavedKey ? (
                        renderToggle(field, t("settings.personalProviderKeys.nameProvider", { name: providerName(t, field) }))
                    ) : (
                        <PillButtonUI
                            tone="white"
                            size="sm"
                            disabled={blocked}
                            aria-label={t("settings.personalProviderKeys.addName", { name: providerName(t, field) })}
                            aria-haspopup="dialog"
                            onClick={open}
                        >
                            {t("settings.personalProviderKeys.add")}
                        </PillButtonUI>
                    )
                }
            />
        );
    };

    const dialogs = (
        <>
            <ByokProviderModal
                provider={selected ? byokProvider(t, selected) : null}
                enabledToggle={
                    selected &&
                    profile?.apiKeys[selected.provider]?.source === "user"
                        ? renderToggle(selected, t("settings.personalProviderKeys.useName", { name: providerName(t, selected) }))
                        : undefined
                }
                onClose={() => setSelectedProvider(null)}
            />
            <MfaVerificationPopup
                open={pendingToggle !== null}
                onCancel={() => setPendingToggle(null)}
                onVerified={() => {
                    if (!pendingToggle) return;
                    const action = pendingToggle;
                    setPendingToggle(null);
                    void toggleProvider(action.provider, action.enabled);
                }}
            />
            <WarningPopup
                open={toggleError !== null}
                title={t("settings.personalProviderKeys.providerUpdateFailed")}
                message={toggleError}
                onClose={() => setToggleError(null)}
            />
        </>
    );

    if (variant === "step") {
        // While the profile loads, which providers are saved is not known
        // yet: none is listed as saved, and the menu waits.
        const isSaved = (field: ModelApiKeyField) =>
            !loading && profile?.apiKeys[field.provider]?.source === "user";
        const saved = MODEL_API_KEY_FIELDS.filter(isSaved);
        const available = MODEL_API_KEY_FIELDS.filter((field) => !isSaved(field));
        const groups = PROVIDER_GROUP_ORDER.map((group) => ({
            group,
            fields: available.filter(
                (field) => (PROVIDER_GROUPS[field.provider] ?? "other") === group,
            ),
        })).filter(({ fields }) => fields.length > 0);
        const groupTitle = {
            direct: "settings.personalProviderKeys.groupDirect",
            cloud: "settings.personalProviderKeys.groupCloud",
            gateway: "settings.personalProviderKeys.groupGateway",
            other: "settings.personalProviderKeys.groupOther",
        } as const;
        return (
            <div className="space-y-5">
                {saved.length > 0 && (
                    <section aria-labelledby={savedLabelId}>
                        <FieldLabel as="p" id={savedLabelId}>
                            {t("settings.personalProviderKeys.savedProviders")}
                        </FieldLabel>
                        {/* Rows, not cards: the step is already one card. */}
                        <ul className="-mx-2 space-y-0.5">
                            {saved.map((field) => {
                                const off =
                                    profile?.apiKeys[field.provider]?.enabled === false;
                                return (
                                    <li
                                        key={field.provider}
                                        className="flex items-center gap-2 pr-2"
                                    >
                                        <button
                                            type="button"
                                            disabled={busyProvider === field.provider}
                                            aria-haspopup="dialog"
                                            onClick={() => setSelectedProvider(field.provider)}
                                            className={`group flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-interactive-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed pointer-coarse:min-h-11 ${off ? "text-gray-500" : "text-gray-900"}`}
                                        >
                                            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                                                <ModelProviderIcon field={field} size="sm" />
                                            </span>
                                            <span className="min-w-0 break-words">
                                                {providerName(t, field)}
                                            </span>
                                            {/* A space, so the name reads "OpenAI Change key" (a flex item draws none). */}
                                            {" "}
                                            <span className="ml-auto shrink-0 text-xs text-gray-500 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none pointer-coarse:sr-only">
                                                {t("settings.personalProviderKeys.changeKey")}
                                            </span>
                                            <ChevronRight
                                                aria-hidden="true"
                                                className="ml-auto hidden size-4 shrink-0 text-gray-500 pointer-coarse:block"
                                            />
                                        </button>
                                        <span className="flex shrink-0">
                                            {renderToggle(
                                                field,
                                                t("settings.personalProviderKeys.useName", { name: providerName(t, field) }),
                                            )}
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                )}
                <div>
                    {available.length === 0 ? (
                        // Nothing to add: no label, which would name no control.
                        <SettingsDescription>
                            {t("settings.personalProviderKeys.everyProviderHasAKeySaved")}
                        </SettingsDescription>
                    ) : (
                        <>
                        <FieldLabel id={addLabelId} htmlFor={addMenuId}>
                            {t(
                                saved.length > 0
                                    ? "settings.personalProviderKeys.addAnotherProvider"
                                    : "settings.personalProviderKeys.addAProvider",
                            )}
                        </FieldLabel>
                        <Dropdown
                            onOpenChange={(open) => {
                                // Many saved providers push the field to the bottom of the window. Scroll the page just
                                // enough (the field's scroll-mb) that the list has room under it; no-op when it fits.
                                if (open) addButtonRef.current?.scrollIntoView({ block: "nearest" });
                            }}
                        >
                            <DropdownTrigger asChild>
                                <button
                                    ref={addButtonRef}
                                    id={addMenuId}
                                    type="button"
                                    aria-labelledby={`${addLabelId} ${addValueId}`}
                                    disabled={loading}
                                    aria-busy={loading}
                                    className="flex h-9 w-full items-center justify-between rounded-lg border border-transparent bg-gray-100 px-3 text-left text-sm text-gray-500 outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:h-11 scroll-mb-[calc(18rem+18px)]"
                                >
                                    <span id={addValueId} className="truncate">
                                        {t(
                                            loading
                                                ? "settings.personalProviderKeys.loadingProviders"
                                                : "settings.personalProviderKeys.chooseAProvider",
                                        )}
                                    </span>
                                    <ChevronDown
                                        aria-hidden="true"
                                        className="size-4 shrink-0 text-gray-500"
                                    />
                                </button>
                            </DropdownTrigger>
                            <DropdownContent
                                side="bottom"
                                align="start"
                                sideOffset={6}
                                collisionPadding={12}
                                avoidCollisions={false}
                                className="max-h-[min(18rem,var(--radix-dropdown-menu-content-available-height))] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
                                onCloseAutoFocus={(event) => {
                                    if (!pickedFromMenu.current) return;
                                    pickedFromMenu.current = false;
                                    event.preventDefault();
                                }}
                            >
                                {groups.map(({ group, fields }, index) => {
                                    const labelId = `${groupIdBase}-${group}`;
                                    return (
                                        <Fragment key={group}>
                                            {index > 0 && <DropdownSeparator />}
                                            <DropdownGroup aria-labelledby={labelId}>
                                                <DropdownLabel id={labelId} variant="group">
                                                    {t(groupTitle[group])}
                                                </DropdownLabel>
                                                {fields.map((field) => (
                                                    <DropdownItem
                                                        key={field.provider}
                                                        className="pointer-coarse:min-h-11"
                                                        onSelect={() => {
                                                            pickedFromMenu.current = true;
                                                            returnFocusToMenu.current = true;
                                                            setSelectedProvider(field.provider);
                                                        }}
                                                    >
                                                        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                                                            <ModelProviderIcon field={field} size="sm" />
                                                        </span>
                                                        <span className="min-w-0 truncate">
                                                            {providerName(t, field)}
                                                        </span>
                                                    </DropdownItem>
                                                ))}
                                            </DropdownGroup>
                                        </Fragment>
                                    );
                                })}
                            </DropdownContent>
                        </Dropdown>
                        </>
                    )}
                </div>
                {dialogs}
            </div>
        );
    }

    return (
        <div className="@container space-y-8">
            {intro === undefined ? (
                <SettingsDescription>{scope}</SettingsDescription>
            ) : intro}
            {PROVIDER_SECTIONS.map((section) => {
                // While the profile loads, which providers are active is not
                // known yet: every card waits in the second section.
                const fields = MODEL_API_KEY_FIELDS.filter(
                    (field) =>
                        (!loading &&
                            profile?.apiKeys[field.provider]?.source ===
                                "user") === section.active,
                );
                const headingId = `byok-${section.id}-providers`;
                return (
                    <section
                        key={section.id}
                        aria-labelledby={headingId}
                        className="space-y-3"
                    >
                        <SettingsHeading id={headingId}>
                            {t(section.title)}
                        </SettingsHeading>
                        {loading && section.active ? (
                            <span className="block h-5 w-56 max-w-full animate-pulse rounded bg-gray-200" />
                        ) : fields.length === 0 ? (
                            <SettingsDescription>
                                {t(section.empty)}
                            </SettingsDescription>
                        ) : (
                            <div
                                className="grid grid-cols-1 gap-3 @min-[32rem]:grid-cols-2"
                                aria-busy={loading}
                            >
                                {fields.map(renderCard)}
                            </div>
                        )}
                    </section>
                );
            })}
            {dialogs}
        </div>
    );
}
