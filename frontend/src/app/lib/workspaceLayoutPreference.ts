import type { DocumentPosition } from "./workspacePanelWidths";

/**
 * Where a person keeps the document viewer in the matter workspace, and
 * whether it is folded away. Kept per browser, like the text size; panel
 * widths are not kept.
 */
export type WorkspaceLayoutPreference = {
    documentPosition: DocumentPosition;
    documentHidden: boolean;
};

export const WORKSPACE_LAYOUT_STORAGE_KEY = "litt:workspace-layout";

/** The viewer in the center, shown. */
export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutPreference = {
    documentPosition: "center",
    documentHidden: false,
};

/** The saved preference; anything missing, invalid or unreadable is the default. */
export function readWorkspaceLayout(): WorkspaceLayoutPreference {
    try {
        const saved: unknown = JSON.parse(
            window.localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY) ?? "null",
        );
        if (typeof saved !== "object" || saved === null) {
            return DEFAULT_WORKSPACE_LAYOUT;
        }
        const { documentPosition, documentHidden } = saved as Record<
            string,
            unknown
        >;
        if (
            (documentPosition !== "center" && documentPosition !== "side") ||
            typeof documentHidden !== "boolean"
        ) {
            return DEFAULT_WORKSPACE_LAYOUT;
        }
        return { documentPosition, documentHidden };
    } catch {
        return DEFAULT_WORKSPACE_LAYOUT;
    }
}

export function saveWorkspaceLayout(layout: WorkspaceLayoutPreference): void {
    try {
        window.localStorage.setItem(
            WORKSPACE_LAYOUT_STORAGE_KEY,
            JSON.stringify(layout),
        );
    } catch {
        // Storage blocked: the change still applies to this session.
    }
}
