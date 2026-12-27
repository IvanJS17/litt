import { BACKEND_REPORTING_OWNER } from "@mike/client";
import type { Locale } from "@litt/i18n";
import type { TextSize } from "@/app/lib/textSize";
import type { Theme } from "@/app/lib/theme";
import type { Operation } from "@/app/lib/errorReporting";
import { withStepUp } from "@/app/lib/stepUpRunner";
import { settleWithConcurrency } from "@mike/client";
import type {
    TabularReviewHistoryStatus,
    AuditActor,
    AuditActorPage,
    OrgMemberHandover,
    OrgDepartureList,
    OrgDepartureResolution,
    AccountDeletionReceipt,
    AccountDeletionStarted,
    PlatformMe,
    PlatformInvitation,
    PlatformStats,
    DocumentMedia,
    EditCardMarks,
} from "@mike/contracts";
export type {
    PlatformMe,
    PlatformStats,
    PlatformInvitation,
    AuditActor,
    AuditActorPage,
    OrgMemberHandover,
    OrgDeparture,
    OrgDepartureItem,
    OrgDepartureList,
    OrgDepartureResolution,
    DocumentMedia,
} from "@mike/contracts";

/**
 * Mike API client — all browser requests use the same-origin `/api` gateway.
 * Authentication is carried only by the backend-managed HttpOnly cookie.
 */

import { isPanelDocument } from "@/app/components/shared/types";
import { editCardsOf, noteServerCards } from "@/app/lib/serverEditCards";
import { authenticatedFetch } from "@/app/lib/authEvents";
import { noticeStorageAlmostFull } from "@/app/lib/storageSpaceNotice";
import { notifyTabularReviewsChanged } from "@/app/lib/tabularReviewChanges";
import { notifyProjectsChanged } from "@/app/lib/projectChanges";
import type { RouterProfileLists } from "@mike/client";
import { reportedUpstreamMessage } from "@mike/client";
import { toApiKeyUsage, type ApiKeyUsage } from "@/app/lib/apiKeyUsage";
import {
    reportApiFailure,
    reportGatewayLimit,
    reportError,
    reportNetworkFailure,
    trackPendingRequest,
} from "@/app/lib/errorReporting";
import {
    UploadBatchError,
    createControlRequestRetryPolicy,
    failedUploadMessage,
    uploadOutcomeNeedsRetry,
    firstUploadResult,
    uploadFilesWithSessionCore,
    type UploadOutcome,
    type UploadProgress,
    type UploadProgressStatus,
    type UploadSessionInput,
    type UploadSessionPurpose,
} from "@mike/client";
// The role vocabulary is defined once, next to the capability matrix that
// gives it meaning, and re-exported here so API consumers do not need two
// imports to describe one row.
import type {
    InvitableOrgRole,
    OrgRole,
    OrganizationAccessOverride,
    ProjectRole,
} from "@/app/lib/permissions";

export type { OrgRole, ProjectRole };
export type AccessAssignmentRole = OrganizationAccessOverride;
import type {
    AskInputResponseItem,
    AssistantEvent,
    Chat,
    ChatDetailOut,
    ActiveAssistantTurn,
    Citation,
    ContentVisibility,
    Document,
    ClosedEditStatus,
    EditAnnotation,
    Folder,
    LibraryFolder,
    Message,
    MessageFile,
    PanelDocument,
    OpenSourceSkillContributorMode,
    OpenSourceSkillResponse,
    Project,
    QuickAction,
    Skill,
    SkillAddon,
    SkillContributor,
    TabularReview,
    TabularReviewDetailOut,
} from "@/app/components/shared/types";

export { UploadBatchError };
export { failedUploadMessage, uploadOutcomeNeedsRetry };
export type {
    UploadOutcome,
    UploadProgress,
    UploadProgressStatus,
    UploadSessionInput,
};

type AskInputsResponsePayload = {
    assistant_message_id: string;
    ask_event_id: string;
    responses: AskInputResponseItem[];
};

// Server-side shape before mapping
interface ServerMessage {
    id: string;
    chat_id: string;
    role: "user" | "assistant";
    content: string | AssistantEvent[] | null;
    files?: MessageFile[] | null;
    skill?: { id: string; title: string } | null;
    playbook?: { id: string; title: string } | null;
    /** 'mcp' for a message a connected app wrote, with the app's name as it was then. */
    origin?: string | null;
    origin_label?: string | null;
    citations?: Citation[] | null;
    /** Low-band citation numbers of the automatic support check. */
    review_refs?: number[] | null;
    /** The reader can no longer open the documents the answer was built from: it came back empty. */
    unreadable?: boolean;
    /** Why: access to a document was lost, or the documents it was built from cannot be identified or no longer exist. */
    unreadable_reason?: "no_access" | "source_unknown";
    /** «Mientras LiTT trabaja»: this question's held answer was lost before the stance (the run ended). */
    training_answer_lost?: boolean;
    created_at: string;
}
interface ServerChatDetailOut {
    chat: Chat;
    /** The caller's standing on this chat, served alongside the row. */
    is_owner?: boolean;
    access_role?: "owner" | "editor" | "viewer";
    messages: ServerMessage[];
    active_turn?: ActiveAssistantTurn | null;
}

export const API_BASE = "/api";
/** Sends the browser to the Word add-in's manifest, which downloads as a file. */
export const WORD_ADDIN_MANIFEST_URL = `${API_BASE}/word-chat/manifest`;
/**
 * Every API call goes through the same cookie-session fetch wrapper so
 * authentication and request behavior stay consistent.
 */
const apiFetch = async (input: RequestInfo | URL, init?: RequestInit, operation?: Operation): Promise<Response> => {
    const release = trackPendingRequest();
    try {
        return await authenticatedFetch(input, init);
    } catch (error) {
        // Stopping a stream or leaving a screen is expected. Abort reasons
        // may be arbitrary values, so the signal also covers custom reasons.
        if (init?.signal?.aborted) {
            throw error;
        }
        reportNetworkFailure(error, {
            method: init?.method ?? "GET",
            url: String(input),
            operation,
        });
        throw error;
    } finally {
        release();
    }
};
/**
 * For the few pages that are open to someone with no session (a client's invitation): no cookie travels, no referrer is sent, and
 * a response that is not ours to read never raises the session-ended event.
 */
const apiFetchPublic = async (input: RequestInfo | URL, init?: RequestInit, operation?: Operation): Promise<Response> => {
    try {
        return await globalThis.fetch(input, {
            cache: "no-store",
            ...init,
            credentials: "omit",
            referrerPolicy: "no-referrer",
            headers: { Accept: "application/json" },
        });
    } catch (error) {
        if (init?.signal?.aborted) throw error;
        reportNetworkFailure(error, { method: init?.method ?? "GET", url: String(input), operation });
        throw error;
    }
};
const isDev = process.env.NODE_ENV !== "production";
const devLog = (...args: Parameters<typeof console.log>) => {
    if (isDev) console.log(...args);
};

export class MikeApiError extends Error {
    status: number;
    code: string | null;
    requestId: string | null;
    /** Plain values the server sends for the sentence (a name); never markup. */
    params: Record<string, string> | null;
    reportingOwner?: typeof BACKEND_REPORTING_OWNER;

    constructor(args: {
        message: string;
        status: number;
        code?: string | null;
        requestId?: string | null;
        params?: Record<string, string> | null;
        reportingOwner?: typeof BACKEND_REPORTING_OWNER;
    }) {
        super(args.message);
        this.name = "MikeApiError";
        this.status = args.status;
        this.code = args.code ?? null;
        this.requestId = args.requestId ?? null;
        this.params = args.params ?? null;
        this.reportingOwner = args.reportingOwner;
    }
}

function stringParams(value: unknown): Record<string, string> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const entries = Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    return entries.length ? Object.fromEntries(entries) : null;
}

export const INTERNAL_ERROR_MESSAGE = "Something went wrong. Please try again.";
const MALFORMED_ERROR_RESPONSE_MESSAGE =
    "The request could not be completed. Please try again.";
// The 5xx codes the server side already reported, and their fixed messages,
// are shared with the Word add-in (packages/client); they are re-exported
// here because API consumers know them as mikeApi's answers.
export {
    SCHEMA_OUT_OF_DATE_CODE,
    SCHEMA_OUT_OF_DATE_MESSAGE,
    UPSTREAM_UNAVAILABLE_CODE,
    UPSTREAM_UNAVAILABLE_MESSAGE,
    reportedUpstreamMessage,
} from "@mike/client";

export type MatterDriveFolderRole =
    | "matter_owner"
    | "editor"
    | "viewer"
    | "technical_operator"
    | "org_owner"
    | "workspace_admin";

export interface MatterDriveFolderSettings {
    matter_id: string;
    project_id: string;
    drive_folder_id: string | null;
    role: MatterDriveFolderRole;
    can_edit: boolean;
}

export async function getMatterDriveFolder(
    projectId: string,
    matterId: string,
): Promise<MatterDriveFolderSettings> {
    return apiRequest<MatterDriveFolderSettings>(
        "google.drive",
        `/projects/${encodeURIComponent(projectId)}/matters/${encodeURIComponent(matterId)}/drive-folder`,
    );
}

export async function updateMatterDriveFolder(
    projectId: string,
    matterId: string,
    driveFolderId: string | null,
): Promise<MatterDriveFolderSettings> {
    return apiRequest<MatterDriveFolderSettings>(
        "google.drive",
        `/projects/${encodeURIComponent(projectId)}/matters/${encodeURIComponent(matterId)}/drive-folder`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ drive_folder_id: driveFolderId }),
        },
    );
}

export type DrivePublicationOutcome =
    | "pending"
    | "uploaded"
    | "unknown_outcome"
    | "reconciled"
    | "failed";

export interface DrivePublicationStatus {
    publication_id: string;
    export_id: string;
    execution_id: string;
    review_revision: number;
    revision: number;
    outcome: DrivePublicationOutcome;
    attempts: number;
    approved_artifact_sha256: string;
    provider_file_id: string | null;
    failure_code: string | null;
}

export type DrivePublicationDisposition =
    | "uploaded"
    | "replayed"
    | "reconciled"
    | "failed"
    | "unknown_outcome";

export interface DrivePublicationWriteResult {
    outcome: DrivePublicationOutcome;
    disposition: DrivePublicationDisposition;
    publication: DrivePublicationStatus;
}

export function isMfaRequiredError(error: unknown) {
    return (
        error instanceof MikeApiError &&
        error.status === 403 &&
        error.code === "mfa_verification_required"
    );
}

async function apiRequest<T>(operation: Operation, path: string, init?: RequestInit): Promise<T> {
    const { headers: initHeaders, ...restInit } = init ?? {};
    const response = await apiFetch(`${API_BASE}${path}`, {
        cache: "no-store",
        ...restInit,
        headers: {
            Accept: "application/json",
            ...(initHeaders as Record<string, string> | undefined),
        },
    }, operation);

    if (!response.ok) {
        throw await toApiError(response, path, restInit.method ?? "GET", operation);
    }

    if (
        response.status === 204 ||
        response.headers.get("content-length") === "0"
    ) {
        return undefined as T;
    }

    return (await response.json()) as T;
}

/**
 * Every upload entry point takes the same options bag so a caller can watch
 * progress and cancel the batch (an unmounting screen, a "stop" control)
 * without reaching past the API layer.
 */
export type UploadRequestOptions<T> = {
    onProgress?: (progress: UploadProgress<T>) => void;
    signal?: AbortSignal;
};

export async function uploadFilesWithSession<T>(args: {
    purpose: UploadSessionPurpose;
    destination: Record<string, unknown>;
    files: UploadSessionInput[];
    signal?: AbortSignal;
    onProgress?: (progress: UploadProgress<T>) => void;
}): Promise<UploadOutcome<T>[]> {
    return uploadFilesWithSessionCore<T>({
        ...args,
        transport: {
            apiRequest: <R>(path: string, init?: RequestInit) => apiRequest<R>("upload_session.control", path, init),
            fetchStorage: (...fetchArgs) => fetch(...fetchArgs),
            // Nothing leaves the browser: the fixed-vocabulary tags (status,
            // storage_target) go to the console, where the operator can read them.
            reportStorageFailure: (error, report) => {
              console.warn("[upload] direct storage upload failed", report.tags);
              reportError(error, report);
            },
            noticeStorageAlmostFull,
            shouldRetryControlRequest: createControlRequestRetryPolicy(
                (error) =>
                    error instanceof MikeApiError
                        ? { status: error.status, code: error.code }
                        : null,
            ),
        },
    });
}

async function apiBlobRequest(operation: Operation, path: string, post?: { body: unknown }): Promise<{
    blob: Blob;
    filename: string | null;
}> {
    const response = await apiFetch(`${API_BASE}${path}`, {
        cache: "no-store",
        ...(post ? { method: "POST", body: JSON.stringify(post.body) } : {}),
        headers: {
            Accept: "application/json",
            ...(post ? { "Content-Type": "application/json" } : {}),
        },
    }, operation);

    if (!response.ok) {
        throw await toApiError(response, path, post ? "POST" : "GET", operation);
    }

    return {
        blob: await response.blob(),
        filename: dispositionFilename(response.headers.get("content-disposition") ?? ""),
    };
}

/** `filename*` (RFC 5987) keeps the accents; `filename` is its ASCII fallback. */
function dispositionFilename(disposition: string): string | null {
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    if (encoded) {
        try {
            return decodeURIComponent(encoded.trim());
        } catch {
            // Not valid percent-encoding: the plain name below.
        }
    }
    return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
}

async function toApiError(
    response: Response,
    path: string,
    method = "GET",
    operation?: Operation,
) {
    const text = await response.text();
    try {
        const parsed = JSON.parse(text) as {
            reporting_owner?: unknown;
            detail?: unknown;
            code?: unknown;
            request_id?: unknown;
            params?: unknown;
        };
        const requestId =
            typeof parsed.request_id === "string"
                ? parsed.request_id
                : response.headers.get("x-request-id");
        devLog("[mike-api] non-ok response", {
            path,
            status: response.status,
            code: parsed.code,
            requestId,
        });
        const code = typeof parsed.code === "string" ? parsed.code : null;
        // A code the backend or gateway already reported carries our fixed
        // sentence for it (never the body's `detail`); reportApiFailure
        // below only marks it, so no screen files it a second time.
        const upstreamMessage = code ? reportedUpstreamMessage(code) : null;
        const apiError = new MikeApiError({
            status: response.status,
            code,
            requestId,
            params: stringParams(parsed.params),
            ...(parsed.reporting_owner === BACKEND_REPORTING_OWNER ? { reportingOwner: BACKEND_REPORTING_OWNER } : {}),
            // A 4xx whose body carries no usable `detail` is a malformed
            // error response, and it is treated as one. `API error: 409` used
            // to be produced here instead — and because a 4xx message is the
            // one userFacingApiError shows VERBATIM (on the assumption that a
            // 4xx says something the user can act on), it reached the screen:
            // "Account not deleted / API error: 409". The catch arm below
            // already has the right sentence for "the server did not tell us
            // what went wrong"; this arm now uses it too.
            message:
                upstreamMessage ??
                (response.status >= 500
                    ? INTERNAL_ERROR_MESSAGE
                    : typeof parsed.detail === "string" && parsed.detail
                      ? parsed.detail
                      : MALFORMED_ERROR_RESPONSE_MESSAGE),
        });
        // 4xx are intentional answers (validation, permissions) and are
        // shown to the user; 5xx are recorded once against the operation so
        // the failure is handled, correlated by request id.
        if (response.status >= 500) {
            reportApiFailure({
                operation,
                path,
                method,
                status: response.status,
                code: apiError.code,
                requestId,
                error: apiError,
                reportingOwner: apiError.reportingOwner,
            });
        } else if (response.status === 413 && !code) {
            // The backend names its own size limits with a code. A 413
            // without one was refused in front of it (see reportGatewayLimit).
            reportGatewayLimit("payload-too-large", { path, method, status: 413, requestId });
        }
        return apiError;
    } catch {
        devLog("[mike-api] non-ok non-json response", {
            path,
            status: response.status,
            requestId: response.headers.get("x-request-id"),
        });
        const apiError = new MikeApiError({
            status: response.status,
            requestId: response.headers.get("x-request-id"),
            message:
                response.status >= 500
                    ? INTERNAL_ERROR_MESSAGE
                    : MALFORMED_ERROR_RESPONSE_MESSAGE,
        });
        if (response.status === 413) {
            // Not JSON, so not the backend's own 413: a proxy's or host's
            // request-size cap (see reportGatewayLimit).
            reportGatewayLimit("payload-too-large", { path, method, status: 413, requestId: apiError.requestId });
        }
        return apiError;
    }
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function listProjects(options?: {
    includeDocuments?: boolean;
    participatingOnly?: boolean;
    workspace?: string;
}): Promise<Project[]> {
    const params = new URLSearchParams();
    if (options?.includeDocuments) params.set("include", "documents");
    if (options?.participatingOnly) params.set("participating", "true");
    if (options?.workspace) params.set("workspace", options.workspace);
    // Workspace filters select the paginated backend overload. Pickers still
    // need the full list, including projects beyond its default first page.
    if (options?.includeDocuments || (options?.workspace && !options.participatingOnly)) {
        const projects: Project[] = [];
        const pageSize = 100;
        params.set("limit", String(pageSize));
        for (;;) {
            params.set("offset", String(projects.length));
            const page = await apiRequest<Project[]>("projects.manage", `/projects?${params.toString()}`);
            projects.push(...page);
            if (page.length < pageSize) return projects;
        }
    }
    const query = params.size ? `?${params.toString()}` : "";
    return apiRequest<Project[]>("projects.manage", `/projects${query}`);
}

// Paginated overview sibling of listProjects(), used by ProjectsOverview.tsx.
// Deliberately a separate function, not an overload of listProjects — the
// backend route decides whether to paginate based on whether any of these
// query params are present. Participation pickers keep the full unpaginated
// list when only the workspace filter is supplied.
export async function listProjectsPage(pagination?: {
    limit?: number;
    offset?: number;
    search?: string;
    sortKey?: string;
    sortDirection?: "asc" | "desc";
    scope?:
        | "all"
        | "mine"
        | "shared"
        | "collaborative"
        | "private"
        | "public"
        | "nonpublic";
    practice?: string;
    ownerUserId?: string;
    workspace?: string;
    signal?: AbortSignal;
}): Promise<Project[]> {
    const params = new URLSearchParams();
    if (pagination?.limit) params.set("limit", String(pagination.limit));
    if (pagination?.offset) params.set("offset", String(pagination.offset));
    if (pagination?.search) params.set("search", pagination.search);
    if (pagination?.sortKey) params.set("sort_key", pagination.sortKey);
    if (pagination?.sortDirection)
        params.set("sort_direction", pagination.sortDirection);
    if (pagination?.scope && pagination.scope !== "all")
        params.set("scope", pagination.scope);
    if (pagination?.practice) params.set("practice", pagination.practice);
    if (pagination?.ownerUserId)
        params.set("owner_user_id", pagination.ownerUserId);
    if (pagination?.workspace) params.set("workspace", pagination.workspace);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<Project[]>("projects.manage", `/projects${qs}`, {
        signal: pagination?.signal,
    });
}

export async function listProjectSummaries(pagination?: {
    limit?: number;
    offset?: number;
    workspace?: string;
    signal?: AbortSignal;
}): Promise<Project[]> {
    const params = new URLSearchParams();
    if (pagination?.limit != null)
        params.set("limit", String(pagination.limit));
    if (pagination?.offset != null)
        params.set("offset", String(pagination.offset));
    params.set("view", "summary");
    if (pagination?.workspace) params.set("workspace", pagination.workspace);
    return apiRequest<Project[]>("projects.manage", `/projects?${params.toString()}`, {
        signal: pagination?.signal,
    });
}

interface ProjectDirectoryLevel {
    documents: Document[];
    folders: Folder[];
    documentsHasMore: boolean;
}

export async function getProjectDirectoryLevel(
    projectId: string,
    options?: {
        parentFolderId?: string | null;
        limit?: number;
        offset?: number;
        signal?: AbortSignal;
    },
): Promise<ProjectDirectoryLevel> {
    const params = new URLSearchParams();
    if (options?.parentFolderId)
        params.set("parent_folder_id", options.parentFolderId);
    if (options?.limit != null) params.set("limit", String(options.limit));
    if (options?.offset != null) params.set("offset", String(options.offset));
    const query = params.toString();
    return apiRequest<ProjectDirectoryLevel>(
        "projects.manage", `/projects/${projectId}/directory${query ? `?${query}` : ""}`,
        {
            signal: options?.signal,
        },
    );
}

export async function searchProjectDirectory(options: {
    search: string;
    limit?: number;
    offset?: number;
    /** Narrow to one workspace: "personal" or an organization's id. */
    workspace?: string;
    signal?: AbortSignal;
}): Promise<Project[]> {
    const params = new URLSearchParams({
        view: "directory-search",
        search: options.search,
    });
    if (options.limit != null) params.set("limit", String(options.limit));
    if (options.offset != null) params.set("offset", String(options.offset));
    if (options.workspace) params.set("workspace", options.workspace);
    return apiRequest<Project[]>("projects.manage", `/projects?${params}`, {
        signal: options.signal,
    });
}

export async function listProjectIds(options?: {
    search?: string;
    scope?:
        | "all"
        | "mine"
        | "shared"
        | "collaborative"
        | "private"
        | "public"
        | "nonpublic";
    practice?: string;
    ownerUserId?: string;
    workspace?: string;
    signal?: AbortSignal;
}): Promise<{ id: string; user_id: string }[]> {
    const params = new URLSearchParams();
    if (options?.search) params.set("search", options.search);
    if (options?.scope && options.scope !== "all")
        params.set("scope", options.scope);
    if (options?.practice) params.set("practice", options.practice);
    if (options?.ownerUserId) params.set("owner_user_id", options.ownerUserId);
    if (options?.workspace) params.set("workspace", options.workspace);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<{ id: string; user_id: string }[]>("projects.manage", `/projects/ids${qs}`, {
        signal: options?.signal,
    });
}

export interface ProjectFilterOptions {
    practices: string[];
    owners: {
        value: string;
        label: string;
        display_name?: string | null;
        email?: string | null;
        profile_photo?: string | null;
    }[];
}

export async function getProjectFilterOptions(
    signal?: AbortSignal,
    workspace?: string,
): Promise<ProjectFilterOptions> {
    const qs = workspace
        ? `?${new URLSearchParams({ workspace }).toString()}`
        : "";
    return apiRequest<ProjectFilterOptions>("projects.manage", `/projects/filter-options${qs}`, {
        signal,
    });
}

export async function createProject(
    name: string,
    cm_number?: string,
    practice?: string,
    org_id?: string,
    memory_enabled?: boolean,
    visibility?: ContentVisibility,
    donna_enabled?: boolean,
): Promise<Project> {
    const project = await apiRequest<Project>("projects.manage", "/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name,
            cm_number,
            practice,
            org_id,
            memory_enabled,
            visibility,
            donna_enabled,
        }),
    });
    notifyProjectsChanged();
    return project;
}

/**
 * Start erasing the account. The session is revoked server-side; the token
 * is how `/account-deleted` follows progress and shows the receipt.
 */
export async function deleteAccount(): Promise<AccountDeletionStarted> {
    return apiRequest<AccountDeletionStarted>("account.delete", "/user/account", {
        method: "DELETE",
    });
}

/** Read a deletion receipt by its token; no session is needed or sent. */
export async function getAccountDeletionReceipt(
    token: string,
): Promise<AccountDeletionReceipt> {
    return apiRequest<AccountDeletionReceipt>(
        "account.delete",
        "/user/account/deletion-receipt",
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
        },
    );
}

// Settings' "Delete all" actions clear one workspace: `workspace` is
// "personal" or an organization id; omitted, the server deletes in Personal.

export async function deleteAllChats(workspace?: string): Promise<void> {
    return apiRequest<void>("chat.turn", workspacePath("/user/chats", workspace), {
        method: "DELETE",
    });
}

/**
 * What a «Borrar todo» left alone: the server answers 204 when nothing stayed
 * and `{ kept }` when something did (a matter closed to its creator, a skill
 * shared with the firm, anything AI evidence refers to).
 */
export type BulkDeleteResult = { kept: number };

async function bulkDelete(
    operation: string,
    path: string,
    workspace?: string,
): Promise<BulkDeleteResult> {
    const body = await apiRequest<{ kept?: unknown } | undefined>(
        operation,
        workspacePath(path, workspace),
        { method: "DELETE" },
    );
    return { kept: typeof body?.kept === "number" ? body.kept : 0 };
}

export async function deleteAllProjects(
    workspace?: string,
): Promise<BulkDeleteResult> {
    const result = await bulkDelete("projects.manage", "/user/projects", workspace);
    notifyProjectsChanged();
    return result;
}

export function deleteAllLibrary(workspace?: string): Promise<BulkDeleteResult> {
    return bulkDelete("documents.directory", "/user/library", workspace);
}

export function deleteAllPlaybooks(workspace?: string): Promise<BulkDeleteResult> {
    return bulkDelete("playbooks.save", "/user/playbooks", workspace);
}

export function deleteAllSkills(workspace?: string): Promise<BulkDeleteResult> {
    return bulkDelete("skills.run", "/user/skills", workspace);
}

export async function deleteAllTabularReviews(
    workspace?: string,
): Promise<void> {
    return apiRequest<void>("tabular.run", workspacePath("/user/tabular-reviews", workspace), {
        method: "DELETE",
    });
}

export async function deleteAllMemories(workspace?: string): Promise<void> {
    return apiRequest<void>("memory.update", workspacePath("/user/memories", workspace), {
        method: "DELETE",
    });
}

export type MemoryStatus = "idle" | "scheduled" | "processing" | "failed";

export interface MemoryCurrent {
    enabled: boolean;
    content: string;
    /** Monotonic change token for compare-and-swap; nothing is kept per value. */
    revision: number;
    hash: string | null;
    updated_at: string | null;
    /** Actor provenance only. The endpoint deliberately does not expose email. */
    updated_by: string | null;
    source: "manual" | "curator" | "wipe" | "settings" | null;
    status: MemoryStatus;
    /** Changes whenever scheduling, processing, or failure status changes. */
    status_updated_at?: string;
}

/**
 * `path` for one of the caller's workspaces: "personal" or an organization
 * id. Omitted, the endpoint takes Personal. The caller's own memory is one
 * per workspace — Personal, and one for each organization they belong to —
 * each private to them.
 */
function workspacePath(path: string, workspace?: string): string {
    return workspace
        ? `${path}?${new URLSearchParams({ workspace }).toString()}`
        : path;
}

export async function getUserMemory(
    signal?: AbortSignal,
    workspace?: string,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>("memory.read", workspacePath("/user/memory", workspace), {
        signal,
    });
}

export async function updateUserMemory(
    content: string,
    expectedRevision: number,
    workspace?: string,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>("memory.update", workspacePath("/user/memory", workspace), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            content,
            expected_revision: expectedRevision,
        }),
    });
}

export async function setUserMemoryEnabled(
    enabled: boolean,
    workspace?: string,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>(
        "memory.update", workspacePath("/user/memory/settings", workspace),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

export async function getProjectMemory(
    projectId: string,
    signal?: AbortSignal,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>(
        "memory.read", `/projects/${encodeURIComponent(projectId)}/memory`,
        { signal },
    );
}

export async function updateProjectMemory(
    projectId: string,
    content: string,
    expectedRevision: number,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>(
        "memory.update", `/projects/${encodeURIComponent(projectId)}/memory`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                content,
                expected_revision: expectedRevision,
            }),
        },
    );
}

export async function setProjectMemoryEnabled(
    projectId: string,
    enabled: boolean,
): Promise<MemoryCurrent> {
    return apiRequest<MemoryCurrent>(
        "memory.update", `/projects/${encodeURIComponent(projectId)}/memory/settings`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

// --- Async (durable) exports -----------------------------------------------
// POST schedules a backend job that builds the export off the request thread;
// the status endpoint is polled until "done"; the download endpoint streams
// the artifact. Unlike a synchronous GET export, a large export can
// neither time out the request nor die with a closed tab, and a re-click
// while one is building dedupes onto the running job.

export type UserExportType =
    | "account"
    | "chats"
    | "tabular-reviews"
    | "audit-csv"
    | "documents-zip"
    | "memory-zip"
    | "projects"
    | "library"
    | "playbooks"
    | "skills"
    | "everything";

export type UserExportStatus =
    | { status: "pending" }
    | { status: "failed" }
    | { status: "done"; filename: string | null };

/**
 * `params` carries the inputs of the filtered exports — the History CSV's
 * filter values (including username and event_ids for selected audit entries)
 * and documents-zip's `document_ids`. The backend re-validates them and 400s
 * on anything it would have rejected on the synchronous route.
 */
export async function startUserExport(
    type: UserExportType,
    params?: Record<string, unknown>,
): Promise<{ export_id: string }> {
    return apiRequest<{ export_id: string }>("export.build", "/user/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params ? { type, params } : { type }),
    });
}

export async function getUserExportStatus(
    exportId: string,
): Promise<UserExportStatus> {
    return apiRequest<UserExportStatus>(
        "export.build", `/user/exports/${encodeURIComponent(exportId)}`,
    );
}

export async function downloadUserExport(exportId: string): Promise<{
    blob: Blob;
    filename: string | null;
}> {
    return apiBlobRequest(
        "export.build", `/user/exports/${encodeURIComponent(exportId)}/download`,
    );
}

export type PracticeSetting =
    "private_practice" | "in_house" | "not_practising";

export type ProfessionalTitle =
    | "Partner"
    | "Senior Associate"
    | "Associate"
    | "Law Clerk"
    | "Counsel"
    | "General Counsel"
    | "Legal Counsel"
    | "Other";

export interface PersonalisationDetails {
    jurisdiction?: string | null;
    practiceSetting?: PracticeSetting | null;
    professionalTitle?: ProfessionalTitle | null;
    practiceAreas?: string[];}

export interface UserProfile extends RouterProfileLists {
    profilePhoto?: string | null;
    displayName: string | null;
    organisation: string | null;
    jurisdiction: string | null;
    practiceSetting: PracticeSetting | null;
    professionalTitle: ProfessionalTitle | null;
    practiceAreas: string[];
    onboardingVersion: number | null;
    onboardingComplete: boolean;
    passwordSet: boolean;
    termsRequired: boolean;
    /** The firm that created this account manages it: no personal workspace. */
    personalWorkspaceDisabled?: boolean;
    managedByFirmName?: string | null;
    managedNoticePending?: boolean;
    messageCreditsUsed: number;
    creditsResetDate: string;
    creditsRemaining: number;
    tier: string;
    titleModel: string | null;
    tabularModel: string | null;
    memoryCuratorModel: string | null;
    subagentModel: string | null;
    subagentReasoning: NonNullable<Message["reasoning"]> | null;
    lastSelectedChatModel: string | null;
    lastSelectedReasoningLevel: NonNullable<Message["reasoning"]>;
    mfaOnLogin: boolean;
    quickActionsVisible: boolean;
    /** Whether responses and subagents show the model, effort and tokens they used. */
    responseDetailsVisible?: boolean;
    /** Claro, Oscuro or Automático (follows the device). */
    theme: Theme;
    /** The text size chosen in Settings > Appearance; absent reads as normal. */
    textSize?: TextSize;
    projectMemoryDefault: boolean;
    /** Absent only when a forked server or a proxy/misroute answers; see `hasApiKeyStatus`. */
    apiKeyStatus?: ApiKeyStatus;
    /** The interface language saved on the profile; null follows the device. */
    uiLocale?: Locale | null;
}

/** Uploads a cropped profile-photo data URL, or removes the current photo when passed null. */
export async function setUserProfilePhoto(photo: string | null): Promise<{ profilePhoto: string | null }> {
    return apiRequest("settings.profile", "/user/profile/photo", photo === null
        ? { method: "DELETE" }
        : {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data_url: photo }),
        });
}

export interface UserLookupResult {
    exists: boolean;
    email: string;
    display_name: string | null;
}

// ---------------------------------------------------------------------------
// Audit history
// ---------------------------------------------------------------------------

export interface AuditEvent {
    org_id?: string | null;
    /**
     * Current name of `org_id`'s organization, on personal activity rows
     * only; `null` when it no longer exists. Absent for Personal rows.
     */
    org_name?: string | null;
    id: string;
    created_at: string;
    user_display_name: string | null;
    /** Current name of the affected member or invitation recipient. */
    affected_user_display_name?: string | null;
    /** The affected member's account was erased. */
    affected_user_deleted?: boolean;
    /** Current photo of an actor in the authorized organization audit page. */
    user_profile_photo?: string | null;
    user_email: string | null;
    /** The actor's account has been erased (no profile is left). */
    user_deleted?: boolean;
    action: string;
    status: string;
    title: string | null;
    surface: string | null;
    project_id: string | null;
    chat_id: string | null;
    document_id: string | null;
    review_id: string | null;
    model: string | null;
    detail: Record<string, unknown> | null;
}

export async function getAuditHistory(
    params: {
        orgId?: string;
        /** Personal activity only: "personal" or an organization's id. */
        workspace?: string;
        username?: string;
        actorUserId?: string;
        q?: string;
        action?: string;
        status?: string;
        surface?: string;
        from?: string;
        to?: string;
        sortBy?: "created_at" | "user_email" | "title" | "model";
        sortDirection?: "asc" | "desc";
        page?: number;
    },
    signal?: AbortSignal,
): Promise<{
    events: AuditEvent[];
    total: number;
    page: number;
    pageSize: number;
}> {
    const qs = new URLSearchParams();
    if (params.orgId) qs.set("org_id", params.orgId);
    if (params.workspace) qs.set("workspace", params.workspace);
    if (params.username) qs.set("username", params.username);
    if (params.actorUserId) qs.set("actor_user_id", params.actorUserId);
    if (params.q) qs.set("q", params.q);
    if (params.action) qs.set("action", params.action);
    if (params.status) qs.set("status", params.status);
    if (params.surface) qs.set("surface", params.surface);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.sortBy) qs.set("sort_by", params.sortBy);
    if (params.sortDirection) qs.set("sort_dir", params.sortDirection);
    if (params.page) qs.set("page", String(params.page));
    return apiRequest("audit.read", `/audit?${qs.toString()}`, { signal });
}

/** Search the people represented in an organization's audit log, one page at a time. */
export async function getAuditActors(
    params: { orgId: string; search?: string; offset?: number },
    signal?: AbortSignal,
): Promise<AuditActorPage> {
    const qs = new URLSearchParams({ org_id: params.orgId });
    if (params.search) qs.set("q", params.search);
    if (params.offset) qs.set("offset", String(params.offset));
    return apiRequest("audit.read", `/audit/actors?${qs.toString()}`, { signal });
}

export async function getUserProfile(): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/profile");
}

export async function lookupUserByEmail(
    email: string,
): Promise<UserLookupResult> {
    return apiRequest<UserLookupResult>(
        "settings.profile", `/user/lookup?email=${encodeURIComponent(email)}`,
    );
}

export async function updateUserProfile(payload: {
    displayName?: string | null;
    organisation?: string | null;
    jurisdiction?: string | null;
    practiceSetting?: PracticeSetting | null;
    professionalTitle?: ProfessionalTitle | null;
    practiceAreas?: string[];
    titleModel?: string | null;
    tabularModel?: string | null;
    memoryCuratorModel?: string | null;
    subagentModel?: string | null;
    subagentReasoning?: NonNullable<Message["reasoning"]> | null;
    lastSelectedChatModel?: string | null;
    lastSelectedReasoningLevel?: NonNullable<Message["reasoning"]>;
    quickActionsVisible?: boolean;
    responseDetailsVisible?: boolean;
    theme?: Theme;
    textSize?: TextSize;
    projectMemoryDefault?: boolean;
    uiLocale?: Locale | null;
} & Partial<RouterProfileLists>): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export interface CustomInstructions {
    content: string;
}

