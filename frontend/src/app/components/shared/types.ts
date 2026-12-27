import type { AppTranslate } from "@/i18n/Translate";
import type {
  AssistantEvent as WireAssistantEvent,
  TrainingConfidenceLevel,
  TrainingTurnMode,
} from "@mike/contracts";
// Shared TypeScript types for Mike AI legal assistant
import type { TrainingMessageKind } from "@mike/client";

import type {
  SourceDocument,
  SourceDocumentQuote,
  SourceDocumentType,
  SourceSubdocument,
} from "@mike/contracts";
import type {
  AskInputItem as SharedAskInputItem,
  AskInputResponseItem as SharedAskInputResponseItem,
  AskInputsEvent as SharedAskInputsEvent,
} from "@mike/contracts";

export interface Folder {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  parent_folder_id: string | null;
  /** The creator's name and photo; the project directory carries them. */
  owner_display_name?: string | null;
  owner_profile_photo?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LibraryFolder {
  id: string;
  user_id: string;
  library_kind: "file" | "template";
  name: string;
  parent_folder_id: string | null;
  created_at: string;
  updated_at: string;
}

export type ResourceAccessScope = "private" | "shared" | "organization";

/**
 * Who may open an organization's project or skill without being named:
 * nobody ("private", the default) or every member of its organization.
 * A personal item is always "private"; it is shared by naming people.
 */
export type ContentVisibility = "private" | "organization";

export interface Project {
  id: string;
  /** The creator. Null once an org project outlives the account that made it. */
  user_id: string;
  /** Provenance only: "created by me". Authorization reads access_role. */
  is_owner?: boolean;
  /**
   * Server-computed project role for the caller, already merged
   * strongest-wins across the creator, direct-grant and organization
   * branches. Returned by the detail endpoint and by the list RPCs.
   */
  access_role?: "owner" | "editor" | "viewer";
  /** The caller's role in the owning organization, if the project has one. */
  org_role?: "owner" | "admin" | "member" | null;
  org_id?: string | null;
  /** Present on the detail payload; the lists carry `access_scope` instead. */
  visibility?: ContentVisibility;
  access_scope?: ResourceAccessScope;
  /**
   * Detail payload: the project belongs to a private matter (LiTT). Only the
   * matter's team can open it and it is never offered to the organization.
   */
  private_matter?: boolean;
  /** Detail payload: the id of the private matter the project belongs to. */
  matter_id?: string;
  /** Detail payload: that matter is marked as a retainer (it takes requests). */
  matter_retainer?: boolean;
  /** Detail payload: the caller's seat in that matter (null when they have none). */
  matter_role?: string | null;
  /** Detail payload: that matter holds requests, so it cannot stop being a retainer. */
  matter_has_requests?: boolean;
  /** Detail payload: the asunto has no matter and the caller may make it an iguala. */
  can_mark_retainer?: boolean;
  /** Detail payload: the caller is in training, so the iguala switch is explained, not offered. */
  retainer_in_training?: boolean;
  organization_name?: string | null;
  direct_grant_count?: number;
  owner_display_name?: string | null;
  owner_email?: string | null;
  /** The creator's photo; only the paginated overview list carries it. */
  owner_profile_photo?: string | null;
  /**
   * Everyone who can administer this project, with an address. The
   * permission-denied popup needs it: telling somebody they were refused
   * without saying who to ask is a dead end.
   */
  admin_contacts?: {
    user_id: string | null;
    email: string | null;
    display_name: string | null;
    source: "creator" | "grant" | "organization";
  }[];
  name: string;
  cm_number: string | null;
  practice: string | null;
  /** Whether this project's shared memory.md is active. */
  memory_enabled: boolean;
  /**
   * Donna's switch: every new request of the project is triaged. On by default;
   * absent in list rows, present in the project's detail (docs/request-triage.md).
   */
  donna_enabled?: boolean;
  created_at: string;
  updated_at: string;
  documents?: Document[];
  folders?: Folder[];
  document_count?: number;
  chat_count?: number;
  review_count?: number;
}

export interface Document {
  /** Server-computed permissions on GET /single-documents/:id; absent fails closed. */
  can_edit?: boolean;
  can_delete?: boolean;
  /** May save edits to the content (content.edit), also without having uploaded it. */
  can_edit_content?: boolean;
  id: string;
  user_id?: string;
  project_id: string | null;
  skill_id?: string | null;
  folder_id?: string | null;
  library_kind?: "file" | "template" | "skill_asset";
  library_folder_id?: string | null;
  filename: string;
  owner_email?: string | null;
  owner_display_name?: string | null;
  /** The creator's photo; the project directory carries it. */
  owner_profile_photo?: string | null;
  file_type: string | null; // pdf | docx | doc | xlsx | xlsm | xls | pptx | ppt
  storage_path: string | null;
  pdf_storage_path: string | null;
  size_bytes: number | null;
  page_count: number | null;
  /** PDF pages without a text layer; null for non-PDFs and unmeasured versions. */
  textless_page_count?: number | null;
  /** "processing" while a scan reading of the current version runs (the list row says so). */
  scan_reading?: "processing" | null;
  structure_tree: StructureNode[] | null;
  status: "pending" | "processing" | "ready" | "error";
  created_at: string | null;
  updated_at?: string | null;
  /** Stable id of the document version currently selected for this row. */
  current_version_id?: string | null;
  /** SHA-256 of the active version bytes; changes on in-place edits as well. */
  content_sha256?: string | null;
  /** Version number of the document row pointed to by current_version_id. */
  active_version_number?: number | null;
  /** Legacy: max version_number across assistant_edit rows, null if doc is unedited. */
  latest_version_number?: number | null;
  /** LiTT training: the active version is a pasante's, not approved for its current bytes; it may not leave LiTT. */
  training_held?: boolean;
}

export type PanelDocumentType = SourceDocumentType;
export type PanelDocumentQuote = SourceDocumentQuote;
export type PanelSubdocument = SourceSubdocument;
export type PanelDocument = SourceDocument;

export function isPanelDocument(value: unknown): value is PanelDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const document = value as Record<string, unknown>;
  return (
    typeof document.document_id === "string" &&
    typeof document.title === "string" &&
    ["docx", "pdf", "spreadsheet", "markdown", "image", "audio", "case", "legislation", "legal_research"].includes(
      String(document.type),
    ) &&
    Array.isArray(document.metadata) &&
    Array.isArray(document.quotes) &&
    (document.actions === undefined || Array.isArray(document.actions)) &&
    (document.subdocuments === undefined ||
      Array.isArray(document.subdocuments))
  );
}

