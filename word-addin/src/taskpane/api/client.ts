import {
  BACKEND_REPORTING_OWNER,
  PERSONAL_WORKSPACE,
  workspaceOrgId,
} from "@mike/client";
import type {
  ApiKeyStatus,
  Document,
  LibraryFolder,
  Playbook,
  Project,
  Workflow,
} from "../types";

// Re-exported so existing imports keep working; the definition lives in
// ../types so cross-package type-only consumers (frontend/src/wordAddin
// parity tests) never pull this module, and its runtime imports, into
// the web app's type-check graph.
export type { ApiKeyStatus } from "../types";
import type {
  TrainingBackingCheck,
  TrainingBackingMark,
  TrainingChatBacking,
  TrainingVerificationDecision,
  TrainingVerificationFinding,
  TrainingVerificationFindings,
  TrainingConfidenceLevel,
  TrainingFoundationAnswer,
  TrainingHint,
  TrainingCardHints,
  TrainingHintRequest,
  TrainingTurnMode,
  TrainingTurnNote,
  TrainingTurnNotes,
  UiLocale,
} from "@mike/contracts";
import type { RouterProfileLists, Theme, TrainingMessageKind } from "@mike/client";
import { networkFailure } from "../lib/networkError";
import { sessionHandledError } from "../lib/sessionRefresh";
import {
  WORKSPACE_NOT_FOUND_CODE,
  announceWorkspaceGone,
} from "../lib/workspaceState";
import {
  reportApiFailure,
  reportError,
  reportNetworkFailure,
  type AddinOperation,
} from "../lib/errorReporting";
import type { ReasoningLevel } from "../lib/wordChatTypes";
import {
  SERVER_FAILURE_MESSAGE,
  createControlRequestRetryPolicy,
  reportedUpstreamMessage,
  firstUploadResult,
  uploadFilesWithSessionCore,
  type UploadOutcome,
  type UploadProgress,
} from "@mike/client";

export {
  UploadBatchError,
  failedUploadMessage,
} from "@mike/client";
export type {
  UploadOutcome,
  UploadProgress,
} from "@mike/client";

type AuthHeaderProvider = () => Promise<Record<string, string>>;

interface MikeApiClientConfig {
  baseUrl?: string;
  getAuthHeaders?: AuthHeaderProvider;
  fetchImpl?: typeof fetch;
}

interface ResolvedMikeApiClientConfig {
  baseUrl: string;
  getAuthHeaders: AuthHeaderProvider;
  fetchImpl: typeof fetch;
}

const isDev = process.env.NODE_ENV !== "production";
const devLog = (...args: Parameters<typeof console.log>): void => {
  if (isDev) console.log(...args);
};

/**
 * A non-ok HTTP response. Carries everything the UI needs to classify the
 * failure (`status`, `code`) and everything support needs to find it in the
 * logs (`requestId`). `message` is only ever safe-to-show text: the
 * backend's own 4xx `detail`, or a generic line for 5xx.
 */
export class MikeApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly reportingOwner?: typeof BACKEND_REPORTING_OWNER;

  constructor(args: {
    message: string;
    status: number;
    code?: string | null;
    requestId?: string | null;
    reportingOwner?: typeof BACKEND_REPORTING_OWNER;
  }) {
    super(args.message);
    this.name = "MikeApiError";
    this.status = args.status;
    this.code = args.code ?? null;
    this.requestId = args.requestId ?? null;
    this.reportingOwner = args.reportingOwner;
  }
}

export interface ParsedApiError {
  reportingOwner?: typeof BACKEND_REPORTING_OWNER;
  message: string;
  code: string | null;
  requestId: string | null;
}

/**
 * Turn a non-ok response body into the fields the UI shows. Pure, so the
 * rules ("never echo a 5xx body", "keep the backend's 4xx detail") can be
 * checked without a server.
 *
 * `message` falls back to `API error: <status>`, which `describeError`
 * recognises as "no usable text" and replaces with its own wording.
 */