export async function getCustomInstructions(
    signal?: AbortSignal,
): Promise<CustomInstructions> {
    return apiRequest<CustomInstructions>("settings.profile", "/user/custom-instructions", {
        signal,
    });
}

export async function updateCustomInstructions(
    content: string,
): Promise<CustomInstructions> {
    return apiRequest<CustomInstructions>("settings.profile", "/user/custom-instructions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
    });
}

/**
 * Mirrors RESPONSE_STYLE_OPTIONS in the backend user module. The language
 * codes mirror backend/src/lib/responseLanguages.ts and are listed in the
 * order the selector shows them.
 */
export const RESPONSE_STYLE_OPTIONS = {
    verbosity: ["concise", "balanced", "detailed"],
    formatting: ["balanced", "less", "more"],
    tone: ["formal", "balanced", "plain"],
    language: [
        "auto",
        "en-US",
        "en-GB",
        "ar",
        "zh-Hans",
        "zh-Hant",
        "cs",
        "da",
        "nl",
        "fi",
        "fr",
        "de",
        "el",
        "he",
        "hi",
        "id",
        "it",
        "ja",
        "ko",
        "ms",
        "nb",
        "pl",
        "pt-BR",
        "pt-PT",
        "ru",
        "es",
        "sv",
        "th",
        "tr",
        "uk",
        "vi",
    ],
} as const;

export type ResponseStyleField = keyof typeof RESPONSE_STYLE_OPTIONS;

export type ResponseStyle = {
    [Field in ResponseStyleField]: (typeof RESPONSE_STYLE_OPTIONS)[Field][number];
};

export async function getResponseStyle(
    signal?: AbortSignal,
): Promise<ResponseStyle> {
    return apiRequest<ResponseStyle>("settings.profile", "/user/response-style", { signal });
}

/** Sends only the changed fields; the response is the full saved style. */
export async function updateResponseStyle(
    update: Partial<ResponseStyle>,
): Promise<ResponseStyle> {
    return apiRequest<ResponseStyle>("settings.profile", "/user/response-style", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
    });
}

/** Mirrors backend/src/lib/webSearch/settings.ts. */
export const WEB_SEARCH_BACKENDS = ["brave", "tavily", "deepseek"] as const;

export type WebSearchBackend = (typeof WEB_SEARCH_BACKENDS)[number];

export type ProviderFamilyChoice = "provider" | WebSearchBackend | "off";

export type OtherFamilyChoice = WebSearchBackend | "off";

export type WebSearchSettings = {
    enabled: boolean;
    claude: ProviderFamilyChoice;
    openai: ProviderFamilyChoice;
    other: OtherFamilyChoice;
};

export async function getWebSearchSettings(
    signal?: AbortSignal,
): Promise<WebSearchSettings> {
    return apiRequest<WebSearchSettings>("settings.profile", "/user/web-search", { signal });
}

export async function updateWebSearchSettings(
    update: Partial<WebSearchSettings>,
): Promise<WebSearchSettings> {
    return apiRequest<WebSearchSettings>("settings.profile", "/user/web-search", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
    });
}

/** LiTT: the named model routes chat subagents may run on (Settings > Subagents). */
export async function getSubagentRoutes(signal?: AbortSignal): Promise<SubagentRoutes> {
    return apiRequest<SubagentRoutes>("settings.profile", "/user/subagent-routes", { signal });
}

export async function updateSubagentRoutes(routes: SubagentRoutes): Promise<SubagentRoutes> {
    return apiRequest<SubagentRoutes>("settings.profile", "/user/subagent-routes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(routes),
    });
}

export async function completeUserOnboarding(
    payload: PersonalisationDetails = {},
): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function acceptTerms(version: string): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/terms-acceptance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
    });
}

export async function syncUserPasswordSet(): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/security/password-set", {
        method: "POST",
    });
}

export async function updateUserMfaOnLogin(
    enabled: boolean,
): Promise<UserProfile> {
    return apiRequest<UserProfile>("settings.profile", "/user/security/mfa-login", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
    });
}

export type ApiKeyProvider =
    | "claude"
    | "gemini"
    | "openai"
    | "mistral"
    | "openrouter"
    | "vercel"
    | "opencode-go"
    | "bedrock"
    | "azure"
    | "azure-foundry"
    | "vertex"
    | "xai"
    | "custom"
    | WebSearchBackend
    | "landingai"
    | "groq";
/**
 * Whose key a provider runs on: the person's own, their organization's, or
 * the deployment's. "org" only ever appears in an organization's status.
 */
type ApiKeySource = "user" | "org" | "env" | null;

/**
 * The non-secret setting saved with a user's own key: the AWS region of a
 * Bedrock key, the Azure resource of an Azure OpenAI or Azure AI Foundry key,
 * the Vertex AI location of a service-account key, the base URL of a custom
 * OpenAI-compatible endpoint.
 */
export type ApiKeySettings = {
    bedrock?: { region: string } | null;
    azure?: { endpoint: string } | null;
    "azure-foundry"?: { endpoint: string } | null;
    vertex?: { location: string } | null;
    custom?: { baseUrl: string } | null;
};
export type ApiKeyState = Record<
    ApiKeyProvider,
    {
        configured: boolean;
        source: ApiKeySource;
        enabled?: boolean;
    }
>;

export type ApiKeyStatus = Record<ApiKeyProvider, boolean> & {
    sources?: Partial<Record<ApiKeyProvider, ApiKeySource>>;
    enabled?: Partial<Record<ApiKeyProvider, boolean>>;
    settings?: ApiKeySettings;
};

export interface OllamaModelOption {
    id: string;
    label: string;
    group: "Local";
}

export interface ConfiguredModelOption {
    id: string;
    label: string;
    group: "Configured";
    location: "cloud" | "local";
    source: "Configured";
}

export interface RouterCatalogModel {
    id: string;
    label: string;
    pricing?: {
        input?: string;
        output?: string;
        variesByProvider?: boolean;
        tiered?: boolean;
    };
}

/**
 * LiTT governed BYOK: the credentials a NEW conversation on `model` can be
 * pinned to, as references (never keys). `default` is what the server picks
 * without an explicit choice; null means the user has to choose one.
 */
export type ChatCredentialSource =
    | "personal"
    | "organization"
    | "deployment"
    | "operator";

export interface ChatCredentialOptions {
    provider: string;
    options: { credential_ref: string; source: ChatCredentialSource }[];
    default: string | null;
}

export async function getChatCredentialOptions(params: {
    model: string;
    projectId?: string | null;
    orgId?: string | null;
    signal?: AbortSignal;
}): Promise<ChatCredentialOptions> {
    const qs = new URLSearchParams({ model: params.model });
    if (params.projectId) qs.set("project_id", params.projectId);
    else if (params.orgId) qs.set("org_id", params.orgId);
    return apiRequest<ChatCredentialOptions>(
        "settings.keys",
        `/user/chat-credentials?${qs}`,
        { signal: params.signal },
    );
}

export async function getOllamaModels(): Promise<OllamaModelOption[]> {
    const { models } = await apiRequest<{ models: OllamaModelOption[] }>(
        "settings.keys", "/models/ollama",
    );
    return models;
}

export async function getConfiguredModels(): Promise<ConfiguredModelOption[]> {
    const { models } = await apiRequest<{ models: ConfiguredModelOption[] }>(
        "settings.keys", "/models/configured",
    );
    return models;
}

/**
 * A provider's model catalog. With `workspace` set to an organization id it
 * is listed with the key that organization's work runs on — how its admins
 * choose the models its key may run — and otherwise with the caller's own.
 */
async function getProviderCatalog(
    provider: string,
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    const query = workspace
        ? `?workspace=${encodeURIComponent(workspace)}`
        : "";
    const { models } = await apiRequest<{ models: RouterCatalogModel[] }>(
        "settings.keys", `/models/${provider}${query}`,
    );
    return models;
}

export function getOpenRouterModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("openrouter", workspace);
}

export function getVercelModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("vercel", workspace);
}

export function getBedrockModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("bedrock", workspace);
}

export function getXaiModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("xai", workspace);
}

/** Models reported by the user's own OpenAI-compatible endpoint. */
export function getCustomEndpointModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("custom", workspace);
}

export function getOpenCodeGoModels(
    workspace?: string,
): Promise<RouterCatalogModel[]> {
    return getProviderCatalog("opencode-go", workspace);
}

/**
 * Save, replace or remove a key. Keys that are saved with a setting (a region,
 * endpoint, location or base URL) also send it; a setting with a null key changes the saved key's setting only.
 */
export async function saveApiKey(
    provider: ApiKeyProvider,
    apiKey: string | null,
    settings?: ApiKeySettings[keyof ApiKeySettings],
): Promise<ApiKeyStatus> {
    return apiRequest<ApiKeyStatus>("settings.keys", `/user/api-keys/${provider}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
            settings ? { api_key: apiKey, settings } : { api_key: apiKey },
        ),
    });
}

export async function setApiKeyEnabled(
    provider: ApiKeyProvider,
    enabled: boolean,
): Promise<ApiKeyStatus> {
    return apiRequest<ApiKeyStatus>("settings.keys", `/user/api-keys/${provider}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
    });
}

interface McpToolSummary {
    id: string;
    toolName: string;
    openaiToolName: string;
    title: string | null;
    description: string | null;
    enabled: boolean;
    readOnly: boolean;
    destructive: boolean;
    /** Changes data; held for approval when the connector asks for permission. */
    write: boolean;
    lastSeenAt: string;
}

export interface McpConnectorSummary {
    id: string;
    name: string;
    transport: "streamable_http";
    serverUrl: string;
    authType: "none" | "bearer" | "oauth";
    enabled: boolean;
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    hasAuthConfig: boolean;
    customHeaderKeys: string[];
    oauthConnected: boolean;
    toolPolicy: Record<string, unknown>;
    tools: McpToolSummary[];
    toolCount: number;
    createdAt: string;
    updatedAt: string;
}

export interface McpConnectorCreateResult {
    connector: McpConnectorSummary;
    oauthRequired: boolean;
}

/**
 * A connector route in one workspace. A person keeps a separate set of
 * connections for Personal and for each organization they belong to;
 * `workspace` names which ("personal" or an organization id). Omitted, the
 * server reads it as Personal. A workspace the caller has left answers 404
 * `workspace_not_found`.
 */
function connectorPath(path: string, workspace?: string): string {
    return workspace
        ? `${path}?${new URLSearchParams({ workspace }).toString()}`
        : path;
}

export async function listMcpConnectors(
    workspace?: string,
): Promise<McpConnectorSummary[]> {
    return apiRequest<McpConnectorSummary[]>(
        "settings.connectors", connectorPath("/user/mcp-connectors", workspace),
    );
}

export async function getMcpConnector(
    connectorId: string,
): Promise<McpConnectorSummary> {
    return apiRequest<McpConnectorSummary>(
        "settings.connectors", `/user/mcp-connectors/${connectorId}`,
    );
}

export async function createMcpConnector(
    payload: {
        name: string;
        serverUrl: string;
        bearerToken?: string | null;
        headers?: Record<string, string>;
    },
    workspace?: string,
): Promise<McpConnectorCreateResult> {
    return apiRequest<McpConnectorCreateResult>(
        "settings.connectors", connectorPath("/user/mcp-connectors", workspace),
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        },
    );
}

export async function updateMcpConnector(
    connectorId: string,
    payload: {
        name?: string;
        serverUrl?: string;
        enabled?: boolean;
        requireWriteApproval?: boolean;
        readOnly?: boolean;
        bearerToken?: string | null;
        headers?: Record<string, string>;
    },
): Promise<McpConnectorSummary> {
    return apiRequest<McpConnectorSummary>(
        "settings.connectors", `/user/mcp-connectors/${connectorId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        },
    );
}

export async function deleteMcpConnector(connectorId: string): Promise<void> {
    return apiRequest<void>("settings.connectors", `/user/mcp-connectors/${connectorId}`, {
        method: "DELETE",
    });
}

export async function refreshMcpConnectorTools(
    connectorId: string,
): Promise<McpConnectorSummary> {
    return apiRequest<McpConnectorSummary>(
        "settings.connectors", `/user/mcp-connectors/${connectorId}/refresh-tools`,
        { method: "POST" },
    );
}

export async function startMcpConnectorOAuth(connectorId: string): Promise<{
    authorizationUrl: string | null;
    alreadyAuthorized: boolean;
    callbackOrigin: string;
}> {
    return apiRequest<{
        authorizationUrl: string | null;
        alreadyAuthorized: boolean;
        callbackOrigin: string;
    }>("settings.connectors", `/user/mcp-connectors/${connectorId}/oauth/start`, { method: "POST" });
}

export async function setMcpToolEnabled(
    connectorId: string,
    toolId: string,
    enabled: boolean,
): Promise<McpConnectorSummary> {
    return apiRequest<McpConnectorSummary>(
        "settings.connectors", `/user/mcp-connectors/${connectorId}/tools/${toolId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

// ---------------------------------------------------------------------------
// Native Google Drive integration (first-party — not an MCP connector)
// ---------------------------------------------------------------------------

export type GoogleDriveStatus = import("@mike/contracts").GoogleDriveStatus;
type SubagentRoutes = import("@mike/contracts").SubagentRoutes;

/**
 * Error code the backend attaches when a connector cannot start because the
 * deployment is missing operator-side setup (an OAuth client for a provider
 * with no dynamic registration). Its `detail` is repo-authored setup text
 * safe to show verbatim — unlike every other connector failure, which the
 * backend sanitizes to a fixed string.
 */
export const CONNECTOR_SETUP_REQUIRED_CODE = "connector_setup_required";

export function isConnectorSetupError(error: unknown): error is MikeApiError {
    return (
        error instanceof MikeApiError &&
        error.code === CONNECTOR_SETUP_REQUIRED_CODE
    );
}

export async function getGoogleDriveStatus(
    workspace?: string,
): Promise<GoogleDriveStatus> {
    return apiRequest<GoogleDriveStatus>(
        "google.drive", connectorPath("/user/integrations/google-drive", workspace),
    );
}

export async function startGoogleDriveOAuth(workspace?: string): Promise<{
    authorizationUrl: string;
}> {
    return apiRequest<{ authorizationUrl: string }>(
        "google.drive", connectorPath("/user/integrations/google-drive/oauth/start", workspace),
        { method: "POST" },
    );
}

export async function cancelGoogleDriveOAuth(
    state: string,
    workspace?: string,
): Promise<void> {
    await apiRequest(
        "google.drive", connectorPath("/user/integrations/google-drive/oauth/cancel", workspace),
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state }),
        },
    );
}

export async function disconnectGoogleDrive(workspace?: string): Promise<void> {
    return apiRequest<void>(
        "google.drive", connectorPath("/user/integrations/google-drive", workspace),
        { method: "DELETE" },
    );
}

export async function updateGoogleDriveSettings(
    settings: {
        enabled?: boolean;
        requireWriteApproval?: boolean;
        readOnly?: boolean;
    },
    workspace?: string,
): Promise<GoogleDriveStatus> {
    return apiRequest<GoogleDriveStatus>(
        "google.drive", connectorPath("/user/integrations/google-drive", workspace),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(settings),
        },
    );
}

export async function setGoogleDriveToolEnabled(
    toolName: string,
    enabled: boolean,
    workspace?: string,
): Promise<GoogleDriveStatus> {
    return apiRequest<GoogleDriveStatus>(
        "google.drive", connectorPath(
            `/user/integrations/google-drive/tools/${encodeURIComponent(toolName)}`,
            workspace,
        ),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

export type GoogleDrivePickerSession =
    import("@mike/contracts").GoogleDrivePickerSession;

/**
 * A short-lived Drive token plus the keys the Google Picker needs, for the
 * Drive connection of `workspace`.
 */
export async function createGoogleDrivePickerSession(
    workspace?: string,
): Promise<GoogleDrivePickerSession> {
    return apiRequest<GoogleDrivePickerSession>(
        "google.drive", connectorPath(
            "/user/integrations/google-drive/picker-session",
            workspace,
        ),
        { method: "POST" },
    );
}

export async function getProject(projectId: string): Promise<Project> {
    return apiRequest<Project>("projects.manage", `/projects/${projectId}`);
}

/** Read persisted review data; consumers must validate scope and runtime shape. */
export async function getHumanReviewState(
    projectId: string,
    executionId: string,
): Promise<unknown> {
    return apiRequest<unknown>(
        "projects.review",
        `/projects/${encodeURIComponent(projectId)}/ai-executions/${encodeURIComponent(executionId)}/review`,
    );
}

export type ApprovedReviewReportResult = {
    export_id: string;
    artifact: {
        idempotency_key: string;
        review_id: string;
        review_revision: number;
        execution_id: string;
        organization_id: string;
        matter_id: string;
        project_id: string;
        document_id: string;
        document_version_id: string;
        source_document_sha256: string;
        evidence_receipt_sha256: string;
        filename: string;
        mime_type: string;
        artifact_sha256: string;
    };
    receipt: {
        disposition: "applied" | "replayed";
        review_id: string;
        review_revision: number;
        execution_id: string;
        artifact_sha256: string;
        idempotency_key: string;
    };
};

export async function createApprovedReviewReport(
    projectId: string,
    executionId: string,
    expectedReviewRevision: number,
    idempotencyKey: string,
): Promise<ApprovedReviewReportResult> {
    const path = `/projects/${encodeURIComponent(projectId)}/ai-executions/${encodeURIComponent(executionId)}/review/approved-report`;
    return apiRequest<ApprovedReviewReportResult>("projects.review", path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            expected_review_revision: expectedReviewRevision,
            idempotency_key: idempotencyKey,
        }),
    });
}

export async function getDrivePublicationStatus(
    projectId: string,
    executionId: string,
    publicationId: string,
): Promise<DrivePublicationStatus> {
    const path = `/projects/${encodeURIComponent(projectId)}/ai-executions/${encodeURIComponent(executionId)}/review/drive-publications/${encodeURIComponent(publicationId)}`;
    return apiRequest<DrivePublicationStatus>("google.drive", path);
}

export async function publishDrivePublication(
    projectId: string,
    executionId: string,
    exportId: string,
    expectedReviewRevision: number,
): Promise<DrivePublicationWriteResult> {
    const path = `/projects/${encodeURIComponent(projectId)}/ai-executions/${encodeURIComponent(executionId)}/review/drive-publications`;
    return apiRequest<DrivePublicationWriteResult>("google.drive", path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            export_id: exportId,
            expected_review_revision: expectedReviewRevision,
        }),
    });
}

export async function reconcileDrivePublication(
    projectId: string,
    executionId: string,
    publicationId: string,
): Promise<DrivePublicationWriteResult> {
    const path = `/projects/${encodeURIComponent(projectId)}/ai-executions/${encodeURIComponent(executionId)}/review/drive-publications/${encodeURIComponent(publicationId)}/reconcile`;
    return apiRequest<DrivePublicationWriteResult>("google.drive", path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
    });
}

export async function updateProject(
    projectId: string,
    payload: {
        name?: string;
        cm_number?: string;
        practice?: string | null;
        visibility?: ContentVisibility;
        /** Donna's switch; the project owner or a firm admin only. */
        donna_enabled?: boolean;
    },
): Promise<Project> {
    const project = await apiRequest<Project>("projects.manage", `/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    notifyProjectsChanged();
    return project;
}

/** Someone an asunto can be handed to, or who carries it now. */
export interface ProjectCarrierPerson {
    user_id: string;
    display_name: string | null;
    email: string | null;
}

/**
 * Who carries an asunto and who it may be handed to: only for a firm owner or
 * admin outside training (anybody else is refused, 403).
 */
export interface ProjectCarrierOptions {
    carrier: ProjectCarrierPerson | null;
    /** The asunto has a team (an iguala): the previous carrier stays on it as editor. */
    has_team: boolean;
    candidates: ProjectCarrierPerson[];
}

export async function getProjectCarrierOptions(
    projectId: string,
): Promise<ProjectCarrierOptions> {
    return apiRequest<ProjectCarrierOptions>(
        "projects.manage",
        `/projects/${encodeURIComponent(projectId)}/owner`,
    );
}

/** Hand the asunto to another firm member; the person stays in the firm. */
export async function changeProjectCarrier(
    projectId: string,
    userId: string,
): Promise<{ user_id: string; previous_user_id: string | null; matter_id: string | null }> {
    return apiRequest(
        "projects.manage",
        `/projects/${encodeURIComponent(projectId)}/owner`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user_id: userId }),
        },
    );
}

export async function deleteProject(projectId: string): Promise<void> {
    await withStepUp(() => apiRequest("projects.manage", `/projects/${projectId}`, { method: "DELETE" }));
    notifyProjectsChanged();
}

/**
 * Someone who can administer a resource, with an address to reach them.
 * `source` says how they got there: the creator, a direct Owner grant, or
 * being an Owner or Admin of the owning organization.
 */
export interface ProjectContact {
    user_id: string | null;
    email: string | null;
    display_name: string | null;
    source: "creator" | "grant" | "organization";
}

export interface ProjectPeople {
    scope?: "direct" | "organization" | "project";
    inherited_from_project_id?: string;
    /**
     * The creator. Null is legitimate: an organization's project outlives the
     * account that opened it, and the org's admins administer it from then on.
     */
    owner: {
        user_id: string;
        email: string | null;
        display_name: string | null;
        profile_photo?: string | null;
        role?: ProjectRole;
    } | null;
    /** Direct recipients and their grant roles. */
    members: {
        user_id?: string | null;
        email: string;
        display_name: string | null;
        profile_photo?: string | null;
        role?: AccessAssignmentRole;
    }[];
    admin_contacts?: ProjectContact[];
}

export async function getProjectPeople(
    projectId: string,
): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>("projects.manage", `/projects/${projectId}/people`);
}

// ---------------------------------------------------------------------------
// Project access grants
// ---------------------------------------------------------------------------
//
// One row per recipient, each carrying its own project role. This replaces the
// roleless `shared_with` email array. Direct grants belong only to personal
// resources; organization resources use organization-member overrides.

export interface ProjectGrant {
    id?: string;
    project_id?: string;
    user_id?: string;
    email: string;
    role: AccessAssignmentRole;
    created_by?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface ContentAccessGrant {
    id?: string;
    user_id?: string;
    email: string;
    role: AccessAssignmentRole;
    created_by?: string | null;
    created_at?: string;
    updated_at?: string;
    chat_id?: string;
    tabular_review_id?: string;
}

export interface ContentAccess {
    scope: "direct" | "project";
    inherited_from_project_id?: string;
    org_id: string | null;
    access_role: ProjectRole;
    grants: ContentAccessGrant[];
}

export interface ProjectAccess {
    scope: "direct" | "organization";
    org_id: string | null;
    /** The caller's own role, so the dialog knows whether to offer controls. */
    access_role: ProjectRole;
    grants: ProjectGrant[];
}

export async function getProjectAccess(
    projectId: string,
): Promise<ProjectAccess> {
    return apiRequest<ProjectAccess>("projects.manage", `/projects/${projectId}/access`);
}

/** Create or re-role one recipient (the endpoint upserts, so both are POST). */
export async function grantProjectAccess(
    projectId: string,
    email: string,
    role: AccessAssignmentRole,
): Promise<ProjectGrant> {
    return apiRequest<ProjectGrant>("projects.manage", `/projects/${projectId}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
    });
}

export async function revokeProjectAccess(
    projectId: string,
    email: string,
): Promise<void> {
    await apiRequest(
        "projects.manage", `/projects/${projectId}/access/${encodeURIComponent(email)}`,
        { method: "DELETE" },
    );
}

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

export interface Org {
    id: string;
    name: string;
    created_by: string | null;
    created_at?: string;
    updated_at?: string;
    /** The caller's role in this org. */
    role: OrgRole;
    can_access_private_content?: boolean;
    /**
     * When the organization's logo was last set, or null/absent for none. It
     * says whether there is a logo to fetch, and changes when the logo does.
     */
    logo_updated_at?: string | null;
    /** Accepted roster size, so a card can say "N members" without a fetch. */
    member_count?: number;
    /**
     * Whether the caller may connect a personal mailbox in this firm (the
     * server's `stillAuthorized`). Only `GET /orgs` sets it; absent reads as no.
     */
    personal_mailbox_authorized?: boolean;
    /**
     * Whether members other than owners may export, and bulk-delete, their
     * own work in this organization from Settings > Privacy & Data. Absent
     * from a server that predates them, which reads as not allowed.
     */
    allow_member_exports?: boolean;
    allow_member_deletes?: boolean;
    /**
     * Whether the accounts this organization's invitation created have no
     * personal workspace. Absent from a server that predates it: off.
     */
    managed_accounts?: boolean;
}

/**
 * Bare org_members row, as mutation endpoints return it (PATCH /members/:id
 * responds with the updated row — no profile enrichment).
 */
export interface OrgMemberRow {
    id: string;
    user_id: string;
    role: OrgRole;
    can_access_private_content?: boolean;
    created_at?: string;
}

/** Roster row from GET /members: the bare row plus mirrored profile fields. */
export interface OrgMember extends OrgMemberRow {
    profile_photo?: string | null;
    email: string | null;
    display_name: string | null;
}

/**
 * An invitation. Membership is only ever created by accepting one of these —
 * there is no endpoint that drops somebody into an organization full of
 * confidential material without their consent.
 *
 * `status` is reported lazily: a pending row past `expires_at` comes back as
 * "expired" without anything having written to it.
 */
export type OrgInvitationStatus =
    | "pending"
    | "accepted"
    | "declined"
    | "cancelled"
    | "expired";

export interface OrgInvitation {
    /** Create response only: whether GoTrue emailed the invitation. */
    email_sent?: boolean;
    id: string;
    org_id: string;
    email: string;
    role: OrgRole;
    invited_by: string | null;
    status: OrgInvitationStatus;
    expires_at: string;
    created_at: string;
    accepted_at: string | null;
    declined_at: string | null;
    cancelled_at: string | null;
    /** Admin roster only. */
    invited_by_email?: string | null;
    /** Recipient list only — the recipient is not a member yet, so they
     *  cannot look the organization's name up any other way. */
    org_name?: string | null;
    /**
     * Recipient list only: accepting makes this a firm-managed account (the
     * firm's invitation created it and the firm has the setting on).
     */
    managed_account?: boolean;
}

export async function listOrgs(): Promise<Org[]> {
    return apiRequest<Org[]>("organizations.manage", "/orgs");
}

export type McpConsentWorkspace = {
    id: string;
    name: string | null;
    kind: "personal" | "organization";
};

/** What the consent page shows for an app that asked to connect (GET /mcp-connect/authorizations/:id). */
export interface McpConsentRequest {
    client: {
        id: string;
        name: string;
        kind: "dcr" | "cimd" | "preregistered";
        uri: string | null;
        redirect_uri: string;
        redirect_host: string;
        loopback_only: boolean;
    };
    scopes: string[];
    workspaces: McpConsentWorkspace[];
    default_workspace: string | null;
}

export async function getMcpConsentRequest(requestId: string): Promise<McpConsentRequest> {
    return apiRequest<McpConsentRequest>(
        "mcp.consent",
        `/mcp-connect/authorizations/${encodeURIComponent(requestId)}`,
    );
}

/** The address to send the browser to: back to the app, with a code or an error. */
export async function decideMcpConsent(
    requestId: string,
    decision:
        | { decision: "deny" }
        | { decision: "approve"; workspaces: string[]; scopes: string[]; default_workspace?: string },
): Promise<{ redirect_url: string }> {
    return apiRequest<{ redirect_url: string }>(
        "mcp.consent",
        `/mcp-connect/authorizations/${encodeURIComponent(requestId)}/decision`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(decision),
        },
    );
}

/** The AI apps whose brand LiTT shows; the server decides from the client id's host. */
export type McpGrantApp = "claude" | "chatgpt";

/** One app connected to the person's account (GET /mcp-connect/grants). */
export interface McpGrant {
    id: string;
    client_id: string;
    client_name: string;
    /** Set only when the client id's host is Claude's or ChatGPT's; null for any other app. */
    app: McpGrantApp | null;
    scopes: string[];
    /** `personal` and/or organization ids. */
    workspaces: string[];
    default_workspace: string;
    created_at: string;
    last_used_at: string | null;
    expires_at: string;
}

/** The connections plus the server address an AI app is given to connect. */
export interface McpGrantList {
    grants: McpGrant[];
    server_url: string;
}

/** The person's live connections. A 404 means the server does not offer MCP connections. */
export async function listMcpGrants(): Promise<McpGrantList> {
    return apiRequest<McpGrantList>("mcp.grants", "/mcp-connect/grants");
}

/** Ends the connection; the app's next call is refused. */
export async function revokeMcpGrant(grantId: string): Promise<void> {
    return apiRequest<void>("mcp.grants", `/mcp-connect/grants/${encodeURIComponent(grantId)}`, {
        method: "DELETE",
    });
}

/** One thing a connection did lately: which tool, when, where and how it ended. Never its content. */
export interface McpGrantCall {
    tool: string;
    at: string;
    /** `personal`, an organization id, or null when the call named no workspace. */
    workspace: string | null;
    outcome: "ok" | "error" | "denied" | "rate_limited";
}

/** A conversation a connection started in the person's LiTT history. */
export interface McpGrantChat {
    id: string;
    title: string | null;
    /** The matter it belongs to, if any. */
    project_id: string | null;
    /** `personal` or an organization id. */
    workspace: string;
    created_at: string;
}

export interface McpGrantActivity {
    calls: McpGrantCall[];
    chats: McpGrantChat[];
}

const MCP_OUTCOMES = ["ok", "error", "denied", "rate_limited"] as const;
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What one connection did lately and the conversations it started
 * (GET /mcp-connect/grants/:id/activity). Anything in the answer that is not
 * the shape promised is dropped rather than shown: a malformed row never
 * reaches the screen, and a malformed answer reads as no activity.
 */
export async function getMcpGrantActivity(grantId: string): Promise<McpGrantActivity> {
    const raw = await apiRequest<unknown>(
        "mcp.grants",
        `/mcp-connect/grants/${encodeURIComponent(grantId)}/activity`,
    );
    const body = isPlainRecord(raw) ? raw : {};
    const calls: McpGrantCall[] = [];
    for (const row of Array.isArray(body.calls) ? body.calls : []) {
        if (!isPlainRecord(row) || typeof row.tool !== "string" || typeof row.at !== "string") continue;
        calls.push({
            tool: row.tool,
            at: row.at,
            workspace: typeof row.workspace === "string" ? row.workspace : null,
            outcome: (MCP_OUTCOMES as readonly unknown[]).includes(row.outcome)
                ? (row.outcome as McpGrantCall["outcome"])
                : "error",
        });
    }
    const chats: McpGrantChat[] = [];
    for (const row of Array.isArray(body.chats) ? body.chats : []) {
        if (!isPlainRecord(row) || typeof row.id !== "string" || typeof row.created_at !== "string") continue;
        chats.push({
            id: row.id,
            title: typeof row.title === "string" ? row.title : null,
            project_id: typeof row.project_id === "string" ? row.project_id : null,
            workspace: typeof row.workspace === "string" ? row.workspace : "personal",
            created_at: row.created_at,
        });
    }
    return { calls, chats };
}

export type { DeletedOrganization } from "@mike/contracts";
export type { SubagentRoute, SubagentRoutes } from "@mike/contracts";

export async function listDeletedOrganizations(): Promise<import("@mike/contracts").DeletedOrganization[]> {
    return apiRequest("organizations.manage", "/orgs/deleted");
}

export async function restoreOrganization(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/restore`, { method: "POST" });
}

export async function createOrg(name: string): Promise<Org> {
    return apiRequest<Org>("organizations.manage", "/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });
}

// --- Invite-only beta (platform administrators) ---------------------------

export async function getPlatformMe(): Promise<PlatformMe> {
    return apiRequest<PlatformMe>("organizations.manage", "/platform/me");
}

/** The personal setting of the silent citation check; `available` is false where the deployment does not run it. */
export type CitationCheckSetting = { available: boolean; enabled: boolean };

export async function getCitationCheckSetting(): Promise<CitationCheckSetting> {
    return apiRequest<CitationCheckSetting>("settings.profile", "/user/citation-check");
}

export async function setCitationCheckEnabled(enabled: boolean): Promise<CitationCheckSetting> {
    return apiRequest<CitationCheckSetting>("settings.profile", "/user/citation-check", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
    });
}

export async function getPlatformStats(): Promise<PlatformStats> {
    return apiRequest<PlatformStats>("organizations.manage", "/platform/stats");
}

export async function listPlatformInvitations(): Promise<PlatformInvitation[]> {
    return apiRequest<PlatformInvitation[]>("organizations.manage", "/platform/invitations");
}

export async function createPlatformInvitation(email: string): Promise<PlatformInvitation> {
    return apiRequest<PlatformInvitation>("organizations.manage", "/platform/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
    });
}

export async function deletePlatformInvitation(id: string): Promise<void> {
    await apiRequest("organizations.manage", `/platform/invitations/${id}`, { method: "DELETE" });
}

export async function getOrg(orgId: string): Promise<Org> {
    return apiRequest<Org>("organizations.manage", `/orgs/${orgId}`);
}

export async function updateOrg(orgId: string, name: string): Promise<Org> {
    return apiRequest<Org>("organizations.manage", `/orgs/${orgId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });
}

/** Soft-delete an organization for 30 days. Owner only. */
export async function deleteOrg(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}`, { method: "DELETE" });
}

/** What the signed-in person's personal space uses, and its limit. */
export async function getUserStorageUsage(
    signal?: AbortSignal,
): Promise<import("@mike/contracts").StorageUsage> {
    return apiRequest<import("@mike/contracts").StorageUsage>("storage.usage", "/user/storage", { signal });
}

/** What a firm's space uses, and its limit. Owners and administrators only. */
export async function getOrgStorageUsage(
    orgId: string,
    signal?: AbortSignal,
): Promise<import("@mike/contracts").StorageUsage> {
    return apiRequest<import("@mike/contracts").StorageUsage>(
        "storage.usage",
        `/orgs/${encodeURIComponent(orgId)}/storage`,
        { signal },
    );
}

export type OrgDataKind =
    | "chats"
    | "tabular-reviews"
    | "projects"
    | "memories"
    | "playbooks";

/** Permanently deletes one kind of content across an organization. Owner only. */
export async function deleteOrgData(
    orgId: string,
    kind: OrgDataKind,
): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/data/${kind}`, { method: "DELETE" });
}

/**
 * The organization's logo as a data URL, or null when it has none. Shown in
 * the sidebar in place of the app's logo while its workspace is active.
 */
export async function getOrgLogo(orgId: string): Promise<string | null> {
    try {
        const logo = await apiRequest<{ data_url: string }>(
            "organizations.manage", `/orgs/${orgId}/logo`,
        );
        return logo.data_url || null;
    } catch (error) {
        if (error instanceof MikeApiError && error.status === 404) return null;
        throw error;
    }
}

/** Set or replace the logo, sent as a PNG, JPEG or WebP data URL. */
export async function saveOrgLogo(
    orgId: string,
    dataUrl: string,
): Promise<{ logo_updated_at: string }> {
    return apiRequest<{ logo_updated_at: string }>("organizations.manage", `/orgs/${orgId}/logo`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data_url: dataUrl }),
    });
}