export interface StructureNode {
  id: string;
  title: string;
  level: number;
  page_number: number | null;
  children: StructureNode[];
}

export interface Chat {
  id: string;
  /** True only for non-owner recipients of a standalone direct grant. */
  can_leave?: boolean;
  project_id: string | null;
  user_id: string;
  org_id?: string | null;
  creator_display_name?: string | null;
  /** The creator's photo; a project's chat list carries it. */
  creator_profile_photo?: string | null;
  project_name?: string | null;
  title: string | null;
  model?: string | null;
  reasoning_level?: Message["reasoning"] | null;
  created_at: string;
  updated_at?: string;
  /** Provenance only: "I started this thread". Authorization reads
   *  access_role — an admin's standing on a colleague's chat is there. */
  is_owner?: boolean;
  /**
   * Server-computed role for the caller ON THIS CHAT, already merged
   * strongest-wins across the creator, direct-grant and project branches.
   * Served by GET /chat/:chatId and by the project chat list.
   */
  access_role?: "owner" | "editor" | "viewer";
  /** Where the conversation was started; a missing value is the web. */
  origin?: "web" | "word" | "mcp";
  /** For a conversation started by a connected app: that app's name. */
  origin_label?: string | null;
}

export interface EditAnnotation {
  type?: "edit_data";
  kind?: "edit";
  edit_id: string;
  document_id: string;
  version_id: string;
  /** Per-document monotonic Vn for the edit's target version. */
  version_number?: number | null;
  change_id: string;
  del_w_id?: string;
  ins_w_id?: string;
  /** Every revision id the change carries in the file, when it has more than those two. */
  w_ids?: string[];
  deleted_text: string;
  inserted_text: string;
  context_before?: string;
  context_after?: string;
  /** The substitution widened to the whole word or figure, by the server, for the card; absent = show deleted/inserted as they are. */
  display_deleted?: string;
  display_inserted?: string;
  reason?: string;
  /** "gone": not found in a file from outside that became current; closed, decided by nobody. */
  status: "pending" | "accepted" | "rejected" | "gone";
}