export function parseApiErrorBody(args: {
  status: number;
  body: string;
  requestId?: string | null;
}): ParsedApiError {
  const generic = `API error: ${args.status}`;
  let code: string | null = null;
  let requestId = args.requestId ?? null;
  let detail: string | null = null;
  let reportingOwner: typeof BACKEND_REPORTING_OWNER | undefined;

  try {
    const parsed = JSON.parse(args.body) as {
      reporting_owner?: unknown;
      detail?: unknown;
      code?: unknown;
      request_id?: unknown;
      error?: { code?: unknown; message?: unknown; request_id?: unknown };
    };
    reportingOwner = parsed.reporting_owner === BACKEND_REPORTING_OWNER ? BACKEND_REPORTING_OWNER : undefined;
    code =
      typeof parsed.error?.code === "string"
        ? parsed.error.code
        : typeof parsed.code === "string"
          ? parsed.code
          : null;
    requestId =
      (typeof parsed.request_id === "string" ? parsed.request_id : null) ??
      (typeof parsed.error?.request_id === "string"
        ? parsed.error.request_id
        : null) ??
      requestId;
    detail =
      typeof parsed.error?.message === "string" && parsed.error.message
        ? parsed.error.message
        : typeof parsed.detail === "string" && parsed.detail
          ? parsed.detail
          : null;
  } catch {
    // A non-JSON body is a proxy or host page, never user-facing copy.
    detail = null;
  }

  return {
    ...(reportingOwner ? { reportingOwner } : {}),
    // 4xx detail is written for users by the backend. A 5xx body (a stack
    // trace, a proxy's HTML, a provider's complaint) never is: replace it,
    // with the fixed sentence for a code that has one (an outage to wait
    // out, a database the administrator must migrate).
    message:
      args.status >= 500
        ? (reportedUpstreamMessage(code) ?? SERVER_FAILURE_MESSAGE)
        : (detail ?? generic),
    code,
    requestId,
  };
}

let clientConfig: ResolvedMikeApiClientConfig = {
  baseUrl: "http://localhost:3001",
  getAuthHeaders: async () => ({}),
  // A wrapper keeps native fetch detached from the config object. Chromium
  // throws "Illegal invocation" when native fetch is called as a method.
  fetchImpl: (...args: Parameters<typeof fetch>) => fetch(...args),
};