export async function deleteOrgLogo(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/logo`, { method: "DELETE" });
}

/** What a saved key is for; an organization decides each separately. */
export type KeyCapability = "ai" | "web_search" | "scan";

export type PersonalKeyPolicy = Record<KeyCapability, boolean>;

/**
 * An organization's model provider keys, as its members see them. Never a
 * key itself: only which providers are set up.
 */
export interface OrgApiKeySettings {
    /** The organization's own keys. */
    keys: ApiKeyStatus;
    /**
     * What the caller can run in the organization: its keys, with their own
     * beneath where that is allowed. The model picker reads this.
     */
    effective: ApiKeyStatus;
    /**
     * The models the organization's key may run, per "model list" provider.
     * Keyed by router slug; chosen by its owners and admins.
     */
    router_models: Record<string, string[]>;
    /**
     * The lists that govern the caller's work here: the organization's for
     * each provider whose key it holds, their own for the rest.
     */
    effective_router_models: Record<string, string[]>;
    /**
     * Per kind of key, whether a member's own key is used where the
     * organization has none: AI models, web search, scan reading.
     */
    allow_personal_keys: PersonalKeyPolicy;
    /** Whether the caller may change any of this (owners and admins). */
    can_manage: boolean;
}

export async function getOrgApiKeys(orgId: string): Promise<OrgApiKeySettings> {
    return apiRequest<OrgApiKeySettings>("settings.keys", `/orgs/${orgId}/api-keys`);
}

export async function saveOrgApiKey(
    orgId: string,
    provider: ApiKeyProvider,
    apiKey: string | null,
    settings?: ApiKeySettings[keyof ApiKeySettings],
): Promise<OrgApiKeySettings> {
    return apiRequest<OrgApiKeySettings>(
        "settings.keys", `/orgs/${orgId}/api-keys/${provider}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
                settings ? { api_key: apiKey, settings } : { api_key: apiKey },
            ),
        },
    );
}

/** Replace the models the organization's key for one provider may run. */
export async function saveOrgRouterModels(
    orgId: string,
    provider: ApiKeyProvider,
    modelIds: string[],
): Promise<OrgApiKeySettings> {
    return apiRequest<OrgApiKeySettings>(
        "organizations.manage", `/orgs/${orgId}/api-keys/${provider}/models`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model_ids: modelIds }),
        },
    );
}

export async function setOrgApiKeyEnabled(
    orgId: string,
    provider: ApiKeyProvider,
    enabled: boolean,
): Promise<OrgApiKeySettings> {
    return apiRequest<OrgApiKeySettings>(
        "settings.keys", `/orgs/${orgId}/api-keys/${provider}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

export interface OrgMemberDataPolicy {
    allow_member_exports: boolean;
    allow_member_deletes: boolean;
}

/** Whether members may export and bulk-delete their work here (owners only). */
export async function setOrgMemberDataPolicy(
    orgId: string,
    policy: OrgMemberDataPolicy,
): Promise<OrgMemberDataPolicy> {
    return apiRequest<OrgMemberDataPolicy>("organizations.manage", `/orgs/${orgId}/member-data-policy`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(policy),
    });
}

export interface OrgManagedAccounts {
    managed_accounts: boolean;
    /** Current members whose account this firm's invitation created. */
    managed_members: number;
}

/** Turn "firm-managed accounts" on or off (owners and admins). */
export async function setOrgManagedAccounts(
    orgId: string,
    enabled: boolean,
): Promise<OrgManagedAccounts> {
    return apiRequest<OrgManagedAccounts>("organizations.manage", `/orgs/${orgId}/managed-accounts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ managed_accounts: enabled }),
    });
}

export interface OrgClientAccounts {
    client_accounts: boolean;
}

/** The firm's switch «Cuentas de cliente» (owners and admins; off until someone turns it on). */
export async function getOrgClientAccounts(orgId: string): Promise<OrgClientAccounts> {
    return apiRequest<OrgClientAccounts>("organizations.manage", `/orgs/${orgId}/client-accounts`);
}

/** Turn the firm's switch «Cuentas de cliente» on or off (owners and admins; asks the second factor when enrolled). */
export async function setOrgClientAccounts(orgId: string, enabled: boolean): Promise<OrgClientAccounts> {
    return apiRequest<OrgClientAccounts>("organizations.manage", `/orgs/${orgId}/client-accounts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_accounts: enabled }),
    });
}

export type OrgModelField =
    | "title_model"
    | "tabular_model"
    | "memory_curator_model";

/** What the firm sets for its workspace: models for internal tasks and web search. */
export interface OrgModelDefaults {
    models: Record<OrgModelField, string | null>;
    /** «Modelo de Donna»: the model of her work with no person behind it, or null. */
    donna_model: string | null;
    /** Whether that work can run: no model set, no key of the firm's own for it, or ready. */
    donna_status: "no_model" | "no_key" | "ready";
    web_search: { enabled: boolean; backend: WebSearchBackend | null };
    /** The person may change them (owners and admins). */
    can_manage: boolean;
    /** The tabular model that applies to this person in the workspace (the preselection of a new review). */
    effective_tabular_model: string | null;
}

/** What to change: only what is named; a model sent as null is cleared. */
export interface OrgModelDefaultsPatch {
    title_model?: string | null;
    tabular_model?: string | null;
    memory_curator_model?: string | null;
    donna_model?: string | null;
    web_search?: { enabled?: boolean; backend?: WebSearchBackend | null };
}

/** The firm's models and web search, readable by any member. */
export async function getOrgModelDefaults(
    orgId: string,
    signal?: AbortSignal,
): Promise<OrgModelDefaults> {
    return apiRequest<OrgModelDefaults>("organizations.manage", `/orgs/${orgId}/model-defaults`, {
        signal,
    });
}

/**
 * The models the firm offers: the list its picker shows and the one a default
 * is checked against when saved (owners and admins), and the ones «Modelo de
 * Donna» may take (they run on a key the firm saved).
 */
export async function getOrgOfferedModels(
    orgId: string,
    signal?: AbortSignal,
): Promise<{ models: string[]; donnaModels: string[] }> {
    const { models, donna_models } = await apiRequest<{ models: string[]; donna_models?: string[] }>(
        "organizations.manage",
        `/orgs/${orgId}/model-defaults/offered`,
        { signal },
    );
    // `donnaModels`: those that run on a key the firm itself saved.
    return { models, donnaModels: donna_models ?? [] };
}

/** Change them (owners and admins; asks for the second factor when enrolled). */
export async function updateOrgModelDefaults(
    orgId: string,
    patch: OrgModelDefaultsPatch,
): Promise<OrgModelDefaults> {
    return apiRequest<OrgModelDefaults>("organizations.manage", `/orgs/${orgId}/model-defaults`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
    });
}

/** The legal sources a deployment offers and whether a workspace uses them. */
export type LegalSourceSettings = {
    sources: { id: string; name: string; url: string }[];
    enabled: boolean;
    /** The person may change the switch in this workspace. */
    can_manage: boolean;
};

/** `workspace`: "personal" (or omitted) or a firm's id. */
export async function getLegalSourceSettings(
    workspace?: string,
): Promise<LegalSourceSettings> {
    return apiRequest<LegalSourceSettings>(
        "settings.connectors",
        connectorPath("/user/legal-sources", workspace),
    );
}

/** Turn legal sources on or off: the person's own space, or a firm's (owners and admins). */
export async function setLegalSourcesEnabled(
    workspace: string | undefined,
    enabled: boolean,
): Promise<void> {
    const firm = workspace && workspace !== "personal" ? workspace : null;
    await apiRequest<unknown>(
        firm ? "organizations.manage" : "settings.connectors",
        firm ? `/orgs/${encodeURIComponent(firm)}/legal-sources` : "/user/legal-sources",
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ legal_sources_enabled: enabled }),
        },
    );
}

/** Whether «Revisar fundamentos» is offered on this document: the source is on in its workspace. */
export async function getReviewFoundationsAvailability(documentId: string): Promise<boolean> {
    const { available } = await apiRequest<import("@mike/contracts").ReviewFoundationsAvailability>(
        "documents.review_foundations",
        `/documents/${encodeURIComponent(documentId)}/review-foundations`,
    );
    return available === true;
}

/**
 * Sends the whole text of the document to ContextLex MX to check its legal
 * citations. Only after the person confirmed the notice that says so: the
 * request carries that confirmation and the server refuses without it.
 */
export async function reviewDocumentFoundations(
    documentId: string,
): Promise<import("@mike/contracts").ReviewFoundationsResult> {
    return apiRequest(
        "documents.review_foundations",
        `/documents/${encodeURIComponent(documentId)}/review-foundations`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirmed: true }),
        },
    );
}

/** The firm's profile; any member reads it, owners and admins save it (null clears it). */
export async function getOrgFirmProfile(orgId: string): Promise<import("@mike/contracts").FirmProfileSettings> {
    return apiRequest("organizations.manage", `/orgs/${encodeURIComponent(orgId)}/profile`);
}

export async function saveOrgFirmProfile(
    orgId: string,
    profile: import("@mike/contracts").FirmProfile | null,
): Promise<import("@mike/contracts").FirmProfileSettings> {
    return apiRequest("organizations.manage", `/orgs/${encodeURIComponent(orgId)}/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile }),
    });
}

/** Close the "your firm now manages your account" notice. */
export async function dismissManagedNotice(): Promise<void> {
    await apiRequest<void>("settings.profile", "/user/managed-notice/dismiss", { method: "POST" });
}

export async function setOrgPersonalApiKeysAllowed(
    orgId: string,
    capability: KeyCapability,
    allowed: boolean,
): Promise<OrgApiKeySettings> {
    return apiRequest<OrgApiKeySettings>("organizations.manage", `/orgs/${orgId}/api-keys/policy`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capability, allowed }),
    });
}

/**
 * The use of AI keys over a range of days: the caller's own (no organization),
 * or a firm's use of its own keys, member by member, for its owners and
 * administrators. No range is the current calendar month.
 */
export async function getApiKeyUsage(
    params: { orgId?: string | null; from?: string; to?: string },
    signal?: AbortSignal,
): Promise<ApiKeyUsage> {
    const qs = new URLSearchParams();
    if (params.orgId) qs.set("org_id", params.orgId);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    const query = qs.toString();
    const wire = await apiRequest<unknown>(
        "usage.read",
        query ? `/usage?${query}` : "/usage",
        { signal },
    );
    const usage = toApiKeyUsage(wire);
    if (!usage) throw new Error("The usage answer has an unexpected shape.");
    return usage;
}

/** Each member's jobs this month on the firm's key and monthly limit; owners and admins read it. */
export async function getFirmKeyUsage(orgId: string): Promise<import("@mike/contracts").FirmKeyUsage> {
    return apiRequest("organizations.manage", `/orgs/${encodeURIComponent(orgId)}/firm-key-usage`);
}

/** Set, change or remove (null) a member's monthly limit on the firm's key; asks for the second factor. */
export async function setMemberFirmKeyLimit(
    orgId: string,
    userId: string,
    monthlyLimit: number | null,
): Promise<import("@mike/contracts").FirmKeyMemberLimit> {
    return apiRequest(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}/firm-key-limit`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ monthly_limit: monthlyLimit }),
        },
    );
}

export async function listOrgMembers(orgId: string): Promise<OrgMember[]> {
    return apiRequest<OrgMember[]>("organizations.manage", `/orgs/${orgId}/members`);
}

// ---------------------------------------------------------------------------
// LiTT training (docs/training.md): mentors, pupils and stages
// ---------------------------------------------------------------------------

export type {
    TrainingStage,
    TrainingStageEntry,
    TrainingMembership,
    TrainingOrgOverview,
    TrainingMyPupils,
} from "@mike/contracts";

/** The caller's effective stage where a chat turn would run; the server decides. */
export async function getTrainingStage(scope: {
    orgId?: string | null;
    projectId?: string | null;
    /** The chat the turn would continue: the server counts the hint ladder from its notes. */
    chatId?: string | null;
}): Promise<import("@mike/contracts").TrainingEffectiveStage> {
    const query = new URLSearchParams();
    if (scope.orgId) query.set("org_id", scope.orgId);
    if (scope.projectId) query.set("project_id", scope.projectId);
    if (scope.chatId) query.set("chat_id", scope.chatId);
    return apiRequest<import("@mike/contracts").TrainingEffectiveStage>(
        "training.read",
        `/training/stage?${query}`,
    );
}

/**
 * LiTT training: the author's answer to the question about their basis,
 * saved in the note («Contestar aquí»). No model runs and no turn is made.
 */
export async function putFoundationAnswer(noteId: string, answer: string) {
    return supervisionWrite<import("@mike/contracts").TrainingFoundationAnswer>(
        `/training-notes/${encodeURIComponent(noteId)}/foundation-answer`,
        "PUT",
        { answer } satisfies import("@mike/contracts").TrainingFoundationAnswerBody,
    );
}

/**
 * LiTT training («Mientras LiTT trabaja»): the stance a turn owed and was sent
 * without. The server checks it like one sent with the question and, once it
 * is stored, lets the held answer out.
 */
export async function putTrainingTurnAttempt(
    messageId: string,
    stance: import("@mike/contracts").TrainingTurnAttemptBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingTurnAttempt>(
        `/training-notes/turns/${encodeURIComponent(messageId)}/attempt`,
        "PUT",
        stance,
    );
}

/**
 * «Era tarea de revisión»: a held turn that was read as a judgment question is
 * a review task, and owes no stance. The held answer is let out by the server.
 */
export async function putTrainingTurnKind(messageId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingTurnKindResult>(
        `/training-notes/turns/${encodeURIComponent(messageId)}/kind`,
        "PUT",
        { message_kind: "verification" } satisfies import("@mike/contracts").TrainingTurnKindBody,
    );
}

/**
 * «Pistas sin turno»: a hint asked from inside the card. It is no chat turn (no
 * message, no held answer); the server counts it in the same ladder of three.
 */
export async function askTrainingHint(body: import("@mike/contracts").TrainingHintRequest) {
    return supervisionWrite<import("@mike/contracts").TrainingHint>("/training-notes/hints", "POST", body);
}

/**
 * The hints the card of a chat already gave (the open ladder), for a card
 * opened again after a reload: they are shown again and the next rung goes on.
 */
export function getTrainingCardHints(chatId: string) {
    return apiRequest<import("@mike/contracts").TrainingCardHints>(
        "training.read",
        `/training-notes/chats/${encodeURIComponent(chatId)}/hints`,
    );
}

/**
 * A pasante's private notes on a chat's turns (planteamiento + contraste).
 * Only the author and their current mentor can read them; anyone else, and a
 * chat with nothing to read, gets a uniform 404, which is "no notes" here.
 */
// The chat, the project chat panel and the review chat each read a chat's notes
// when they mount, and several mount per load: asking at the same moment for
// the same chat is one request, not one 404 per component.
const trainingNotesInFlight = new Map<
    string,
    Promise<import("@mike/contracts").TrainingTurnNote[]>
>();

export function getTrainingTurnNotes(
    chatId: string,
    messageId?: string,
): Promise<import("@mike/contracts").TrainingTurnNote[]> {
    const key = `${chatId}\u0000${messageId ?? ""}`;
    const pending = trainingNotesInFlight.get(key);
    if (pending) return pending;
    const query = messageId
        ? `?${new URLSearchParams({ message_id: messageId })}`
        : "";
    const request = apiRequest<import("@mike/contracts").TrainingTurnNotes>(
        "training.read",
        `/training-notes/chats/${encodeURIComponent(chatId)}${query}`,
    )
        .then((result) => result.notes)
        // The expected answer for a chat with no notes of the caller's to read
        // is a 404: it is "no notes", not a failure to report or to retry.
        .catch((error: unknown) => {
            if (error instanceof MikeApiError && error.status === 404) return [];
            throw error;
        })
        .finally(() => trainingNotesInFlight.delete(key));
    trainingNotesInFlight.set(key, request);
    return request;
}

// ---------------------------------------------------------------------------
// LiTT training layer 3, card 8: accountability mode («rendir cuentas»)
// ---------------------------------------------------------------------------

/**
 * A junior's accountability checks of one chat's answers (any surface). The
 * caller's own, so a chat with none of theirs answers a uniform 404, which is
 * "none" here.
 */
export async function getChatBacking(
    chatId: string,
): Promise<import("@mike/contracts").TrainingBackingCheck[]> {
    try {
        const result = await apiRequest<import("@mike/contracts").TrainingChatBacking>(
            "training.read",
            `/training/me/chats/${encodeURIComponent(chatId)}/backing`,
        );
        return result.checks;
    } catch (error) {
        if (error instanceof MikeApiError && error.status === 404) return [];
        throw error;
    }
}

/** «Lo verifiqué» on a conclusion, or the reason the person keeps it. */
export async function markBackingConclusion(
    chatId: string,
    checkId: string,
    conclusionId: string,
    mark: import("@mike/contracts").TrainingBackingMark,
): Promise<import("@mike/contracts").TrainingBackingCheck> {
    return apiRequest<import("@mike/contracts").TrainingBackingCheck>(
        "training.read",
        `/training/me/chats/${encodeURIComponent(chatId)}/backing/${encodeURIComponent(checkId)}/conclusions/${encodeURIComponent(conclusionId)}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(mark),
        },
    );
}

/**
 * The findings LiTT closed a review task's answer with, and the person's
 * decisions on them. Keyed by the assistant message; a message with none
 * stored (or one the caller may not read) answers a uniform 404, which is
 * "none" here.
 */
export async function getVerificationFindings(
    answerMessageId: string,
): Promise<import("@mike/contracts").TrainingVerificationFindings | null> {
    try {
        return await apiRequest<import("@mike/contracts").TrainingVerificationFindings>(
            "training.read",
            `/training/verification/findings?answer_message_id=${encodeURIComponent(answerMessageId)}`,
        );
    } catch (error) {
        if (error instanceof MikeApiError && error.status === 404) return null;
        throw error;
    }
}

/** The person decides one finding: «Correcto», «No es error» or «Otro», with an optional note. */
export async function decideVerificationFinding(
    turnKindId: string,
    ordinal: number,
    change: { decision: import("@mike/contracts").TrainingVerificationDecision; note: string | null },
): Promise<import("@mike/contracts").TrainingVerificationFinding> {
    return apiRequest<import("@mike/contracts").TrainingVerificationFinding>(
        "training.read",
        `/training/verification/${encodeURIComponent(turnKindId)}/findings/${ordinal}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(change.note ? { decision: change.decision, note: change.note } : { decision: change.decision }),
        },
    );
}

/** What a pupil's current mentor sees of the pupil's accountability checks. */
export async function getPupilBacking(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilBacking>(
        "training.manage",
        `/orgs/${encodeURIComponent(orgId)}/training/pupils/${encodeURIComponent(userId)}/backing`,
    );
}

export async function getMyTraining(): Promise<import("@mike/contracts").TrainingMembership[]> {
    const result = await apiRequest<{ memberships: import("@mike/contracts").TrainingMembership[] }>(
        "training.read",
        "/training/me",
    );
    if (!Array.isArray(result?.memberships)) throw new Error("Malformed training reply");
    return result.memberships;
}

export async function getOrgTraining(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingOrgOverview>(
        "training.manage",
        `/orgs/${orgId}/training/mentors`,
    );
}

export async function designateTrainingMentor(orgId: string, userId: string): Promise<void> {
    await apiRequest("training.manage", `/orgs/${orgId}/training/mentors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
    });
}

export async function removeTrainingMentor(orgId: string, userId: string): Promise<void> {
    await apiRequest("training.manage", `/orgs/${orgId}/training/mentors/${userId}`, {
        method: "DELETE",
    });
}

export async function getMyPupils(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingMyPupils>(
        "training.manage",
        `/orgs/${orgId}/training/pupils`,
    );
}

/**
 * A mentor takes a member for themselves (no `mentorUserId`). An owner or admin
 * names the mentor, to assign a member who has none or to move one who has.
 */
export async function assignTrainingPupil(
    orgId: string,
    userId: string,
    mentorUserId?: string,
): Promise<void> {
    await apiRequest("training.manage", `/orgs/${orgId}/training/pupils`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
            mentorUserId ? { user_id: userId, mentor_user_id: mentorUserId } : { user_id: userId },
        ),
    });
}

export async function releaseTrainingPupil(orgId: string, userId: string): Promise<void> {
    await apiRequest("training.manage", `/orgs/${orgId}/training/pupils/${userId}`, {
        method: "DELETE",
    });
}

/** `practice` null is the stage for every practice area. */
export async function setTrainingStage(
    orgId: string,
    userId: string,
    practice: string | null,
    stage: import("@mike/contracts").TrainingStage,
): Promise<void> {
    await apiRequest("training.manage", `/orgs/${orgId}/training/pupils/${userId}/stages`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ practice, stage }),
    });
}

export async function removeTrainingStage(
    orgId: string,
    userId: string,
    practice: string | null,
): Promise<void> {
    const query = practice ? `?${new URLSearchParams({ practice })}` : "";
    await apiRequest("training.manage", `/orgs/${orgId}/training/pupils/${userId}/stages${query}`, {
        method: "DELETE",
    });
}

// LiTT training, layer 2 «Supervisión» (docs/training.md): the /orgs routes
// answer only the pupil's current mentor (a uniform 404 otherwise);
// /training/me/supervision answers the pupil.

export type {
    TrainingAcceptPromotionBody,
    TrainingCreateDefenseBody,
    TrainingDefense,
    TrainingDefenseOutcome,
    TrainingDefenseOutcomeBody,
    TrainingDefenseQuestion,
    TrainingDefenseReason,
    TrainingDefenses,
    TrainingFindingVerdictBody,
    TrainingGrantUrgencyPassBody,
    TrainingMentorFinding,
    TrainingLevelEntry,
    TrainingLevelSuggestion,
    TrainingPromotion,
    TrainingPromotionProposal,
    TrainingPromotionTarget,
    TrainingPupilWork,
    TrainingPupilWorks,
    TrainingReviewGeneration,
    TrainingReviewItem,
    TrainingSupervision,
    TrainingUrgencyPass,
    TrainingUrgencyPasses,
    TrainingUrgencyReason,
    TrainingWorkFindings,
    TrainingWorkReview,
    TrainingWorkSurface,
    TrainingWorkVerification,
} from "@mike/contracts";

const pupilPath = (orgId: string, userId: string) =>
    `/orgs/${encodeURIComponent(orgId)}/training/pupils/${encodeURIComponent(userId)}`;

function supervisionWrite<T>(path: string, method: string, body?: unknown): Promise<T> {
    return apiRequest<T>("training.manage", path, {
        method,
        ...(body === undefined
            ? {}
            : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
}

/** Optional key choice for a generation; omitted, the stored route or the default. */
const credentialBody = (credentialRef?: string | null) =>
    credentialRef ? { credential_ref: credentialRef } : {};

export async function getPupilWorks(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilWorks>(
        "training.manage",
        `${pupilPath(orgId, userId)}/works`,
    );
}

export async function generateWorkReview(
    orgId: string,
    userId: string,
    work: { surface: import("@mike/contracts").TrainingWorkSurface; chatId: string },
    credentialRef?: string | null,
) {
    return supervisionWrite<import("@mike/contracts").TrainingWorkReview>(
        `${pupilPath(orgId, userId)}/works/${work.surface}/${encodeURIComponent(work.chatId)}/review`,
        "POST",
        credentialBody(credentialRef),
    );
}

export async function markWorkReviewed(
    orgId: string,
    userId: string,
    work: { surface: import("@mike/contracts").TrainingWorkSurface; chatId: string },
) {
    return supervisionWrite<import("@mike/contracts").TrainingWorkReview>(
        `${pupilPath(orgId, userId)}/works/${work.surface}/${encodeURIComponent(work.chatId)}/review/reviewed`,
        "PUT",
    );
}

/** The findings of a verification work and what the pupil decided (the current mentor's read). */
export async function getPupilWorkFindings(
    orgId: string,
    userId: string,
    work: { surface: import("@mike/contracts").TrainingWorkSurface; chatId: string },
) {
    return apiRequest<import("@mike/contracts").TrainingWorkFindings>(
        "training.manage",
        `${pupilPath(orgId, userId)}/works/${work.surface}/${encodeURIComponent(work.chatId)}/findings`,
    );
}

/** «Bien descartado» / «Sí era error» on a finding the pupil dismissed. */
export async function setFindingVerdict(
    orgId: string,
    userId: string,
    findingId: string,
    body: import("@mike/contracts").TrainingFindingVerdictBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingMentorFinding>(
        `${pupilPath(orgId, userId)}/findings/${encodeURIComponent(findingId)}/verdict`,
        "PUT",
        body,
    );
}

/**
 * What a mentor, owner or admin has marked «revisión» in the organization.
 * Anybody else gets 403 (the settings then show nothing).
 */
export async function getTrainingReviewMarks(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingReviewMarks>(
        "training.manage",
        `/orgs/${encodeURIComponent(orgId)}/training/review-marks`,
    );
}

/** Marks (or unmarks) a matter or a type of request as «revisión»; the server decides who may. */
export async function setTrainingReviewMark(
    orgId: string,
    scope: "project" | "request_type",
    targetId: string,
    marked: boolean,
) {
    const kind = scope === "project" ? "projects" : "request-types";
    return supervisionWrite<{ marked: boolean }>(
        `/orgs/${encodeURIComponent(orgId)}/training/review-marks/${kind}/${encodeURIComponent(targetId)}`,
        "PUT",
        { marked },
    );
}

/** «Puede marcar tareas de revisión y consultas». */
export async function setPupilVerificationAllowed(orgId: string, userId: string, allowed: boolean) {
    return supervisionWrite<{ verification_allowed: boolean }>(
        `${pupilPath(orgId, userId)}/verification-allowed`,
        "PUT",
        { allowed },
    );
}

export async function getPupilDefenses(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingDefenses>(
        "training.manage",
        `${pupilPath(orgId, userId)}/defenses`,
    );
}

export async function createDefense(
    orgId: string,
    userId: string,
    body: import("@mike/contracts").TrainingCreateDefenseBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingDefense>(
        `${pupilPath(orgId, userId)}/defenses`,
        "POST",
        body,
    );
}

export async function generateDefenseQuestions(
    orgId: string,
    userId: string,
    defenseId: string,
    credentialRef?: string | null,
) {
    return supervisionWrite<import("@mike/contracts").TrainingDefense>(
        `${pupilPath(orgId, userId)}/defenses/${encodeURIComponent(defenseId)}/questions`,
        "POST",
        credentialBody(credentialRef),
    );
}

/** Once: a second time answers 409 training_defense_already_recorded. */
export async function recordDefenseOutcome(
    orgId: string,
    userId: string,
    defenseId: string,
    body: import("@mike/contracts").TrainingDefenseOutcomeBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingDefense>(
        `${pupilPath(orgId, userId)}/defenses/${encodeURIComponent(defenseId)}/outcome`,
        "PUT",
        body,
    );
}

/**
 * The pupil's passes. With `projectIds` the answer also carries
 * `grantable_project_ids`: those matters a pass can be granted on.
 */
export async function getPupilPasses(orgId: string, userId: string, projectIds?: string[]) {
    const query = projectIds
        ? `?project_ids=${projectIds.map(encodeURIComponent).join(",")}`
        : "";
    return apiRequest<import("@mike/contracts").TrainingUrgencyPasses>(
        "training.manage",
        `${pupilPath(orgId, userId)}/passes${query}`,
    );
}

export async function grantUrgencyPass(
    orgId: string,
    userId: string,
    body: import("@mike/contracts").TrainingGrantUrgencyPassBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingUrgencyPass>(
        `${pupilPath(orgId, userId)}/passes`,
        "POST",
        body,
    );
}

export async function revokeUrgencyPass(orgId: string, userId: string, passId: string): Promise<void> {
    await supervisionWrite(`${pupilPath(orgId, userId)}/passes/${encodeURIComponent(passId)}`, "DELETE");
}

export async function getPupilPromotion(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPromotion>(
        "training.manage",
        `${pupilPath(orgId, userId)}/promotion`,
    );
}

/** The server recomputes the proposal and applies it only if it still holds. */
export async function acceptPromotion(
    orgId: string,
    userId: string,
    body: import("@mike/contracts").TrainingAcceptPromotionBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingPromotion>(
        `${pupilPath(orgId, userId)}/promotion`,
        "POST",
        body,
    );
}

/** The mentor sets a pasante's level (1 or 2) in one practice area; `practice` null is the stage for every area. */
export async function setPupilLevel(orgId: string, userId: string, practice: string | null, level: 1 | 2) {
    return supervisionWrite<{ practice: string | null; level: 1 | 2 }>(`${pupilPath(orgId, userId)}/stages/level`, "PUT", {
        practice,
        level,
    });
}

/** «Ahora no» on a level suggestion: hidden until 5 new attempts. */
export async function snoozeLevelSuggestion(orgId: string, userId: string, practice: string | null) {
    return supervisionWrite<import("@mike/contracts").TrainingPromotion>(
        `${pupilPath(orgId, userId)}/promotion/level-snooze`,
        "POST",
        { practice },
    );
}

/** What the caller's mentor sees of them in one organization. */
export async function getMySupervision(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingSupervision>(
        "training.read",
        `/training/me/supervision?${new URLSearchParams({ org_id: orgId })}`,
    );
}

// LiTT training layer 3, bulk review designer (docs/training.md): the
// junior's design review and sampled audit of a tabular review, and the
// current mentor's evaluation of them.

export type {
    TrainingAuditCell,
    TrainingAuditColumn,
    TrainingAuditColumnTally,
    TrainingAuditEvaluationBody,
    TrainingAuditMark,
    TrainingAuditMarkBody,
    TrainingAuditOutcome,
    TrainingAuditStatus,
    TrainingLintCode,
    TrainingLintWarning,
    TrainingPupilReviewAudits,
    TrainingReviewAudit,
    TrainingReviewAuditState,
} from "@mike/contracts";

const reviewAuditPath = (reviewId: string) => `/tabular-review/${encodeURIComponent(reviewId)}/training-audit`;

export async function getReviewAudit(reviewId: string) {
    return apiRequest<import("@mike/contracts").TrainingReviewAuditState>("training.read", reviewAuditPath(reviewId));
}

export async function startReviewAudit(reviewId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingReviewAudit>(reviewAuditPath(reviewId), "POST");
}

export async function markReviewAuditCell(
    reviewId: string,
    cell: { row_id: string; column_index: number },
    body: import("@mike/contracts").TrainingAuditMarkBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingReviewAudit>(
        `${reviewAuditPath(reviewId)}/cells/${encodeURIComponent(`${cell.row_id}:${cell.column_index}`)}`,
        "PUT",
        body,
    );
}

export async function completeReviewAudit(reviewId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingReviewAudit>(`${reviewAuditPath(reviewId)}/complete`, "POST");
}

export async function getPupilReviewAudits(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilReviewAudits>(
        "training.manage",
        `${pupilPath(orgId, userId)}/review-audits`,
    );
}

export async function evaluateReviewAudit(
    orgId: string,
    userId: string,
    auditId: string,
    body: import("@mike/contracts").TrainingAuditEvaluationBody,
) {
    return supervisionWrite<import("@mike/contracts").TrainingReviewAudit>(
        `${pupilPath(orgId, userId)}/review-audits/${encodeURIComponent(auditId)}/evaluation`,
        "PUT",
        body,
    );
}
// --- Training layer 3, card 13: criteria contrast (begin) ---
export type {
    TrainingCriteriaContrast,
    TrainingCriteriaContrastRoute,
    TrainingCriteriaContrastStatus,
    TrainingMyCriteriaContrasts,
    TrainingPupilCriteriaContrast,
    TrainingPupilCriteriaContrasts,
} from "@mike/contracts";

/** The person's own contrasts, newest first, with the two analyses. */
export async function getMyCriteriaContrasts(orgId?: string | null) {
    const query = orgId ? `?${new URLSearchParams({ org_id: orgId })}` : "";
    return apiRequest<import("@mike/contracts").TrainingMyCriteriaContrasts>(
        "training.read",
        `/training/me/criteria-contrasts${query}`,
    );
}

/** The pupil's contrasts, for their current mentor: not the analyses. */
export async function getPupilCriteriaContrasts(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilCriteriaContrasts>(
        "training.manage",
        `${pupilPath(orgId, userId)}/criteria-contrasts`,
    );
}

/**
 * One of the two chat turns of a criteria contrast. The first (`criteria_contrast`)
 * hands `text` to two subagents; the second (`criteria_explain`, in the same
 * conversation) carries the person's own explanation. The answer is read where
 * the contrast is listed, so the stream is only followed to its end: what comes
 * back is the failure the server gave, if any (a refusal is thrown).
 */
export async function runCriteriaContrastTurn(turn: {
    text: string;
    orgId?: string;
    chatId?: string;
    mode: "criteria_contrast" | "criteria_explain";
    routes?: [string, string];
    signal?: AbortSignal;
}): Promise<{ failure: string | null }> {
    const response = await apiFetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
            messages: [{ role: "user", content: turn.text }],
            ...(turn.chatId ? { chat_id: turn.chatId } : { org_id: turn.orgId }),
            training_mode: turn.mode,
            ...(turn.mode === "criteria_contrast" && turn.routes ? { criteria_routes: turn.routes } : {}),
            ...(turn.mode === "criteria_explain" ? { criteria_explanation: turn.text } : {}),
            time_zone: browserTimeZone(),
        }),
        signal: turn.signal,
    }, "chat.turn");
    if (!response.ok) throw await toApiError(response, "/chat", "POST", "chat.turn");
    const frames = (await response.text()).split("\n\n");
    for (const frame of frames) {
        const data = frame.replace(/^data: /, "").trim();
        if (!data.startsWith("{")) continue;
        try {
            const event = JSON.parse(data) as { type?: string; message?: string; safe_to_display?: boolean };
            if (event.type === "error") return { failure: event.safe_to_display && event.message ? event.message : "" };
        } catch {
            // A frame that is not JSON carries nothing to read here.
        }
    }
    return { failure: null };
}
// --- Training layer 3, card 13 (end) ---

// --- Training layer 3, card 10: periodic full reading (begin) ---
// A junior reads one whole document without the assistant, writes what they
// found, and then compares it with what the machine found. The person's
// routes answer only the person; the mentor's, only the current mentor.

export type {
    TrainingPupilReadings,
    TrainingReading,
    TrainingReadingComparison,
    TrainingReadingDocument,
    TrainingReadingEligibility,
    TrainingReadingMachineFinding,
    TrainingReadingStatus,
    TrainingReadings,
} from "@mike/contracts";

const readingPath = (readingId: string) => `/training/me/readings/${encodeURIComponent(readingId)}`;

export async function getMyReadings(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingReadings>(
        "training.read",
        `/training/me/readings?${new URLSearchParams({ org_id: orgId })}`,
    );
}

export async function getMyReading(readingId: string) {
    return apiRequest<import("@mike/contracts").TrainingReading>("training.read", readingPath(readingId));
}

/** Starts the reading that is due, or returns the one already open. */
export async function startReading(orgId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingReading>("/training/me/readings", "POST", {
        org_id: orgId,
    });
}

export async function getReadingDocument(readingId: string) {
    return apiRequest<import("@mike/contracts").TrainingReadingDocument>(
        "training.read",
        `${readingPath(readingId)}/document`,
    );
}

/** Once, and before the document is changed no more: 409 training_reading_swap_used. */
export async function swapReading(readingId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingReading>(`${readingPath(readingId)}/swap`, "POST", {});
}

/** Written once: a second time answers 409 training_reading_findings_recorded. */
export async function submitReadingFindings(readingId: string, findings: string) {
    return supervisionWrite<import("@mike/contracts").TrainingReading>(`${readingPath(readingId)}/findings`, "PUT", {
        findings,
    });
}

export async function compareReading(readingId: string, credentialRef?: string | null) {
    return supervisionWrite<import("@mike/contracts").TrainingReading>(
        `${readingPath(readingId)}/compare`,
        "POST",
        credentialBody(credentialRef),
    );
}

export async function getPupilReadings(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilReadings>(
        "training.manage",
        `${pupilPath(orgId, userId)}/readings`,
    );
}
// --- Training layer 3, card 10 (end) ---

// --- Training layer 3, card 5: own map, calibration and retake (begin) ---

export type {
    TrainingCalibration,
    TrainingCalibrationLevel,
    TrainingMapState,
    TrainingMapTopic,
    TrainingMyCriterion,
    TrainingPupilCriterion,
    TrainingRetake,
    TrainingVerdictValue,
} from "@mike/contracts";

/** The person's own map, calibration, hints and retakes in one organization. */
export async function getMyCriterion(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingMyCriterion>(
        "training.read",
        `/training/me/criterion?${new URLSearchParams({ org_id: orgId })}`,
    );
}