/** How a change that is no longer pending ended. */
export type ClosedEditStatus = Exclude<EditAnnotation["status"], "pending">;

export type AskInputItem = SharedAskInputItem;
export type AskInputResponseItem = SharedAskInputResponseItem;
export type AskInputsEvent = SharedAskInputsEvent;

export type AskInputsResponseEvent = {
  type: "ask_inputs_response";
  assistant_message_id: string;
  ask_event_id: string;
  responses: AskInputResponseItem[];
};

type WireActivity<T extends WireAssistantEvent["type"]> = Extract<
  WireAssistantEvent,
  { type: T }
>;
type WireDelegation = WireActivity<"delegation">;
/** Client-only: the turn ended before this step reported a result. */
type Interruptible = { interrupted?: boolean };
export type AssistantEvent =
  | WireActivity<"text_card">
  | (WireActivity<"citations_recorded"> & { isStreaming?: boolean } & Interruptible)
  | (WireActivity<"doc_search"> & { isStreaming?: boolean } & Interruptible)
  | (WireActivity<"web_search"> & { isStreaming?: boolean } & Interruptible)
  | (WireActivity<"web_read"> & { isStreaming?: boolean } & Interruptible)
  | WireActivity<"web_sources">
  | WireActivity<"firm_criteria">
  | WireActivity<"stopped">
  | WireActivity<"response_details">
  | (Omit<WireDelegation, "events" | "status" | "model" | "effort"> & {
      events: AssistantEvent[];
      /** The rest arrive when the subagent finishes; a stopped run never gets them. */
      status?: WireDelegation["status"];
      model?: string;
      effort?: WireDelegation["effort"];
      isStreaming?: boolean;
      activity?: string;
    } & Interruptible)
  | (Omit<WireActivity<"reasoning">, "isStreaming"> & { isStreaming?: boolean })
  | (Omit<WireActivity<"error">, "safe_to_display"> & {
      safe_to_display?: boolean;
    })
  | {
      type: "tool_call_start";
      name: string;
      isStreaming?: boolean;
    }
  | (Omit<WireActivity<"mcp_tool_call">, "error" | "isStreaming"> & {
      error?: string;
      isStreaming?: boolean;
    } & Interruptible)
  | AskInputsEvent
  | AskInputsResponseEvent
  | { type: "thinking"; isStreaming?: boolean }
  | (Omit<
      WireActivity<"doc_read">,
      "document_id" | "version_id" | "version_number" | "isStreaming"
    > & {
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
      isStreaming?: boolean;
    } & Interruptible)
  | (Omit<
      WireActivity<"doc_find">,
      "document_id" | "version_id" | "version_number" | "isStreaming"
    > & {
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
      isStreaming?: boolean;
    } & Interruptible)
  | (Omit<
      WireActivity<"doc_created">,
      "document_id" | "version_id" | "version_number" | "isStreaming"
    > & {
      document_id?: string;
      version_id?: string;
      version_number?: number | null;
      isStreaming?: boolean;
      /** Client-only: the turn ended before this step reported a result. */
      interrupted?: boolean;
    })
  | WireActivity<"doc_download">
  | (Omit<
      WireActivity<"doc_replicated">,
      "copies" | "error" | "isStreaming"
    > & {
      copies?: {
        new_filename: string;
        document_id: string;
        version_id: string;
      }[];
      error?: string;
      isStreaming?: boolean;
      /** Client-only: the turn ended before this step reported a result. */
      interrupted?: boolean;
    })
  | WireActivity<"skill_applied">
  | (Omit<
      WireActivity<"doc_edited">,
      "version_number" | "annotations" | "error" | "isStreaming"
    > & {
      version_number?: number | null;
      annotations: EditAnnotation[];
      error?: string;
      isStreaming?: boolean;
      /** Client-only: the turn ended before this step reported a result. */
      interrupted?: boolean;
    })
  | (Omit<WireActivity<"case_opinions">, "document"> & {
      document?: PanelDocument;
    })
  | (Omit<WireActivity<"content">, "isStreaming"> & { isStreaming?: boolean });