export function configureMikeApiClient(config: MikeApiClientConfig): void {
  clientConfig = {
    baseUrl: config.baseUrl ?? clientConfig.baseUrl,
    getAuthHeaders: config.getAuthHeaders ?? clientConfig.getAuthHeaders,
    fetchImpl: config.fetchImpl ?? clientConfig.fetchImpl,
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return clientConfig.getAuthHeaders();
}

function apiUrl(path: string): string {
  return `${clientConfig.baseUrl}${path}`;
}

/**
 * Every request goes through here so a transport failure names the call that
 * failed instead of surfacing the host's bare "Load failed".
 */
async function sendRequest(
  url: string,
  init: RequestInit & { method?: string },
  operation?: AddinOperation,
): Promise<Response> {
  try {
    return await clientConfig.fetchImpl(url, init);
  } catch (error) {
    // Preserve cancellation identity for callers: a user stop, including a
    // signal aborted with a custom reason, is not a transport failure.
    if (init.signal?.aborted) {
      throw error;
    }
    reportNetworkFailure(error, { method: init.method ?? "GET", url, operation });
    throw networkFailure(error, { method: init.method ?? "GET", url });
  }
}

/**
 * Build the error for a non-ok response. Exported so every hand-rolled
 * fetch in the add-in (auth, word-chat) produces the same shape as the
 * typed client instead of a bespoke `new Error(status + body)`.
 */
export async function responseError(
  response: Response,
  path?: string,
  method = "GET",
  /** The user-level flow the request belonged to, for a 5xx's report. */
  operation?: AddinOperation,
): Promise<MikeApiError> {
  const text = await response.text().catch(() => "");
  const parsed = parseApiErrorBody({
    status: response.status,
    body: text,
    requestId: response.headers.get("x-request-id"),
  });
  devLog("[mike-api] non-ok response", {
    path: path ?? response.url,
    status: response.status,
    code: parsed.code,
    requestId: parsed.requestId,
    bodyPreview: text.slice(0, 200),
  });
  // A 401 the session layer already handled carries its own sentence: the
  // session toast or login gate said what happened, and the body's "Not
  // authenticated" would only contradict it.
  const handled = sessionHandledError(response);
  const apiError = new MikeApiError({
    status: response.status,
    code: handled?.code ?? parsed.code,
    requestId: parsed.requestId,
    message: handled?.message ?? parsed.message,
    reportingOwner: parsed.reportingOwner,
  });
  // Whichever list found out that the caller has left the organization the
  // pane is in, the workspace provider re-reads their organizations.
  if (response.status === 404 && parsed.code === WORKSPACE_NOT_FOUND_CODE) {
    announceWorkspaceGone();
  }
  // A 5xx is the server's fault and worth a report; 4xx are user-facing
  // outcomes (validation, permission) and stay out of failure reporting.
  if (response.status >= 500) {
    reportApiFailure({
      path: path ?? response.url,
      method,
      operation,
      status: response.status,
      code: parsed.code,
      requestId: parsed.requestId,
      error: apiError,
      reportingOwner: apiError.reportingOwner,
    });
  }
  return apiError;
}

async function apiRequest<T>(operation: AddinOperation, path: string, init?: RequestInit): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const { headers: initHeaders, ...restInit } = init ?? {};
  const response = await sendRequest(apiUrl(path), {
    cache: "no-store",
    ...restInit,
    headers: {
      Accept: "application/json",
      ...authHeaders,
      ...(initHeaders as Record<string, string> | undefined),
    },
  }, operation);

  if (!response.ok) {
    throw await responseError(response, path, restInit.method ?? "GET", operation);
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
 * Options every add-in upload entry point accepts, matching the web client so
 * a pane can follow progress and cancel a batch it no longer needs.
 */
export type UploadRequestOptions<T> = {
  onProgress?: (progress: UploadProgress<T>) => void;
  signal?: AbortSignal;
};

async function uploadSessionFiles<T>(args: {
  purpose:
    | "document_create"
    | "document_version_create"
    | "document_version_replace";
  destination: Record<string, unknown>;
  files: File[];
  onProgress?: (progress: UploadProgress<T>) => void;
  signal?: AbortSignal;
}): Promise<UploadOutcome<T>[]> {
  return uploadFilesWithSessionCore<T>({
    purpose: args.purpose,
    destination: args.destination,
    files: args.files.map((file) => ({ file })),
    onProgress: args.onProgress,
    signal: args.signal,
    transport: {
      apiRequest: <R>(path: string, init?: RequestInit) => apiRequest<R>("upload_session.control", path, init),
      fetchStorage: (...fetchArgs) => clientConfig.fetchImpl(...fetchArgs),
      // Nothing leaves the browser: the fixed-vocabulary tags (status,
      // storage_target) go to the console, where the operator can read them.
      reportStorageFailure: (error, report) => {
        console.warn("[upload] direct storage upload failed", report.tags);
        reportError(error, report);
      },
      shouldRetryControlRequest: createControlRequestRetryPolicy((error) =>
        error instanceof MikeApiError
          ? { status: error.status, code: error.code }
          : null,
      ),
    },
  });
}

/**
 * The workspace a list request is narrowed to: "personal" or an organization
 * id. The server checks membership and answers 404 `workspace_not_found` for
 * an organization the caller has left.
 */
export type RequestWorkspace = string;

/** The team organizations the caller belongs to, for the workspace menu. */
export interface Org {
  id: string;
  name: string;
}

export async function listOrgs(): Promise<Org[]> {
  return apiRequest<Org[]>("organizations.list", "/orgs");
}

export async function listProjects(pagination?: {
  limit?: number;
  offset?: number;
  workspace?: RequestWorkspace;
}): Promise<Project[]> {
  const params = new URLSearchParams({
    view: "summary",
    workspace: pagination?.workspace ?? PERSONAL_WORKSPACE,
  });
  if (pagination?.limit != null) {
    params.set("limit", String(pagination.limit));
  }
  if (pagination?.offset != null) {
    params.set("offset", String(pagination.offset));
  }
  return apiRequest<Project[]>("projects.manage", `/projects?${params.toString()}`);
}

/** GET /user/profile; each router's Model Selections may be absent on an older API. */
interface UserProfile extends Partial<RouterProfileLists> {
  /** The firm that created this account manages it: no Personal workspace. */
  personalWorkspaceDisabled?: boolean;
  displayName: string | null;
  organisation: string | null;
  messageCreditsUsed: number;
  creditsResetDate: string;
  creditsRemaining: number;
  tier: string;
  titleModel: string | null;
  tabularModel: string | null;
  lastSelectedChatModel: string | null;
  lastSelectedReasoningLevel: ReasoningLevel;
  mfaOnLogin: boolean;
  /** The profile's theme (Claro, Oscuro or Automático), which the web app also follows. */
  theme?: Theme;
  /** The interface language the user chose; null until they choose one. */
  uiLocale?: UiLocale | null;
  apiKeyStatus: ApiKeyStatus;
}

export async function getUserProfile(): Promise<UserProfile> {
  return apiRequest<UserProfile>("settings.profile", "/user/profile");
}

export async function updateLastSelectedChatModel(
  model: string,
): Promise<UserProfile> {
  return apiRequest<UserProfile>("chat.turn", "/user/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lastSelectedChatModel: model }),
    keepalive: true,
  });
}

/** Save the interface language; null goes back to following Word's. */
export async function updateUiLocale(
  uiLocale: UiLocale | null,
): Promise<UserProfile> {
  return apiRequest<UserProfile>("settings.profile", "/user/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uiLocale }),
  });
}