/** The same, as the pupil's current mentor reads it (404 for anyone else). */
export async function getPupilCriterion(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingPupilCriterion>(
        "training.manage",
        `${pupilPath(orgId, userId)}/criterion`,
    );
}

/** One question about a weak topic that is due; on the person's own key. */
export async function startRetake(orgId: string, topicKey: string, credentialRef?: string | null) {
    return supervisionWrite<import("@mike/contracts").TrainingRetake>("/training/me/retakes", "POST", {
        org_id: orgId,
        topic_key: topicKey,
        ...credentialBody(credentialRef),
    });
}

/** Written once and judged once; a failed contrast saves nothing (503). */
export async function answerRetake(retakeId: string, answer: string, credentialRef?: string | null) {
    return supervisionWrite<import("@mike/contracts").TrainingRetake>(
        `/training/me/retakes/${encodeURIComponent(retakeId)}/answer`,
        "PUT",
        { answer, ...credentialBody(credentialRef) },
    );
}
// --- Training layer 3, card 5 (end) ---

// --- Training layer 4: gym (begin) ---
// Fictitious cases with seeded errors. The mentor writes them and assigns
// them to a pupil; the pupil marks paragraphs against a server-kept clock.
// Until an attempt is submitted the server sends the pupil no errors.

export type {
    TrainingGymAttempt,
    TrainingGymCase,
    TrainingGymCaseBody,
    TrainingGymDraftBody,
    TrainingGymError,
    TrainingGymErrorKind,
    TrainingGymFinding,
    TrainingGymScore,
} from "@mike/contracts";

const gymCasesPath = (orgId: string) => `/orgs/${encodeURIComponent(orgId)}/training/gym/cases`;
const myGymPath = (attemptId: string) => `/training/me/gym/attempts/${encodeURIComponent(attemptId)}`;

/** The mentor's own cases. */
export async function listGymCases(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingGymCase[]>("training.manage", gymCasesPath(orgId));
}

export async function createGymCase(orgId: string, body: import("@mike/contracts").TrainingGymCaseBody) {
    return supervisionWrite<import("@mike/contracts").TrainingGymCase>(gymCasesPath(orgId), "POST", body);
}

export async function updateGymCase(orgId: string, caseId: string, body: import("@mike/contracts").TrainingGymCaseBody) {
    return supervisionWrite<import("@mike/contracts").TrainingGymCase>(
        `${gymCasesPath(orgId)}/${encodeURIComponent(caseId)}`,
        "PUT",
        body,
    );
}

export async function deleteGymCase(orgId: string, caseId: string): Promise<void> {
    await supervisionWrite(`${gymCasesPath(orgId)}/${encodeURIComponent(caseId)}`, "DELETE");
}

/** An AI draft on the mentor's own key; nothing is saved (503 when it cannot be read). */
export async function draftGymCase(orgId: string, body: import("@mike/contracts").TrainingGymDraftBody) {
    return supervisionWrite<import("@mike/contracts").TrainingGymCaseBody>(`${gymCasesPath(orgId)}/draft`, "POST", body);
}

/** As the pupil's current mentor (404 for anyone else): with the errors. */
export async function listPupilGymAttempts(orgId: string, userId: string) {
    return apiRequest<import("@mike/contracts").TrainingGymAttempt[]>(
        "training.manage",
        `${pupilPath(orgId, userId)}/gym/attempts`,
    );
}

/** Assign a case, or give another attempt: the same call (409 while one is not submitted). */
export async function assignGymAttempt(orgId: string, userId: string, caseId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingGymAttempt>(
        `${pupilPath(orgId, userId)}/gym/attempts`,
        "POST",
        { case_id: caseId },
    );
}

/** The person's own attempts: no errors until submitted. */
export async function listMyGymAttempts(orgId: string) {
    return apiRequest<import("@mike/contracts").TrainingGymAttempt[]>(
        "training.read",
        `/training/me/gym/attempts?${new URLSearchParams({ org_id: orgId })}`,
    );
}

export async function getMyGymAttempt(attemptId: string) {
    return apiRequest<import("@mike/contracts").TrainingGymAttempt>("training.read", myGymPath(attemptId));
}

/** Fixes the deadline on the server. */
export async function startGymAttempt(attemptId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingGymAttempt>(`${myGymPath(attemptId)}/start`, "POST");
}

/** Replaces the whole list; 409 once submitted or past the deadline. */
export async function saveGymFindings(attemptId: string, findings: import("@mike/contracts").TrainingGymFinding[]) {
    return supervisionWrite<import("@mike/contracts").TrainingGymAttempt>(`${myGymPath(attemptId)}/findings`, "PUT", {
        findings,
    });
}

/** The next hint the mentor wrote (409 when none is left). */
export async function askGymHint(attemptId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingGymAttempt>(`${myGymPath(attemptId)}/hint`, "POST");
}

export async function submitGymAttempt(attemptId: string) {
    return supervisionWrite<import("@mike/contracts").TrainingGymAttempt>(`${myGymPath(attemptId)}/submit`, "POST");
}
// --- Training layer 4: gym (end) ---

// --- Training layer 3, card 14: firm criteria (begin) ---
// Positions people of the firm wrote under their name, and dissenting
// opinions that name a playbook rule. They are the firm's content: every
// member reads them, their author writes them, an owner or admin may remove
// one. The server decides what each person may do and says so in the list.

export type {
    FirmCriteriaEvent,
    FirmCriteriaList,
    FirmCriterion,
    FirmCriterionInput,
    FirmCriterionKind,
    FirmCriterionSnapshot,
} from "@mike/contracts";

const firmCriteriaPath = (orgId: string, criterionId?: string) =>
    `/orgs/${encodeURIComponent(orgId)}/firm-criteria${criterionId ? `/${encodeURIComponent(criterionId)}` : ""}`;

function firmCriteriaWrite<T>(path: string, method: string, body?: unknown): Promise<T> {
    return apiRequest<T>("firm_criteria.write", path, {
        method,
        ...(body === undefined
            ? {}
            : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
}

export async function listFirmCriteria(orgId: string) {
    return apiRequest<import("@mike/contracts").FirmCriteriaList>("firm_criteria.read", firmCriteriaPath(orgId));
}

export async function createFirmCriterion(orgId: string, input: import("@mike/contracts").FirmCriterionInput) {
    return firmCriteriaWrite<import("@mike/contracts").FirmCriterion>(firmCriteriaPath(orgId), "POST", input);
}

export async function updateFirmCriterion(
    orgId: string,
    criterionId: string,
    input: import("@mike/contracts").FirmCriterionInput,
) {
    return firmCriteriaWrite<import("@mike/contracts").FirmCriterion>(firmCriteriaPath(orgId, criterionId), "PUT", input);
}

export async function deleteFirmCriterion(orgId: string, criterionId: string) {
    return firmCriteriaWrite<{ deleted: true }>(firmCriteriaPath(orgId, criterionId), "DELETE");
}
// --- Training layer 3, card 14 (end) ---

export type { OrgPrivateContentItem, OrgPrivateContentKind, OrgPrivateContentPage } from "@mike/contracts";

export async function listOrgPrivateContent(orgId: string, offset = 0, search = "") {
    const query = new URLSearchParams({ limit: "50", offset: String(offset), search });
    return apiRequest<import("@mike/contracts").OrgPrivateContentPage>("organizations.manage", `/orgs/${orgId}/private-content?${query}`);
}

export async function setOrgPrivateContentPermission(orgId: string, userId: string, enabled: boolean): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/members/${userId}/private-content-permission`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
    });
}

export async function openOrgPrivateContent(orgId: string, kind: import("@mike/contracts").OrgPrivateContentKind, itemId: string): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/private-content/${kind}/${itemId}/open`, { method: "POST" });
}

export async function closeOrgPrivateContent(orgId: string, kind: import("@mike/contracts").OrgPrivateContentKind, itemId: string): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/private-content/${kind}/${itemId}`, { method: "DELETE" });
}

export async function updateOrgMember(
    orgId: string,
    userId: string,
    role: OrgRole,
): Promise<OrgMemberRow> {
    return apiRequest<OrgMemberRow>("organizations.manage", `/orgs/${orgId}/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
    });
}

/** Asked before removing a member, or before leaving (the caller's own id). */
export async function getOrgMemberHandover(
    orgId: string,
    userId: string,
    departingUserIds?: string[],
): Promise<OrgMemberHandover> {
    const query = departingUserIds?.length
        ? `?${new URLSearchParams({ departing_user_ids: departingUserIds.join(",") })}`
        : "";
    return apiRequest<OrgMemberHandover>(
        "organizations.manage", `/orgs/${orgId}/members/${userId}/handover${query}`,
    );
}

/**
 * Remove a member, or leave (the caller's own id). `assignTo` names the
 * member who takes over shared work. If omitted, the server selects a
 * remaining organization owner. Unshared work is archived for 30 days.
 */
export async function removeOrgMember(
    orgId: string,
    userId: string,
    assignTo?: string,
): Promise<void> {
    const query = assignTo
        ? `?${new URLSearchParams({ assign_to: assignTo }).toString()}`
        : "";
    await apiRequest("organizations.manage", `/orgs/${orgId}/members/${userId}${query}`, {
        method: "DELETE",
    });
}

/** Owner-only: private work left by departed members, by departure. */
export function listOrgDepartures(orgId: string): Promise<OrgDepartureList> {
    return apiRequest("organizations.manage", `/orgs/${orgId}/departures`);
}

/** Hands archived items to a member, who becomes their owner. */
export function reassignOrgDepartureArchives(
    orgId: string,
    archiveIds: string[],
    assignTo: string,
): Promise<OrgDepartureResolution> {
    return apiRequest("organizations.manage", `/orgs/${orgId}/archives/recover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archive_ids: archiveIds, assign_to: assignTo }),
    });
}

/** Permanently deletes archived items with their contents. */
export function deleteOrgDepartureArchives(
    orgId: string,
    archiveIds: string[],
): Promise<OrgDepartureResolution> {
    return apiRequest("organizations.manage", `/orgs/${orgId}/archives/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archive_ids: archiveIds }),
    });
}

// --- Invitations: the admin's side ---------------------------------------

export async function listOrgInvitations(
    orgId: string,
): Promise<OrgInvitation[]> {
    return apiRequest<OrgInvitation[]>("organizations.manage", `/orgs/${orgId}/invitations`);
}

export async function createOrgInvitation(
    orgId: string,
    email: string,
    role: InvitableOrgRole,
): Promise<OrgInvitation> {
    return apiRequest<OrgInvitation>("organizations.manage", `/orgs/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
    });
}

export async function cancelOrgInvitation(
    orgId: string,
    invitationId: string,
): Promise<void> {
    await apiRequest("organizations.manage", `/orgs/${orgId}/invitations/${invitationId}`, {
        method: "DELETE",
    });
}

export async function resendOrgInvitation(
    orgId: string,
    invitationId: string,
): Promise<OrgInvitation> {
    return apiRequest<OrgInvitation>(
        "organizations.manage", `/orgs/${orgId}/invitations/${invitationId}/resend`,
        { method: "POST" },
    );
}

// --- Invitations: the recipient's side ------------------------------------
//
// These hang off /user, not /orgs: the caller is not a member yet, so an
// org-scoped route would have to answer "which org?" before it could answer
// "are you allowed to know?". Matching is by the account's email, which is
// what lets an invitation sent before signup be claimed once the account
// exists.

export async function listMyOrgInvitations(): Promise<OrgInvitation[]> {
    return apiRequest<OrgInvitation[]>("organizations.manage", "/user/invitations");
}

export async function acceptOrgInvitation(
    invitationId: string,
): Promise<{ org_id: string; role: OrgRole }> {
    return apiRequest<{ org_id: string; role: OrgRole }>(
        "organizations.manage", `/user/invitations/${invitationId}/accept`,
        { method: "POST" },
    );
}

export async function declineOrgInvitation(
    invitationId: string,
): Promise<void> {
    await apiRequest("organizations.manage", `/user/invitations/${invitationId}/decline`, {
        method: "POST",
    });
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export type FolderConflictResolution = "error" | "reuse" | "rename";

export type FolderPathResolution<TFolder> =
    | {
          conflict: true;
          folder_name: string;
          existing_folder_id: string;
          suggested_name: string;
      }
    | {
          conflict: false;
          folder_id: string;
          resolved_name: string;
          folders: TFolder[];
      };

export async function resolveProjectFolderPath(
    projectId: string,
    segments: string[],
    baseFolderId: string | null,
    conflictResolution: FolderConflictResolution = "error",
): Promise<FolderPathResolution<Folder>> {
    return apiRequest<FolderPathResolution<Folder>>(
        "documents.directory", `/projects/${projectId}/folder-paths/resolve`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                segments,
                base_folder_id: baseFolderId,
                conflict_resolution: conflictResolution,
            }),
        },
    );
}

export async function createProjectFolder(
    projectId: string,
    name: string,
    parentFolderId?: string | null,
): Promise<Folder> {
    return apiRequest<Folder>("documents.directory", `/projects/${projectId}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name,
            parent_folder_id: parentFolderId ?? null,
        }),
    });
}

export async function renameProjectFolder(
    projectId: string,
    folderId: string,
    name: string,
): Promise<Folder> {
    return apiRequest<Folder>("documents.directory", `/projects/${projectId}/folders/${folderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });
}

export async function deleteProjectFolder(
    projectId: string,
    folderId: string,
): Promise<void> {
    await withStepUp(() =>
        apiRequest("documents.directory", `/projects/${projectId}/folders/${folderId}`, { method: "DELETE" }),
    );
}

export async function moveSubfolderToFolder(
    projectId: string,
    folderId: string,
    parentFolderId: string | null,
): Promise<Folder> {
    return apiRequest<Folder>("documents.directory", `/projects/${projectId}/folders/${folderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parent_folder_id: parentFolderId }),
    });
}

export async function moveDocumentToFolder(
    projectId: string,
    documentId: string,
    folderId: string | null,
): Promise<Document> {
    return apiRequest<Document>(
        "documents.directory", `/projects/${projectId}/documents/${documentId}/folder`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder_id: folderId }),
        },
    );
}

export async function renameProjectDocument(
    projectId: string,
    documentId: string,
    filename: string,
): Promise<Document> {
    return apiRequest<Document>(
        "documents.directory", `/projects/${projectId}/documents/${documentId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename }),
        },
    );
}

export type LibraryKind = "files" | "templates";

export interface LibraryCollection {
    documents: Document[];
    folders: LibraryFolder[];
    documentsHasMore: boolean;
}

interface LibraryPagination {
    limit?: number;
    offset?: number;
}

interface LibrarySearchParams extends LibraryPagination {
    search?: string;
    fileType?: string;
    sortKey?: "name" | "type" | "size" | "version" | "created" | "updated";
    sortDirection?: "asc" | "desc";
    signal?: AbortSignal;
}

interface LibrarySearchResults {
    documents: Document[];
    documentsHasMore: boolean;
}

/**
 * Which library a call is about. The library is per workspace — a person's
 * own documents and folders in Personal, and their own in each organization
 * they belong to — so a call that lists, or files into, one of them names it:
 * `{ kind, workspace }`, with `workspace` "personal" or an organization id.
 * A bare kind names no workspace, and is not narrowed.
 */
export type LibraryScope =
    | LibraryKind
    | { kind: LibraryKind; workspace?: string };

function libraryKindOf(scope: LibraryScope): LibraryKind {
    return typeof scope === "string" ? scope : scope.kind;
}

function libraryWorkspaceOf(scope: LibraryScope): string | undefined {
    return typeof scope === "string" ? undefined : scope.workspace;
}

/** `org_id` for an upload made in `workspace`: none in Personal. */
function workspaceOrgId(workspace: string | undefined): string | undefined {
    return workspace && workspace !== "personal" ? workspace : undefined;
}

/** A library route, with the scope's workspace on the query string. */
function libraryUrl(
    scope: LibraryScope,
    suffix = "",
    params: URLSearchParams = new URLSearchParams(),
): string {
    const workspace = libraryWorkspaceOf(scope);
    if (workspace) params.set("workspace", workspace);
    const qs = params.toString();
    return `/library/${libraryKindOf(scope)}${suffix}${qs ? `?${qs}` : ""}`;
}

function libraryPaginationParams(
    pagination?: LibraryPagination,
): URLSearchParams {
    const params = new URLSearchParams();
    if (pagination?.limit != null)
        params.set("limit", String(pagination.limit));
    if (pagination?.offset != null)
        params.set("offset", String(pagination.offset));
    return params;
}

export async function getLibrary(
    kind: LibraryScope,
    pagination?: LibraryPagination,
): Promise<LibraryCollection> {
    return apiRequest<LibraryCollection>(
        "documents.directory", libraryUrl(kind, "", libraryPaginationParams(pagination)),
    );
}

export async function getLibraryFolderChildren(
    kind: LibraryScope,
    folderId: string,
    pagination?: LibraryPagination,
): Promise<LibraryCollection> {
    const params = new URLSearchParams({ parent_folder_id: folderId });
    if (pagination?.limit != null)
        params.set("limit", String(pagination.limit));
    if (pagination?.offset != null)
        params.set("offset", String(pagination.offset));
    return apiRequest<LibraryCollection>("documents.directory", libraryUrl(kind, "", params));
}

export async function getLibraryFolderPath(
    kind: LibraryScope,
    folderId: string,
): Promise<{ folders: LibraryFolder[] }> {
    return apiRequest<{ folders: LibraryFolder[] }>(
        "documents.directory", libraryUrl(kind, `/folders/${folderId}`),
    );
}

export async function getLibraryLevels(
    kind: LibraryScope,
    levels: { parentId: string | null; limit: number }[],
): Promise<{
    levels: Array<LibraryCollection & { parentId: string | null }>;
}> {
    return apiRequest("documents.directory", libraryUrl(kind, "/levels"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ levels }),
    });
}

export async function searchLibraryDocuments(
    kind: LibraryScope,
    options: LibrarySearchParams,
): Promise<LibrarySearchResults> {
    const params = new URLSearchParams({ view: "search" });
    if (options.limit != null) params.set("limit", String(options.limit));
    if (options.offset != null) params.set("offset", String(options.offset));
    if (options.search) params.set("search", options.search);
    if (options.fileType) params.set("file_type", options.fileType);
    if (options.sortKey) params.set("sort_key", options.sortKey);
    if (options.sortDirection)
        params.set("sort_direction", options.sortDirection);
    return apiRequest<LibrarySearchResults>("documents.directory", libraryUrl(kind, "", params), {
        signal: options.signal,
    });
}

export async function getLibraryFilterOptions(
    kind: LibraryScope,
): Promise<{ fileTypes: string[] }> {
    return apiRequest<{ fileTypes: string[] }>(
        "documents.directory", libraryUrl(kind, "/filter-options"),
    );
}

export async function listLibraryDocumentIds(
    kind: LibraryScope,
    options?: { search?: string; fileType?: string; signal?: AbortSignal },
): Promise<string[]> {
    const params = new URLSearchParams();
    if (options?.search) params.set("search", options.search);
    if (options?.fileType) params.set("file_type", options.fileType);
    return apiRequest<string[]>("documents.directory", libraryUrl(kind, "/ids", params), {
        signal: options?.signal,
    });
}

export async function bulkDeleteLibraryDocuments(
    kind: LibraryScope,
    ids: string[],
): Promise<{ deletedIds: string[] }> {
    // Permanently destroys documents: the server asks the second factor when the person has one.
    return withStepUp(() =>
        apiRequest<{ deletedIds: string[] }>(
            "documents.directory", libraryUrl(kind, "/documents/bulk-delete"),
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ids }),
            },
        ),
    );
}

export async function uploadLibraryDocument(
    kind: LibraryScope,
    file: File,
    folderId?: string | null,
    options?: UploadRequestOptions<Document>,
): Promise<Document> {
    return firstUploadResult(
        await uploadLibraryDocuments(kind, [{ file, folderId }], options),
    );
}

export async function uploadLibraryDocuments(
    kind: LibraryScope,
    files: UploadSessionInput[],
    options?: UploadRequestOptions<Document>,
): Promise<UploadOutcome<Document>[]> {
    return uploadFilesWithSession<Document>({
        purpose: "document_create",
        destination: {
            scope: "library",
            library_kind: libraryKindOf(kind) === "files" ? "file" : "template",
            // Filed under the workspace it is uploaded in; Personal has none.
            ...(workspaceOrgId(libraryWorkspaceOf(kind))
                ? { org_id: workspaceOrgId(libraryWorkspaceOf(kind)) }
                : {}),
        },
        files,
        onProgress: options?.onProgress,
        signal: options?.signal,
    });
}

export async function createLibraryFolder(
    kind: LibraryScope,
    name: string,
    parentFolderId?: string | null,
): Promise<LibraryFolder> {
    return apiRequest<LibraryFolder>("documents.directory", libraryUrl(kind, "/folders"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name,
            parent_folder_id: parentFolderId ?? null,
        }),
    });
}

export async function resolveLibraryFolderPath(
    kind: LibraryScope,
    segments: string[],
    baseFolderId: string | null,
    conflictResolution: FolderConflictResolution = "error",
): Promise<FolderPathResolution<LibraryFolder>> {
    return apiRequest<FolderPathResolution<LibraryFolder>>(
        "documents.directory", libraryUrl(kind, "/folder-paths/resolve"),
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                segments,
                base_folder_id: baseFolderId,
                conflict_resolution: conflictResolution,
            }),
        },
    );
}

export async function renameLibraryFolder(
    kind: LibraryScope,
    folderId: string,
    name: string,
): Promise<LibraryFolder> {
    return apiRequest<LibraryFolder>(
        "documents.directory", libraryUrl(kind, `/folders/${folderId}`),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
        },
    );
}

export async function deleteLibraryFolder(
    kind: LibraryScope,
    folderId: string,
): Promise<void> {
    await withStepUp(() =>
        apiRequest("documents.directory", libraryUrl(kind, `/folders/${folderId}`), { method: "DELETE" }),
    );
}

export async function moveLibraryFolder(
    kind: LibraryScope,
    folderId: string,
    parentFolderId: string | null,
): Promise<LibraryFolder> {
    return apiRequest<LibraryFolder>(
        "documents.directory", libraryUrl(kind, `/folders/${folderId}`),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ parent_folder_id: parentFolderId }),
        },
    );
}

export async function moveLibraryDocument(
    kind: LibraryScope,
    documentId: string,
    folderId: string | null,
): Promise<Document> {
    return apiRequest<Document>(
        "documents.directory", libraryUrl(kind, `/documents/${documentId}/folder`),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder_id: folderId }),
        },
    );
}

export async function renameLibraryDocument(
    kind: LibraryScope,
    documentId: string,
    filename: string,
): Promise<Document> {
    return apiRequest<Document>(
        "documents.directory", libraryUrl(kind, `/documents/${documentId}`),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename }),
        },
    );
}

export async function addDocumentToProject(
    projectId: string,
    documentId: string,
): Promise<Document> {
    return apiRequest<Document>(
        "documents.directory", `/projects/${projectId}/documents/${documentId}`,
        { method: "POST" },
    );
}

export interface DocumentVersion {
    id: string;
    version_number: number | null;
    source: string;
    created_at: string;
    filename: string | null;
    file_type?: string | null;
    size_bytes?: number | null;
    page_count?: number | null;
    textless_page_count?: number | null;
    deleted_at?: string | null;
    deleted_by?: string | null;
    /** LiTT training: a pasante's version not approved for its current bytes; it may not leave LiTT. */
    training_held?: boolean;
    /** Whether the caller may approve it (the server's own rule). */
    training_can_approve?: boolean;
    /** Whether the caller may read its estimated authorship (the server's own rule). */
    training_authorship?: boolean;
    /** Only in the answer of an upload, a replacement or a copy onto a document with changes to decide. */
    changes_found?: number;
    changes_gone?: number;
}

/**
 * Estimated authorship of a version (docs/training.md): computed by the
 * server on request, 404 for anybody who may not see it.
 */
export async function getDocumentAuthorship(
    documentId: string,
    versionId: string,
): Promise<import("@mike/contracts").DocumentAuthorship> {
    return apiRequest(
        "training.read",
        `/single-documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/authorship`,
    );
}

/** Approve a pasante's version as it is now (docs/training.md). */
export async function approveTrainingVersion(
    documentId: string,
    versionId: string,
): Promise<import("@mike/contracts").TrainingVersionApproval> {
    return apiRequest(
        "documents.directory",
        `/single-documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/training-approval`,
        { method: "POST" },
    );
}

export async function listDocumentVersions(documentId: string): Promise<{
    current_version_id: string | null;
    versions: DocumentVersion[];
}> {
    return apiRequest("documents.directory", `/single-documents/${documentId}/versions`);
}

/**
 * Save a Markdown edit as a new `user_edit` version. `baseVersionId` is the
 * version the edit started from; 409 `document_version_conflict` when
 * another save came first.
 */
export async function saveMarkdownVersion(
    documentId: string,
    text: string,
    baseVersionId: string,
): Promise<import("@mike/contracts").MarkdownVersionSaved> {
    return apiRequest(
        "documents.directory",
        `/single-documents/${encodeURIComponent(documentId)}/versions/markdown`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, base_version_id: baseVersionId }),
        },
    );
}

/** Read-only: the stored text of two versions of a document, for comparing. */
export async function compareDocumentVersions(
    documentId: string,
    baseVersionId: string,
    headVersionId: string,
): Promise<import("@mike/contracts").VersionCompare> {
    return apiRequest(
        "documents.directory",
        `/single-documents/${encodeURIComponent(documentId)}/versions/compare?base=${encodeURIComponent(baseVersionId)}&head=${encodeURIComponent(headVersionId)}`,
    );
}

export async function uploadDocumentVersion(
    documentId: string,
    file: File,
    options?: UploadRequestOptions<DocumentVersion>,
): Promise<DocumentVersion> {
    return firstUploadResult(
        await uploadFilesWithSession<DocumentVersion>({
            purpose: "document_version_create",
            destination: { document_id: documentId },
            files: [{ file }],
            onProgress: options?.onProgress,
            signal: options?.signal,
        }),
    );
}

/**
 * Save an edit made in the web DOCX editor as a NEW `user_edit` version on top
 * of `baseVersionId`. Nothing is replaced: the version the edit was made on,
 * and anything that relies on it, is left exactly as it was. When the document
 * has moved on, the server refuses with `document_version_conflict` (409 when
 * the session is opened, outcome `document_changed` while it is processed).
 */
export async function saveDocxVersion(
    documentId: string,
    baseVersionId: string,
    file: File,
    options?: UploadRequestOptions<DocumentVersion>,
): Promise<DocumentVersion> {
    return firstUploadResult(
        await uploadFilesWithSession<DocumentVersion>({
            purpose: "document_version_create",
            destination: {
                document_id: documentId,
                base_version_id: baseVersionId,
            },
            files: [{ file }],
            onProgress: options?.onProgress,
            signal: options?.signal,
        }),
    );
}

export async function replaceDocumentVersionFile(
    documentId: string,
    versionId: string,
    file: File,
    options?: UploadRequestOptions<DocumentVersion>,
): Promise<DocumentVersion> {
    return firstUploadResult(
        await uploadFilesWithSession<DocumentVersion>({
            purpose: "document_version_replace",
            destination: { document_id: documentId, version_id: versionId },
            files: [{ file }],
            onProgress: options?.onProgress,
            signal: options?.signal,
        }),
    );
}

export async function copyDocumentVersionFromDocument(
    documentId: string,
    sourceDocumentId: string,
): Promise<DocumentVersion> {
    return apiRequest<DocumentVersion>(
        "documents.directory", `/single-documents/${documentId}/versions/from-document`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ source_document_id: sourceDocumentId }),
        },
    );
}

export async function renameDocumentVersion(
    documentId: string,
    versionId: string,
    filename: string | null,
): Promise<DocumentVersion> {
    return apiRequest<DocumentVersion>(
        "documents.directory", `/single-documents/${documentId}/versions/${versionId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename }),
        },
    );
}

/**
 * «Volver a la versión anterior»: makes `restoreVersionId` (the version that was current before an
 * assistant turn) current again, from the turn's version `versionId`. Nothing is copied. 409 with
 * code `document_edited_since` when the document was saved after the turn (nothing is discarded),
 * `previous_version_gone` when that version no longer exists; 403 when the person cannot edit.
 */
export async function restorePreviousDocumentVersion(
    documentId: string,
    versionId: string,
    restoreVersionId: string,
): Promise<{
    restored_version_id: string;
    restored_version_number: number | null;
    already: boolean;
    edits_withdrawn: number;
}> {
    return apiRequest(
        "documents.directory",
        `/single-documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/undo`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ restore_version_id: restoreVersionId }),
        },
    );
}

export async function deleteDocumentVersion(
    documentId: string,
    versionId: string,
): Promise<{
    deleted_version_id: string;
    current_version_id: string | null;
    changes_found?: number;
    changes_gone?: number;
}> {
    return withStepUp(() =>
        apiRequest<{ deleted_version_id: string; current_version_id: string | null; changes_found?: number; changes_gone?: number }>(
            "documents.directory",
            `/single-documents/${documentId}/versions/${versionId}`,
            { method: "DELETE" },
        ),
    );
}

export async function uploadProjectDocument(
    projectId: string,
    file: File,
    folderId?: string | null,
    options?: UploadRequestOptions<Document>,
): Promise<Document> {
    return firstUploadResult(
        await uploadProjectDocuments(projectId, [{ file, folderId }], options),
    );
}

export async function uploadProjectDocuments(
    projectId: string,
    files: UploadSessionInput[],
    options?: UploadRequestOptions<Document>,
): Promise<UploadOutcome<Document>[]> {
    return uploadFilesWithSession<Document>({
        purpose: "document_create",
        destination: { scope: "project", project_id: projectId },
        files,
        onProgress: options?.onProgress,
        signal: options?.signal,
    });
}

/**
 * Upload documents on their own — attached to a chat, outside any project.
 * `workspace` is the workspace they are uploaded in ("personal" or an
 * organization id): a document uploaded in an organization's workspace
 * belongs to that organization.
 */
export async function uploadStandaloneDocument(
    file: File,
    options?: UploadRequestOptions<Document>,
    workspace?: string,
): Promise<Document> {
    return firstUploadResult(
        await uploadStandaloneDocuments([{ file }], options, workspace),
    );
}

export async function uploadStandaloneDocuments(
    files: UploadSessionInput[],
    options?: UploadRequestOptions<Document>,
    workspace?: string,
): Promise<UploadOutcome<Document>[]> {
    const orgId = workspaceOrgId(workspace);
    return uploadFilesWithSession<Document>({
        purpose: "document_create",
        destination: {
            scope: "standalone",
            ...(orgId ? { org_id: orgId } : {}),
        },
        files,
        onProgress: options?.onProgress,
        signal: options?.signal,
    });
}

export async function getDocumentStatuses(documentIds: string[], signal?: AbortSignal): Promise<Document[]> {
    try {
        return await apiRequest<Document[]>("documents.directory", "/single-documents/status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ document_ids: documentIds }),
            signal,
        });
    } catch (error) {
        // Self-hosted frontends and backends may be upgraded independently.
        // Only an unsupported endpoint selects the legacy reads: auth/server
        // failures must retain their normal handling and retry behavior.
        if (!(error instanceof MikeApiError) || ![404, 405].includes(error.status)) throw error;
        signal?.throwIfAborted();
        const results = await settleWithConcurrency([...new Set(documentIds)], 2, async id => {
            signal?.throwIfAborted();
            return apiRequest<Document>("documents.directory", `/single-documents/${encodeURIComponent(id)}`, { signal });
        });
        signal?.throwIfAborted();
        return results.flatMap(result => {
            if (result.status === "fulfilled") return [result.value];
            // The batch endpoint also omits deleted or no-longer-readable
            // documents. Other failures must not look like an empty result.
            if (result.reason instanceof MikeApiError && result.reason.status === 404) return [];
            throw result.reason;
        });
    }
}

export async function getDocument(documentId: string): Promise<Document> {
    return apiRequest<Document>("documents.directory", `/single-documents/${documentId}`);
}

/**
 * Delete a document for good. A document of a matter is deleted only from the
 * matter's Papelera (`deleteTrashedDocument`): the server answers 409 for one
 * that is not there, so use `removeDocument` for a document that may be in a matter.
 */
export async function deleteDocument(documentId: string): Promise<void> {
    await withStepUp(() => apiRequest("documents.directory", `/single-documents/${documentId}`, { method: "DELETE" }));
}

/** One document in a matter's Papelera. */
export interface TrashedDocument {
    document_id: string;
    filename: string;
    file_type: string | null;
    size_bytes: number | null;
    trashed_at: string;
    trashed_via: "web" | "mcp" | null;
    trashed_by_you: boolean;
    /** Until when a connected application (or one click) undoes it: 30 days after it was moved. */
    restorable_until: string;
    within_undo_window: boolean;
    from_folder_id: string | null;
    from_folder_name: string | null;
    can_restore: boolean;
    can_delete: boolean;
}

/** What is in a matter's Papelera. Nothing in it is deleted by itself: the days only mark the undo window. */
export async function listProjectTrash(
    projectId: string,
): Promise<{ entries: TrashedDocument[]; undo_days: number }> {
    return apiRequest("documents.directory", `/projects/${projectId}/trash`);
}

/** Move a matter's document to its Papelera. Nothing is deleted. */
export async function trashProjectDocument(projectId: string, documentId: string): Promise<void> {
    await apiRequest("documents.directory", `/projects/${projectId}/documents/${documentId}/trash`, { method: "POST" });
}

/** Put a document back in the folder it came from. */
export async function restoreProjectDocument(
    projectId: string,
    documentId: string,
): Promise<{ filename: string; folder_id: string | null; folder_missing: boolean }> {
    return apiRequest("documents.directory", `/projects/${projectId}/documents/${documentId}/restore`, { method: "POST" });
}

/** Delete for good a document that is in the matter's Papelera. */
export async function deleteTrashedDocument(projectId: string, documentId: string): Promise<void> {
    await withStepUp(() =>
        apiRequest("documents.directory", `/projects/${projectId}/trash/${documentId}`, { method: "DELETE" }),
    );
}

/**
 * «Remove» a document: a matter's document goes to its Papelera (restorable),
 * anything else (the library) is deleted as before.
 */
export async function removeDocument(document: { id: string; project_id: string | null }): Promise<void> {
    if (document.project_id) return trashProjectDocument(document.project_id, document.id);
    return deleteDocument(document.id);
}

interface DocumentEditResolution {
    ok: boolean;
    already_resolved?: boolean;
    status?: ClosedEditStatus;
    version_id: string | null;
    download_url: string | null;
    /** The resulting version may not leave LiTT yet (docs/training.md). */
    training_held?: boolean;
    remaining_pending?: number;
    /** Other changes this decision closed as rejected: they were made on text it removed. */
    closed_edit_ids?: string[];
}

export async function resolveDocumentEdit(
    documentId: string,
    editId: string,
    verb: "accept" | "reject",
    /** Only for a decision taken in the document itself: the numbers the card it was found on had. */
    cardMarks?: EditCardMarks,
): Promise<DocumentEditResolution> {
    return apiRequest<DocumentEditResolution>(
        "documents.directory", `/single-documents/${encodeURIComponent(documentId)}/edits/${encodeURIComponent(editId)}/${verb}`,
        cardMarks
            ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ card_marks: cardMarks }) }
            : { method: "POST" },
    );
}

/**
 * The bytes behind a `/download/:token` link the server issued (a chat's
 * document card). Only backend-relative links are accepted, so the auth
 * cookies never reach another origin.
 */
export async function getTokenDownload(downloadUrl: string): Promise<{
    blob: Blob;
    filename: string | null;
}> {
    if (!downloadUrl.startsWith("/")) throw new Error("Unsafe download link");
    return apiBlobRequest("documents.directory", downloadUrl);
}