export type CaseCitationQuote = {
  opinionId: number | null;
  type: string | null;
  author: string | null;
  quote: string;
  verification?: QuoteVerification;
};

export interface Message {
  id?: string;
  role: "user" | "assistant";
  content: string;
  files?: MessageFile[];
  skill?: { id: string; title: string };
  /** The playbook the user picked to run, shown as a pill. */
  playbook?: { id: string; title: string };
  /** A message a connected app wrote: the app's name when it did (empty when unknown). */
  fromApp?: { name: string | null };
  model?: string;
  /** LiTT: the credential chosen for a NEW conversation's first turn. */
  credential_ref?: string;
  reasoning?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * LiTT training: the approach a pasante wrote, carried with the message
   * only until its request is sent (the new-chat hand-off included). The
   * server keeps it as a private note; it is never read back or shown here.
   */
  attempt?: string;
  /**
   * LiTT training («Mientras LiTT trabaja»): the question goes first and the
   * stance follows (PUT /training-notes/turns/:messageId/attempt); the server
   * holds the answer until it is stored. Sent in place of `attempt`.
   */
  attempt_later?: boolean;
  /**
   * LiTT training («Mientras LiTT trabaja»): the server says this question's
   * held answer was lost before the stance was given (the run that held it
   * ended: a restart, its 4 h limit). Read from history only.
   */
  trainingAnswerLost?: boolean;
  /** LiTT training: the thermometer mark (1 to 4) that goes with `attempt`. */
  confidence?: TrainingConfidenceLevel;
  /** LiTT training: this turn is a round with the counterparty's lawyer; the server picks the turn. (A hint is never a turn.) */
  training_mode?: TrainingTurnMode;
  /**
   * LiTT training: the chat a hint on this first question started (the server
   * made it, empty and pinned). The question is sent into it instead of a new
   * one, so the hints already given stay on its ladder.
   */
  chat_id?: string;
  /**
   * LiTT training: this turn is a review task (`verification`), sent without a
   * position. Absent means a judgment question (`criterion`).
   */
  message_kind?: TrainingMessageKind;
  citations?: Citation[];
  /**
   * Citation numbers the automatic support check put in the low band, as the
   * server stored them (never a probability). Shown as «Revisar esta cita».
   */
  reviewRefs?: number[];
  events?: AssistantEvent[];
  /** Set when streaming failed; rendered as a red error block. */
  error?: string;
  /** The reader can no longer open the documents this answer was built from: it carries no text. */
  unreadable?: boolean;
  /** Why: access was lost, or the documents it was built from cannot be identified or no longer exist. */
  unreadableReason?: "no_access" | "source_unknown";
}

export type MessageFile = {
  filename: string;
  document_id?: string;
  version_id?: string | null;
  version_number?: number | null;
};

export interface CitationQuote {
  page?: number;
  quote: string;
}