export async function updateLastSelectedReasoningLevel(
  reasoningLevel: ReasoningLevel,
): Promise<UserProfile> {
  return apiRequest<UserProfile>("settings.profile", "/user/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lastSelectedReasoningLevel: reasoningLevel }),
    keepalive: true,
  });
}


export async function getApiKeyStatus(): Promise<ApiKeyStatus> {
  return apiRequest<ApiKeyStatus>("settings.keys", "/user/api-keys");
}

/**
 * What the pane's active workspace can run on, as the web's model picker reads
 * it: the caller's own keys in Personal; in a firm, the server's `effective`
 * answer (the firm's keys plus the caller's own where the firm allows them).
 * `routerLists` is the firm's "model list" selections, null in Personal (the
 * profile holds those). The server still decides every request.
 */
export interface WorkspaceKeys {
  status: ApiKeyStatus;
  routerLists: Record<string, string[]> | null;
  /** Whether the caller may add the firm's keys (owners and administrators). */
  canManage: boolean;
  /** Whether the firm lets members' own AI keys serve where it has none. */
  allowPersonalAi: boolean;
  inOrganization: boolean;
}

interface OrgApiKeysAnswer {
  effective: ApiKeyStatus;
  effective_router_models?: Record<string, string[]>;
  can_manage?: boolean;
  allow_personal_keys?: { ai?: boolean };
}

export async function getWorkspaceKeys(
  workspace?: RequestWorkspace,
): Promise<WorkspaceKeys> {
  const orgId = workspaceOrgId(workspace);
  if (!orgId) {
    return {
      status: await getApiKeyStatus(),
      routerLists: null,
      canManage: false,
      allowPersonalAi: true,
      inOrganization: false,
    };
  }
  const answer = await apiRequest<OrgApiKeysAnswer>(
    "settings.keys",
    `/orgs/${encodeURIComponent(orgId)}/api-keys`,
  );
  return {
    status: answer.effective,
    routerLists: answer.effective_router_models ?? {},
    canManage: answer.can_manage === true,
    allowPersonalAi: answer.allow_personal_keys?.ai === true,
    inOrganization: true,
  };
}

export async function uploadStandaloneDocuments(
  files: File[],
  options?: UploadRequestOptions<Document> & { workspace?: RequestWorkspace },
): Promise<UploadOutcome<Document>[]> {
  // Filed in the workspace the pane is in, as a standalone web upload is.
  const orgId = workspaceOrgId(options?.workspace);
  return uploadSessionFiles<Document>({
    purpose: "document_create",
    destination: { scope: "standalone", ...(orgId ? { org_id: orgId } : {}) },
    files,
    onProgress: options?.onProgress,
    signal: options?.signal,
  });
}

type LibraryKind = "files" | "templates";

interface LibraryCollection {
  documents: Document[];
  folders: LibraryFolder[];
  documentsHasMore?: boolean;
}

export async function getLibrary(
  kind: LibraryKind,
  pagination?: { limit?: number; offset?: number; workspace?: RequestWorkspace },
): Promise<LibraryCollection> {
  const params = new URLSearchParams({
    workspace: pagination?.workspace ?? PERSONAL_WORKSPACE,
  });
  if (pagination?.limit != null) {
    params.set("limit", String(pagination.limit));
  }
  if (pagination?.offset != null) {
    params.set("offset", String(pagination.offset));
  }
  const query = params.toString();
  return apiRequest<LibraryCollection>(
    "documents.directory", `/library/${kind}${query ? `?${query}` : ""}`,
  );
}