export async function getDocumentUrl(
    documentId: string,
    versionId?: string | null,
): Promise<{ url: string; filename: string; version_id: string | null }> {
    const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
    return apiRequest("documents.directory", `/single-documents/${documentId}/url${qs}`);
}

/**
 * Why `/file` is asked for when the person keeps the file: the server records a
 * download for these (`file`: the stored file is saved; `viewer`: a view saves
 * what it has on screen). A view that only shows the file sends neither.
 */
type FileDownload = "file" | "viewer";

function documentFilePath(
    documentId: string,
    versionId?: string | null,
    download?: FileDownload,
): string {
    const query = [
        versionId ? `version_id=${encodeURIComponent(versionId)}` : "",
        download ? `download=${download}` : "",
    ]
        .filter(Boolean)
        .join("&");
    return `/single-documents/${encodeURIComponent(documentId)}/file${query ? `?${query}` : ""}`;
}

/**
 * The name the server gives this version's file, read from the answer of
 * `/file` without taking its bytes: for a screen that already holds them.
 */
export async function getDocumentFileName(
    documentId: string,
    versionId?: string | null,
): Promise<string> {
    const path = documentFilePath(documentId, versionId, "viewer");
    // A caller has a name to fall back to: a server that does not answer must
    // not keep the person waiting for one.
    const response = await apiFetch(`${API_BASE}${path}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) }, "documents.directory");
    if (!response.ok) throw await toApiError(response, path, "GET", "documents.directory");
    await response.body?.cancel();
    const filename = dispositionFilename(response.headers.get("content-disposition") ?? "");
    if (!filename) throw new Error("The file came without a name");
    return filename;
}

export function getDocumentFileUrl(
    documentId: string,
    versionId?: string | null,
): string {
    return `${API_BASE}${documentFilePath(documentId, versionId)}`;
}

export async function getDocumentFile(
    documentId: string,
    versionId?: string | null,
    /** "file" when the bytes are saved to the person's device; a view omits it. */
    download?: "file",
): Promise<{ blob: Blob; filename: string | null }> {
    return apiBlobRequest("documents.directory", documentFilePath(documentId, versionId, download));
}

/**
 * What the firm's key read from a picture or heard in a voice note, or why it did not (docs/media.md). `text` is
 * the reading or the transcript with its label, or the line that says why there is none; null while it is not ready.
 */
export async function getDocumentMedia(
    documentId: string,
    versionId?: string | null,
): Promise<DocumentMedia> {
    const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
    return apiRequest<DocumentMedia>(
        "documents.directory",
        `/single-documents/${encodeURIComponent(documentId)}/media${qs}`,
    );
}

export async function downloadDocumentsZip(
    documentIds: string[],
    folderIds: string[] = [],
): Promise<Blob> {
    const response = await apiFetch(
        `${API_BASE}/single-documents/download-zip`,
        {
            method: "POST",
            cache: "no-store",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                document_ids: documentIds,
                folder_ids: folderIds,
            }),
        }, "documents.directory",
    );
    if (!response.ok) {
        throw await toApiError(response, "/single-documents/download-zip", "POST", "documents.directory");
    }
    return response.blob();
}

/**
 * What converting a document would lose, before anything is created. 404
 * without access, 409 `training_approval_required` for a trainee's draft,
 * 400 `convert_not_supported` for a pair that does not exist.
 */
export async function previewDocumentConversion(
    documentId: string,
    target: import("@mike/contracts").DocumentConversionType,
): Promise<import("@mike/contracts").DocumentConversionPreview> {
    return apiRequest(
        "documents.convert",
        `/single-documents/${encodeURIComponent(documentId)}/convert/preview?target=${encodeURIComponent(target)}`,
    );
}

/**
 * Convert a document into a NEW one in the same project and folder (version 1,
 * `source` 'converted'). The original does not change.
 */
export async function convertDocument(
    documentId: string,
    target: import("@mike/contracts").DocumentConversionType,
): Promise<import("@mike/contracts").DocumentConversionResult> {
    return apiRequest(
        "documents.convert",
        `/single-documents/${encodeURIComponent(documentId)}/convert`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ target }),
        },
    );
}

/**
 * Compare the document (the original) with another Word file of the project
 * (the negotiated one) into a NEW Word document with tracked changes (version
 * 1, `source` 'compared'). Neither source changes.
 */
export async function compareDocuments(
    documentId: string,
    againstDocumentId: string,
): Promise<import("@mike/contracts").DocumentCompareResult> {
    return apiRequest(
        "documents.compare",
        `/single-documents/${encodeURIComponent(documentId)}/compare`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ against_document_id: againstDocumentId }),
        },
    );
}

/**
 * «Copia limpia»: a NEW Word document made from the current version with every
 * tracked change accepted (version 1, `source` 'converted'). `comments` says
 * whether the Word comments stay. The original does not change.
 */
export async function cleanCopyDocument(
    documentId: string,
    comments: "keep" | "remove",
): Promise<import("@mike/contracts").DocumentConversionResult> {
    return apiRequest(
        "documents.clean_copy",
        `/single-documents/${encodeURIComponent(documentId)}/clean-copy`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ comments }),
        },
    );
}

/**
 * Scan reading (docs/document-ocr.md) for the current version of a PDF.
 * `status` is the machine state; `error_code` is an `ocr_*` code the
 * interface turns into a sentence. Never compare translated labels.
 */
export interface ScanReadingState {
    /** The version this state is about (the document's current one). */
    version_id: string;
    applicable: boolean;
    status: "none" | "processing" | "ready" | "failed";
    error_code: string | null;
    key_available: boolean;
    can_edit: boolean;
    needs_reading: boolean;
    page_count: number | null;
    textless_page_count: number | null;
    /** The service's estimate while a reading runs, whole percent; null when it gives none. */
    progress: number | null;
    /** The reading kept the words with their boxes (older readings did not). */
    has_words: boolean;
    /** Opening the document starts a reading by itself (none yet, or one without boxes, and a key and edit rights). */
    auto_start: boolean;
    estimated_cost_usd: number | null;
    credits: number | null;
}

export async function getScanReading(
    documentId: string,
    signal?: AbortSignal,
): Promise<ScanReadingState> {
    return apiRequest(
        "documents.ocr_state",
        `/single-documents/${encodeURIComponent(documentId)}/ocr`,
        { signal },
    );
}

/**
 * Start reading a document's scanned pages (202). 409 `ocr_key_missing` without a usable key.
 * `auto` is the document being opened: the server starts a reading only when none was ever
 * made (or the one made kept no word boxes) and otherwise answers with the state, never an error.
 */
export async function startScanReading(
    documentId: string,
    options?: { auto?: boolean },
): Promise<ScanReadingState> {
    return apiRequest(
        "documents.ocr_start",
        `/single-documents/${encodeURIComponent(documentId)}/ocr`,
        options?.auto
            ? {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ auto: true }),
              }
            : { method: "POST" },
    );
}

/**
 * The summary of a document version (docs/document-summary.md). `status` and `blocked` are machine states the
 * interface turns into sentences; every quote in `content` was found in the document's text by the server.
 */
export interface SummaryCitation {
    page: number | null;
    quote: string;
}
export type SummaryKeyField =
    | "instrument" | "date" | "notary" | "party" | "object" | "amount"
    // Read only by LandingAI Extract, in deeds.
    | "volume" | "state" | "act" | "company" | "capital" | "address" | "folio";
export interface SummaryKeyDatum {
    field: SummaryKeyField;
    label: string | null;
    status: "found" | "absent" | "unconfirmed";
    value: string | null;
    citation: SummaryCitation | null;
}
export interface SummaryContent {
    /** LandingAI Extract on a deed: its values are `key_data` (done), or they are the model's (failed). */
    extract?: { status: "done" | "failed" };
    about: { text: string; citations: SummaryCitation[] }[];
    key_data: SummaryKeyDatum[];
    points: { section: string | null; title: string; text: string; citations: SummaryCitation[] }[];
    truncated: { last_page: number | null } | null;
}
export interface SummaryRecord {
    content: SummaryContent;
    model: string | null;
    key_source: "user" | "org" | "env" | null;
    generated_at: string | null;
    version_id: string;
    version_number: number | null;
}
export type SummaryBlocked =
    | "model_required"
    | "key_required"
    | "no_permission"
    | "training_held"
    | "not_supported"
    | "scan_key_required"
    | "scan_not_started"
    | "scan_failed"
    | "scan_too_large"
    | "firm_limit";
export interface DocumentSummaryState {
    version_id: string;
    version_number: number | null;
    status: "none" | "waiting_scan" | "generating" | "ready" | "failed";
    blocked: SummaryBlocked | null;
    can_generate: boolean;
    error_kind: string | null;
    summary: SummaryRecord | null;
    previous: SummaryRecord | null;
    scan_progress: number | null;
    page_count: number | null;
}

const SUMMARY_STATUSES = ["none", "waiting_scan", "generating", "ready", "failed"];

function checkedSummaryState(state: DocumentSummaryState | null): DocumentSummaryState {
    const content = (record: SummaryRecord | null | undefined) =>
        record == null || (["about", "key_data", "points"] as const).every((part) => Array.isArray(record.content?.[part]));
    if (
        !state ||
        typeof state.version_id !== "string" ||
        !SUMMARY_STATUSES.includes(state.status) ||
        !content(state.summary) ||
        !content(state.previous) ||
        (state.status === "ready" && !state.summary)
    )
        throw new Error("Malformed document summary response");
    return state;
}

/** The state of a version's summary (the current version by default). Starts nothing. */
export async function getDocumentSummary(
    documentId: string,
    versionId?: string | null,
    signal?: AbortSignal,
): Promise<DocumentSummaryState> {
    const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
    return checkedSummaryState(
        await apiRequest<DocumentSummaryState | null>(
            "documents.summary_state",
            `/single-documents/${encodeURIComponent(documentId)}/summary${qs}`,
            { signal },
        ),
    );
}

/**
 * Start the summary (202). `auto` is the document being opened: the server starts it only when none was ever started
 * for these bytes and otherwise answers with the state. Without `auto` it is «Volver a generar»: it replaces the summary
 * and needs the right to edit the document (403).
 */
export async function startDocumentSummary(
    documentId: string,
    options: { auto?: boolean; versionId?: string | null } = {},
): Promise<DocumentSummaryState> {
    return checkedSummaryState(
        await apiRequest<DocumentSummaryState | null>(
            "documents.summary_start",
            `/single-documents/${encodeURIComponent(documentId)}/summary`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...(options.auto ? { auto: true } : {}),
                    ...(options.versionId ? { version_id: options.versionId } : {}),
                }),
            },
        ),
    );
}

/** The ready summary of a version as its own PDF, in the interface's language. */
export async function downloadDocumentSummaryPdf(
    documentId: string,
    versionId: string,
    locale: string,
): Promise<{ blob: Blob; filename: string | null }> {
    const qs = new URLSearchParams({ version_id: versionId, locale }).toString();
    return apiBlobRequest("documents.summary_state", `/single-documents/${encodeURIComponent(documentId)}/summary/pdf?${qs}`);
}

/** One word of a scanned page: [xmin, ymin, xmax, ymax, text], boxes as fractions of the page (0 to 1). */
export type ScanWord = [number, number, number, number, string];
export type ScanWordsPage = { page: number; words: ScanWord[] };

/** The words of a version's scan reading with their boxes, for the viewer's selectable text layer; `pages` is null while there are none. */
export async function getScanWords(
    documentId: string,
    versionId?: string | null,
    signal?: AbortSignal,
): Promise<{ version_id: string; pages: ScanWordsPage[] | null }> {
    const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
    return apiRequest(
        "documents.ocr_words",
        `/single-documents/${encodeURIComponent(documentId)}/ocr/words${qs}`,
        { signal },
    );
}

/**
 * Separar expediente (docs/document-split.md). The state is computed on the
 * server without calling LandingAI; only `proposeDocumentSplit` sends the text,
 * and only when the person confirms. Nothing is created until
 * `createSplitDocuments`.
 */
export async function getDocumentSplitState(
    documentId: string,
    signal?: AbortSignal,
): Promise<import("@mike/contracts").DocumentSplitState> {
    return apiRequest(
        "documents.split_state",
        `/single-documents/${encodeURIComponent(documentId)}/split`,
        { signal },
    );
}

export async function proposeDocumentSplit(
    documentId: string,
): Promise<import("@mike/contracts").DocumentSplitProposal> {
    return apiRequest(
        "documents.split",
        `/single-documents/${encodeURIComponent(documentId)}/split`,
        { method: "POST" },
    );
}

export async function createSplitDocuments(
    documentId: string,
    versionId: string,
    groups: import("@mike/contracts").DocumentSplitCreateGroup[],
): Promise<import("@mike/contracts").DocumentSplitCreateResult> {
    return apiRequest(
        "documents.split_create",
        `/single-documents/${encodeURIComponent(documentId)}/split/create`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ version_id: versionId, groups }),
        },
    );
}

/** The person's own list of document types for splitting (Settings > Features). */
export async function getUserSplitClasses(): Promise<import("@mike/contracts").SplitClassesSettings> {
    return apiRequest("settings.split_classes", "/user/split-classes");
}

/** Save the list, or `null` to restore the built-in one. */
export async function saveUserSplitClasses(
    classes: import("@mike/contracts").SplitClass[] | null,
): Promise<import("@mike/contracts").SplitClassesSettings> {
    return apiRequest("settings.split_classes", "/user/split-classes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classes }),
    });
}

/** The firm's list; any member reads it, owners and admins save it. */
export async function getOrgSplitClasses(orgId: string): Promise<import("@mike/contracts").SplitClassesSettings> {
    return apiRequest("settings.split_classes", `/orgs/${encodeURIComponent(orgId)}/split-classes`);
}

export async function saveOrgSplitClasses(
    orgId: string,
    classes: import("@mike/contracts").SplitClass[] | null,
): Promise<import("@mike/contracts").SplitClassesSettings> {
    return apiRequest("settings.split_classes", `/orgs/${encodeURIComponent(orgId)}/split-classes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classes }),
    });
}

/** The person's own file name convention (Settings > File names). */
export async function getUserDownloadNaming(): Promise<import("@mike/contracts").DownloadNamingSettings> {
    return apiRequest("settings.download_naming", "/user/download-naming");
}

/** Save the convention, or `null` to restore the included one. */
export async function saveUserDownloadNaming(
    naming: import("@mike/contracts").DownloadNaming | null,
): Promise<import("@mike/contracts").DownloadNamingSettings> {
    return apiRequest("settings.download_naming", "/user/download-naming", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ naming }),
    });
}

/** The firm's convention; any member reads it, owners and admins save it. */
export async function getOrgDownloadNaming(orgId: string): Promise<import("@mike/contracts").DownloadNamingSettings> {
    return apiRequest("settings.download_naming", `/orgs/${encodeURIComponent(orgId)}/download-naming`);
}

export async function saveOrgDownloadNaming(
    orgId: string,
    naming: import("@mike/contracts").DownloadNaming | null,
): Promise<import("@mike/contracts").DownloadNamingSettings> {
    return apiRequest("settings.download_naming", `/orgs/${encodeURIComponent(orgId)}/download-naming`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ naming }),
    });
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export async function createChat(payload?: {
    project_id?: string;
    /**
     * The organization whose workspace a standalone chat is started in.
     * Omitted in Personal; not consulted when the chat is in a project.
     */
    org_id?: string;
}): Promise<{ id: string }> {
    return apiRequest<{ id: string }>("chat.turn", "/chat/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload ?? {}),
    });
}

export async function listChats(options?: {
    limit?: number;
    offset?: number;
    beforeUpdatedAt?: string;
    beforeId?: string;
    workspace?: string;
}): Promise<Chat[]> {
    const params = new URLSearchParams();
    if (options?.limit) params.set("limit", String(options.limit));
    if (options?.offset) params.set("offset", String(options.offset));
    if (options?.beforeUpdatedAt)
        params.set("before_updated_at", options.beforeUpdatedAt);
    if (options?.beforeId) params.set("before_id", options.beforeId);
    if (options?.workspace) params.set("workspace", options.workspace);
    const query = params.toString();
    return apiRequest<Chat[]>("chat.turn", `/chat${query ? `?${query}` : ""}`);
}

export async function listProjectChats(projectId: string): Promise<Chat[]> {
    return apiRequest<Chat[]>("projects.manage", `/projects/${projectId}/chats`);
}

export async function getChat(chatId: string): Promise<ChatDetailOut> {
    const raw = await apiRequest<ServerChatDetailOut>("chat.turn", `/chat/${chatId}`);
    const messages: Message[] = raw.messages.map((m) => {
        if (m.role === "user") {
            return {
                id: m.id,
                role: "user",
                content: typeof m.content === "string" ? m.content : "",
                files: m.files ?? undefined,
                skill: m.skill ?? undefined,
                playbook: m.playbook ?? undefined,
                ...(m.origin === "mcp" ? { fromApp: { name: m.origin_label?.trim() || null } } : {}),
                ...(m.training_answer_lost === true ? { trainingAnswerLost: true } : {}),
            };
        }
        const events = Array.isArray(m.content)
            ? (m.content as AssistantEvent[])
            : undefined;
        return {
            id: m.id,
            role: "assistant",
            content:
                events
                    ?.filter((e) => e.type === "content")
                    .map((e) => (e as { type: "content"; text: string }).text)
                    .join("") ?? "",
            citations: m.citations ?? undefined,
            reviewRefs: m.review_refs?.length ? m.review_refs : undefined,
            events,
            ...(m.unreadable
                ? {
                      unreadable: true,
                      unreadableReason: m.unreadable_reason === "source_unknown" ? ("source_unknown" as const) : ("no_access" as const),
                  }
                : {}),
        };
    });
    noteServerCards(messages.flatMap((message) => editCardsOf(message.events)));
    return {
        // Fold the caller's served standing into the row so consumers gate
        // with roleFrom(chat) exactly as list surfaces do. Dropping these
        // fields is how the global chat page ended up handing a project
        // viewer a fully writable composer whose sends 403.
        chat: {
            ...raw.chat,
            is_owner: raw.is_owner,
            access_role: raw.access_role,
        },
        messages,
        active_turn: raw.active_turn ?? null,
    };
}

/**
 * Attach to a turn the server is generating (or has just finished) for this
 * chat. Frames with a sequence number >= `from` are replayed, then the live
 * ones follow until the turn ends. `from` is the id of the last frame the
 * caller saw plus one; 1 means everything.
 */
export async function streamChatTurn(payload: {
    chatId: string;
    turnId: string;
    from?: number;
    signal?: AbortSignal;
}): Promise<Response> {
    const { chatId, turnId, from = 1, signal } = payload;
    return apiFetch(
        `${API_BASE}/chat/${chatId}/turn/${turnId}/stream?from=${from}`,
        { headers: { Accept: "text/event-stream" }, signal }, "chat.turn",
    );
}

/**
 * The one way to cut a generation short. Closing the stream only detaches
 * this client; the server keeps generating for everyone else.
 */
export async function stopChatTurn(
    chatId: string,
    turnId: string,
): Promise<{ stopped: boolean; finished: boolean }> {
    return apiRequest<{ stopped: boolean; finished: boolean }>(
        "chat.turn", `/chat/${chatId}/turn/${turnId}/stop`,
        { method: "POST" },
    );
}

export async function renameChat(chatId: string, title: string): Promise<void> {
    await apiRequest("chat.turn", `/chat/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
    });
}

export async function updateChatModel(
    chatId: string,
    model: string,
): Promise<{ id: string; title: string | null; model: string }> {
    return apiRequest("chat.turn", `/chat/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
        keepalive: true,
    });
}

export async function updateChatReasoningLevel(
    chatId: string,
    reasoningLevel: NonNullable<Message["reasoning"]>,
): Promise<{
    id: string;
    title: string | null;
    model: string;
    reasoning_level: NonNullable<Message["reasoning"]>;
}> {
    return apiRequest("chat.turn", `/chat/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reasoningLevel }),
        keepalive: true,
    });
}

export async function getChatPeople(chatId: string): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>("chat.turn", `/chat/${chatId}/people`);
}

export async function getChatAccess(chatId: string): Promise<ContentAccess> {
    return apiRequest<ContentAccess>("chat.turn", `/chat/${chatId}/access`);
}

export async function grantChatAccess(
    chatId: string,
    email: string,
    role: AccessAssignmentRole,
): Promise<ContentAccessGrant> {
    return apiRequest<ContentAccessGrant>("chat.turn", `/chat/${chatId}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
    });
}

export async function revokeChatAccess(
    chatId: string,
    email: string,
): Promise<void> {
    await apiRequest("chat.turn", `/chat/${chatId}/access/${encodeURIComponent(email)}`, {
        method: "DELETE",
    });
}

export async function updateLastSelectedChatSettings(payload: {
    lastSelectedChatModel?: string;
    lastSelectedReasoningLevel?: NonNullable<Message["reasoning"]>;
}): Promise<UserProfile> {
    return apiRequest<UserProfile>("chat.turn", "/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
    });
}

export async function leaveChat(chatId: string): Promise<void> {
    await apiRequest("chat.turn", `/chat/${chatId}/leave`, { method: "POST" });
}

export async function deleteChat(chatId: string): Promise<void> {
    await apiRequest("chat.turn", `/chat/${chatId}`, { method: "DELETE" });
}

const panelDocumentRequests = new Map<string, Promise<PanelDocument>>();

/**
 * A source from a legal source, read again. `workspace` is the workspace the
 * citation came from: the text is read with that workspace's connection of
 * the person asking. Omitted, the server reads it as Personal.
 */
export async function getPanelDocument(
    documentId: string,
    workspace?: string,
): Promise<PanelDocument> {
    // The same document in two workspaces is two requests: each may use a
    // different connection, and one may be refused where the other is not.
    const key = JSON.stringify([workspace ?? null, documentId]);
    let request = panelDocumentRequests.get(key);
    if (!request) {
        request = apiRequest<unknown>(
            "documents.directory",
            workspacePath(`/documents/${encodeURIComponent(documentId)}`, workspace),
        )
            .then((value) => {
                if (!isPanelDocument(value)) {
                    throw new Error("Invalid source document response");
                }
                return value;
            })
            .finally(() => panelDocumentRequests.delete(key));
        panelDocumentRequests.set(key, request);
    }
    return request;
}

/**
 * The browser's IANA time zone (e.g. "Europe/London"), sent with chat requests
 * so the assistant knows the user's local date and time.
 */
function browserTimeZone(): string | undefined {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
        return undefined;
    }
}

export async function streamChat(payload: {
    messages: {
        role: string;
        content: string;
        files?: MessageFile[];
        skill?: { id: string; title: string };
    }[];
    chat_id?: string;
    project_id?: string;
    /**
     * The organization whose workspace the chat is in. It decides where a
     * NEW chat is filed; an existing chat keeps the organization it has.
     */
    org_id?: string;
    model?: string;
    /** LiTT: the credential a NEW chat is pinned to (ignored once pinned). */
    credential_ref?: string;
    reasoning?: Message["reasoning"];
    ask_inputs_response?: AskInputsResponsePayload;
    /** LiTT training: a pasante's own approach; the server requires it. */
    attempt?: string;
    /** LiTT training: the question goes first and the stance after (putTrainingTurnAttempt); the server holds the answer until then. */
    attempt_later?: boolean;
    /** LiTT training: how sure they are of it, 1 to 4; the server requires it with the approach. */
    confidence?: import("@mike/contracts").TrainingConfidenceLevel;
    /** LiTT training: ask for a round with the counterparty's lawyer; the server picks the turn. */
    training_mode?: import("@mike/contracts").TrainingTurnMode;
    /** LiTT training: a review task (`verification`) is sent without a position; absent is a judgment question. */
    message_kind?: import("@mike/client").TrainingMessageKind;
    signal?: AbortSignal;
}): Promise<Response> {
    const { signal, ...body } = payload;
    return apiFetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
        },
        body: JSON.stringify({ ...body, time_zone: browserTimeZone() }),
        signal,
    }, "chat.turn");
}

type StreamChatMessage = {
    role: string;
    content: string;
    files?: MessageFile[];
    skill?: { id: string; title: string };
};

export async function streamProjectChat(payload: {
    projectId: string;
    messages: StreamChatMessage[];
    chat_id?: string;
    model?: string;
    /** LiTT: the credential a NEW chat is pinned to (ignored once pinned). */
    credential_ref?: string;
    reasoning?: Message["reasoning"];
    displayed_doc?: { filename: string; document_id: string };
    attached_documents?: { filename: string; document_id: string }[];
    ask_inputs_response?: AskInputsResponsePayload;
    /** LiTT training: a pasante's own approach; the server requires it. */
    attempt?: string;
    /** LiTT training: the question goes first and the stance after (putTrainingTurnAttempt); the server holds the answer until then. */
    attempt_later?: boolean;
    /** LiTT training: how sure they are of it, 1 to 4; the server requires it with the approach. */
    confidence?: import("@mike/contracts").TrainingConfidenceLevel;
    /** LiTT training: ask for a round with the counterparty's lawyer; the server picks the turn. */
    training_mode?: import("@mike/contracts").TrainingTurnMode;
    /** LiTT training: a review task (`verification`) is sent without a position; absent is a judgment question. */
    message_kind?: import("@mike/client").TrainingMessageKind;
    signal?: AbortSignal;
}): Promise<Response> {
    const { projectId, signal, ...body } = payload;
    return apiFetch(`${API_BASE}/projects/${projectId}/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
        },
        body: JSON.stringify({ ...body, time_zone: browserTimeZone() }),
        signal,
    }, "project_chat.turn");
}

// ---------------------------------------------------------------------------
// Tabular Review
// ---------------------------------------------------------------------------

export async function listTabularReviews(
    projectId?: string,
    pagination?: {
        limit?: number;
        offset?: number;
        search?: string;
        sortKey?: string;
        sortDirection?: "asc" | "desc";
        scope?: "all" | "in-project" | "standalone";
        workspace?: string;
        includeStatus?: boolean;
        ownerUserId?: string;
        signal?: AbortSignal;
    },
): Promise<TabularReview[]> {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (pagination?.limit) params.set("limit", String(pagination.limit));
    if (pagination?.offset) params.set("offset", String(pagination.offset));
    if (pagination?.search) params.set("search", pagination.search);
    if (pagination?.sortKey) params.set("sort_key", pagination.sortKey);
    if (pagination?.sortDirection)
        params.set("sort_direction", pagination.sortDirection);
    if (pagination?.scope && pagination.scope !== "all")
        params.set("scope", pagination.scope);
    if (pagination?.workspace) params.set("workspace", pagination.workspace);
    if (pagination?.includeStatus) params.set("include", "status");
    if (pagination?.ownerUserId)
        params.set("owner_user_id", pagination.ownerUserId);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<TabularReview[]>("tabular.run", `/tabular-review${qs}`, {
        signal: pagination?.signal,
    });
}

export async function getTabularReviewHistoryStatuses(
    ids: string[],
    signal?: AbortSignal,
): Promise<TabularReviewHistoryStatus[]> {
    const params = new URLSearchParams({ ids: ids.join(",") });
    return apiRequest("tabular.run", `/tabular-review/history-status?${params}`, { signal });
}

export async function listTabularReviewIds(
    projectId?: string,
    options?: {
        search?: string;
        scope?: "all" | "in-project" | "standalone";
        workspace?: string;
        ownerUserId?: string;
        signal?: AbortSignal;
    },
): Promise<{ id: string; user_id: string }[]> {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (options?.search) params.set("search", options.search);
    if (options?.scope && options.scope !== "all")
        params.set("scope", options.scope);
    if (options?.workspace) params.set("workspace", options.workspace);
    if (options?.ownerUserId) params.set("owner_user_id", options.ownerUserId);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<{ id: string; user_id: string }[]>(
        "tabular.run", `/tabular-review/ids${qs}`,
        { signal: options?.signal },
    );
}

/** Everyone who created a review in a project, for its Creator filter. */
export async function listProjectReviewCreators(
    projectId: string,
    signal?: AbortSignal,
): Promise<AuditActor[]> {
    const params = new URLSearchParams({ project_id: projectId });
    return apiRequest("projects.manage", `/tabular-review/creators?${params}`, { signal });
}

export async function createTabularReview(payload: {
    title?: string;
    document_ids: string[];
    columns_config: { index: number; name: string; prompt: string }[];
    skill_id?: string;
    project_id?: string;
    /**
     * The organization whose workspace a standalone review is started in.
     * Omitted in Personal; not consulted when the review is in a project.
     */
    org_id?: string;
    document_grouping?: "document" | "folder";
    model: string;
}): Promise<TabularReview> {
    const review = await apiRequest<TabularReview>("tabular.run", "/tabular-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    notifyTabularReviewsChanged();
    return review;
}

export async function getTabularReview(
    reviewId: string,
    previous?: TabularReviewDetailOut,
): Promise<TabularReviewDetailOut> {
    const base = previous?.review.id === reviewId && previous.cell_revision ? previous : undefined;
    const query = base ? `?cell_revision=${encodeURIComponent(base.cell_revision!)}` : "";
    const { removed_cell_ids, ...detail } = await apiRequest<TabularReviewDetailOut & { removed_cell_ids?: string[] }>(
        "tabular.run", `/tabular-review/${reviewId}${query}`);
    if (!base || !removed_cell_ids) return detail;
    const cells = new Map(base.cells.map(cell => [cell.id, cell]));
    for (const id of removed_cell_ids) cells.delete(id);
    for (const cell of detail.cells) cells.set(cell.id, cell);
    return { ...detail, cells: [...cells.values()] };
}

export async function updateTabularReview(
    reviewId: string,
    payload: {
        title?: string;
        columns_config?: { index: number; name: string; prompt: string }[];
        document_ids?: string[];
        project_id?: string | null;
        document_grouping?: "document" | "folder";
        model?: string;
    },
): Promise<TabularReview> {
    const review = await apiRequest<TabularReview>("tabular.run", `/tabular-review/${reviewId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    notifyTabularReviewsChanged();
    return review;
}

export async function getTabularReviewPeople(
    reviewId: string,
): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>("tabular.run", `/tabular-review/${reviewId}/people`);
}

export async function getTabularReviewAccess(
    reviewId: string,
): Promise<ContentAccess> {
    return apiRequest<ContentAccess>("tabular.run", `/tabular-review/${reviewId}/access`);
}

export async function grantTabularReviewAccess(
    reviewId: string,
    email: string,
    role: AccessAssignmentRole,
): Promise<ContentAccessGrant> {
    return apiRequest<ContentAccessGrant>(
        "tabular.run", `/tabular-review/${reviewId}/access`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, role }),
        },
    );
}

export async function revokeTabularReviewAccess(
    reviewId: string,
    email: string,
): Promise<void> {
    await apiRequest(
        "tabular.run", `/tabular-review/${reviewId}/access/${encodeURIComponent(email)}`,
        { method: "DELETE" },
    );
}

export async function generateTabularColumnPrompt(
    title: string,
    options?: { format?: string; documentName?: string; tags?: string[]; workspace?: string },
): Promise<{ prompt: string; source: "preset" | "llm" | "fallback" }> {
    return apiRequest<{
        prompt: string;
        source: "preset" | "llm" | "fallback";
    }>("tabular.run", "/tabular-review/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            title,
            format: options?.format,
            documentName: options?.documentName,
            tags: options?.tags,
            workspace: options?.workspace,
        }),
    });
}

export async function uploadReviewDocument(
    reviewId: string,
    file: File,
    options?: {
        projectId?: string;
        /**
         * The review's workspace, for a review outside any project: the file
         * is filed there, because a review takes documents from its own
         * workspace only.
         */
        workspace?: string;
        documentIds?: string[];
        columnsConfig?: { index: number; name: string; prompt: string }[];
    },
): Promise<Document> {
    const uploaded = options?.projectId
        ? await uploadProjectDocument(options.projectId, file)
        : await uploadStandaloneDocument(file, undefined, options?.workspace);

    await updateTabularReview(reviewId, {
        columns_config: options?.columnsConfig,
        document_ids: [...(options?.documentIds ?? []), uploaded.id],
    });

    return uploaded;
}

export async function deleteTabularReview(reviewId: string): Promise<void> {
    await apiRequest("tabular.run", `/tabular-review/${reviewId}`, { method: "DELETE" });
    notifyTabularReviewsChanged();
}

export async function streamTabularGeneration(
    reviewId: string,
    expectedUpdatedAt: string,
    signal?: AbortSignal,
): Promise<Response> {
    return apiFetch(`${API_BASE}/tabular-review/${reviewId}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expected_updated_at: expectedUpdatedAt }),
        signal,
    }, "tabular.run");
}

/**
 * Reconnect to a generation that is already running (GET, not POST): a pure
 * observer that takes no generation lease and enqueues nothing, so resuming a
 * run can never 409 or restart it. Used when a stream drops mid-run and when
 * the view mounts on a review that is already `is_running`.
 *
 * `from` is the sequence number to replay from — the last `id:` seen plus one
 * — so a reconnect picks up where it left off instead of replaying the whole
 * run. A server with no in-process run ignores it and tails the database.
 */
export async function streamTabularGenerationResume(
    reviewId: string,
    signal?: AbortSignal,
    from?: number,
): Promise<Response> {
    const query = from ? `?from=${from}` : "";
    return apiFetch(
        `${API_BASE}/tabular-review/${reviewId}/generate/stream${query}`,
        { signal: signal ?? undefined }, "tabular.run",
    );
}

/**
 * Stop a generation the server is running. Closing the SSE socket no longer
 * cancels anything, so this is the Stop control's only lever. A deployment
 * whose extraction runs on the queue — or a run owned by another replica —
 * has nothing in-process to stop and answers 404 `generation_not_found`.
 */
export async function stopTabularGeneration(
    reviewId: string,
): Promise<{ stopped: boolean; finished: boolean }> {
    return apiRequest("tabular.run", `/tabular-review/${reviewId}/generate/stop`, {
        method: "POST",
    });
}

export async function streamTabularChat(
    reviewId: string,
    messages: { role: string; content: string }[],
    chat_id?: string | null,
    signal?: AbortSignal,
    context?: { reviewTitle?: string | null; projectName?: string | null },
    model?: Message["model"],
    reasoning?: Message["reasoning"],
    /** LiTT training: a pasante's own approach; the server requires it. */
    attempt?: string,
    /** LiTT training: how sure they are of it, 1 to 4; the server requires it with the approach. */
    confidence?: import("@mike/contracts").TrainingConfidenceLevel,
    /** LiTT training: a hint or a counterparty round; the server picks the rung. */
    trainingMode?: import("@mike/contracts").TrainingTurnMode,
    /** LiTT training: a review task (`verification`) is sent without a position. */
    messageKind?: import("@mike/client").TrainingMessageKind,
): Promise<Response> {
    return apiFetch(`${API_BASE}/tabular-review/${reviewId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            messages,
            chat_id: chat_id ?? undefined,
            review_title: context?.reviewTitle ?? undefined,
            project_name: context?.projectName ?? undefined,
            model,
            reasoning,
            attempt,
            confidence,
            training_mode: trainingMode,
            message_kind: messageKind,
            time_zone: browserTimeZone(),
        }),
        signal: signal ?? undefined,
    }, "tabular.chat");
}

/**
 * Attach to a review-chat turn the server is generating (or has just
 * finished). Frames with a sequence number >= `from` are replayed, then the
 * live ones follow until the turn ends; `from` is the last frame the caller
 * saw plus one, and 1 means everything.
 */
export async function streamTabularChatTurn(payload: {
    reviewId: string;
    chatId: string;
    turnId: string;
    from?: number;
    signal?: AbortSignal;
}): Promise<Response> {
    const { reviewId, chatId, turnId, from = 1, signal } = payload;
    return apiFetch(
        `${API_BASE}/tabular-review/${reviewId}/chats/${chatId}/turn/${turnId}/stream?from=${from}`,
        { headers: { Accept: "text/event-stream" }, signal }, "tabular.chat",
    );
}