export type QuoteVerification = {
  verified: boolean;
  /** With `verified: false`: the source text was not available, so the quote was never compared with it. */
  not_checked?: boolean;
  source_excerpt?: string;
  start_char?: number;
  end_char?: number;
};

export type DocumentCitationQuote = {
  page?: number | string;
  quote: string;
  verification?: QuoteVerification;
  /**
   * Spreadsheet citations are located by cell, not page: `sheet` is the
   * worksheet name and `cell` is an A1 address or range (e.g. "B7", "B7:C9").
   */
  sheet?: string;
  cell?: string;
};

export type DocumentCitation = {
  type: "citation_data";
  kind?: "document";
  ref: number;
  doc_id: string;
  document_id: string;
  version_id?: string | null;
  version_number?: number | null;
  filename: string;
  /** Legacy single-quote fields. Prefer `quotes` for new citations. */
  page?: number | string;
  quote: string;
  sheet?: string;
  cell?: string;
  quotes?: DocumentCitationQuote[];
  /** True only when every quote was matched against the source. */
  verified?: boolean;
  document?: PanelDocument;
};

export type CaseCitation = {
  type: "citation_data";
  kind: "case";
  ref: number;
  cluster_id: number;
  case_name?: string | null;
  citation?: string | null;
  url?: string | null;
  pdfUrl?: string | null;
  dateFiled?: string | null;
  quotes: CaseCitationQuote[];
  /** True only when every quote was matched against the opinion text. */
  verified?: boolean;
  document?: PanelDocument;
};

/**
 * A citation emitted by the assistant. Document citations have doc/page
 * anchors. Case citations anchor to an opinion cluster and include a quoted
 * opinion passage.
 */
export type Citation = DocumentCitation | CaseCitation;

export function panelDocumentType(filename: string): PanelDocumentType {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension === "docx" || extension === "doc") return "docx";
  if (extension === "xlsx" || extension === "xlsm" || extension === "xls") {
    return "spreadsheet";
  }
  return "pdf";
}

/**
 * Whether a citation of this file has a page to name: only a text read with page marks does, a PDF's and that of the old
 * .doc and .ppt, read through one (the server's `hasPageMarks`). Citations stored earlier say page 1 for any other file.
 */
export function isCitedByPage(filename: string): boolean {
  return ["pdf", "doc", "ppt"].includes(filename.split(".").pop()?.toLowerCase() ?? "");
}

function legacyCaseSubdocumentId(clusterId: number, opinionId: number): string {
  return `case:${clusterId}:opinion:${opinionId}`;
}

/**
 * The title a case citation gets when it names no case. It is stored data and
 * `mergePanelDocuments` compares against it, so it stays one English value;
 * the sidebar shows the real title once the case loads.
 */
// The sidebar shows `shared.types.caseTitle` in its place (AssistantSidePanel).
export const CASE_TITLE_FALLBACK = "Case";