export async function getLibraryFolderChildren(
  kind: LibraryKind,
  folderId: string,
  pagination?: { limit?: number; offset?: number; workspace?: RequestWorkspace },
): Promise<LibraryCollection> {
  const params = new URLSearchParams({
    parent_folder_id: folderId,
    workspace: pagination?.workspace ?? PERSONAL_WORKSPACE,
  });
  if (pagination?.limit != null) {
    params.set("limit", String(pagination.limit));
  }
  if (pagination?.offset != null) {
    params.set("offset", String(pagination.offset));
  }
  return apiRequest<LibraryCollection>("documents.directory", `/library/${kind}?${params.toString()}`);
}

export async function getProjectDirectoryLevel(
  projectId: string,
  options?: {
    parentFolderId?: string | null;
    limit?: number;
    offset?: number;
  },
): Promise<LibraryCollection> {
  const params = new URLSearchParams();
  if (options?.parentFolderId) {
    params.set("parent_folder_id", options.parentFolderId);
  }
  if (options?.limit != null) params.set("limit", String(options.limit));
  if (options?.offset != null) params.set("offset", String(options.offset));
  return apiRequest<LibraryCollection>(
    "projects.manage", `/projects/${projectId}/directory?${params.toString()}`,
  );
}

/**
 * The task pane's IANA time zone (e.g. "Europe/London"), sent with chat
 * requests so the assistant knows the user's local date and time.
 */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * LiTT training: the caller's stage for Word turns (a stage for every
 * practice area, in any organization). Only tells the composer what to show.
 */
export async function getWordTrainingStage(): Promise<"pasante" | "junior" | null> {
  const result = await apiRequest<{ stage: "pasante" | "junior" | null }>(
    "word_chat.turn",
    "/training/stage?surface=word",
  );
  return result.stage;
}

/**
 * LiTT training: what a Word turn owes the caller's mentor (a stage for every
 * practice area, in any organization). Only tells the composer what to show:
 * the approach for a pasante, and the thermometer mark when the server asks
 * for it (`confidence_required`, absent from servers older than layer 3), and
 * the hints and counterparty round open in `chatId` (`modes`).
 */
export async function getWordTrainingTurn(
  chatId?: string | null,
  storage: "cloud" | "local" = "cloud",
): Promise<{
  attemptRequired: boolean;
  confidenceRequired: boolean;
  /** Layer 3: the hints and counterparty round open now, counted from the chat's notes. */
  modes: TrainingTurnMode[];
  nextHintLevel: 1 | 2 | 3 | null;
  counterpartNextStep: 1 | 2 | 3 | null;
  /** A pasante may mark a message as a review task (the mentor can remove the option). */
  verificationAllowed: boolean;
  /** A pasante's level (1 or 2); undefined from a server older than the levels. */
  level?: 1 | 2 | null;
  /** Whether a criterion question in this chat owes the approach; undefined from an older server. */
  criterionAttemptOwed?: boolean;
}> {
  // The server offers no mode for a chat kept on the device (`storage=local`).
  const query = new URLSearchParams({ surface: "word", storage });
  if (chatId) query.set("chat_id", chatId);
  const result = await apiRequest<{
    stage: "pasante" | "junior" | null;
    confidence_required?: boolean;
    modes?: TrainingTurnMode[];
    next_hint_level?: 1 | 2 | 3 | null;
    counterpart_next_step?: 1 | 2 | 3 | null;
    verification_allowed?: boolean;
    level?: 1 | 2 | null;
    criterion_attempt_owed?: boolean;
  }>("word_chat.turn", `/training/stage?${query}`);
  const attemptRequired = result.stage === "pasante";
  return {
    attemptRequired,
    confidenceRequired: attemptRequired && result.confidence_required === true,
    modes: attemptRequired ? (result.modes ?? []) : [],
    nextHintLevel: result.next_hint_level ?? null,
    counterpartNextStep: result.counterpart_next_step ?? null,
    verificationAllowed: attemptRequired && result.verification_allowed === true,
    ...(result.level !== undefined ? { level: result.level } : {}),
    ...(result.criterion_attempt_owed !== undefined
      ? { criterionAttemptOwed: result.criterion_attempt_owed }
      : {}),
  };
}

/**
 * LiTT training: a pasante's private notes on a Word chat's turns. Only the
 * author and their current mentor can read them; any other caller, and a chat
 * with nothing to read, gets a uniform 404, which is "no notes" here.
 */
