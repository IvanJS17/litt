"use client";

import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
    Dropdown,
    DropdownContent,
    DropdownLabel,
    DropdownRadioGroup,
    DropdownRadioItem,
    DropdownTrigger,
} from "@mike/ui";
import {
    PERSONAL_WORKSPACE,
    type WorkspaceChoice,
} from "@/app/contexts/WorkspaceContext";
import type { Org } from "@/app/lib/mikeApi";
import {
    WorkspaceBadgeContent,
    workspaceChoiceLabel,
} from "@/app/components/shared/WorkspaceBadge";
import { WorkspaceMenuIcon } from "@/app/components/shared/WorkspaceMenuIcon";

/**
 * The line under the sidebar's mark that names the open workspace, as a button
 * that switches it: the same words as `WorkspaceBadge`, a chevron and a menu as
 * wide as the sidebar. The mark itself stays a plain link home. Drawn only
 * where there is somewhere to switch to; otherwise the sidebar keeps the
 * static badge.
 */
export function WorkspaceSwitcher({
    options,
    workspaceId,
    organizations,
    showName,
    onSelect,
}: {
    options: WorkspaceChoice[];
    workspaceId: string;
    organizations: Org[] | null;
    /** As `WorkspaceBadge`: false where the sidebar's heading already names the firm. */
    showName: boolean;
    onSelect: (workspaceId: string) => void;
}) {
    const t = useTranslations();
    return (
        <Dropdown>
            <DropdownTrigger asChild>
                <button
                    type="button"
                    data-slot="workspace-switcher"
                    className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-gray-500 hover:bg-interactive-soft hover:text-gray-900 data-[state=open]:bg-interactive-soft-strong data-[state=open]:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus pointer-coarse:h-11"
                >
                    <WorkspaceBadgeContent showName={showName} />
                    {/* The visible words come first in the accessible name. */}
                    <span className="sr-only">
                        , {t("shared.appSidebar.switchWorkspace")}
                    </span>
                    <ChevronDown
                        aria-hidden="true"
                        className="ml-auto h-3.5 w-3.5 shrink-0 text-gray-400"
                    />
                </button>
            </DropdownTrigger>
            <DropdownContent
                align="start"
                className="w-[var(--radix-dropdown-menu-trigger-width)] whitespace-nowrap"
            >
                <DropdownLabel className="px-2 text-xs font-semibold normal-case tracking-normal">
                    {t("shared.appSidebar.workspace")}
                </DropdownLabel>
                <DropdownRadioGroup
                    aria-label={t("shared.appSidebar.workspace")}
                    value={workspaceId}
                    onValueChange={onSelect}
                    className="max-h-44 overflow-y-auto"
                >
                    {options.map((option) => (
                        <DropdownRadioItem
                            key={option.id}
                            value={option.id}
                            className="min-h-8 gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-gray-700"
                        >
                            <WorkspaceMenuIcon
                                organization={
                                    option.id === PERSONAL_WORKSPACE
                                        ? null
                                        : (organizations?.find(
                                              (org) => org.id === option.id,
                                          ) ?? {
                                              id: option.id,
                                              name: option.name,
                                              logo_updated_at: null,
                                          })
                                }
                            />
                            <span className="min-w-0 flex-1 whitespace-normal break-words">
                                {workspaceChoiceLabel(t, option)}
                            </span>
                            {option.id === workspaceId ? (
                                <Check
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 shrink-0 text-gray-500"
                                />
                            ) : null}
                        </DropdownRadioItem>
                    ))}
                </DropdownRadioGroup>
            </DropdownContent>
        </Dropdown>
    );
}