export function panelDocumentFromCitation(
  citation: Citation,
  includeQuotes: boolean,
  t: AppTranslate,
): PanelDocument {
  if (citation.document) {
    if (!includeQuotes) return { ...citation.document, quotes: [] };
    const citationQuotes =
      citation.kind === "case"
        ? citation.quotes
        : getDocumentCitationQuotes(citation);
    return {
      ...citation.document,
      quotes: citation.document.quotes.map((stored, index) => {
        const verifiedQuote = citationQuotes[index];
        const quote =
          citation.kind === "case" || isCitedByPage(citation.filename)
            ? stored
            : { ...stored, target: { ...stored.target, page: undefined } };
        return verifiedQuote
          ? {
              ...quote,
              quote: verifiedQuote.quote,
              ...(verifiedQuote.verification
                ? { verification: verifiedQuote.verification }
                : {}),
            }
          : quote;
      }),
    };
  }
  if (citation.kind === "case") {
    const title = [citation.case_name, citation.citation]
      .filter(Boolean)
      .join(", ");
    return {
      document_id: `case:${citation.cluster_id}`,
      title: title || CASE_TITLE_FALLBACK,
      type: "case",
      metadata: citation.dateFiled
        ? [{ label: t("shared.types.date"), value: citation.dateFiled, format: "date" }]
        : [],
      actions: [
        ...(citation.pdfUrl
          ? [
              {
                type: "download" as const,
                url: citation.pdfUrl,
                label: t("shared.types.download"),
              },
            ]
          : []),
        ...(citation.url
          ? [
              {
                type: "link" as const,
                url: citation.url,
                label: t("shared.types.link"),
                title: t("shared.types.link"),
              },
            ]
          : []),
      ],
      quotes: includeQuotes
        ? citation.quotes.map((quote) => ({
            quote: quote.quote,
            ...(quote.verification ? { verification: quote.verification } : {}),
            target: {
              ...(typeof quote.opinionId === "number"
                ? {
                    subdocument_id: legacyCaseSubdocumentId(
                      citation.cluster_id,
                      quote.opinionId,
                    ),
                  }
                : {}),
            },
          }))
        : [],
    };
  }
  const quotes = getDocumentCitationQuotes(citation);
  return {
    document_id: citation.document_id,
    title: citation.filename,
    type: panelDocumentType(citation.filename),
    metadata: [],
    quotes: includeQuotes
      ? quotes.map((quote) => ({
          quote: quote.quote,
          ...(quote.verification ? { verification: quote.verification } : {}),
          target: {
            page: quote.page,
            ...(quote.sheet ? { sheet: quote.sheet } : {}),
            ...(quote.cell ? { cell: quote.cell } : {}),
          },
        }))
      : [],
    version_id: citation.version_id ?? null,
    version_number: citation.version_number ?? null,
  };
}

const PAGE_BREAK_SENTINEL = "[[PAGE_BREAK]]";

export function isSpreadsheetFilename(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase();
  return ext === "xlsx" || ext === "xlsm" || ext === "xls";
}

/**
 * Human-readable cell locator for a spreadsheet citation, e.g. "Sheet1!B7".
 * Falls back to whichever of `sheet`/`cell` is present.
 */
function formatCellLocator(sheet?: string, cell?: string): string {
  if (sheet && cell) return `${sheet}!${cell}`;
  return cell ?? sheet ?? "";
}

export function expandDocumentQuoteEntry(entry: {
  page?: number | string;
  quote: string;
}): CitationQuote[] {
  const rangeMatch =
    typeof entry.page === "string"
      ? entry.page.match(/^(\d+)\s*-\s*(\d+)$/)
      : null;
  if (rangeMatch && entry.quote.includes(PAGE_BREAK_SENTINEL)) {
    const startPage = parseInt(rangeMatch[1], 10);
    const endPage = parseInt(rangeMatch[2], 10);
    const [before, after] = entry.quote.split(PAGE_BREAK_SENTINEL);
    return [
      { page: startPage, quote: before.trim() },
      { page: endPage, quote: after.trim() },
    ].filter((e) => e.quote.length > 0);
  }
  const pageNum =
    typeof entry.page === "number"
      ? entry.page
      : parseInt(String(entry.page), 10);
  // With no page the viewer looks for the quote in the whole document.
  return [Number.isFinite(pageNum) ? { page: pageNum, quote: entry.quote } : { quote: entry.quote }];
}

function getDocumentCitationQuotes(a: Citation): DocumentCitationQuote[] {
  if (a.kind === "case") return [];
  const quotes = Array.isArray(a.quotes) && a.quotes.length
    ? a.quotes.filter((entry) => entry.quote.trim().length > 0)
    : [{ page: a.page, quote: a.quote, sheet: a.sheet, cell: a.cell }];
  return isCitedByPage(a.filename) ? quotes : quotes.map((entry) => ({ ...entry, page: undefined }));
}

