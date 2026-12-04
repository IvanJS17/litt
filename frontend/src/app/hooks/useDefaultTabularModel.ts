"use client";

import { useWorkspaceOrgId } from "@/app/contexts/WorkspaceContext";
import { useFirmModelDefaults } from "@/app/hooks/useFirmModelDefaults";

/**
 * The tabular model a new review is preselected with in the active workspace.
 * In a firm's workspace it is what the server says applies to this person
 * there (their own choice where the firm offers it, else the firm's default);
 * in the personal space it is the person's own. Nothing is preselected while
 * a firm's answer is pending, and the person's own stands when it failed.
 */
export function useDefaultTabularModel(ownModel: string | null | undefined): string | null {
    const orgId = useWorkspaceOrgId() ?? null;
    const { settings, failed } = useFirmModelDefaults(orgId);
    if (!orgId) return ownModel ?? null;
    if (settings) return settings.effective_tabular_model;
    return failed ? (ownModel ?? null) : null;
}