/**
 * The one way to cut a review-chat answer short. Closing the stream only
 * detaches this client; the server keeps generating for everyone else.
 */
export async function stopTabularChatTurn(
    reviewId: string,
    chatId: string,
    turnId: string,
): Promise<{ stopped: boolean; finished: boolean }> {
    return apiRequest<{ stopped: boolean; finished: boolean }>(
        "tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}/turn/${turnId}/stop`,
        { method: "POST" },
    );
}

export interface TRCitationAnnotation {
    type: "tabular_citation";
    ref: number;
    col_index: number;
    row_index: number;
    col_name: string;
    doc_name: string;
    quote: string;
}

export interface RawTRMessage {
    id: string;
    chat_id: string;
    role: "user" | "assistant";
    content: string | AssistantEvent[] | null;
    annotations?: TRCitationAnnotation[] | null;
    /** Low-band citation numbers of the automatic support check. */
    review_refs?: number[] | null;
    created_at: string;
    /** 'mcp' for a message a connected app wrote, with the app's name as it was then. */
    origin?: string | null;
    origin_label?: string | null;
}

interface TRDisplayMessage {
    id?: string;
    role: "user" | "assistant";
    content: string;
    fromApp?: { name: string | null };
    events?: AssistantEvent[];
    annotations?: TRCitationAnnotation[];
    reviewRefs?: number[];
}

export interface TRChat {
    id: string;
    title: string | null;
    model: string | null;
    reasoning_level: NonNullable<Message["reasoning"]> | null;
    created_at: string;
    updated_at: string;
    /**
     * Set while the server is still generating an answer into this thread. A
     * panel that has just loaded (a refresh, a second tab, a thread opened
     * from the list while its answer runs elsewhere) attaches to it instead
     * of showing a transcript whose last answer is simply missing.
     */
    active_turn?: ActiveAssistantTurn | null;
}

const TABULAR_CHAT_SELECTION_PREFIX = "tabular-review-chat:";

export function tabularChatSelectionKey(
    reviewId: string,
    chatId: string,
): string {
    return `${TABULAR_CHAT_SELECTION_PREFIX}${reviewId}:${chatId}`;
}

export function parseTabularChatSelectionKey(
    selectionKey: string,
): { reviewId: string; chatId: string } | null {
    if (!selectionKey.startsWith(TABULAR_CHAT_SELECTION_PREFIX)) return null;
    const value = selectionKey.slice(TABULAR_CHAT_SELECTION_PREFIX.length);
    const separatorIndex = value.indexOf(":");
    if (separatorIndex <= 0 || separatorIndex === value.length - 1) return null;
    return {
        reviewId: value.slice(0, separatorIndex),
        chatId: value.slice(separatorIndex + 1),
    };
}

export function mapTRMessages(raw: RawTRMessage[]): TRDisplayMessage[] {
    return raw.map((m) => {
        if (m.role === "user") {
            return {
                id: m.id,
                role: "user" as const,
                content: typeof m.content === "string" ? m.content : "",
                ...(m.origin === "mcp" ? { fromApp: { name: m.origin_label?.trim() || null } } : {}),
            };
        }
        const events = Array.isArray(m.content)
            ? (m.content as AssistantEvent[])
            : undefined;
        const content =
            events
                ?.filter((e) => e.type === "content")
                .map((e) => (e as { type: "content"; text: string }).text)
                .join("") ?? "";
        return {
            id: m.id,
            role: "assistant" as const,
            content,
            events,
            annotations: m.annotations ?? undefined,
            reviewRefs: m.review_refs?.length ? m.review_refs : undefined,
        };
    });
}

export async function getTabularChats(reviewId: string): Promise<TRChat[]> {
    return apiRequest<TRChat[]>("tabular.chat", `/tabular-review/${reviewId}/chats`);
}

export async function getTabularChatMessages(
    reviewId: string,
    chatId: string,
): Promise<RawTRMessage[]> {
    return apiRequest<RawTRMessage[]>(
        "tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}/messages`,
    );
}

export async function deleteTabularChat(
    reviewId: string,
    chatId: string,
): Promise<void> {
    await apiRequest("tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}`, {
        method: "DELETE",
    });
}

export async function renameTabularChat(
    reviewId: string,
    chatId: string,
    title: string,
): Promise<void> {
    await apiRequest("tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
    });
}

export async function updateTabularChatModel(
    reviewId: string,
    chatId: string,
    model: string,
): Promise<TRChat> {
    return apiRequest("tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
        keepalive: true,
    });
}

export async function updateTabularChatReasoningLevel(
    reviewId: string,
    chatId: string,
    reasoningLevel: NonNullable<Message["reasoning"]>,
): Promise<TRChat> {
    return apiRequest("tabular.chat", `/tabular-review/${reviewId}/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reasoningLevel }),
        keepalive: true,
    });
}

export async function regenerateTabularCell(
    reviewId: string,
    rowId: string,
    columnIndex: number,
): Promise<
    | {
          summary: string;
          flag: "green" | "grey" | "yellow" | "red";
          reasoning: string;
      }
    // HTTP 202 — regeneration continues in the background
    | { status: "generating" }
> {
    const result = await apiRequest<Awaited<ReturnType<typeof regenerateTabularCell>>>("tabular.run", `/tabular-review/${reviewId}/regenerate-cell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            row_id: rowId,
            column_index: columnIndex,
        }),
    });
    notifyTabularReviewsChanged();
    return result;
}

export async function clearTabularCells(
    reviewId: string,
    rowIds: string[],
): Promise<void> {
    await apiRequest("tabular.run", `/tabular-review/${reviewId}/clear-cells`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ row_ids: rowIds }),
    });
    notifyTabularReviewsChanged();
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

type SkillType = Skill["metadata"]["type"];

export async function listSkills(type?: SkillType, workspace?: string): Promise<Skill[]> {
    const params = new URLSearchParams();
    if (type) params.set("type", type);
    if (workspace) params.set("workspace", workspace);
    const query = params.toString();
    return apiRequest<Skill[]>("skills.run", `/skills${query ? `?${query}` : ""}`);
}

// The table uses reduced, paginated records. Pickers use listSkills(), whose
// workspace-only filter keeps instructions and tabular columns in the response.
export async function listSkillsPage(pagination?: {
    limit?: number;
    offset?: number;
    search?: string;
    sortKey?: string;
    sortDirection?: "asc" | "desc";
    scope?:
        | "all"
        | "owned"
        | "shared"
        | "private"
        | "collaborative"
        | "public"
        | "nonpublic";
    type?: SkillType;
    practice?: string;
    language?: string;
    jurisdiction?: string;
    workspace?: string;
    signal?: AbortSignal;
}): Promise<Skill[]> {
    const params = new URLSearchParams();
    if (pagination?.type) params.set("type", pagination.type);
    if (pagination?.limit) params.set("limit", String(pagination.limit));
    if (pagination?.offset) params.set("offset", String(pagination.offset));
    if (pagination?.search) params.set("search", pagination.search);
    if (pagination?.sortKey) params.set("sort_key", pagination.sortKey);
    if (pagination?.sortDirection)
        params.set("sort_direction", pagination.sortDirection);
    if (pagination?.scope && pagination.scope !== "all")
        params.set("scope", pagination.scope);
    if (pagination?.practice) params.set("practice", pagination.practice);
    if (pagination?.language) params.set("language", pagination.language);
    if (pagination?.jurisdiction)
        params.set("jurisdiction", pagination.jurisdiction);
    if (pagination?.workspace) params.set("workspace", pagination.workspace);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<Skill[]>("skills.run", `/skills${qs}`, {
        signal: pagination?.signal,
    });
}

export async function listSkillIds(options?: {
    search?: string;
    scope?:
        | "all"
        | "owned"
        | "shared"
        | "private"
        | "collaborative"
        | "public"
        | "nonpublic";
    type?: SkillType;
    practice?: string;
    language?: string;
    jurisdiction?: string;
    workspace?: string;
    signal?: AbortSignal;
}): Promise<{ id: string; user_id: string }[]> {
    const params = new URLSearchParams();
    if (options?.type) params.set("type", options.type);
    if (options?.search) params.set("search", options.search);
    if (options?.scope && options.scope !== "all")
        params.set("scope", options.scope);
    if (options?.practice) params.set("practice", options.practice);
    if (options?.language) params.set("language", options.language);
    if (options?.jurisdiction) params.set("jurisdiction", options.jurisdiction);
    if (options?.workspace) params.set("workspace", options.workspace);

    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<{ id: string; user_id: string }[]>(
        "skills.run", `/skills/ids${qs}`,
        {
            signal: options?.signal,
        },
    );
}

// Always-unpaginated: the static, code-generated system-skill list (37
// entries, zero user-data growth). Fetched once by usePaginatedSkills and
// kept fully in memory rather than folded into the paginated RPC above.
export async function listSystemSkills(
    type?: SkillType,
): Promise<Skill[]> {
    const qs = type ? `?type=${type}` : "";
    return apiRequest<Skill[]>("skills.run", `/skills/system${qs}`);
}

export interface SkillFilterOptions {
    practices: string[];
    languages: string[];
    jurisdictions: string[];
}

export async function getSkillFilterOptions(options?: {
    type?: SkillType;
    scope?: "all" | "owned" | "shared";
    workspace?: string;
    signal?: AbortSignal;
}): Promise<SkillFilterOptions> {
    const params = new URLSearchParams();
    if (options?.type) params.set("type", options.type);
    if (options?.scope && options.scope !== "all")
        params.set("scope", options.scope);
    if (options?.workspace) params.set("workspace", options.workspace);
    const query = params.toString();
    return apiRequest<SkillFilterOptions>(
        "skills.run", `/skills/filter-options${query ? `?${query}` : ""}`,
        {
            signal: options?.signal,
        },
    );
}

export async function getSkill(skillId: string): Promise<Skill> {
    return apiRequest<Skill>("skills.run", `/skills/${skillId}`);
}

export async function createSkill(payload: {
    metadata: {
        title: string;
        type: "assistant" | "tabular";
        language?: string | null;
        practice?: string | null;
        jurisdictions?: string[] | null;
    };
    skill_md?: string;
    columns_config?: { index: number; name: string; prompt: string }[];
    org_id?: string;
    visibility?: ContentVisibility;
}): Promise<Skill> {
    return apiRequest<Skill>("skills.run", "/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function updateSkill(
    skillId: string,
    payload: {
        metadata?: {
            title?: string;
            language?: string | null;
            practice?: string | null;
            jurisdictions?: string[] | null;
        };
        skill_md?: string;
        columns_config?: { index: number; name: string; prompt: string }[];
        visibility?: ContentVisibility;
    },
): Promise<Skill> {
    return apiRequest<Skill>("skills.run", `/skills/${skillId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function deleteSkill(skillId: string): Promise<void> {
    await withStepUp(() => apiRequest("skills.run", `/skills/${skillId}`, { method: "DELETE" }));
}

export async function openSourceSkill(
    skillId: string,
    payload: {
        contributor_mode: OpenSourceSkillContributorMode;
        contributor?: SkillContributor | null;
    },
): Promise<OpenSourceSkillResponse> {
    return apiRequest<OpenSourceSkillResponse>(
        "skills.run", `/skills/${skillId}/open-source`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        },
    );
}

export async function shareSkill(
    skillId: string,
    payload: { emails: string[]; role: AccessAssignmentRole },
): Promise<void> {
    await apiRequest<void>("skills.run", `/skills/${skillId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function listSkillShares(skillId: string): Promise<
    {
        id: string;
        user_id?: string;
        shared_with_email: string;
        display_name?: string | null;
        role: AccessAssignmentRole;
        created_at?: string;
    }[]
> {
    return apiRequest("skills.run", `/skills/${skillId}/shares`);
}

export async function getSkillPeople(
    skillId: string,
): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>("skills.run", `/skills/${skillId}/people`);
}

export async function deleteSkillShare(
    skillId: string,
    shareId: string,
): Promise<void> {
    await apiRequest("skills.run", `/skills/${skillId}/shares/${shareId}`, {
        method: "DELETE",
    });
}

export async function listQuickActions(
    surface: QuickAction["surface"] = "app",
    workspace?: string,
): Promise<QuickAction[]> {
    const params = new URLSearchParams({ surface });
    if (workspace) params.set("workspace", workspace);
    return apiRequest<QuickAction[]>("quick_actions.run", `/quick-actions?${params}`);
}

export async function createQuickAction(payload: {
    skill_id: string;
    name: string;
    prompt: string;
    document_upload: boolean;
    surface: QuickAction["surface"];
    enabled?: boolean;
    sort_order?: number;
}): Promise<QuickAction> {
    return apiRequest<QuickAction>("quick_actions.run", "/quick-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function updateQuickAction(
    quickActionId: string,
    payload: Partial<
        Pick<
            QuickAction,
            | "skill_id"
            | "name"
            | "prompt"
            | "document_upload"
            | "surface"
            | "enabled"
            | "sort_order"
        >
    >,
): Promise<QuickAction> {
    return apiRequest<QuickAction>("quick_actions.run", `/quick-actions/${quickActionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function listSkillAddons(): Promise<SkillAddon[]> {
    return apiRequest<SkillAddon[]>("skills.import_addon", "/skill-addons");
}

export async function getSkillAddon(
    addonId: string,
): Promise<SkillAddon> {
    return apiRequest<SkillAddon>("skills.import_addon", `/skill-addons/${addonId}`);
}

export async function importSkillAddon(
    addonId: string,
    orgId?: string,
): Promise<Skill> {
    return apiRequest<Skill>("skills.import_addon", `/skill-addons/${addonId}/import`, {
        method: "POST",
        ...(orgId
            ? {
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ org_id: orgId }),
              }
            : {}),
    });
}

export async function listSkillAssets(
    skillId: string,
): Promise<Document[]> {
    return apiRequest<Document[]>("skills.run", `/skills/${skillId}/assets`);
}

export async function copyDocumentsToSkillAssets(
    skillId: string,
    documentIds: string[],
): Promise<Document[]> {
    return apiRequest<Document[]>(
        "skills.run", `/skills/${skillId}/assets/from-documents`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ document_ids: documentIds }),
        },
    );
}

export async function uploadSkillAssets(
    skillId: string,
    files: UploadSessionInput[],
    options?: UploadRequestOptions<Document>,
): Promise<UploadOutcome<Document>[]> {
    return uploadFilesWithSession<Document>({
        purpose: "document_create",
        destination: { scope: "skill", skill_id: skillId },
        files,
        onProgress: options?.onProgress,
        signal: options?.signal,
    });
}

export function skillAddonAssetDisplayUrl(
    addonId: string,
    assetId: string,
): string {
    return `${API_BASE}/skill-addons/${encodeURIComponent(addonId)}/assets/${encodeURIComponent(assetId)}/display`;
}

export async function deleteSkillAsset(
    skillId: string,
    assetId: string,
): Promise<void> {
    await withStepUp(() =>
        apiRequest("skills.run", `/skills/${skillId}/assets/${assetId}`, { method: "DELETE" }),
    );
}

export async function getGoogleWorkspaceStatus(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    workspace?: string,
) {
    return apiRequest<import("@mike/contracts").GoogleWorkspaceStatus>(
        "google.workspace", connectorPath(`/user/integrations/${provider}`, workspace),
    );
}
export async function startGoogleWorkspaceOAuth(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    workspace?: string,
) {
    return apiRequest<{ authorizationUrl: string }>(
        "google.workspace", connectorPath(`/user/integrations/${provider}/oauth/start`, workspace),
        { method: "POST" },
    );
}
export async function cancelGoogleWorkspaceOAuth(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    state: string,
    workspace?: string,
) {
    return apiRequest<void>(
        "google.workspace", connectorPath(`/user/integrations/${provider}/oauth/cancel`, workspace),
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state }),
        },
    );
}
export async function disconnectGoogleWorkspace(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    workspace?: string,
) {
    return apiRequest<void>(
        "google.workspace", connectorPath(`/user/integrations/${provider}`, workspace),
        { method: "DELETE" },
    );
}
export async function updateGoogleWorkspaceSettings(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    settings: { enabled?: boolean; requireWriteApproval?: boolean; readOnly?: boolean },
    workspace?: string,
) {
    return apiRequest<import("@mike/contracts").GoogleWorkspaceStatus>(
        "google.workspace", connectorPath(`/user/integrations/${provider}`, workspace),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(settings),
        },
    );
}
export async function setGoogleWorkspaceToolEnabled(
    provider: import("@mike/contracts").GoogleWorkspaceProvider,
    toolName: string,
    enabled: boolean,
    workspace?: string,
) {
    return apiRequest<import("@mike/contracts").GoogleWorkspaceStatus>(
        "google.workspace", connectorPath(
            `/user/integrations/${provider}/tools/${encodeURIComponent(toolName)}`,
            workspace,
        ),
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
        },
    );
}

// ---------------------------------------------------------------------------
// Playbooks
// ---------------------------------------------------------------------------

export type PlaybookClauseUsage =
    | "illustrative"
    | "preferred"
    | "verbatim"
    | "accepted"
    | "unacceptable";
export interface PlaybookClause {
    text: string;
    usage: PlaybookClauseUsage;
    sourceRefs: string[];
}
export interface PlaybookPosition {
    name: string;
    criteria: string;
    sampleClauses: PlaybookClause[];
}
export interface PlaybookRule {
    id: string;
    name: string;
    concept: string;
    scope: "clause" | "agreement";
    required: boolean;
    guidance: string;
    standard: PlaybookPosition | null;
    fallbacks: PlaybookPosition[];
    unacceptable: PlaybookPosition[];
    conditions: string[];
    actions: Array<{ scenario: string; instruction: string }>;
    sourceRefs: string[];
    /** LiTT: where a drafted rule comes from; set by the server, never edited. */
    origin?: PlaybookRuleOrigin;
    /** LiTT: legal references a drafted rule mentions, each verified or not. */
    legalRefs?: PlaybookLegalRef[];
}
/** LiTT: an answer (questionIds), an attached clause (sourceId) or general practice. */
export interface PlaybookRuleOrigin {
    kind: "answer" | "clause" | "ai_general" | "correction";
    questionIds?: string[];
    /** A reference document of the playbook. */
    sourceId?: string;
    quote?: string;
    note?: string;
    /** A correction's origin: the name of the person who made it. */
    attributedTo?: string;
    /** "Suggestion without backing, review". */
    unbacked: boolean;
}
export interface PlaybookLegalRef {
    text: string;
    verified: boolean;
    sourceId?: string;
    quote?: string;
}
export interface PlaybookTopic {
    id: string;
    name: string;
    rules: PlaybookRule[];
}
export interface PlaybookContent {
    name: string;
    description: string;
    representedParty: string;
    documentTypes: string[];
    jurisdictions: string[];
    /** Rules outside a topic; absent on older saved playbooks. */
    rules?: PlaybookRule[];
    topics: PlaybookTopic[];
}
export interface Playbook {
    id: string;
    userId: string;
    name: string;
    description: string;
    orgId: string | null;
    visibility: "private" | "organization";
    /** The caller's role: viewer (view and run), editor, or owner. */
    role: "owner" | "editor" | "viewer";
    isCreator: boolean;
    /** Edit rules, details and sources: editor or owner. */
    canEdit: boolean;
    /** Share, change visibility and delete: owner. */
    canManageAccess: boolean;
    /** Who it is shared with; filled for its owners only. */
    sharedWith: string[];
    /** The creator's profile name and photo; null when they have not set one. */
    creatorName: string | null;
    creatorPhoto: string | null;
    content: PlaybookContent;
    sourceFilename: string | null;
    importModel: string | null;
    /** LiTT: a draft cannot be used in a review until an editor marks it ready. */
    status: "draft" | "ready";
    /** LiTT: offered first when starting a new playbook in its workspace. */
    isModel: boolean;
    /** LiTT: the playbook a copy started from, while it exists. */
    derivedFromPlaybookId: string | null;
    /**
     * LiTT: the answers it was drafted from, by question id. Only on
     * getPlaybook, and only for an editor or owner; null when not drafted.
     */
    intake?: { answers: Record<string, string> } | null;
    /**
     * LiTT: the quotes of a draft the automatic citation check flagged
     * («Revisar esta cita»), by rule id. Only on getPlaybook, only for a
     * draft that has not changed since it was written.
     */
    reviewSources?: { ruleId: string; legalIndex: number | null }[];
    createdAt: string;
    updatedAt: string;
}
export type PlaybookFindingStatus =
    | "not_applicable"
    | "acceptable"
    | "needs_review"
    | "unacceptable"
    | "missing_required"
    | "outside_scope";
export interface PlaybookFinding {
    id: string;
    topicId: string | null;
    ruleId: string | null;
    ruleName: string;
    status: PlaybookFindingStatus;
    quote: string;
    location: string;
    analysis: string;
    suggestedText: string;
    /** For a missing clause: the end of the clause it was inserted after. */
    insertAfter?: string;
    /** The tracked change made in the reviewed Word document, if any. */
    edit?: EditAnnotation | null;
}
export type PlaybookReviewScope = "full" | "issues";

export interface PlaybookRun {
    id: string;
    playbookId: string;
    model: string;
    documentName: string | null;
    /** The stored document reviewed, when it was one. */
    documentId?: string | null;
    /** The version holding the review's tracked changes, if it made any. */
    editedVersionId?: string | null;
    reviewMode: "strict" | "permissive";
    /** "issues" reported only what needs attention. Absent on older runs. */
    reviewScope?: PlaybookReviewScope;
    status: string;
    summary: string | null;
    findings: PlaybookFinding[];
    error: string | null;
    startedAt: string;
    completedAt: string | null;
    /** The reader can no longer open the document the run was over: no document name, summary or findings come with it. */
    detailsWithheld?: boolean;
    /** Why: access was lost, or the run's document is not recorded or was deleted. */
    detailsWithheldReason?: "no_access" | "source_unknown";
}
export interface PlaybookConfiguration {
    availableModelIds: string[];
    defaultModel: string | null;
    /** False for a person in training in a firm: the firm's playbooks are written by someone with authority. */
    canWriteFirm?: boolean;
}

export async function getPlaybookConfiguration(
    workspace?: string | null,
): Promise<PlaybookConfiguration> {
    return apiRequest(
        "playbooks.save", `/playbooks/configuration${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""}`,
    );
}

export async function listPlaybooks(
    workspace?: string | null,
): Promise<Playbook[]> {
    return apiRequest(
        "playbooks.save", `/playbooks${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""}`,
    );
}

export async function getPlaybook(playbookId: string): Promise<Playbook> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}`);
}

/** The Word or PDF file a playbook was imported from, streamed for the viewer. */
export function getPlaybookSourceUrl(playbookId: string): string {
    return `${API_BASE}/playbooks/${encodeURIComponent(playbookId)}/source`;
}

/** A supplementary document: a copy the playbook keeps for its rules to cite. */
export interface PlaybookSupplementarySource {
    id: string;
    filename: string;
    fileType: "docx" | "pdf";
    sizeBytes: number;
    createdAt: string;
}

function playbookSourcesPath(playbookId: string): string {
    return `/playbooks/${encodeURIComponent(playbookId)}/sources`;
}

export async function listPlaybookSources(
    playbookId: string,
): Promise<PlaybookSupplementarySource[]> {
    return apiRequest("playbooks.import", playbookSourcesPath(playbookId));
}

export function getPlaybookSupplementaryFileUrl(
    playbookId: string,
    sourceId: string,
): string {
    return `${API_BASE}${playbookSourcesPath(playbookId)}/${encodeURIComponent(sourceId)}/file`;
}

/** Upload a .docx or .pdf straight to storage, then add it to the playbook. */
export async function uploadPlaybookSource(
    playbookId: string,
    file: File,
): Promise<PlaybookSupplementarySource> {
    const staged = await apiRequest<{
        uploadUrl: string;
        storageKey: string;
        contentType: string;
    }>("playbooks.import", `${playbookSourcesPath(playbookId)}/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, sizeBytes: file.size }),
    });
    const upload = await fetch(staged.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": staged.contentType },
        body: file,
    });
    if (!upload.ok) {
        throw new Error("The document could not be uploaded. Please try again.");
    }
    return apiRequest("playbooks.import", playbookSourcesPath(playbookId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storageKey: staged.storageKey, filename: file.name }),
    });
}

/** Copy a document from the library or a project into the playbook. */
export async function addPlaybookSourceFromDocument(
    playbookId: string,
    documentId: string,
): Promise<PlaybookSupplementarySource> {
    return apiRequest("playbooks.import", playbookSourcesPath(playbookId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId }),
    });
}

export async function deletePlaybookSource(
    playbookId: string,
    sourceId: string,
): Promise<void> {
    return apiRequest(
        "playbooks.import", `${playbookSourcesPath(playbookId)}/${encodeURIComponent(sourceId)}`,
        { method: "DELETE" },
    );
}

/**
 * Start a playbook with no Word source. The editor can author one by hand, so
 * an import is not the only way to get a first playbook.
 */
export type NewPlaybookDetails = Partial<
    Pick<
        PlaybookContent,
        | "name"
        | "description"
        | "representedParty"
        | "documentTypes"
        | "jurisdictions"
    > &
        Pick<Playbook, "visibility">
>;

export async function createPlaybook(
    details: NewPlaybookDetails = {},
    workspace?: string | null,
): Promise<Playbook> {
    const name = details.name?.trim();
    return apiRequest("playbooks.save", "/playbooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            ...details,
            name: name || undefined,
            ...(workspace ? { workspace } : {}),
        }),
    });
}

/** An import compiling on the server, which the page follows by polling. */
export interface PlaybookImport {
    id: string;
    /** LiTT: a file import, a draft from the questionnaire, or proposals for a copy. */
    kind?: "import" | "draft" | "proposal" | "correction";
    status: "running" | "completed" | "failed";
    stage: string;
    error: string | null;
    filename: string;
    name: string | null;
    /** The playbook being replaced, or the one created once completed. */
    playbookId: string | null;
    startedAt: string;
    completedAt: string | null;
}

/**
 * Starts compiling a playbook and returns the running import at once; the
 * compile continues on the server whether or not the page stays open. An
 * upload goes straight to object storage under a signed URL, then the API
 * compiles it from that key, so the API never receives the file body.
 */
export async function startPlaybookImport(
    /** An upload, or a document already in the caller's files. */
    source: File | { documentId: string },
    model: string,
    name?: string,
    /** Replace this playbook's content rather than create a new playbook. */
    playbookId?: string,
    workspace?: string | null,
    /**
     * LiTT governed BYOK: the key the import runs on, as the chat's key
     * selector chooses it (GET /user/chat-credentials). Without one the
     * server takes only the person's own key or the deployment's, never the
     * firm's.
     */
    credentialRef?: string | null,
): Promise<PlaybookImport> {
    const options = {
        model,
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...(playbookId ? { playbookId } : {}),
        ...(workspace ? { workspace } : {}),
        ...(credentialRef ? { credential_ref: credentialRef } : {}),
    };
    if (!(source instanceof File)) {
        return apiRequest<PlaybookImport>("playbooks.import", "/playbooks/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentId: source.documentId, ...options }),
        });
    }
    const storageKey = await stagePlaybookUpload(source);
    return apiRequest<PlaybookImport>("playbooks.import", "/playbooks/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storageKey, filename: source.name, ...options }),
    });
}

/** Puts a file straight to storage under a signed URL; returns its staged key. */
async function stagePlaybookUpload(file: File): Promise<string> {
    const staged = await apiRequest<{
        uploadUrl: string;
        storageKey: string;
        contentType: string;
    }>("playbooks.import", "/playbooks/import/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, sizeBytes: file.size }),
    });
    const upload = await fetch(staged.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": staged.contentType },
        body: file,
    });
    if (!upload.ok) {
        throw new Error("The playbook could not be uploaded. Please try again.");
    }
    return staged.storageKey;
}

/** LiTT: the fixed questions a draft starts from, and their limits. */
export interface PlaybookQuestionnaire {
    questions: Array<{ id: string; text: string; help?: string }>;
    maxAnswerChars: number;
    maxAnswersChars: number;
    maxAttachments: number;
}

export async function getPlaybookQuestionnaire(): Promise<PlaybookQuestionnaire> {
    return apiRequest("playbooks.import", "/playbooks/questionnaire");
}

/**
 * LiTT: asks the model for a draft from the questionnaire. Each attachment is
 * uploaded first, as an import is, or named by a saved document's id; the
 * draft then compiles on the server and is followed like an import.
 */
export async function startPlaybookDraft(
    request: {
        model: string;
        name?: string;
        visibility?: Playbook["visibility"];
        answers: Record<string, string>;
        attachments: Array<File | { documentId: string }>;
        /** The key the draft runs on, as the chat chooses it (GET /user/chat-credentials). */
        credentialRef?: string | null;
    },
    workspace?: string | null,
): Promise<PlaybookImport> {
    const attachments = [];
    for (const attachment of request.attachments)
        attachments.push(
            attachment instanceof File
                ? { storageKey: await stagePlaybookUpload(attachment), filename: attachment.name }
                : { documentId: attachment.documentId },
        );
    return apiRequest<PlaybookImport>("playbooks.import", "/playbooks/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            model: request.model,
            ...(request.name?.trim() ? { name: request.name.trim() } : {}),
            ...(request.visibility ? { visibility: request.visibility } : {}),
            ...(workspace ? { workspace } : {}),
            ...(request.credentialRef ? { credential_ref: request.credentialRef } : {}),
            answers: request.answers,
            attachments,
        }),
    });
}

/** LiTT: one change proposed for a playbook, pending until an editor decides it. */
export interface PlaybookChange {
    id: string;
    playbookId: string;
    op: "add_rule" | "modify_rule" | "remove_rule";
    ruleId: string;
    topicId: string | null;
    /** The rule when the change was proposed; null for an added rule. */
    before: PlaybookRule | null;
    /** The rule the change leaves; null for a removed rule. */
    after: PlaybookRule | null;
    changedFields: string[];
    rationale: string;
    /** A questionnaire for a copy, or a mentor's corrections. */
    source: "starting_point" | "correction";
    status: "pending" | "accepted" | "rejected";
    createdAt: string;
}

export async function listPlaybookChanges(playbookId: string): Promise<PlaybookChange[]> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/changes`);
}

/** Accepting applies the change over the rule it was proposed for (409 otherwise). */
export async function decidePlaybookChange(
    playbookId: string,
    changeId: string,
    decision: "accept" | "reject",
): Promise<{ playbook: Playbook; change: PlaybookChange }> {
    return apiRequest(
        "playbooks.save",
        `/playbooks/${encodeURIComponent(playbookId)}/changes/${encodeURIComponent(changeId)}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decision }),
        },
    );
}

/** One correction of a pupil's work: the text as it was, as it should be, and why. */
export interface PlaybookCorrectionInput {
    before: string;
    after: string;
    comment: string;
}

/**
 * LiTT training: the mentor's corrections, proposed as rules. Editor of the
 * playbook and current mentor of the pupil; the changes are computed on the
 * server and followed like an import.
 */
export async function startPlaybookCorrections(
    playbookId: string,
    request: {
        model: string;
        traineeUserId: string;
        corrections: PlaybookCorrectionInput[];
        /** The key the batch runs on, as the chat chooses it (GET /user/chat-credentials). */
        credentialRef?: string | null;
    },
): Promise<PlaybookImport> {
    const { credentialRef, ...body } = request;
    return apiRequest("playbooks.import", `/playbooks/${encodeURIComponent(playbookId)}/corrections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(credentialRef ? { credential_ref: credentialRef } : {}) }),
    });
}

/** LiTT: marks a draft ready, or sets or clears the model mark. Editor or owner. */
export async function setPlaybookState(
    playbookId: string,
    state: { status?: "ready"; isModel?: boolean },
): Promise<Playbook> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/state`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
    });
}

/** LiTT: an independent copy of a playbook the caller can open, as the caller's draft. */
export async function copyPlaybook(
    playbookId: string,
    workspace?: string | null,
): Promise<Playbook> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(workspace ? { workspace } : {}),
    });
}

export async function getPlaybookImport(
    importId: string,
): Promise<PlaybookImport> {
    return apiRequest("playbooks.import", `/playbooks/imports/${encodeURIComponent(importId)}`);
}

/** The caller's imports still compiling in the workspace. */
export async function listRunningPlaybookImports(
    workspace?: string | null,
): Promise<PlaybookImport[]> {
    return apiRequest(
        "playbooks.import", `/playbooks/imports${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""}`,
    );
}

export async function updatePlaybook(
    playbookId: string,
    content: PlaybookContent,
    /** Sharing has its own calls (sharePlaybook); only visibility rides along. */
    access?: Pick<Playbook, "visibility">,
): Promise<Playbook> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, ...access }),
    });
}

/** Who can open a playbook, in the roster shape the people dialog reads. */
export async function getPlaybookPeople(
    playbookId: string,
): Promise<ProjectPeople> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/people`);
}

export interface PlaybookShare {
    /** The grant's id; a member's user id for an organization's playbook. */
    id: string;
    user_id?: string;
    shared_with_email: string;
    display_name?: string | null;
    role: AccessAssignmentRole;
}

/** The grants themselves, for the playbook's owners. */
export async function listPlaybookShares(
    playbookId: string,
): Promise<PlaybookShare[]> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/shares`);
}

export async function sharePlaybook(
    playbookId: string,
    payload: { emails: string[]; role: AccessAssignmentRole },
): Promise<void> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function revokePlaybookShare(
    playbookId: string,
    shareId: string,
): Promise<void> {
    return apiRequest(
        "playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/shares/${encodeURIComponent(shareId)}`,
        { method: "DELETE" },
    );
}

/**
 * Starts a review. It runs on the server apart from this request, so the run
 * comes back still running; its status says when it has finished.
 */
export async function reviewDocumentWithPlaybook(
    playbookId: string,
    payload: {
        /** Text to review; a stored Word document is read by the server. */
        documentText?: string;
        documentName?: string;
        /** A stored document: a Word document also gets tracked changes. */
        documentId?: string;
        instructions?: string;
        model: string;
        reviewMode: "strict" | "permissive";
        reviewScope?: PlaybookReviewScope;
        /** The key the review runs on, as the chat chooses it (GET /user/chat-credentials). */
        credentialRef?: string | null;
    },
): Promise<PlaybookRun> {
    const { credentialRef, ...body } = payload;
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(credentialRef ? { credential_ref: credentialRef } : {}) }),
    });
}

export async function listPlaybookRuns(
    playbookId: string,
): Promise<PlaybookRun[]> {
    const runs = await apiRequest<PlaybookRun[]>("playbooks.review", `/playbooks/${encodeURIComponent(playbookId)}/runs`);
    noteServerCards(runEditCards(runs));
    return runs;
}

/** The tracked-change cards of some playbook runs; none when the answer is not a list of them. */
export const runEditCards = (runs: PlaybookRun[]): EditAnnotation[] =>
    Array.isArray(runs)
        ? runs.flatMap((run) => run.findings?.flatMap((finding) => (finding.edit ? [finding.edit] : [])) ?? [])
        : [];

/** A run listed across playbooks, named after the playbook it reviewed. */
export type PlaybookRunListItem = PlaybookRun & { playbookName: string };

/** The caller's runs across the playbooks they can open in a workspace. */
export async function listAllPlaybookRuns(
    workspace?: string | null,
): Promise<PlaybookRunListItem[]> {
    const query = workspace
        ? `?workspace=${encodeURIComponent(workspace)}`
        : "";
    return apiRequest("playbooks.review", `/playbooks/runs${query}`);
}

/** Deletes one of the caller's runs; one still running is refused. */
export async function deletePlaybookRun(runId: string): Promise<void> {
    return apiRequest("playbooks.review", `/playbooks/runs/${encodeURIComponent(runId)}`, {
        method: "DELETE",
    });
}

/** A run as the sidebar's History lists it. */
export interface PlaybookRunHistoryItem {
    id: string;
    playbookId: string;
    playbookName: string;
    documentName: string | null;
    /** The reader can no longer open the document the run was over. */
    detailsWithheld?: boolean;
    detailsWithheldReason?: "no_access" | "source_unknown";
    status: string;
    error: string | null;
    startedAt: string;
    completedAt: string | null;
}