/**
 * Format the page(s) of a citation for display, e.g. "Page 3" or "Page 41-42".
 * A source with no pages (Word, Markdown, a legal source) gives "" and the
 * caller omits the locator.
 */
export function formatCitationPage(a: Citation, t: AppTranslate): string {
  if (a.kind === "case") {
    return a.citation || a.case_name || t("shared.types.caseNumber", { id: a.cluster_id });
  }
  const quotes = getDocumentCitationQuotes(a);
  // Spreadsheets are located by cell, e.g. "Sheet1!B7" (or several).
  if (isSpreadsheetFilename(a.filename)) {
    const cells = Array.from(
      new Set(
        quotes.map((q) => formatCellLocator(q.sheet, q.cell)).filter(Boolean),
      ),
    );
    return cells.join(", ");
  }
  const pages = Array.from(
    new Set(quotes.map((q) => String(q.page ?? "")).filter(Boolean)),
  );
  if (pages.length > 1) return t("shared.types.pages", { pages: pages.join(", ") });
  return pages.length === 1 ? t("shared.types.page", { page: pages[0] }) : "";
}

/**
 * Reader-friendly version of a single raw quote: replaces [[PAGE_BREAK]] with
 * "...". Spreadsheet quotes now carry plain cell values, so no stripping.
 */
function cleanCitationQuoteText(rawQuote: string): string {
  return rawQuote.replaceAll(PAGE_BREAK_SENTINEL, "...");
}

/** Produce a reader-friendly version of the quote (replaces [[PAGE_BREAK]] with "..."). */
export function displayCitationQuote(a: Citation): string {
  if (a.kind === "case") {
    return a.quotes
      .map((q) => q.quote.replaceAll(PAGE_BREAK_SENTINEL, "..."))
      .join(" / ");
  }
  return getDocumentCitationQuotes(a)
    .map((q) => cleanCitationQuoteText(q.quote))
    .filter(Boolean)
    .join(" / ");
}

// Tabular Review

export type ColumnFormat =
  | "text"
  | "bulleted_list"
  | "number"
  | "currency"
  | "yes_no"
  | "date"
  | "tag"
  | "percentage"
  | "monetary_amount";

export interface ColumnConfig {
  index: number;
  name: string;
  prompt: string;
  format?: ColumnFormat;
  tags?: string[];
}

export interface TabularReview {
  id: string;
  project_id: string | null;
  /** Project label included with sidebar history results. */
  project_name?: string | null;
  user_id: string;
  org_id?: string | null;
  title: string | null;
  /** Model pinned to this review. Null only for legacy/unconfigured rows. */
  model?: string | null;
  columns_config: ColumnConfig[] | null;
  document_ids?: string[] | null;
  document_grouping?: "document" | "folder";
  skill_id: string | null;
  practice?: string | null;
  /** Server-set: true when the requesting user is the review's creator. */
  is_owner?: boolean;
  /** Server-set: true while another generation request holds the review lease. */
  is_running?: boolean;
  /** Every current row/column cell has a completed result. */
  is_complete?: boolean;
  /** Server-computed role for the caller, from the detail endpoint and the
   *  overview RPC alike. */
  access_role?: "owner" | "editor" | "viewer";
  owner_email?: string | null;
  owner_display_name?: string | null;
  /** The creator's photo; both review lists carry it. */
  owner_profile_photo?: string | null;
  created_at: string;
  updated_at: string;
  document_count?: number;
  /** Detail endpoint: documents in the review the caller cannot open. */
  hidden_document_count?: number;
}

export interface TabularCell {
  id: string;
  review_id: string;
  row_id: string;
  document_id: string | null;
  column_index: number;
  content: {
    summary: string;
    flag?: "green" | "grey" | "yellow" | "red";
    reasoning?: string;
  } | null;
  status: "pending" | "generating" | "done" | "error";
  /** Citation numbers of the cell the automatic check put in the low band. */
  review_refs?: number[];
  created_at: string;
}

