// exportContracts — implementation behind the module facade.
/** The export types a client may request; anything else is a 400 upstream. */
export const EXPORT_TYPES = [
    "account",
    "chats",
    "tabular-reviews",
    "audit-csv",
    "documents-zip",
    "memory-zip",
    "projects",
    "library",
    "playbooks",
    "skills",
    "everything",
] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];
/**
 * The exports Settings > Privacy & Data offers. Each covers one workspace,
 * named by `params.workspace`, and in an organization needs its owners to
 * allow members to export.
 */
const WORKSPACE_EXPORT_TYPES = [
    "account",
    "chats",
    "tabular-reviews",
    "memory-zip",
    "projects",
    "library",
    "playbooks",
    "skills",
    "everything",
] as const satisfies readonly ExportType[];
export function isWorkspaceExportType(type: ExportType): boolean {
    return (WORKSPACE_EXPORT_TYPES as readonly ExportType[]).includes(type);
}
/** The whole-account JSON exports: one artifact per (user, type). */
const JSON_EXPORT_TYPES = [
    "account",
    "chats",
    "tabular-reviews",
    "projects",
    "library",
    "playbooks",
    "skills",
] as const;
export type JsonExportType = (typeof JSON_EXPORT_TYPES)[number];
/**
 * The exports of one function of the account. Each is a slice of the account
 * export, so it leaves through the same readable-now filters.
 */
export const FUNCTION_EXPORT_TYPES = ["projects", "library", "playbooks", "skills"] as const;
export type FunctionExportType = (typeof FUNCTION_EXPORT_TYPES)[number];
/**
 * Upper bound on a documents-zip selection. The zip is assembled in memory,
 * so an unbounded selection is an OOM waiting to happen; the route rejects
 * oversized requests with a 400 and the handler treats one that slipped
 * through as malformed rather than retrying it forever.
 */
export const MAX_ZIP_EXPORT_DOCUMENTS = 500;
/** Durable request identity and stored input; execution revalidates permissions. */
export type ExportBuildRequest = {
    id: string;
    payload: Record<string, unknown>;
};