export async function getTrainingTurnNotes(
  chatId: string,
): Promise<TrainingTurnNote[]> {
  try {
    const result = await apiRequest<TrainingTurnNotes>(
      "training.read",
      `/training-notes/chats/${encodeURIComponent(chatId)}`,
    );
    return result.notes;
  } catch (error) {
    if (error instanceof MikeApiError && error.status === 404) return [];
    throw error;
  }
}

/**
 * LiTT training: the author's answer to the question about their basis,
 * saved in the note («Contestar aquí»). No model runs and no turn is made.
 */
export async function putFoundationAnswer(
  noteId: string,
  answer: string,
): Promise<TrainingFoundationAnswer> {
  return apiRequest<TrainingFoundationAnswer>(
    "training.read",
    `/training-notes/${encodeURIComponent(noteId)}/foundation-answer`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer }),
    },
  );
}

/** The hints the chat's card already gave, for a card opened again (a reload): shown again, the next rung goes on. */
export async function getTrainingCardHints(chatId: string): Promise<TrainingCardHints> {
  return apiRequest<TrainingCardHints>(
    "training.read",
    `/training-notes/chats/${encodeURIComponent(chatId)}/hints`,
  );
}

/**
 * LiTT training, «Pistas sin turno»: a hint asked from inside the card, the
 * same route the web uses. It is no chat turn (no message, no held answer);
 * the server counts it in the ladder of three. On the first question (no chat
 * yet) the server starts the cloud chat it is counted on and answers with its id.
 */