export interface TabularReviewRow {
  id: string;
  review_id: string;
  label: string;
  row_type: "document" | "folder";
  folder_id: string | null;
  library_folder_id: string | null;
  document_id: string | null;
  sort_index: number;
  source_document_ids: string[];
}

// Skills

export interface SkillOpenSourceSubmission {
  id: string;
  status: "pending" | "approved" | "rejected";
  submitted_at: string;
  updated_at: string;
  reviewed_at?: string | null;
}

export interface OpenSourceSkillResponse extends SkillOpenSourceSubmission {
  mode: "created" | "updated";
}

export type OpenSourceSkillContributorMode = "named" | "anonymous";

export interface SkillContributor {
  name: string;
  organisation: string | null;
  role: string | null;
  linkedin: string | null;
}

export interface Skill {
  id: string;
  user_id: string | null;
  org_id?: string | null;
  /** Present on the detail payload; the lists carry `access_scope` instead. */
  visibility?: ContentVisibility;
  access_scope?: ResourceAccessScope;
  organization_name?: string | null;
  direct_grant_count?: number;
  metadata: {
    name?: string | null;
    title: string;
    description: string | null;
    type: "assistant" | "tabular";
    contributors: SkillContributor[];
    language: string;
    version: string | null;
    practice: string | null;
    jurisdictions: string[] | null;
  };
  skill_md: string | null;
  columns_config: ColumnConfig[] | null;
  is_system: boolean;
  is_default?: boolean;
  default_key?: string | null;
  created_at: string;
  shared_by_name?: string | null;
  allow_edit?: boolean;
  /** Publishing or unpublishing is the creator's or a firm owner's call. */
  allow_publish?: boolean;
  is_owner?: boolean;
  access_role?: "owner" | "editor" | "viewer";
  open_source_submission?: SkillOpenSourceSubmission | null;
}

export interface QuickAction {
  id: string;
  user_id: string;
  skill_id: string;
  name: string;
  prompt: string;
  document_upload: boolean;
  surface: "app" | "word";
  enabled: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  skill: { id: string; title: string };
}

export interface SkillAddon {
  id: string;
  addon_key: string;
  pack_key: string | null;
  pack_title: string | null;
  pack_description: string | null;
  pack_version: string | null;
  version: string | null;
  title: string;
  description: string | null;
  type: "assistant" | "tabular";
  prompt_md?: string | null;
  columns_config?: ColumnConfig[] | null;
  contributors: SkillContributor[];
  language: string;
  practice: string | null;
  jurisdictions: string[] | null;
  active: boolean;
  updated_at: string;
  assets?: {
    id: string;
    filename: string;
    file_type: string;
    size_bytes: number | null;
    created_at: string;
  }[];
}

// API helpers

/** A turn still generating into a chat, as served by GET /chat/:id. */
export interface ActiveAssistantTurn {
  id: string;
  /** Frames emitted so far; a client attaches from the next one it needs. */
  seq: number;
  /** The assistant row the answer is (or will be) stored in. */
  assistant_message_id: string;
}

export interface ChatDetailOut {
  chat: Chat;
  messages: Message[];
  /**
   * Set while the server is still generating an answer for this chat. A
   * client that has just loaded (a refresh, a second tab) attaches to it
   * instead of treating the hidden reservation as "no answer".
   */
  active_turn?: ActiveAssistantTurn | null;
}

export interface TabularReviewDetailOut {
  cell_revision?: string;
  review: TabularReview;
  cells: TabularCell[];
  rows: TabularReviewRow[];
  documents: Document[];
  /**
   * A generation the server is running *in this process*: present only while
   * the backend still holds the run's frames, which is what makes it
   * attachable (`?from=<seq + 1>`) and stoppable through
   * `POST /tabular-review/:id/generate/stop`. `review.is_running` is the
   * weaker database lease, which an async or another replica's run also holds.
   */
  active_generation?: { id: string; seq: number } | null;
}