/** A page of the caller's runs, newest first, for the sidebar's History. */
export async function listPlaybookRunHistory(options: {
    workspace?: string | null;
    /** The `startedAt` of the last run already read. */
    before?: string;
    limit?: number;
    signal?: AbortSignal;
}): Promise<PlaybookRunHistoryItem[]> {
    const params = new URLSearchParams();
    if (options.workspace) params.set("workspace", options.workspace);
    if (options.before) params.set("before", options.before);
    if (options.limit) params.set("limit", String(options.limit));
    const query = params.toString();
    return apiRequest("playbooks.review", `/playbooks/runs/history${query ? `?${query}` : ""}`, {
        signal: options.signal,
    });
}

export interface PlaybookRunStatus {
    id: string;
    status: string;
    completedAt: string | null;
}

/** Small status snapshots of the caller's runs, for polling running ones. */
export async function getPlaybookRunStatuses(
    ids: string[],
    signal?: AbortSignal,
): Promise<PlaybookRunStatus[]> {
    const params = new URLSearchParams({ ids: ids.join(",") });
    return apiRequest("playbooks.review", `/playbooks/runs/status?${params}`, { signal });
}

export async function deletePlaybook(playbookId: string): Promise<void> {
    return apiRequest("playbooks.save", `/playbooks/${encodeURIComponent(playbookId)}`, {
        method: "DELETE",
    });
}

// ---------------------------------------------------------------------------
// Requests inside a retainer matter (docs/matter-requests.md)
// ---------------------------------------------------------------------------

const matterRequestsPath = (projectId: string, matterId: string) =>
    `/projects/${encodeURIComponent(projectId)}/matters/${encodeURIComponent(matterId)}`;
const jsonInit = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
});

export async function listMatterRequests(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").MatterRequestList> {
    return apiRequest("matter.requests", `${matterRequestsPath(projectId, matterId)}/requests`);
}

export async function getMatterRequest(
    projectId: string,
    matterId: string,
    requestId: string,
): Promise<import("@mike/contracts").MatterRequestDetail> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}`,
    );
}

export async function createMatterRequest(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").MatterRequestInput,
): Promise<import("@mike/contracts").MatterRequestDetail> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests`,
        jsonInit("POST", input),
    );
}

export async function updateMatterRequest(
    projectId: string,
    matterId: string,
    requestId: string,
    patch: import("@mike/contracts").MatterRequestPatch,
): Promise<import("@mike/contracts").MatterRequestDetail> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}`,
        jsonInit("PATCH", patch),
    );
}

export async function listRequestMemberCandidates(
    projectId: string,
    matterId: string,
    requestId: string,
): Promise<import("@mike/contracts").MatterRequestMemberCandidates> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}/members/candidates`,
    );
}

/** Adds a person to the matter as an editor; the server writes nothing without `confirm: true`. */
export async function addRequestMember(
    projectId: string,
    matterId: string,
    requestId: string,
    input: { user_id: string; confirm: true },
): Promise<import("@mike/contracts").MatterRequestMemberAdded> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}/members`,
        jsonInit("POST", input),
    );
}

export async function linkMatterRequestRound(
    projectId: string,
    matterId: string,
    requestId: string,
    input: import("@mike/contracts").MatterRequestRoundInput,
): Promise<import("@mike/contracts").MatterRequestRound> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}/rounds`,
        jsonInit("POST", input),
    );
}

export async function unlinkMatterRequestRound(
    projectId: string,
    matterId: string,
    requestId: string,
    roundId: string,
): Promise<{ removed: true }> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}/rounds/${encodeURIComponent(roundId)}`,
        { method: "DELETE" },
    );
}

// Donna's triage of a request (docs/request-triage.md)

const triagePath = (projectId: string, matterId: string, requestId: string) =>
    `${matterRequestsPath(projectId, matterId)}/requests/${encodeURIComponent(requestId)}/triage`;

/** What Donna proposed for the request, and what was decided about each proposal. */
export async function getTriageCard(
    projectId: string,
    matterId: string,
    requestId: string,
): Promise<import("@mike/contracts").TriageCard> {
    return apiRequest("matter.requests", triagePath(projectId, matterId, requestId));
}

/** A new run at the lawyer's click; it counts against the firm's month and the person's day (429 `donna_monthly_cap` / `donna_daily_cap`). */
export async function runTriage(
    projectId: string,
    matterId: string,
    requestId: string,
): Promise<import("@mike/contracts").TriageCard> {
    return apiRequest("matter.requests", triagePath(projectId, matterId, requestId), jsonInit("POST", {}));
}

export async function decideTriageItem(
    projectId: string,
    matterId: string,
    requestId: string,
    itemId: string,
    input: import("@mike/contracts").TriageDecisionInput,
): Promise<import("@mike/contracts").TriageCard> {
    return apiRequest(
        "matter.requests",
        `${triagePath(projectId, matterId, requestId)}/items/${encodeURIComponent(itemId)}/decision`,
        jsonInit("POST", input),
    );
}

/** The firm's month of Donna runs (owner or admin). */
export async function getDonnaUsage(orgId: string): Promise<import("@mike/contracts").DonnaUsage> {
    const usage = await apiRequest<import("@mike/contracts").DonnaUsage>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/donna/usage`,
    );
    const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
    const ok =
        num(usage?.limit) &&
        num(usage?.used) &&
        num(usage?.remaining) &&
        num(usage?.engines?.jev?.runs) &&
        num(usage?.engines?.jev?.input_tokens) &&
        num(usage?.engines?.jev?.cost_usd) &&
        num(usage?.engines?.byok?.runs) &&
        Array.isArray(usage?.projects);
    if (!ok) throw new Error("Malformed Donna usage response");
    return usage;
}

/** Mark or unmark the matter as a retainer (the matter owner). */
export async function setMatterRetainer(
    projectId: string,
    matterId: string,
    isRetainer: boolean,
): Promise<{ matter_id: string; is_retainer: boolean }> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/retainer`,
        jsonInit("PUT", { is_retainer: isRetainer }),
    );
}

/** The role of a person on an iguala's team (the matter roles). */
export type RetainerTeamRole = "matter_owner" | "editor" | "viewer";

export type RetainerTeamMember = {
    user_id: string;
    role: RetainerTeamRole;
    /** Why the person is proposed for a new iguala's team. */
    reason?: "project_owner" | "you" | "access";
};

export type RetainerTeamSetup = {
    /** `create`: the asunto has no matter yet. `edit`: the team it has. */
    mode: "create" | "edit";
    matter_id: string | null;
    project_id: string;
    project_owner_id: string | null;
    team: RetainerTeamMember[];
    members: {
        user_id: string;
        display_name: string | null;
        email: string | null;
        org_role: string;
        /** In training: never offered as Responsable. */
        in_training?: boolean;
    }[];
};

/** Who is proposed for a new iguala's team, or the team the matter has. */
export async function getRetainerTeamSetup(projectId: string): Promise<RetainerTeamSetup> {
    const setup = await apiRequest<RetainerTeamSetup>(
        "matter.requests",
        `/projects/${encodeURIComponent(projectId)}/matters/team-setup`,
    );
    if (!Array.isArray(setup?.team) || !Array.isArray(setup?.members))
        throw new Error("Malformed retainer team response");
    return setup;
}

/** Make the asunto an iguala: its private matter, its team and the mark, in one step. */
export async function createRetainer(
    projectId: string,
    team: { user_id: string; role: RetainerTeamRole }[],
): Promise<{ matter_id: string; project_id: string; is_retainer: true }> {
    return apiRequest(
        "matter.requests",
        `/projects/${encodeURIComponent(projectId)}/matters/retainer`,
        jsonInit("POST", { team }),
    );
}

/** Replace the team of the matter (its owner). */
export async function setMatterTeam(
    projectId: string,
    matterId: string,
    team: { user_id: string; role: RetainerTeamRole }[],
): Promise<{ matter_id: string }> {
    return apiRequest(
        "matter.requests",
        `${matterRequestsPath(projectId, matterId)}/team`,
        jsonInit("PUT", { team }),
    );
}

export async function listRequestTypes(
    orgId: string,
): Promise<import("@mike/contracts").MatterRequestTypeList> {
    const list = await apiRequest<import("@mike/contracts").MatterRequestTypeList>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types`,
    );
    // A reply without the catalog is a failed load, not an empty catalog.
    if (!Array.isArray(list?.types)) throw new Error("Malformed request types response");
    return list;
}

export async function createRequestType(
    orgId: string,
    name: string,
): Promise<import("@mike/contracts").MatterRequestType> {
    return apiRequest(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types`,
        jsonInit("POST", { name }),
    );
}

export async function updateRequestType(
    orgId: string,
    typeId: string,
    patch: { name?: string; archived?: boolean; sort_order?: number; formative?: boolean },
): Promise<import("@mike/contracts").MatterRequestType> {
    return apiRequest(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types/${encodeURIComponent(typeId)}`,
        jsonInit("PATCH", patch),
    );
}

export async function listRequestTypePlaybooks(
    orgId: string,
): Promise<import("@mike/contracts").RequestTypePlaybookLinks> {
    const list = await apiRequest<import("@mike/contracts").RequestTypePlaybookLinks>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types/playbooks`,
    );
    // A reply without the links or the choices is a failed load, not an empty one.
    if (!Array.isArray(list?.links) || !Array.isArray(list?.available))
        throw new Error("Malformed request type playbooks response");
    return list;
}

export async function linkRequestTypePlaybook(
    orgId: string,
    typeId: string,
    playbookId: string,
): Promise<import("@mike/contracts").RequestTypePlaybook> {
    const link = await apiRequest<import("@mike/contracts").RequestTypePlaybook>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types/${encodeURIComponent(typeId)}/playbooks`,
        jsonInit("POST", { playbook_id: playbookId }),
    );
    if (typeof link?.playbook_id !== "string" || typeof link.type_id !== "string")
        throw new Error("Malformed request type playbook link response");
    return link;
}

export async function unlinkRequestTypePlaybook(
    orgId: string,
    typeId: string,
    playbookId: string,
): Promise<import("@mike/contracts").RequestTypePlaybookUnlinked> {
    const done = await apiRequest<import("@mike/contracts").RequestTypePlaybookUnlinked>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/request-types/${encodeURIComponent(typeId)}/playbooks/${encodeURIComponent(playbookId)}`,
        { method: "DELETE" },
    );
    if (done?.unlinked !== true) throw new Error("Malformed request type playbook unlink response");
    return done;
}

export async function getRequestCounts(
    orgId: string,
    period: import("@mike/contracts").MatterRequestCountsPeriod,
    date?: string,
): Promise<import("@mike/contracts").MatterRequestCounts> {
    const query = new URLSearchParams({ period });
    if (date) query.set("date", date);
    const counts = await apiRequest<import("@mike/contracts").MatterRequestCounts>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/requests/counts?${query.toString()}`,
    );
    // A reply without its tables is a failed load, not an empty period.
    if (!counts?.totals || !Array.isArray(counts.by_matter)) throw new Error("Malformed request counts response");
    return counts;
}

export async function getPersonCapacity(
    orgId: string,
): Promise<import("@mike/contracts").PersonCapacityView> {
    const view = await apiRequest<import("@mike/contracts").PersonCapacityView>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/capacity`,
    );
    // A reply without its lists is a failed load, not an empty capacity.
    if (!view?.mine || !Array.isArray(view.people) || !Array.isArray(view.history) || !Array.isArray(view.practice_area_options))
        throw new Error("Malformed person capacity response");
    return view;
}

export async function setPersonCapacity(
    orgId: string,
    userId: string,
    input: import("@mike/contracts").PersonCapacityInput,
): Promise<import("@mike/contracts").PersonCapacityPerson> {
    return apiRequest(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/capacity/members/${encodeURIComponent(userId)}`,
        jsonInit("PUT", input),
    );
}

export async function getOwnLoad(
    orgId: string,
): Promise<import("@mike/contracts").PersonOwnLoad> {
    const load = await apiRequest<import("@mike/contracts").PersonOwnLoad>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/capacity/load`,
    );
    if (typeof load?.open_count !== "number") throw new Error("Malformed own load response");
    return load;
}

/** Everybody's open requests, for an owner or admin. Each read is recorded by the server. */
export async function getTeamLoad(
    orgId: string,
): Promise<import("@mike/contracts").PersonTeamLoad> {
    const load = await apiRequest<import("@mike/contracts").PersonTeamLoad>(
        "organizations.manage",
        `/orgs/${encodeURIComponent(orgId)}/capacity/team-load`,
    );
    if (!Array.isArray(load?.people)) throw new Error("Malformed team load response");
    return load;
}

// ---------------------------------------------------------------------------
// Client profile of a retainer matter (docs/client-profile.md)
// ---------------------------------------------------------------------------

const clientProfilePath = (projectId: string, matterId: string) =>
    `${matterRequestsPath(projectId, matterId)}/profile`;

export async function getClientProfile(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").ClientProfile> {
    const profile = await apiRequest<import("@mike/contracts").ClientProfile>(
        "matter.profile",
        clientProfilePath(projectId, matterId),
    );
    // A reply without its lists is a failed load, not an empty profile.
    if (!Array.isArray(profile?.facts) || !Array.isArray(profile.versions) || !Array.isArray(profile.people))
        throw new Error("Malformed client profile response");
    return profile;
}

/** The giro and materias of an iguala's ficha; a reply without its list is a failed load. */
function checkedLineOfBusiness(line: import("@mike/contracts").ClientLineOfBusiness | undefined) {
    if (typeof line?.retainer !== "boolean" || !Array.isArray(line.materias))
        throw new Error("Malformed line of business response");
    return line;
}

export async function getClientLineOfBusiness(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").ClientLineOfBusiness> {
    return checkedLineOfBusiness(
        await apiRequest("matter.profile", `${clientProfilePath(projectId, matterId)}/line-of-business`),
    );
}

export async function saveClientLineOfBusiness(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").ClientLineOfBusinessInput,
): Promise<import("@mike/contracts").ClientLineOfBusiness> {
    return checkedLineOfBusiness(
        await apiRequest(
            "matter.profile",
            `${clientProfilePath(projectId, matterId)}/line-of-business`,
            jsonInit("PUT", input),
        ),
    );
}

/** One fact came back: it must say what it is and what it cites. */
function checkedFact(fact: import("@mike/contracts").ProfileFact | undefined) {
    if (typeof fact?.id !== "string" || !fact.source || !Array.isArray(fact.events))
        throw new Error("Malformed profile fact response");
    return fact;
}

export async function createProfileFact(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").ProfileFactInput,
): Promise<import("@mike/contracts").ProfileFact> {
    return checkedFact(
        await apiRequest(
            "matter.profile",
            `${clientProfilePath(projectId, matterId)}/facts`,
            jsonInit("POST", input),
        ),
    );
}

export async function confirmProfileFact(
    projectId: string,
    matterId: string,
    factId: string,
    input: import("@mike/contracts").ProfileFactDecisionInput = {},
): Promise<import("@mike/contracts").ProfileFact> {
    return checkedFact(
        await apiRequest(
            "matter.profile",
            `${clientProfilePath(projectId, matterId)}/facts/${encodeURIComponent(factId)}/confirm`,
            jsonInit("POST", input),
        ),
    );
}

export async function rejectProfileFact(
    projectId: string,
    matterId: string,
    factId: string,
    input: import("@mike/contracts").ProfileFactDecisionInput = {},
): Promise<import("@mike/contracts").ProfileFact> {
    return checkedFact(
        await apiRequest(
            "matter.profile",
            `${clientProfilePath(projectId, matterId)}/facts/${encodeURIComponent(factId)}/reject`,
            jsonInit("POST", input),
        ),
    );
}

export async function decideProfileFacts(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").ProfileFactBatchInput,
): Promise<import("@mike/contracts").ProfileFactBatchResult> {
    const result = await apiRequest<import("@mike/contracts").ProfileFactBatchResult>(
        "matter.profile",
        `${clientProfilePath(projectId, matterId)}/facts/batch`,
        jsonInit("POST", input),
    );
    if (!Array.isArray(result?.results)) throw new Error("Malformed profile batch response");
    return result;
}

/**
 * Where the text of a version would go if the AI is asked to propose facts: the
 * provider and model the project chat uses for this person. null when there is
 * no such route (no key, no model, or the person only reads): no button then.
 */
export async function getProfileExtractionRoute(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").ProfileExtractionRoute | null> {
    const body = await apiRequest<{ route?: import("@mike/contracts").ProfileExtractionRoute | null }>(
        "matter.profile",
        `${clientProfilePath(projectId, matterId)}/extraction`,
    );
    const route = body?.route;
    if (route === null) return null;
    if (typeof route?.provider !== "string" || typeof route.model !== "string")
        throw new Error("Malformed extraction route response");
    return route;
}

/**
 * Asks the space's AI to propose facts from ONE version's text (synchronous:
 * it answers when the model has). The proposals are pending facts; the counts
 * say what was kept and what was discarded.
 */
export async function extractProfileFacts(
    projectId: string,
    matterId: string,
    versionId: string,
): Promise<import("@mike/contracts").ProfileExtraction> {
    const result = await apiRequest<import("@mike/contracts").ProfileExtraction>(
        "matter.profile",
        `${clientProfilePath(projectId, matterId)}/versions/${encodeURIComponent(versionId)}/extract`,
        jsonInit("POST", {}),
    );
    const counts = [
        result?.proposed,
        result?.discarded_quote_not_found,
        result?.discarded_invalid,
        result?.discarded_duplicate,
    ];
    // A reply without its counts is a failed run, not "nothing was proposed".
    if (
        !counts.every((count) => typeof count === "number" && Number.isInteger(count) && count >= 0) ||
        !Array.isArray(result.fact_ids) ||
        !result.fact_ids.every((id) => typeof id === "string")
    )
        throw new Error("Malformed extraction response");
    return result;
}

// ---------------------------------------------------------------------------
// Deadline radar of a retainer matter (docs/deadline-radar.md)
// ---------------------------------------------------------------------------

export async function getMatterRadar(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").MatterRadar> {
    const radar = await apiRequest<import("@mike/contracts").MatterRadar>(
        "matter.radar",
        `${matterRequestsPath(projectId, matterId)}/radar`,
    );
    // A reply without its lists is a failed load, not an empty radar.
    if (typeof radar?.today !== "string" || !Array.isArray(radar.items) || !Array.isArray(radar.people))
        throw new Error("Malformed radar response");
    return radar;
}

export async function actOnRadarItem(
    projectId: string,
    matterId: string,
    itemKey: string,
    action: import("@mike/contracts").RadarAction,
    input: import("@mike/contracts").RadarActionInput = {},
): Promise<import("@mike/contracts").RadarItem> {
    const item = await apiRequest<import("@mike/contracts").RadarItem>(
        "matter.radar",
        `${matterRequestsPath(projectId, matterId)}/radar/items/${encodeURIComponent(itemKey)}/${action}`,
        jsonInit("POST", input),
    );
    // An obligation item with no anchor fact has no source passage, but always names its rule.
    if (typeof item?.key !== "string" || (!item.source && !item.obligation)) throw new Error("Malformed radar item response");
    return item;
}

/** Open items of the matters where the caller is a member, in one organization. */
export async function getRadarToday(orgId: string): Promise<import("@mike/contracts").RadarToday> {
    const today = await apiRequest<import("@mike/contracts").RadarToday>(
        "matter.radar",
        `/orgs/${encodeURIComponent(orgId)}/radar/today`,
    );
    if (typeof today?.today !== "string" || !Array.isArray(today.items)) throw new Error("Malformed radar response");
    return today;
}

// ---------------------------------------------------------------------------
// «Cambios de ley» (docs/law-alerts.md)
// ---------------------------------------------------------------------------

const lawAlertsPath = (projectId: string, matterId: string) => `${matterRequestsPath(projectId, matterId)}/law-alerts`;

export async function getMatterLawAlerts(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").MatterLawAlerts> {
    const data = await apiRequest<import("@mike/contracts").MatterLawAlerts>(
        "matter.lawAlerts",
        lawAlertsPath(projectId, matterId),
    );
    // A reply without its lists or its status is a failed load, never «no alerts».
    if (typeof data?.status?.state !== "string" || !Array.isArray(data.alerts) || !Array.isArray(data.filtered) || !Array.isArray(data.people) || !["accepted", "dismissed", "pending", "filtered_out", "unclassified"].every((key) => Number.isFinite((data.stats as Record<string, unknown> | undefined)?.[key])))
        throw new Error("Malformed law alerts response");
    return data;
}

export async function setMatterLawAlerts(
    projectId: string,
    matterId: string,
    on: boolean,
): Promise<import("@mike/contracts").LawAlertSettings> {
    return apiRequest<import("@mike/contracts").LawAlertSettings>(
        "matter.lawAlerts",
        `${lawAlertsPath(projectId, matterId)}/${on ? "enable" : "disable"}`,
        { method: "POST" },
    );
}

export async function decideLawAlert(
    projectId: string,
    matterId: string,
    alertId: string,
    action: "accept" | "dismiss",
    reason?: string,
): Promise<import("@mike/contracts").LawAlertDecided> {
    return apiRequest<import("@mike/contracts").LawAlertDecided>(
        "matter.lawAlerts",
        `${lawAlertsPath(projectId, matterId)}/alerts/${encodeURIComponent(alertId)}/${action}`,
        jsonInit("POST", reason === undefined ? {} : { reason }),
    );
}

/** Pending alerts of the igualas where the caller is a member, in one organization. */
export async function getLawAlertsToday(orgId: string): Promise<import("@mike/contracts").LawAlertToday> {
    const today = await apiRequest<import("@mike/contracts").LawAlertToday>(
        "matter.lawAlerts",
        `/orgs/${encodeURIComponent(orgId)}/law-alerts/today`,
    );
    if (!Array.isArray(today?.items)) throw new Error("Malformed law alerts response");
    return today;
}

// ---------------------------------------------------------------------------
// Obligation rules of a retainer matter (docs/obligation-rules.md)
// ---------------------------------------------------------------------------

export async function getMatterObligationRules(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").MatterObligationRules> {
    const rules = await apiRequest<import("@mike/contracts").MatterObligationRules>(
        "matter.radar",
        `${matterRequestsPath(projectId, matterId)}/radar/rules`,
    );
    // A reply without its lists is a failed load, not an empty catalog.
    if (typeof rules?.retainer !== "boolean" || !Array.isArray(rules.rules) || !Array.isArray(rules.anchor_choices) || !Array.isArray(rules.people))
        throw new Error("Malformed obligation rules response");
    return rules;
}

export async function setMatterObligationRule(
    projectId: string,
    matterId: string,
    ruleKey: string,
    on: boolean,
    input: import("@mike/contracts").ObligationRuleActivationInput | Record<string, never> = {},
): Promise<import("@mike/contracts").ObligationRule> {
    const rule = await apiRequest<import("@mike/contracts").ObligationRule>(
        "matter.radar",
        `${matterRequestsPath(projectId, matterId)}/radar/rules/${encodeURIComponent(ruleKey)}/${on ? "activate" : "deactivate"}`,
        jsonInit("POST", on ? input : {}),
    );
    if (typeof rule?.key !== "string" || typeof rule.active !== "boolean") throw new Error("Malformed obligation rule response");
    return rule;
}

// ---------------------------------------------------------------------------
// AI suggestions of catalog rules (docs/obligation-rules.md, "Rule suggestions")
// ---------------------------------------------------------------------------

const ruleSuggestionsPath = (projectId: string, matterId: string) =>
    `${matterRequestsPath(projectId, matterId)}/radar/rules/suggestions`;

export async function getRuleSuggestions(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").RuleSuggestions> {
    const result = await apiRequest<import("@mike/contracts").RuleSuggestions>(
        "matter.radar",
        ruleSuggestionsPath(projectId, matterId),
    );
    // A reply without its lists is a failed load, not "no suggestions".
    if (
        typeof result?.retainer !== "boolean" ||
        typeof result.can_write !== "boolean" ||
        !Array.isArray(result.suggestions) ||
        !Array.isArray(result.versions) ||
        !Array.isArray(result.questions) ||
        !Array.isArray(result.people)
    )
        throw new Error("Malformed rule suggestions response");
    return result;
}

/**
 * Where the text of a version would go if the AI is asked for suggestions: the
 * provider and model the project chat uses for this person. null when there is
 * no such route (no key, no model, or the person only reads): no button then.
 */
export async function getRuleSuggestionRoute(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").ProfileExtractionRoute | null> {
    const body = await apiRequest<{ route?: import("@mike/contracts").ProfileExtractionRoute | null }>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/route`,
    );
    const route = body?.route;
    if (route === null) return null;
    if (typeof route?.provider !== "string" || typeof route.model !== "string")
        throw new Error("Malformed rule suggestion route response");
    return route;
}

/** Asks the space's AI which catalog rules ONE version's text suggests (synchronous). */
export async function suggestObligationRules(
    projectId: string,
    matterId: string,
    versionId: string,
): Promise<import("@mike/contracts").RuleSuggestionRun> {
    const result = await apiRequest<import("@mike/contracts").RuleSuggestionRun>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/versions/${encodeURIComponent(versionId)}/suggest`,
        jsonInit("POST", {}),
    );
    const counts = [
        result?.suggested,
        result?.discarded_unknown_rule,
        result?.discarded_already_active,
        result?.discarded_quote_not_found,
        result?.discarded_duplicate,
        result?.discarded_invalid,
    ];
    // A reply without its counts is a failed run, not "nothing was suggested".
    if (
        !counts.every((count) => typeof count === "number" && Number.isInteger(count) && count >= 0) ||
        !Array.isArray(result.suggestion_ids) ||
        !result.suggestion_ids.every((id) => typeof id === "string")
    )
        throw new Error("Malformed rule suggestion run response");
    return result;
}

const isCount = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * S8c: which current documents of the matter a full read covers, grouped as whole
 * documents into calls of at most 120,000 characters, and what it leaves out.
 * `versionIds` is the lawyer's selection (omitted: every current document). It
 * reads text already extracted and sends nothing to any AI.
 */
export async function planRuleRead(
    projectId: string,
    matterId: string,
    versionIds?: readonly string[],
): Promise<import("@mike/contracts").RuleReadPlan> {
    const result = await apiRequest<import("@mike/contracts").RuleReadPlan>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/plan`,
        jsonInit("POST", versionIds ? { versionIds } : {}),
    );
    const documentOk = (one: unknown) => {
        const row = one as { version_id?: unknown; chars?: unknown } | null;
        return typeof row?.version_id === "string" && isCount(row.chars);
    };
    if (
        !isCount(result?.max_chars) ||
        !Array.isArray(result.batches) ||
        !result.batches.every((batch) => isCount(batch?.chars) && Array.isArray(batch.documents) && batch.documents.every(documentOk)) ||
        !Array.isArray(result.skipped) ||
        !result.skipped.every(
            (one) => typeof one?.version_id === "string" && (one.reason === "too_long" || one.reason === "no_text"),
        )
    )
        throw new Error("Malformed rule read plan response");
    return result;
}

/** One call of the plan: the space's AI reads those documents (synchronous, one egress record). */
export async function readRuleBatch(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").RuleReadBatchInput,
): Promise<import("@mike/contracts").RuleReadBatchResult> {
    const result = await apiRequest<import("@mike/contracts").RuleReadBatchResult>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/read`,
        jsonInit("POST", input),
    );
    const counts = [
        result?.suggested,
        result?.discarded_unknown_rule,
        result?.discarded_already_active,
        result?.discarded_quote_not_found,
        result?.discarded_duplicate,
        result?.discarded_invalid,
        result?.questions_asked,
        result?.discarded_question_invalid,
        result?.superseded,
    ];
    // A reply without its counts is a failed call, not "nothing was found".
    if (!counts.every(isCount) || !Array.isArray(result.suggestion_ids) || !result.suggestion_ids.every((id) => typeof id === "string"))
        throw new Error("Malformed rule read response");
    return result;
}

/** The lawyer's answer to a yes/no question. It goes to LiTT only, never to an AI. */
export async function answerRuleQuestion(
    projectId: string,
    matterId: string,
    questionId: string,
    answer: "yes" | "no",
): Promise<import("@mike/contracts").RuleQuestionAnswerResult> {
    const result = await apiRequest<import("@mike/contracts").RuleQuestionAnswerResult>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/questions/${encodeURIComponent(questionId)}/answer`,
        jsonInit("POST", { answer }),
    );
    if (
        typeof result?.question_id !== "string" ||
        (result.answer !== "yes" && result.answer !== "no") ||
        (result.suggestion !== null && typeof result.suggestion?.id !== "string") ||
        (result.answer === "no" && result.suggestion !== null)
    )
        throw new Error("Malformed rule question answer response");
    return result;
}