export async function askTrainingHint(
  body: TrainingHintRequest,
): Promise<TrainingHint> {
  return apiRequest<TrainingHint>("training.manage", "/training-notes/hints", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * LiTT training, «Modo de rendir cuentas»: a junior's accountability checks of
 * a Word chat's answers. The caller's own; a chat with none of theirs gets a
 * uniform 404, which is "none" here.
 */
export async function getChatBacking(
  chatId: string,
): Promise<TrainingBackingCheck[]> {
  try {
    const result = await apiRequest<TrainingChatBacking>(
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
  mark: TrainingBackingMark,
): Promise<TrainingBackingCheck> {
  return apiRequest<TrainingBackingCheck>(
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
 * decisions on them. A message with none stored (or one the caller may not
 * read) answers a uniform 404, which is "none" here.
 */
export async function getVerificationFindings(
  answerMessageId: string,
): Promise<TrainingVerificationFindings | null> {
  try {
    return await apiRequest<TrainingVerificationFindings>(
      "training.read",
      `/training/verification/findings?answer_message_id=${encodeURIComponent(answerMessageId)}`,
    );
  } catch (error) {
    if (error instanceof MikeApiError && error.status === 404) return null;
    throw error;
  }
}

/** The person decides one finding, with an optional note. */
export async function decideVerificationFinding(
  turnKindId: string,
  ordinal: number,
  change: { decision: TrainingVerificationDecision; note: string | null },
): Promise<TrainingVerificationFinding> {
  return apiRequest<TrainingVerificationFinding>(
    "training.read",
    `/training/verification/${encodeURIComponent(turnKindId)}/findings/${ordinal}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        change.note
          ? { decision: change.decision, note: change.note }
          : { decision: change.decision },
      ),
    },
  );
}

export async function streamWordChat(payload: {
  messages: {
    role: string;
    content: string;
    files?: { filename: string; document_id?: string }[];
    workflow?: { id: string; title: string };
    playbook?: { id: string; title: string };
  }[];
  chat_id?: string;
  model?: string;
  reasoning?: ReasoningLevel;
  document_context?: string;
  document_id: string;
  document_name: string;
  storage: "cloud" | "local";
  edit_apply_mode: "direct" | "approval";
  /** Declares that this pane executes client_tool_call frames. */
  client_tools?: boolean;
  /** LiTT training: a pasante's own approach; the server requires it. */
  attempt?: string;
  /** LiTT training: how sure they are of it, 1 to 4; the server requires it with the approach. */
  confidence?: TrainingConfidenceLevel;
  /** LiTT training: ask for a counterparty round; the server picks the turn. */
  training_mode?: TrainingTurnMode;
  /** LiTT training: a review task (`verification`) is sent without a position; absent is a judgment question. */
  message_kind?: TrainingMessageKind;
  /**
   * The workspace a new chat starts in. Only an organization is sent, as
   * `org_id`; a resumed chat keeps the workspace it was created in.
   */
  workspace?: RequestWorkspace;
  signal?: AbortSignal;
}): Promise<Response> {
  const { signal, workspace, ...rest } = payload;
  const orgId = workspaceOrgId(workspace);
  const body = orgId ? { ...rest, org_id: orgId } : rest;
  const authHeaders = await getAuthHeaders();
  return sendRequest(apiUrl("/word-chat"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...authHeaders,
    },
    body: JSON.stringify({ ...body, time_zone: browserTimeZone() }),
    signal,
  }, "word_chat.turn");
}

/**
 * Return channel for a client-executed tool call: posts the Office.js
 * outcome back to the backend tool loop that is awaiting it. 404 means the
 * call already expired (timeout or aborted stream) — callers should treat
 * that as a no-op, not a failure.
 */
export async function postWordChatToolResult(payload: {
  tool_call_id: string;
  result: unknown;
  signal?: AbortSignal;
}): Promise<void> {
  const { signal, ...body } = payload;
  await apiRequest<void>("word_chat.turn", "/word-chat/tool-result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Attach to a Word turn the server is generating (or has just finished):
 * frames with a sequence number >= `from` are replayed, then the live ones
 * follow until the turn ends. `from` is the last `id:` the pane applied plus
 * one; 1 means everything.
 */
export async function streamWordChatTurn(payload: {
  chatId: string;
  turnId: string;
  documentId: string;
  from?: number;
  signal?: AbortSignal;
}): Promise<Response> {
  const params = new URLSearchParams({
    document_id: payload.documentId,
    from: String(payload.from ?? 1),
  });
  return sendRequest(
    apiUrl(
      `/word-chat/${encodeURIComponent(payload.chatId)}/turn/` +
        `${encodeURIComponent(payload.turnId)}/stream?${params}`,
    ),
    {
      method: "GET",
      headers: { Accept: "text/event-stream", ...(await getAuthHeaders()) },
      signal: payload.signal,
    }, "word_chat.turn",
  );
}

/**
 * The one way to cut a Word answer short. Closing the pane's stream only
 * detaches it; the server keeps answering into the transcript.
 */
export async function stopWordChatTurn(payload: {
  chatId: string;
  turnId: string;
  documentId: string;
}): Promise<{ stopped: boolean; finished: boolean }> {
  const params = new URLSearchParams({ document_id: payload.documentId });
  return apiRequest<{ stopped: boolean; finished: boolean }>(
    "word_chat.turn", `/word-chat/${encodeURIComponent(payload.chatId)}/turn/` +
      `${encodeURIComponent(payload.turnId)}/stop?${params}`,
    { method: "POST" },
  );
}

/** Parse SSE data frames until the terminal `[DONE]` marker. */
export async function readSSE(
  response: Response,
  onEvent: (data: unknown) => void,
  options?: {
    signal?: AbortSignal;
    /**
     * The `id:` line preceding each record, before the record is handed to
     * `onEvent`. A server-owned turn numbers its frames so a pane that
     * reattaches can ask for the ones it has not seen (`from=<last id + 1>`).
     */
    onEventId?: (id: string) => void;
  },
): Promise<{ done: boolean }> {
  if (!response.body) {
    throw new Error("Response body is null — streaming not supported");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let cancellation: Promise<void> | null = null;
  const cancel = async (): Promise<void> => {
    cancellation ??= reader.cancel().catch(() => undefined);
    await cancellation;
  };

  const signal = options?.signal;
  const onAbort = (): void => {
    void cancel();
  };
  signal?.addEventListener("abort", onAbort);

  // An `id:` line applies to the record that follows it.
  let pendingId: string | null = null;
  const processLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (trimmed.startsWith("id:")) {
      pendingId = trimmed.slice(3).trim() || null;
      return false;
    }
    if (!trimmed.startsWith("data:")) return false;
    const data = trimmed.slice(5).trim();
    const id = pendingId;
    pendingId = null;
    if (data === "[DONE]") {
      if (id !== null) options?.onEventId?.(id);
      return true;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      // Ignore malformed transport noise rather than ending the stream.
      return false;
    }
    if (id !== null) options?.onEventId?.(id);
    // Callback failures are application errors, not malformed SSE. Let
    // them propagate so callers cannot silently lose a valid event.
    onEvent(parsed);
    return false;
  };

  try {
    if (signal?.aborted) return { done: false };
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) return { done: false };
      if (done) {
        buffer += decoder.decode();
        const lines = buffer.split("\n");
        return { done: lines.some(processLine) };
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (signal?.aborted) return { done: false };
        if (processLine(line)) return { done: true };
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await cancel();
  }
}

type WorkflowType = Workflow["metadata"]["type"];

export async function listQuickActions(
  workspace: RequestWorkspace = PERSONAL_WORKSPACE,
): Promise<import("../types").QuickAction[]> {
  const params = new URLSearchParams({ surface: "word", workspace });
  return apiRequest<import("../types").QuickAction[]>(
    "quick_actions.run", `/quick-actions?${params}`,
  );
}

export async function updateQuickAction(
  quickActionId: string,
  payload: {
    workflow_id?: string;
    name?: string;
    prompt?: string;
    document_upload?: boolean;
    surface?: import("../types").QuickAction["surface"];
    enabled?: boolean;
    sort_order?: number;
  },
): Promise<import("../types").QuickAction> {
  return apiRequest<import("../types").QuickAction>(
    "quick_actions.run", `/quick-actions/${quickActionId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export async function createQuickAction(payload: {
  workflow_id: string;
  name: string;
  prompt: string;
  document_upload: boolean;
  surface: import("../types").QuickAction["surface"];
  enabled?: boolean;
  sort_order?: number;
}): Promise<import("../types").QuickAction> {
  return apiRequest<import("../types").QuickAction>("quick_actions.run", "/quick-actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function listWorkflowAssets(
  workflowId: string,
): Promise<Document[]> {
  return apiRequest<Document[]>("workflows.run", `/workflows/${workflowId}/assets`);
}

export async function uploadWorkflowAssets(
  workflowId: string,
  files: File[],
  options?: UploadRequestOptions<Document>,
): Promise<UploadOutcome<Document>[]> {
  return uploadSessionFiles<Document>({
    purpose: "document_create",
    destination: { scope: "workflow", workflow_id: workflowId },
    files,
    onProgress: options?.onProgress,
    signal: options?.signal,
  });
}

export async function uploadWorkflowAssetVersion(
  assetId: string,
  file: File,
  options?: UploadRequestOptions<unknown>,
): Promise<unknown> {
  return firstUploadResult(
    await uploadSessionFiles<unknown>({
      purpose: "document_version_create",
      destination: { document_id: assetId, filename: file.name },
      files: [file],
      onProgress: options?.onProgress,
      signal: options?.signal,
    }),
  );
}

export async function getWorkflowAssetUrl(
  assetId: string,
): Promise<{ url: string; filename: string }> {
  return apiRequest<{ url: string; filename: string }>(
    "workflows.run", `/single-documents/${assetId}/url`,
  );
}

export async function deleteWorkflowAsset(
  workflowId: string,
  assetId: string,
): Promise<void> {
  await apiRequest("workflows.run", `/workflows/${workflowId}/assets/${assetId}`, {
    method: "DELETE",
  });
}

export async function listWorkflows(
  type: WorkflowType,
  workspace: RequestWorkspace = PERSONAL_WORKSPACE,
): Promise<Workflow[]> {
  const params = new URLSearchParams({ type, workspace });
  return apiRequest<Workflow[]>("workflows.run", `/workflows?${params}`);
}

/** Playbooks the user can run in the pane's workspace, like its workflows. */
export async function listPlaybooks(
  workspace: RequestWorkspace = PERSONAL_WORKSPACE,
): Promise<Playbook[]> {
  const params = new URLSearchParams({ workspace });
  return apiRequest<Playbook[]>("playbooks.save", `/playbooks?${params}`);
}

export async function createWorkflow(payload: {
  metadata: {
    title: string;
    type: "assistant" | "tabular";
    language?: string | null;
    practice?: string | null;
    jurisdictions?: string[] | null;
  };
  skill_md?: string;
  columns_config?: { index: number; name: string; prompt: string }[];
  /** The organization a workflow made in its workspace belongs to. */
  org_id?: string;
}): Promise<Workflow> {
  return apiRequest<Workflow>("workflows.run", "/workflows", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function updateWorkflow(
  workflowId: string,
  payload: {
    metadata?: {
      title?: string;
      language?: string | null;
      practice?: string | null;
      jurisdictions?: string[] | null;
    };
    skill_md?: string;
    columns_config?: { index: number; name: string; prompt: string }[];
  },
): Promise<Workflow> {
  return apiRequest<Workflow>("workflows.run", `/workflows/${workflowId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteWorkflow(workflowId: string): Promise<void> {
  await apiRequest("workflows.run", `/workflows/${workflowId}`, {
    method: "DELETE",
  });
}