export async function decideRuleSuggestion(
    projectId: string,
    matterId: string,
    suggestionId: string,
    action: "accept" | "discard",
    input: import("@mike/contracts").RuleSuggestionDecisionInput = {},
): Promise<import("@mike/contracts").RuleSuggestion> {
    const suggestion = await apiRequest<import("@mike/contracts").RuleSuggestion>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/${encodeURIComponent(suggestionId)}/${action}`,
        jsonInit("POST", input),
    );
    if (typeof suggestion?.id !== "string" || typeof suggestion.rule_key !== "string" || typeof suggestion.status !== "string")
        throw new Error("Malformed rule suggestion response");
    return suggestion;
}

export async function decideRuleSuggestions(
    projectId: string,
    matterId: string,
    input: import("@mike/contracts").RuleSuggestionBatchInput,
): Promise<import("@mike/contracts").RuleSuggestionBatchResult> {
    const result = await apiRequest<import("@mike/contracts").RuleSuggestionBatchResult>(
        "matter.radar",
        `${ruleSuggestionsPath(projectId, matterId)}/batch`,
        jsonInit("POST", input),
    );
    if (!Array.isArray(result?.results)) throw new Error("Malformed rule suggestion batch response");
    return result;
}

// ---------------------------------------------------------------------------
// AI proposals of NEW rules from a law text (docs/obligation-rules.md, "Rule proposals")
// ---------------------------------------------------------------------------

const ruleProposalsPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/rule-proposals`;

export async function getRuleProposals(projectId: string): Promise<import("@mike/contracts").RuleProposals> {
    const result = await apiRequest<import("@mike/contracts").RuleProposals>("project.ruleProposals", ruleProposalsPath(projectId));
    // A reply without its lists is a failed load, not "no proposals".
    if (
        typeof result?.can_write !== "boolean" ||
        !Array.isArray(result.proposals) ||
        !Array.isArray(result.versions) ||
        !Array.isArray(result.people)
    )
        throw new Error("Malformed rule proposals response");
    return result;
}

/** Where the text of a version would go if the AI is asked for proposals; null: no button. */
export async function getRuleProposalRoute(
    projectId: string,
): Promise<import("@mike/contracts").ProfileExtractionRoute | null> {
    const body = await apiRequest<{ route?: import("@mike/contracts").ProfileExtractionRoute | null }>(
        "project.ruleProposals",
        `${ruleProposalsPath(projectId)}/route`,
    );
    const route = body?.route;
    if (route === null) return null;
    if (typeof route?.provider !== "string" || typeof route.model !== "string")
        throw new Error("Malformed rule proposal route response");
    return route;
}

/** Asks the space's AI which new rules ONE version's law text proposes (synchronous). */
export async function proposeObligationRules(
    projectId: string,
    versionId: string,
): Promise<import("@mike/contracts").RuleProposalRun> {
    const result = await apiRequest<import("@mike/contracts").RuleProposalRun>(
        "project.ruleProposals",
        `${ruleProposalsPath(projectId)}/versions/${encodeURIComponent(versionId)}/propose`,
        jsonInit("POST", {}),
    );
    const counts = [
        result?.proposed,
        result?.discarded_quote_not_found,
        result?.discarded_duplicate,
        result?.discarded_invalid,
        result?.discarded_term_has_date,
    ];
    // A reply without its counts is a failed run, not "nothing was proposed".
    if (
        !counts.every((count) => typeof count === "number" && Number.isInteger(count) && count >= 0) ||
        !Array.isArray(result.proposal_ids) ||
        !result.proposal_ids.every((id) => typeof id === "string")
    )
        throw new Error("Malformed rule proposal run response");
    return result;
}

/** `send-to-legal` and `discard` (owner or editor); `implemented` carries the catalog code a pull request gave it. */
export async function decideRuleProposal(
    projectId: string,
    proposalId: string,
    action: "send-to-legal" | "discard" | "implemented",
    input: import("@mike/contracts").RuleProposalDecisionInput = {},
): Promise<import("@mike/contracts").RuleProposal> {
    const proposal = await apiRequest<import("@mike/contracts").RuleProposal>(
        "project.ruleProposals",
        `${ruleProposalsPath(projectId)}/${encodeURIComponent(proposalId)}/${action}`,
        jsonInit("POST", input),
    );
    if (typeof proposal?.id !== "string" || typeof proposal.status !== "string")
        throw new Error("Malformed rule proposal response");
    return proposal;
}

/** The Markdown file for legal, to hand to the browser's download. Generated for this person only; nothing is sent to LiTT. */
export async function downloadRuleProposals(projectId: string): Promise<{ blob: Blob; filename: string | null }> {
    return apiBlobRequest("project.ruleProposals", `${ruleProposalsPath(projectId)}/export`);
}

// ---------------------------------------------------------------------------
// Retainer report of a matter (docs/retainer-report.md)
// ---------------------------------------------------------------------------

const reportPath = (projectId: string, matterId: string) => `${matterRequestsPath(projectId, matterId)}/report`;
const reportQuery = (locale: import("@mike/contracts").RetainerReportLocale) =>
    `?locale=${encodeURIComponent(locale)}`;

/** `90d`, or `quarter` / `current-quarter`, as the report routes name a period. */
const reportPeriodSlug = (period: import("@mike/contracts").RetainerReportDays | "quarter" | "current-quarter") =>
    typeof period === "number" ? `${period}d` : period;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/** The report as JSON (owner or editor). Nothing is sent anywhere: this only reads. */
export async function getRetainerReport(
    projectId: string,
    matterId: string,
    days: import("@mike/contracts").RetainerReportDays | "quarter" | "current-quarter",
    locale: import("@mike/contracts").RetainerReportLocale,
): Promise<import("@mike/contracts").RetainerReport> {
    const report = await apiRequest<import("@mike/contracts").RetainerReport>(
        "matter.report",
        `${reportPath(projectId, matterId)}/${reportPeriodSlug(days)}${reportQuery(locale)}`,
    );
    // A reply without its parts is a failed load, not an empty report.
    if (
        !isPlainObject(report) ||
        !isPlainObject(report.period) ||
        typeof report.period.start !== "string" ||
        typeof report.period.end !== "string" ||
        !isPlainObject(report.horizon) ||
        !isPlainObject(report.requests) ||
        !Array.isArray(report.requests.by_type) ||
        !Array.isArray(report.requests.closed) ||
        !Array.isArray(report.requests.open) ||
        !isPlainObject(report.profile) ||
        !Array.isArray(report.profile.confirmed_in_period) ||
        !isPlainObject(report.radar) ||
        !Array.isArray(report.radar.upcoming) ||
        typeof report.disclaimer !== "string" ||
        typeof report.scope_note !== "string"
    )
        throw new Error("Malformed report response");
    return report;
}

/**
 * The report as a Word file, to hand to the browser's download. The partner's
 * own sentence, if any, travels in the body of a POST (never in a URL) and
 * only goes into the file: LiTT does not keep it.
 */
export async function downloadRetainerReport(
    projectId: string,
    matterId: string,
    days: import("@mike/contracts").RetainerReportDays | "quarter" | "current-quarter",
    locale: import("@mike/contracts").RetainerReportLocale,
    sentence?: string,
): Promise<{ blob: Blob; filename: string | null }> {
    const path = `${reportPath(projectId, matterId)}/${reportPeriodSlug(days)}/docx${reportQuery(locale)}`;
    return sentence?.trim() ? apiBlobRequest("matter.report", path, { body: { sentence: sentence.trim() } }) : apiBlobRequest("matter.report", path);
}

/**
 * The partner's panel of a retainer (owner or editor): the firm's own reading of
 * the retainer, computed on every read. `quarter` is `current` or a quarter such
 * as `2026-Q3`; absent is the last full quarter. Nothing is exported or sent.
 */
export async function getRetainerPanel(
    projectId: string,
    matterId: string,
    quarter?: string,
): Promise<import("@mike/contracts").RetainerPanel> {
    const panel = await apiRequest<import("@mike/contracts").RetainerPanel>(
        "matter.report",
        `${reportPath(projectId, matterId)}/panel${quarter ? `?quarter=${encodeURIComponent(quarter)}` : ""}`,
    );
    // A reply without its parts is a failed load, not an empty panel.
    if (
        !isPlainObject(panel) ||
        !Array.isArray(panel.series) ||
        !isPlainObject(panel.selected) ||
        !isPlainObject(panel.selected.quarter) ||
        !Array.isArray(panel.selected.by_type) ||
        !isPlainObject(panel.watch) ||
        !Array.isArray(panel.observations) ||
        typeof panel.min_requests !== "number" ||
        !isPlainObject(panel.cap) ||
        typeof panel.cap.can_set !== "boolean" ||
        (panel.cap.included_requests !== null && typeof panel.cap.included_requests !== "number")
    )
        throw new Error("Malformed panel response");
    return panel;
}

/**
 * "Mis igualas": the retainers where the caller is the matter owner or an
 * editor, with the last full quarter's figures and observations. Counts of the
 * retainer only; a person in training is refused (`report_trainee`).
 */
export async function getMyRetainers(orgId: string): Promise<import("@mike/contracts").MyRetainers> {
    const list = await apiRequest<import("@mike/contracts").MyRetainers>(
        "matter.report",
        `/orgs/${encodeURIComponent(orgId)}/my-retainers`,
    );
    // A reply without its list is a failed load, not an empty one.
    if (!isPlainObject(list) || !Array.isArray(list.retainers) || typeof list.truncated !== "boolean")
        throw new Error("Malformed my retainers response");
    return list;
}

/**
 * The retainer's optional cap of requests per quarter (1 to 500), or `null` to
 * clear it. Only the matter owner may; each change is recorded. The cap is the
 * firm's own figure and never part of the client's report.
 */
export async function setRetainerCap(
    projectId: string,
    matterId: string,
    includedRequests: number | null,
): Promise<import("@mike/contracts").RetainerCapResult> {
    const result = await apiRequest<import("@mike/contracts").RetainerCapResult>(
        "matter.report",
        `${reportPath(projectId, matterId)}/cap`,
        jsonInit("PUT", { included_requests: includedRequests }),
    );
    if (
        !isPlainObject(result) ||
        typeof result.changed !== "boolean" ||
        (result.included_requests !== null && typeof result.included_requests !== "number")
    )
        throw new Error("Malformed cap response");
    return result;
}

export async function getReportSentHistory(
    projectId: string,
    matterId: string,
): Promise<import("@mike/contracts").RetainerReportSentList> {
    const list = await apiRequest<import("@mike/contracts").RetainerReportSentList>(
        "matter.report",
        `${reportPath(projectId, matterId)}/sent`,
    );
    if (!isPlainObject(list) || typeof list.retainer !== "boolean" || !Array.isArray(list.sent))
        throw new Error("Malformed report history response");
    return list;
}

/** The lawyer's record that they sent the report of the last `days` days or of a quarter. LiTT sends nothing. */
export async function markReportSent(
    projectId: string,
    matterId: string,
    days: import("@mike/contracts").RetainerReportDays | "quarter" | "current-quarter",
    input: import("@mike/contracts").RetainerReportSentInput = {},
): Promise<import("@mike/contracts").RetainerReportSent> {
    const sent = await apiRequest<import("@mike/contracts").RetainerReportSent>(
        "matter.report",
        `${reportPath(projectId, matterId)}/${reportPeriodSlug(days)}/sent`,
        jsonInit("POST", input.note ? { note: input.note } : {}),
    );
    if (!isPlainObject(sent) || typeof sent.id !== "string" || typeof sent.period_end !== "string")
        throw new Error("Malformed report record response");
    return sent;
}

// ---------------------------------------------------------------------------
// The client library of a retainer matter (docs/client-library.md)
// ---------------------------------------------------------------------------

const clientLibraryPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/client-library`;

/**
 * The pieces a lawyer of the matter marked as for the client and the caller can
 * open now. A person in training is refused (`client_library_trainee`).
 */
export async function getClientLibrary(projectId: string): Promise<import("@mike/contracts").ClientLibrary> {
    const library = await apiRequest<import("@mike/contracts").ClientLibrary>("matter.report", clientLibraryPath(projectId));
    if (!isPlainObject(library) || typeof library.retainer !== "boolean" || typeof library.can_write !== "boolean" || !Array.isArray(library.pieces))
        throw new Error("Malformed client library response");
    return library;
}

/** Marks the document's current version as for the client. The server asks the second factor when the person has one. */
export async function markClientLibraryDocument(
    projectId: string,
    documentId: string,
    versionId: string,
): Promise<import("@mike/contracts").ClientLibraryMarkResult> {
    const result = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientLibraryMarkResult>(
            "matter.report",
            `${clientLibraryPath(projectId)}/documents/${encodeURIComponent(documentId)}`,
            jsonInit("PUT", { version_id: versionId } satisfies import("@mike/contracts").ClientLibraryMarkInput),
        ),
    );
    if (!isPlainObject(result) || result.marked !== true) throw new Error("Malformed client library response");
    return result;
}

/** Removes the document from the client library. The server asks the second factor when the person has one. */
export async function unmarkClientLibraryDocument(
    projectId: string,
    documentId: string,
): Promise<import("@mike/contracts").ClientLibraryMarkResult> {
    const result = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientLibraryMarkResult>(
            "matter.report",
            `${clientLibraryPath(projectId)}/documents/${encodeURIComponent(documentId)}`,
            { method: "DELETE" },
        ),
    );
    if (!isPlainObject(result) || result.marked !== false) throw new Error("Malformed client library response");
    return result;
}

/**
 * «Probar como cliente»: asks the client's assistant a question as the client would and returns what it would answer
 * (with the pieces it cites) or why it would hand the question to the lawyer. Nothing is sent and no request is created.
 */
export async function tryClientAssistant(projectId: string, question: string): Promise<import("@mike/contracts").ClientAssistantResult> {
    const result = await apiRequest<import("@mike/contracts").ClientAssistantResult>(
        "matter.report",
        `${clientLibraryPath(projectId)}/try`,
        jsonInit("POST", { question } satisfies import("@mike/contracts").ClientAssistantInput),
    );
    if (!isPlainObject(result) || (result.kind !== "answered" && result.kind !== "escalated") || typeof result.urgent !== "boolean")
        throw new Error("Malformed client assistant response");
    if (result.kind === "answered" && (typeof result.text !== "string" || !Array.isArray(result.citations)))
        throw new Error("Malformed client assistant response");
    if (result.kind === "escalated" && typeof result.reason !== "string") throw new Error("Malformed client assistant response");
    return result;
}

/** The client's people a lawyer authorized to ask the assistant (docs/client-library.md); numbers come back as the last four digits. */
export async function getClientAuthorizedPeople(projectId: string): Promise<import("@mike/contracts").ClientAuthorizedPeople> {
    const people = await apiRequest<import("@mike/contracts").ClientAuthorizedPeople>("matter.report", `${clientLibraryPath(projectId)}/people`);
    if (!isPlainObject(people) || typeof people.retainer !== "boolean" || typeof people.can_write !== "boolean" || !Array.isArray(people.people))
        throw new Error("Malformed authorized people response");
    return people;
}

/** Authorizes a person of the client. The server asks the second factor when the person has one. */
export async function addClientAuthorizedPerson(
    projectId: string,
    input: import("@mike/contracts").ClientAuthorizedPersonInput,
): Promise<import("@mike/contracts").ClientAuthorizedPerson> {
    const person = await withStepUp(() => apiRequest<import("@mike/contracts").ClientAuthorizedPerson>("matter.report", `${clientLibraryPath(projectId)}/people`, jsonInit("POST", input)));
    if (!isPlainObject(person) || typeof person.person_id !== "string") throw new Error("Malformed authorized people response");
    return person;
}

/** Removes a person's authorization; it takes effect at once. The server asks the second factor when the person has one. */
export async function removeClientAuthorizedPerson(projectId: string, personId: string): Promise<import("@mike/contracts").ClientAuthorizedRemoveResult> {
    const result = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientAuthorizedRemoveResult>("matter.report", `${clientLibraryPath(projectId)}/people/${encodeURIComponent(personId)}`, { method: "DELETE" }),
    );
    if (!isPlainObject(result) || result.removed !== true) throw new Error("Malformed authorized people response");
    return result;
}

/** Confirms a person's authorization for another 12 months. The server asks the second factor when the person has one. */
export async function reconfirmClientAuthorizedPerson(projectId: string, personId: string): Promise<import("@mike/contracts").ClientAuthorizedPerson> {
    const person = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientAuthorizedPerson>("matter.report", `${clientLibraryPath(projectId)}/people/${encodeURIComponent(personId)}/reconfirm`, { method: "POST" }),
    );
    if (!isPlainObject(person) || typeof person.person_id !== "string") throw new Error("Malformed authorized people response");
    return person;
}

/**
 * Invites an authorized person to the client portal by email, or sends the invitation again (the previous one stops working).
 * The server asks the second factor when the person has one. The answer never carries the link: it is in the email only.
 */
export async function inviteClientAuthorizedPerson(projectId: string, personId: string): Promise<import("@mike/contracts").ClientInvitationSent> {
    const sent = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientInvitationSent>("matter.report", `${clientLibraryPath(projectId)}/people/${encodeURIComponent(personId)}/invite`, { method: "POST" }),
    );
    if (!isPlainObject(sent) || sent.status !== "sent" || typeof sent.expires_at !== "string") throw new Error("Malformed client invitation response");
    return sent;
}

/**
 * The state of a client's invitation (docs/client-accounts.md), for the page its link opens. Public: no session is sent, nothing is
 * cached, and the page the person came from is not passed on. A token that names nothing is a 404 `MikeApiError`.
 */
export async function getClientInvitationCheck(token: string, signal?: AbortSignal): Promise<import("@mike/contracts").ClientInvitationCheck> {
    const path = `/client/invitations/${encodeURIComponent(token)}`;
    const response = await apiFetchPublic(`${API_BASE}${path}`, { signal }, "client.invitation");
    if (!response.ok) throw await toApiError(response, path, "GET", "client.invitation");
    const check = (await response.json()) as import("@mike/contracts").ClientInvitationCheck;
    if (!isPlainObject(check) || !["valid", "expired", "used", "closed"].includes(check.state) || typeof check.firm_name !== "string")
        throw new Error("Malformed client invitation response");
    return check;
}

// --- The client's own access (docs/client-accounts.md, C7-4). A client is not a firm user: these calls never go through the firm's
// session handling (no refresh, no sign-out of the firm's session on a 401). The client's session is an HttpOnly cookie that the
// browser sends only to /api/client; the app never reads it. Same origin, so every POST carries the app's Origin.

async function clientRequest<T>(operation: Operation, path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const method = init.method ?? "GET";
    const response = await globalThis
        .fetch(`${API_BASE}${path}`, {
            method,
            cache: "no-store",
            credentials: "same-origin",
            referrerPolicy: "no-referrer",
            signal: init.signal,
            headers: { Accept: "application/json", ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
            ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        })
        .catch((error: unknown) => {
            if (!init.signal?.aborted) reportNetworkFailure(error, { method, url: `${API_BASE}${path}`, operation });
            throw error;
        });
    if (!response.ok) throw await toApiError(response, path, method, operation);
    return (await response.json()) as T;
}

/** The secret of the second factor for an open invitation (the same one on every reload), with the client terms version to accept. */
export async function getClientTotpSetup(token: string, signal?: AbortSignal): Promise<import("@mike/contracts").ClientTotpSetup> {
    const setup = await clientRequest<import("@mike/contracts").ClientTotpSetup>("client.invitation", `/client/invitations/${encodeURIComponent(token)}/totp`, { method: "POST", body: {}, signal });
    if (!isPlainObject(setup) || typeof setup.secret !== "string" || typeof setup.qr_code !== "string" || typeof setup.terms_version !== "string" || typeof setup.firm_name !== "string")
        throw new Error("Malformed client totp response");
    return setup;
}

/** Completes the invitation: password, the code of the second factor and the client terms version. Starts the client's session (cookie). */
export async function completeClientInvitation(token: string, input: { password: string; totp_code: string; accepted_terms_version: string }): Promise<void> {
    await clientRequest<{ signed_in: true }>("client.invitation", `/client/invitations/${encodeURIComponent(token)}/complete`, { method: "POST", body: input });
}

/** Signs a client in. One answer for any wrong field (401 `client_sign_in_failed`). */
export async function signInClient(input: { email: string; password: string; totp_code: string }): Promise<void> {
    await clientRequest<{ signed_in: true }>("client.session", "/client/session", { method: "POST", body: input });
}

export async function signOutClient(): Promise<void> {
    await clientRequest<{ signed_out: true }>("client.session", "/client/session", { method: "DELETE" });
}

/** The firm and the person of the signed-in client; 401 `client_session_required` without a session, 403 `client_terms_acceptance_required` when the terms moved. */
export async function getClientSelf(signal?: AbortSignal): Promise<import("@mike/contracts").ClientSelf> {
    const self = await clientRequest<import("@mike/contracts").ClientSelf>("client.session", "/client/me", { signal });
    if (!isPlainObject(self) || typeof self.name !== "string" || typeof self.firm_name !== "string") throw new Error("Malformed client response");
    return self;
}

/** The terms version a client's 403 `client_terms_acceptance_required` asks to accept. */
export async function acceptClientTerms(version: string): Promise<void> {
    await clientRequest<{ accepted: true }>("client.session", "/client/terms-acceptance", { method: "POST", body: { version } });
}

// --- The client's own questions, history and pieces (docs/client-accounts.md, C7-5). Same client cookie and same-origin rules as above.

const isPortalAnswer = (value: unknown): value is import("@mike/contracts").ClientPortalAnswer =>
    isPlainObject(value) && ["answered", "escalated", "unavailable"].includes(value.result as string) && typeof value.text === "string" && Array.isArray(value.citations);

/**
 * Asks Donna a question through the portal. `clientMessageId` is a UUID v4 made for ONE send: sending the same one again (a retry after
 * a failed request) never makes a second request for the lawyers. `locale` picks the language of the fixed phrases the server answers with.
 */
export async function askClientDonna(
    input: { question: string; clientMessageId: string; locale: string },
    signal?: AbortSignal,
): Promise<import("@mike/contracts").ClientPortalAnswer> {
    const answer = await clientRequest<import("@mike/contracts").ClientPortalAnswer>("client.session", "/client/questions", {
        method: "POST",
        body: { question: input.question, client_message_id: input.clientMessageId, locale: input.locale },
        signal,
    });
    if (!isPortalAnswer(answer)) throw new Error("Malformed client question response");
    return answer;
}

/** One page of the signed-in person's own questions, newest first. `before` is the `next_before` of the page before. */
export async function getClientQuestions(before?: number | null, signal?: AbortSignal): Promise<import("@mike/contracts").ClientPortalQuestions> {
    const suffix = typeof before === "number" ? `?before=${encodeURIComponent(String(before))}` : "";
    const page = await clientRequest<import("@mike/contracts").ClientPortalQuestions>("client.session", `/client/questions${suffix}`, { signal });
    if (
        !isPlainObject(page) ||
        !Array.isArray(page.questions) ||
        !(page.next_before === null || typeof page.next_before === "number") ||
        !page.questions.every((one) => isPlainObject(one) && typeof one.id === "string" && typeof one.seq === "number" && typeof one.question === "string" && isPortalAnswer(one.answer))
    )
        throw new Error("Malformed client questions response");
    return page;
}

const REQUEST_STATUSES = ["received", "in_progress", "answered", "cancelled"];

/** One page of the state of the requests of the person's retainer that came in through a door of the client (C7-5b), newest first. `before` is the `next_before` of the page before. */
export async function getClientRequests(before?: string | null, signal?: AbortSignal): Promise<import("@mike/contracts").ClientPortalRequests> {
    const suffix = typeof before === "string" && before !== "" ? `?before=${encodeURIComponent(before)}` : "";
    const page = await clientRequest<import("@mike/contracts").ClientPortalRequests>("client.session", `/client/requests${suffix}`, { signal });
    if (
        !isPlainObject(page) ||
        !Array.isArray(page.requests) ||
        !(page.next_before === null || typeof page.next_before === "string") ||
        !page.requests.every(
            (one) =>
                isPlainObject(one) &&
                typeof one.id === "string" &&
                typeof one.received_on === "string" &&
                REQUEST_STATUSES.includes(one.status as string) &&
                (one.type_name === null || typeof one.type_name === "string") &&
                (one.type_seed_key === null || typeof one.type_seed_key === "string") &&
                (one.closed_on === null || typeof one.closed_on === "string"),
        )
    )
        throw new Error("Malformed client requests response");
    return page;
}

/** The pieces Donna answers from now: title, marked version and date of the mark. */
export async function getClientPieces(signal?: AbortSignal): Promise<import("@mike/contracts").ClientPortalPieces> {
    const value = await clientRequest<import("@mike/contracts").ClientPortalPieces>("client.session", "/client/pieces", { signal });
    if (!isPlainObject(value) || !Array.isArray(value.pieces) || !value.pieces.every((one) => isPlainObject(one) && typeof one.piece_id === "string" && typeof one.marked_at === "string"))
        throw new Error("Malformed client pieces response");
    return value;
}

/** The text of one piece, the same text Donna reads (404 when it does not count any more). No file is offered. */
export async function getClientPieceText(pieceId: string, signal?: AbortSignal): Promise<import("@mike/contracts").ClientPortalPieceText> {
    const value = await clientRequest<import("@mike/contracts").ClientPortalPieceText>("client.session", `/client/pieces/${encodeURIComponent(pieceId)}`, { signal });
    if (!isPlainObject(value) || typeof value.piece_id !== "string" || typeof value.text !== "string") throw new Error("Malformed client piece response");
    return value;
}

// --- The client's own AI app (docs/client-accounts.md, C7-6): the consent page and «Apps conectadas». Same client cookie and same-origin rules.

/** What the consent page shows of the app that asks to connect (404 `mcp_request_expired` once the request is old or used). */
export async function getClientConnectRequest(requestId: string, signal?: AbortSignal): Promise<import("@mike/contracts").ClientConnectConsent> {
    const value = await clientRequest<import("@mike/contracts").ClientConnectConsent>("client.connect", `/client/connect/authorizations/${encodeURIComponent(requestId)}`, { signal });
    if (
        !isPlainObject(value) ||
        !isPlainObject(value.client) ||
        typeof value.client.name !== "string" ||
        typeof value.client.redirect_host !== "string" ||
        typeof value.client.loopback_only !== "boolean" ||
        !Array.isArray(value.scopes)
    )
        throw new Error("Malformed client connect response");
    return value;
}

/** Approves (with the permissions chosen) or denies the app's request; the answer is the address the browser goes back to (the app's). */
export async function decideClientConnect(
    requestId: string,
    decision: { decision: "approve"; scopes: string[] } | { decision: "deny" },
): Promise<{ redirect_url: string }> {
    const value = await clientRequest<{ redirect_url: string }>("client.connect", `/client/connect/authorizations/${encodeURIComponent(requestId)}/decision`, { method: "POST", body: decision });
    if (!isPlainObject(value) || typeof value.redirect_url !== "string") throw new Error("Malformed client connect response");
    return value;
}

/** The AI apps connected to the signed-in client's matter, and the address to give a new one. A 404 means the server does not offer them. */
export async function getClientConnections(signal?: AbortSignal): Promise<import("@mike/contracts").ClientConnections> {
    const value = await clientRequest<import("@mike/contracts").ClientConnections>("client.connect", "/client/connections", { signal });
    if (
        !isPlainObject(value) ||
        typeof value.server_url !== "string" ||
        !Array.isArray(value.connections) ||
        !value.connections.every((one) => isPlainObject(one) && typeof one.id === "string" && typeof one.client_name === "string" && Array.isArray(one.scopes) && typeof one.created_at === "string" && typeof one.expires_at === "string")
    )
        throw new Error("Malformed client connections response");
    return value;
}

/** Ends one connection; the app's next call is refused. A connection that is not the person's is a 404 `connection_not_found`. */
export async function revokeClientConnection(grantId: string): Promise<void> {
    const value = await clientRequest<{ revoked: true }>("client.connect", `/client/connections/${encodeURIComponent(grantId)}`, { method: "DELETE" });
    if (!isPlainObject(value) || value.revoked !== true) throw new Error("Malformed client connections response");
}

/** «Donna responde en este grupo» of a retainer matter (docs/client-library.md): off by default. */
export async function getClientWhatsappSwitch(projectId: string): Promise<import("@mike/contracts").ClientWhatsappDoorSwitch> {
    const value = await apiRequest<import("@mike/contracts").ClientWhatsappDoorSwitch>("matter.report", `${clientLibraryPath(projectId)}/whatsapp-switch`);
    if (!isPlainObject(value) || typeof value.retainer !== "boolean" || typeof value.can_write !== "boolean" || typeof value.enabled !== "boolean")
        throw new Error("Malformed WhatsApp switch response");
    return value;
}

/** Turns «Donna responde en este grupo» on or off. The server asks the second factor when the person has one. */
export async function setClientWhatsappSwitch(projectId: string, enabled: boolean): Promise<import("@mike/contracts").ClientWhatsappDoorSwitch> {
    const value = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientWhatsappDoorSwitch>("matter.report", `${clientLibraryPath(projectId)}/whatsapp-switch`, jsonInit("PUT", { enabled })),
    );
    if (!isPlainObject(value) || typeof value.enabled !== "boolean") throw new Error("Malformed WhatsApp switch response");
    return value;
}

/**
 * «Conversaciones con Donna» of a retainer matter (docs/client-library.md): one page of every question Donna received and what she did with
 * it, newest first. `before` is the `next_before` of the page before. A person in training is refused (403 `client_library_trainee`).
 */
export async function getClientDonnaConversations(
    projectId: string,
    page: { before?: number | null; limit?: number } = {},
): Promise<import("@mike/contracts").ClientDonnaConversations> {
    const query = new URLSearchParams();
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    if (typeof page.before === "number") query.set("before", String(page.before));
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const value = await apiRequest<import("@mike/contracts").ClientDonnaConversations>("matter.report", `${clientLibraryPath(projectId)}/conversations${suffix}`);
    if (!isPlainObject(value) || typeof value.retainer !== "boolean" || !Array.isArray(value.conversations) || !(value.next_before === null || typeof value.next_before === "number"))
        throw new Error("Malformed Donna conversations response");
    return value;
}

/** The assistant's own monthly cap of answers for a retainer matter, with this month's count and the history of changes (docs/client-library.md). */
export async function getClientAnswerCap(projectId: string): Promise<import("@mike/contracts").ClientAssistantCap> {
    const value = await apiRequest<import("@mike/contracts").ClientAssistantCap>("matter.report", `${clientLibraryPath(projectId)}/answer-cap`);
    if (!isPlainObject(value) || typeof value.retainer !== "boolean" || typeof value.can_write !== "boolean" || typeof value.monthly_cap !== "number" || !Array.isArray(value.history))
        throw new Error("Malformed answer cap response");
    return value;
}

/** Sets the cap (0 to 2000). It changes how much Donna answers, not who can reach anything, so the server asks no second factor. */
export async function setClientAnswerCap(projectId: string, monthlyCap: number): Promise<import("@mike/contracts").ClientAssistantCap & { changed: boolean }> {
    const value = await apiRequest<import("@mike/contracts").ClientAssistantCap & { changed: boolean }>("matter.report", `${clientLibraryPath(projectId)}/answer-cap`, jsonInit("PUT", { monthly_cap: monthlyCap }));
    if (!isPlainObject(value) || typeof value.monthly_cap !== "number" || typeof value.changed !== "boolean") throw new Error("Malformed answer cap response");
    return value;
}

// ---------------------------------------------------------------------------
// The lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»)
// ---------------------------------------------------------------------------

const clientAnswerPath = (projectId: string, requestId: string) =>
    `${clientLibraryPath(projectId)}/requests/${encodeURIComponent(requestId)}/answer`;

function checkRequestAnswers(value: unknown): import("@mike/contracts").ClientRequestAnswers {
    const answers = value as import("@mike/contracts").ClientRequestAnswers;
    if (!isPlainObject(answers) || typeof answers.can_write !== "boolean" || typeof answers.will_send !== "boolean" || !Array.isArray(answers.answers))
        throw new Error("Malformed client answer response");
    return answers;
}

/** The draft and the approved answers of a question of the client, and what became of each. A person in training is refused (`client_library_trainee`). */
export async function getClientRequestAnswers(projectId: string, requestId: string): Promise<import("@mike/contracts").ClientRequestAnswers> {
    return checkRequestAnswers(await apiRequest("matter.report", clientAnswerPath(projectId, requestId)));
}

/** Saves the open draft. Nothing is sent to anyone. */
export async function saveClientAnswerDraft(projectId: string, requestId: string, body: string): Promise<import("@mike/contracts").ClientRequestAnswers> {
    return checkRequestAnswers(
        await apiRequest("matter.report", `${clientAnswerPath(projectId, requestId)}/draft`, jsonInit("PUT", { body } satisfies import("@mike/contracts").ClientAnswerDraftInput)),
    );
}

/** Approves the exact text and queues it for the client's WhatsApp group. The server asks the second factor when the person has one. */
export async function approveClientAnswer(
    projectId: string,
    requestId: string,
    answerId: string,
    input: import("@mike/contracts").ClientAnswerApproveInput,
): Promise<import("@mike/contracts").ClientRequestAnswers> {
    return checkRequestAnswers(
        await withStepUp(() => apiRequest("matter.report", `${clientAnswerPath(projectId, requestId)}/${encodeURIComponent(answerId)}/approve`, jsonInit("POST", input))),
    );
}

/** Queues an approved answer that was not sent, again. The server asks the second factor when the person has one. */
export async function resendClientAnswer(projectId: string, requestId: string, answerId: string): Promise<import("@mike/contracts").ClientRequestAnswers> {
    return checkRequestAnswers(
        await withStepUp(() => apiRequest("matter.report", `${clientAnswerPath(projectId, requestId)}/${encodeURIComponent(answerId)}/send`, { method: "POST" })),
    );
}

/** Removes an answer saved as a piece from what the client can reach. The server asks the second factor when the person has one. */
export async function removeClientLibraryAnswer(projectId: string, answerId: string): Promise<import("@mike/contracts").ClientLibraryAnswerRemoveResult> {
    const result = await withStepUp(() =>
        apiRequest<import("@mike/contracts").ClientLibraryAnswerRemoveResult>("matter.report", `${clientLibraryPath(projectId)}/answers/${encodeURIComponent(answerId)}`, { method: "DELETE" }),
    );
    if (!isPlainObject(result) || result.removed !== true) throw new Error("Malformed client answer response");
    return result;
}

// ---------------------------------------------------------------------------
// The firm's linked WhatsApp number (docs/whatsapp.md): owners and admins only
// ---------------------------------------------------------------------------

const whatsappPath = (orgId: string) => `/orgs/${encodeURIComponent(orgId)}/whatsapp`;

export async function getWhatsappStatus(orgId: string): Promise<import("@mike/contracts").WhatsappStatus> {
    const status = await apiRequest<import("@mike/contracts").WhatsappStatus>("organizations.manage", whatsappPath(orgId));
    if (typeof status?.available !== "boolean" || !Array.isArray(status.groups) || !Array.isArray(status.projects)) throw new Error("Malformed WhatsApp status response");
    return status;
}

export async function startWhatsappLink(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `${whatsappPath(orgId)}/link`, { method: "POST" });
}

export async function getWhatsappQr(orgId: string): Promise<import("@mike/contracts").WhatsappQr> {
    const qr = await apiRequest<import("@mike/contracts").WhatsappQr>("organizations.manage", `${whatsappPath(orgId)}/qr`);
    if (typeof qr?.status !== "string") throw new Error("Malformed WhatsApp code response");
    return qr;
}

export async function unlinkWhatsapp(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `${whatsappPath(orgId)}/link`, { method: "DELETE" });
}

export async function assignWhatsappGroup(orgId: string, groupId: string, target: { project_id: string }): Promise<void> {
    await apiRequest("organizations.manage", `${whatsappPath(orgId)}/groups/${encodeURIComponent(groupId)}/matter`, jsonInit("PUT", target));
}

/** Asks the worker to read the group list again (the server reads WhatsApp at most every half minute, however often this is called). */
export async function refreshWhatsappGroups(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `${whatsappPath(orgId)}/groups/refresh`, { method: "POST" });
}

export async function unassignWhatsappGroup(orgId: string, groupId: string): Promise<void> {
    await apiRequest("organizations.manage", `${whatsappPath(orgId)}/groups/${encodeURIComponent(groupId)}/matter`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// The firm's requests mailbox over IMAP (docs/email-intake.md): owners and admins only
// ---------------------------------------------------------------------------

const emailIntakePath = (orgId: string) => `/orgs/${encodeURIComponent(orgId)}/email-intake`;

export type EmailIntakeMailboxInput = {
    host: string;
    port: number;
    security: "tls" | "starttls";
    username: string;
    password: string;
    /** Optional: the mail system whose Authentication-Results is believed; defaults from the host. */
    authserv_id?: string;
};

export async function getEmailIntakeSettings(orgId: string): Promise<import("@mike/contracts").EmailIntakeSettings> {
    const settings = await apiRequest<import("@mike/contracts").EmailIntakeSettings>("organizations.manage", emailIntakePath(orgId));
    if (!Array.isArray(settings?.rules) || !("mailbox" in settings)) throw new Error("Malformed email intake response");
    return settings;
}

export async function listEmailIntakeMatters(orgId: string): Promise<import("@mike/contracts").EmailIntakeMatter[]> {
    const matters = await apiRequest<import("@mike/contracts").EmailIntakeMatter[]>("organizations.manage", `${emailIntakePath(orgId)}/matters`);
    if (!Array.isArray(matters)) throw new Error("Malformed email intake matters response");
    return matters;
}

export async function testEmailIntakeMailbox(orgId: string, input: EmailIntakeMailboxInput): Promise<import("@mike/contracts").EmailIntakeTestResult> {
    const result = await apiRequest<import("@mike/contracts").EmailIntakeTestResult>(
        "organizations.manage",
        `${emailIntakePath(orgId)}/mailbox/test`,
        jsonInit("POST", input),
    );
    if (result?.ok !== true) throw new Error("Malformed email intake test response");
    return result;
}

export async function connectEmailIntakeMailbox(orgId: string, input: EmailIntakeMailboxInput): Promise<import("@mike/contracts").EmailIntakeMailbox> {
    return apiRequest("organizations.manage", `${emailIntakePath(orgId)}/mailbox`, jsonInit("PUT", input));
}

export async function disconnectEmailIntakeMailbox(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/mailbox`, { method: "DELETE" });
}

export async function addEmailIntakeRule(
    orgId: string,
    input: { kind: import("@mike/contracts").EmailIntakeRuleKind; pattern: string; project_id: string; matter_id: string },
): Promise<import("@mike/contracts").EmailIntakeRule> {
    return apiRequest("organizations.manage", `${emailIntakePath(orgId)}/rules`, jsonInit("POST", input));
}

export async function deleteEmailIntakeRule(orgId: string, ruleId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/rules/${encodeURIComponent(ruleId)}`, { method: "DELETE" });
}

export async function getEmailIntakeInbox(orgId: string): Promise<import("@mike/contracts").EmailIntakeInbox> {
    const inbox = await apiRequest<import("@mike/contracts").EmailIntakeInbox>("organizations.manage", `${emailIntakePath(orgId)}/messages`);
    if (!Array.isArray(inbox?.messages)) throw new Error("Malformed email intake inbox response");
    return inbox;
}

export async function assignEmailIntakeMessage(orgId: string, messageId: string, target: { project_id: string; matter_id: string }): Promise<void> {
    await apiRequest(
        "organizations.manage",
        `${emailIntakePath(orgId)}/messages/${encodeURIComponent(messageId)}/assign`,
        jsonInit("POST", target),
    );
}

export async function discardEmailIntakeMessage(orgId: string, messageId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/messages/${encodeURIComponent(messageId)}/discard`, { method: "POST" });
}

export async function setEmailIntakeRuleDirect(orgId: string, ruleId: string, direct: boolean): Promise<{ id: string; direct: boolean }> {
    return apiRequest("organizations.manage", `${emailIntakePath(orgId)}/rules/${encodeURIComponent(ruleId)}`, jsonInit("PATCH", { direct }));
}

export async function listEmailIntakeAuthorizations(orgId: string): Promise<import("@mike/contracts").EmailIntakeAuthorizations> {
    const result = await apiRequest<import("@mike/contracts").EmailIntakeAuthorizations>("organizations.manage", `${emailIntakePath(orgId)}/authorizations`);
    if (!Array.isArray(result?.user_ids)) throw new Error("Malformed email intake authorizations response");
    return result;
}

export async function authorizeEmailIntakeMember(orgId: string, userId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/authorizations/${encodeURIComponent(userId)}`, { method: "PUT" });
}

export async function revokeEmailIntakeMember(orgId: string, userId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/authorizations/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

// A member an owner or admin authorized: their own mailbox, which records only the mail their rules name.

export async function getEmailIntakePersonal(orgId: string): Promise<import("@mike/contracts").EmailIntakePersonal> {
    const personal = await apiRequest<import("@mike/contracts").EmailIntakePersonal>("organizations.manage", `${emailIntakePath(orgId)}/personal`);
    if (!Array.isArray(personal?.rules) || !Array.isArray(personal?.matters) || !("mailbox" in personal)) throw new Error("Malformed personal email intake response");
    return personal;
}

export async function connectEmailIntakePersonalMailbox(orgId: string, input: EmailIntakeMailboxInput): Promise<import("@mike/contracts").EmailIntakeMailbox> {
    return apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/mailbox`, jsonInit("PUT", input));
}

export async function disconnectEmailIntakePersonalMailbox(orgId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/mailbox`, { method: "DELETE" });
}

export async function addEmailIntakePersonalRule(
    orgId: string,
    input: { kind: import("@mike/contracts").EmailIntakeRuleKind; pattern: string; project_id: string; matter_id: string },
): Promise<import("@mike/contracts").EmailIntakeRule> {
    return apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/rules`, jsonInit("POST", input));
}

export async function deleteEmailIntakePersonalRule(orgId: string, ruleId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/rules/${encodeURIComponent(ruleId)}`, { method: "DELETE" });
}

export async function getEmailIntakePersonalInbox(orgId: string): Promise<import("@mike/contracts").EmailIntakeInbox> {
    const inbox = await apiRequest<import("@mike/contracts").EmailIntakeInbox>("organizations.manage", `${emailIntakePath(orgId)}/personal/messages`);
    if (!Array.isArray(inbox?.messages)) throw new Error("Malformed personal email intake inbox response");
    return inbox;
}

export async function assignEmailIntakePersonalMessage(orgId: string, messageId: string, target: { project_id: string; matter_id: string }): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/messages/${encodeURIComponent(messageId)}/assign`, jsonInit("POST", target));
}

export async function discardEmailIntakePersonalMessage(orgId: string, messageId: string): Promise<void> {
    await apiRequest("organizations.manage", `${emailIntakePath(orgId)}/personal/messages/${encodeURIComponent(messageId)}/discard`, { method: "POST" });
}
