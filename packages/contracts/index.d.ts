/** Boundary that has taken responsibility for reporting or handling a failure. */
export type ReportingOwner = "backend";

// Authored wire contracts. No server, browser, UI or storage dependencies.

export type TabularReviewHistoryStatus = {
  id: string;
  is_running: boolean;
  is_complete: boolean;
  updated_at?: string;
  title?: string | null;
  project_id?: string | null;
  org_id?: string | null;
};

export type SourceDocumentType =
  | "docx"
  | "pdf"
  | "spreadsheet"
  | "markdown"
  | "case"
  | "legislation"
  | "legal_research"
  | "image"
  | "audio";

/** What the firm's key read from a picture or heard in a voice note, or why it did not (docs/media.md). */
export type DocumentMedia = {
  kind: "image" | "audio";
  status: "processing" | "ready" | "unread" | "untranscribed" | "failed";
  reason:
    | "no_firm"
    | "no_donna_model"
    | "no_firm_key"
    | "no_vision"
    | "no_transcription_key"
    | "too_large"
    | "daily_cap"
    | "held"
    | "provider_error"
    | null;
  provider: string | null;
  /** The reading or the transcript (with its label), or the line that says why there is none; null while processing. */
  text: string | null;
  /** The reason it was left unread was about the firm's setup and no longer holds: a new version would be read. */
  outdated?: true;
  /** The firm whose settings this reader can change (an owner or admin of the document's firm). */
  settings_org_id?: string;
};

export type SourceDocumentMetadata = {
  label: string;
  value: string;
  format?: "date";
};

export type SourceDocumentAction = {
  type: "download" | "link";
  url: string;
  /** Absent on a legal source's link: the client words it (official or not). */
  label?: string;
  title?: string;
};

export type SourceDocumentQuote = {
  quote: string;
  verification?: {
    verified: boolean;
    source_excerpt?: string;
    start_char?: number;
    end_char?: number;
  };
  target: {
    page?: number | string;
    sheet?: string;
    cell?: string;
    subdocument_id?: string;
  };
};

export type SourceSubdocument = {
  document_id: string;
  title: string;
  type: "html";
  html?: string | null;
  text?: string | null;
};

/**
 * What a citation of a legal source (docs/connectors.md) records besides its
 * reference: how it was looked up and what the source said about its validity.
 * Never the text of the source, which is read again when the citation opens.
 */
export type LegalSourceCitationInfo = {
  /** Registry id of the source, for example `contextlex-mx`. */
  source: string;
  kind: "provision" | "jurisprudence";
  /** What was sent to look it up. */
  searched?: string;
  /** The law and the provision, as the source names them, for the end-of-turn check. */
  work?: string;
  eid?: string;
  /** The date asked for, when the lookup named one. */
  as_of?: string;
  /** When LiTT asked the source. */
  consulted_at: string;
  effective_from?: string | null;
  effective_to?: string | null;
  published_at?: string | null;
  /** The source did not accredit when the text took effect. */
  validity_unaccredited?: boolean;
  /** The link in `actions` is the source's official publication. */
  official_link?: boolean;
  /** The source's own warnings about this text, as it sent them. */
  warnings?: string[];
  /** What the check made at the end of the turn found. */
  check?: "valid" | "repealed" | "without_text" | "not_found" | "unchecked";
};

export type SourceDocument = {
  document_id: string;
  title: string;
  type: SourceDocumentType;
  legal_source?: LegalSourceCitationInfo;
  /**
   * The source provider that issued the document (`contextlex_mx`), when it
   * was read from a provider rather than uploaded. Absent on uploads.
   */
  provider?: string;
  /** How the provider's quotes were verified; drives how the panel highlights them. */
  quote_verification?: "exact" | "fuzzy";
  metadata: SourceDocumentMetadata[];
  actions?: SourceDocumentAction[];
  quotes: SourceDocumentQuote[];
  subdocuments?: SourceSubdocument[];
  version_id?: string | null;
  version_number?: number | null;
};

/**
 * Per-quote verification result. `start_char`/`end_char` index into the
 * EXTRACTED source text (not the raw file bytes) and are only present for
 * single-segment quotes that matched.
 */
export type QuoteVerification = {
  verified: boolean;
  /** With `verified: false`: the source text was not available, so the quote was never compared with it. */
  not_checked?: boolean;
  start_char?: number;
  end_char?: number;
  source_excerpt?: string;
};

// ---------------------------------------------------------------------------
// Event / annotation types (shared between toolDispatcher and streaming)
// ---------------------------------------------------------------------------

export type AskInputOption = {
  value: string;
};

export type AskInputItem =
  | {
      id: string;
      kind: "choice";
      question: string;
      options: AskInputOption[];
      allow_other: boolean;
      other_label: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "multi_choice";
      question: string;
      options: AskInputOption[];
      allow_other: boolean;
      other_label: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "text";
      question: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "documents";
      document_types: string[];
      response_prefix?: string;
    }
  | ConnectorApprovalItem;

/**
 * A connector write the server paused for the user's approval. The server
 * creates these items, never the model's ask_inputs tool, and on approval it
 * runs the stored `action` from the persisted event — the client supplies
 * only the decision.
 */
export type ConnectorApprovalItem = {
  id: string;
  kind: "approval";
  connector_name: string;
  /** Tool name as the model called it. */
  tool_name: string;
  /** Human-readable action label, e.g. "Send email". */
  title: string;
  /** Arguments that run on approval, shown for review. */
  arguments: Record<string, unknown>;
  /** Current state the action changes, when the connector can read it. */
  before?: unknown;
  /** Account the action runs as, when known. */
  account?: string;
  /** Title of the delegated task that asked for this action, if a subagent did. */
  requested_by?: string;
  /** Server-side binding to the connection that was reviewed. */
  binding: ConnectorApprovalBinding;
};

export type ConnectorApprovalBinding =
  | {
      type: "mcp";
      connector_id: string;
      tool_id: string;
      /** Absent on legacy approvals, which must be reviewed again. */
      connection_fingerprint?: string;
    }
  | {
      type: "google";
      provider: GoogleWorkspaceProvider | "google-drive";
      grant_id: string;
      etag?: string;
    };

export type AskInputsEvent = {
  type: "ask_inputs";
  /** Stable identity for this particular prompt within its assistant message. */
  event_id: string;
  items: AskInputItem[];
};

export type AskInputResponseItem =
  | {
      id: string;
      kind: "choice";
      question: string;
      answer?: string;
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "multi_choice";
      question: string;
      answers?: string[];
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "text";
      question: string;
      answer?: string;
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "documents";
      filenames: string[];
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "approval";
      decision: "approve" | "reject";
    };

export type AskInputsResponseRequest = {
  /** Durable assistant row that contains the unanswered ask_inputs event. */
  assistant_message_id: string;
  /** The exact ask_inputs event being answered. */
  ask_event_id: string;
  responses: AskInputResponseItem[];
};

export type EditAnnotation = {
  kind: "edit";
  edit_id: string;
  document_id: string;
  version_id: string;
  version_number?: number | null;
  change_id: string;
  del_w_id?: string;
  ins_w_id?: string;
  /** Every revision id the change carries in the file, when it has more than those two (a paragraph's mark and its words). */
  w_ids?: string[];
  deleted_text: string;
  inserted_text: string;
  context_before: string;
  context_after: string;
  /** The substitution widened to the whole word or figure, by the rewriter, for the card; absent = show deleted/inserted as they are. */
  display_deleted?: string;
  display_inserted?: string;
  reason?: string;
  /** "gone": not found in a file from outside that became current; closed, decided by nobody. */
  status: "pending" | "accepted" | "rejected" | "gone";
};

/**
 * The numbers of a change's marks as a card had them. A decision taken in the document itself sends them
 * (`card_marks` of the accept and reject routes), so it is never recorded on a change they no longer name.
 */
export type EditCardMarks = { del_w_id: string | null; ins_w_id: string | null };

export type McpToolEvent = {
  type: "mcp_tool_call";
  connector_id: string;
  connector_name: string;
  tool_name: string;
  /** Human-readable tool label from the connector, when it provides one. */
  tool_title?: string;
  openai_tool_name: string;
  status: "ok" | "error";
  error?: string;
  /** The approval item this call ran for, when it needed the user's approval. */
  approval_id?: string;
  /** Bounded tool output replayed to the model after an approved call. */
  result?: string;
  /** The legal source (docs/connectors.md) this call went to, set by the server. */
  legal_source?: string;
  /** What was searched, as sent to the legal source, shown beside the answer. */
  searched?: string;
  /**
   * Why a legal source could not answer, set by the server so the answer
   * carries the unverified label whatever the model writes.
   */
  failure?: LegalSourceFailure;
};

export type LegalSourceFailure = "not_connected" | "quota" | "failed";

/**
 * «Revisar fundamentos»: one citation of a document as ContextLex MX's
 * `review_foundations` read it. The article's text is never part of it: the
 * panel reads it again with the viewer's own connection (`document_id`).
 */
export type ReviewedFoundation = {
  id: number;
  /** The citation as the document wrote it. */
  citation: string;
  status: "verified" | "misattributed" | "not_found" | "ambiguous" | "not_in_corpus";
  /** The law the citation resolved to. */
  law: string | null;
  /** The article's label, e.g. "Artículo 27". */
  article: string | null;
  /** The text version read: valid since, and whether it differs from today's. */
  version: { effective_from: string | null; differs_from_current: boolean } | null;
  /** Whether the article supports the clause; `not_checked` when no judgment ran. */
  verdict: "yes" | "no" | "doubtful" | "not_checked";
  confidence: number | null;
  /** A person must read this citation. */
  review: boolean;
  /** Opens the article in the document panel (a legal source document id). */
  document_id: string | null;
};

export type ReviewFoundationsResult =
  | {
      status: "reviewed";
      /** Characters of the document that were sent. */
      characters: number;
      needs_review: number;
      /** ContextLex MX judged only some citations (time budget or no judgment model). */
      partial: boolean;
      citations: ReviewedFoundation[];
    }
  | { status: "unavailable"; failure: LegalSourceFailure };

export type ReviewFoundationsAvailability = { available: boolean };

export type WebSource = { url: string; title?: string };

export type WebToolErrorCode =
  /** Mike's search has no key for the chosen search service. */
  | "not_configured"
  /** The search API refused the key: invalid, or its plan does not cover the request. */
  | "rejected"
  /** No search backend could run, or the model provider refused its own search. */
  | "unavailable"
  /** The page could not be read: a blocked address, an unsupported type, a failed fetch. */
  | "unreadable"
  | "failed";

/**
 * Web activity in a turn. A search done by the model provider and one done
 * by Mike's own search look the same.
 */
export type WebToolEvent =
  | {
      type: "web_search";
      search_id: string;
      query: string;
      results: WebSource[];
      error?: string;
      error_code?: WebToolErrorCode;
    }
  | {
      type: "web_read";
      read_id: string;
      url: string;
      title?: string;
      error?: string;
      error_code?: WebToolErrorCode;
    }
  /**
   * Pages the answer cites, as reported by the model provider. No longer
   * produced; answers saved before then still carry it.
   */
  | { type: "web_sources"; sources: WebSource[] };

export type DelegationEffort = "quick" | "standard" | "deep";

/**
 * LiTT: a named model route a user lets chat subagents run on (Settings >
 * Subagents). The agent only sees `name` and `description`.
 */
export type SubagentRoute = {
  name: string;
  description: string;
  model: string;
  reasoning?: string;
  /**
   * Set on read when the model left the catalog: the route is kept, and a
   * subagent sent to it fails instead of running on another model. Never stored.
   */
  unavailable?: true;
};

/** A user's routes, in their order, and the one a task without a route uses. */
export type SubagentRoutes = { routes: SubagentRoute[]; default: string | null };

/**
 * One delegated task: a subagent's own steps and the brief it returned to the
 * assistant. The brief keeps the subagent's citation markers; the assistant
 * re-cites anything it relies on.
 */
export type DelegationEvent = {
  type: "delegation";
  delegation_id: string;
  continued_from?: string;
  title: string;
  task: string;
  /**
   * `incomplete`: stopped by its time or token budget; the brief is partial.
   * `needs_input`: paused to ask `question` or for `approval_ids`.
   */
  status: "completed" | "incomplete" | "needs_input" | "failed" | "cancelled";
  brief?: string;
  question?: string;
  /** Approval items, held by the answer, that this paused subagent waits on. */
  approval_ids?: string[];
  events: AssistantEvent[];
  /** The user's route the subagent ran on; absent when it used the chat's model. */
  route?: string;
  /** The provider of `model`. Older runs did not record it. */
  provider?: string;
  model: string;
  effort: DelegationEffort;
  /** The reasoning level the subagent ran at. Older runs did not record it. */
  reasoning?: string;
  /** The tokens its effort allowed. Older runs did not record it. */
  token_budget?: number;
  usage?: { input_tokens: number; output_tokens: number };
  /**
   * Why its route could not run (a missing or revoked key, a model the
   * organization does not allow), from the server's own checks. Nothing ran.
   */
  route_unavailable?: string;
};

/**
 * What an answer ran on, sent once at its end: the model, the reasoning level
 * it was asked for, and the tokens the assistant itself used (each subagent
 * reports its own on its delegation event). Shown only when the user turns on
 * Settings > Features > Response details.
 */
export type ResponseDetailsEvent = {
  type: "response_details";
  model: string;
  reasoning?: string;
  usage?: { input_tokens: number; output_tokens: number; cache_read_tokens?: number; cache_write_tokens?: number };
};

export type DocumentSearchErrorCode =
  | "schema_out_of_date"
  | "invalid_search"
  | "search_timeout"
  | "search_unavailable"
  | "internal_error";

/** One scoped text search; counts describe this page, not every matching document. */
export type DocumentSearchEvent = {
  type: "doc_search";
  search_id: string;
  scope: string;
  query: string;
  offset: number;
  match_count?: number;
  /** The documents whose text or names the search returned; absent on searches stored before it was recorded. */
  document_ids?: string[];
  next_offset?: number | null;
  coverage?: {
    total_versions: number;
    indexed_versions: number;
    pending_versions: number;
    failed_versions: number;
    versions_needing_ocr: number;
  };
  /** Safe, user-facing failure message. No result count is supplied on failure. */
  error?: string;
  error_code?: DocumentSearchErrorCode;
};

export type TextCardEvent = {
  type: "text_card";
  card_id: string;
  title: string;
  /** Literal, copy-ready text. Whitespace and line breaks are significant. */
  text: string;
};

/**
 * One cite_sources call: the citations the answer recorded before it was
 * written. The citations themselves travel on the answer's citations.
 */
export type CitationsRecordedEvent = {
  type: "citations_recorded";
  /** Previously recorded refs this call removed. */
  removed_refs?: number[];
  /** The refs this call recorded, in ref order. */
  refs: number[];
  /**
   * What those refs cite, once each: a document's filename or a case's name,
   * its type, and the first ref citing it (whose citation opens it).
   */
  sources: { name: string; type: SourceDocumentType; ref: number }[];
  /** Quotes the check could not find in their source. */
  quotes_not_found: number;
  /** Entries the call refused (unknown document, malformed entry). */
  rejected: number;
  /** The turn stopped before the call reported its result. */
  interrupted?: boolean;
};

export type AssistantEvent =
  | TextCardEvent
  | CitationsRecordedEvent
  | DocumentSearchEvent
  | { type: "reasoning"; text: string }
  | AskInputsEvent
  | {
      type: "ask_inputs_response";
      assistant_message_id: string;
      ask_event_id: string;
      responses: AskInputResponseItem[];
      /** User who supplied this continuation, for scoped-memory attribution. */
      author_user_id?: string;
      /** Immutable evidence time used by memory wipe/enable cutoffs. */
      recorded_at?: string;
      /**
       * The documents picked in answer, kept so later turns in the chat can
       * still read them. Each is checked for access when a turn loads it.
       */
      document_ids?: string[];
    }
  | {
      type: "doc_read";
      filename: string;
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
    }
  | {
      type: "doc_find";
      filename: string;
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
      query: string;
      total_matches: number;
    }
  | {
      type: "doc_created";
      filename: string;
      download_url: string;
      /** A pasante's unapproved version (docs/training.md): the card offers no download. */
      training_held?: boolean;
      document_id?: string;
      version_id?: string;
      version_number?: number | null;
    }
  | { type: "doc_download"; filename: string; download_url: string }
  | {
      type: "doc_replicated";
      /** Source document being copied. */
      filename: string;
      count: number;
      copies: {
        new_filename: string;
        document_id: string;
        version_id: string;
      }[];
    }
  | { type: "skill_applied"; skill_id: string; title: string; shared?: boolean }
  | {
      type: "doc_edited";
      filename: string;
      document_id: string;
      version_id: string;
      /** Per-document monotonic Vn; null if backend couldn't determine it. */
      version_number: number | null;
      download_url: string;
      /** A pasante's unapproved version (docs/training.md): the card offers no download. */
      training_held?: boolean;
      annotations: EditAnnotation[];
      /** The version that was current before this turn's first edit of the document: «Volver a la versión anterior» restores it. */
      previous_version_id?: string;
      /** Tracked format changes made in this call: they have no `document_edits` row, the person decides them in the viewer. */
      format_changes?: number;
    }
  | McpToolEvent
  | WebToolEvent
  | FirmCriteriaEvent
  | DelegationEvent
  | ResponseDetailsEvent
  | {
      type: "case_opinions";
      cluster_id: number;
      document: SourceDocument;
    }
  | { type: "content"; text: string }
  /** The user pressed Stop. A mark, not a sentence: each client words it itself. */
  | { type: "stopped" }
  | {
      /**
       * Placement marker for one edit a client tool proposed, spliced into
       * the event stream exactly where the tool call landed between content
       * blocks. `persistWordDocumentEdits` upserts it into the canonical
       * `word_document_edits` row and swaps it for a `word_edit_ref` — the
       * same normalization the `<EDITS>` protocol's blocks go through, so
       * both channels produce identical persisted history.
       */
      type: "word_edit_block";
      block_index: number;
      original_text: string;
      replacement_text: string;
      formats: string[];
      occurrence: "all" | null;
      reason: string | null;
    }
  | {
      type: "error";
      message: string;
      safe_to_display?: boolean;
      /**
       * Machine-readable cause, when the client can offer a specific remedy.
       * "invalid_api_key": the provider rejected the caller's key.
       * "provider_account_refused": the provider refused the account behind
       * a key the user or their organization owns (out of credits, a model
       * or plan it lacks); only that owner can fix it.
       */
      code?: AssistantErrorCode;
      /**
       * The server's request id for the turn that failed (also the
       * X-Request-ID header), so a user can quote it to support. Only on the
       * terminal error frame a route writes; never on a persisted event.
       */
      request_id?: string;
      /** Reporting responsibility, not confirmation of telemetry delivery. Absent on older servers. */
      reporting_owner?: ReportingOwner;
    };

export type AssistantErrorCode = "invalid_api_key" | "provider_account_refused";

export type WordEditApplyMode = "direct" | "approval";

export interface WordDocumentEdit {
  id: string;
  messageId: string;
  blockIndex: number;
  originalText: string;
  replacementText: string;
  formats: string[];
  occurrence?: "all";
  reason?: string;
  applyMode: "direct" | "approval";
  applyStatus: "proposed" | "applied" | "unmanaged" | "failed";
  resolutionStatus?: WordEditResolutionStatus;
  matchedOccurrences?: number;
  appliedOccurrences?: number;
  errorCode?: string;
  errorMessage?: string;
}

export type WordEditResolutionStatus = "accepted" | "rejected";

/** Explicit Google service connections are independent of Mike sign-in. */
export type GoogleWorkspaceProvider = 'gmail' | 'google-calendar';
export interface GoogleDriveStatus {
    configured: boolean;
    /**
     * False when the operator switched Drive off for the deployment
     * (GOOGLE_WORKSPACE_DISABLED_PROVIDERS): Discover does not offer it, new
     * connections and Picker sessions are refused, and the assistant has none
     * of its tools.
     */
    available: boolean;
    schemaReady?: boolean;
    connected: boolean;
    scope: string | null;
    enabled: boolean;
    /** A Drive write scope (drive.file or legacy full drive) was granted and connection binding is available. */
    writeEnabled: boolean;
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    grantId?: string;
    /** Absent for connections made before the account was recorded. */
    accountEmail?: string;
    /**
     * Add files from Google Drive can be offered: the server has the Picker's
     * browser key and app id, and the connection (if any) holds the per-file
     * drive.file scope rather than a legacy whole-Drive one.
     */
    pickerAvailable: boolean;
    tools: NativeConnectorTool[];
    redirectUri?: string | null;
}
/** What the browser needs to open the Google Picker; never a refresh token. */
export interface GoogleDrivePickerSession {
    /** Short-lived drive.file access token. */
    accessToken: string;
    expiresAt: string;
    /** Google Cloud project number; picked files are granted to this app. */
    appId: string;
    /** Browser API key restricted to the Google Picker and Google Drive APIs. */
    developerKey: string;
}
export interface GoogleWorkspaceStatus {
    configured: boolean;
    /**
     * False when the operator switched this service off for the deployment
     * (GOOGLE_WORKSPACE_DISABLED_PROVIDERS): Discover does not offer it, new
     * connections are refused, and the assistant has none of its tools.
     */
    available: boolean;
    schemaReady: boolean;
    connected: boolean;
    /** Google granted write access; false when the user or an admin withheld it. */
    writeEnabled: boolean;
    /** Whether the assistant may use this connection at all. */
    enabled: boolean;
    /** Whether each write action waits for the user's approval in the conversation. */
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    tools: NativeConnectorTool[];
    grantId?: string;
    accountEmail?: string;
    redirectUri: string | null;
}
/** A built-in connector tool and whether the user has switched it on. */
export interface NativeConnectorTool {
    name: string;
    title: string;
    description: string;
    write: boolean;
    enabled: boolean;
}

/** Organization departure preview: only public transfer items expose titles. */
export interface OrgMemberHandover {
    sharedChats: number;
    sharedReviews: number;
    sharedDocuments: number;
    projects: { id: string; title: string }[];
    skills: { id: string; title: string }[];
    privateProjects: number;
    privateSkills: number;
    chats: number;
    reviews: number;
    documents: number;
    /** Said to an owner or admin when there are projects to hand over: people in training, never offered to carry them. */
    in_training_user_ids?: string[];
}

export type OrgPrivateContentKind = "project" | "skill" | "chat" | "tabular_review" | "document";
export interface OrgPrivateContentItem {
    kind: OrgPrivateContentKind;
    item_id: string;
    title: string | null;
    user_id: string | null;
    display_name: string | null;
    email: string | null;
    has_access: boolean;
}
export interface OrgPrivateContentPage {
    items: OrgPrivateContentItem[];
    nextOffset: number | null;
}

/** Owner-only recovery list; these items are excluded from normal access. */
export interface OrgDepartureArchive {
    id: string;
    kind: "project" | "skill" | "chat" | "tabular_review" | "document";
    item_id: string;
    title: string;
    archived_at: string;
    expires_at: string;
}
export interface OrgDepartureArchivePage {
    items: OrgDepartureArchive[];
    nextOffset: number | null;
}
/** An archived item as the Departed members view lists it. */
export interface OrgDepartureItem extends OrgDepartureArchive {
    /** What a project or skill holds; absent for the other kinds. */
    contents?: { documents: number; chats: number; tabular_reviews: number };
}
/** The archived work one member left behind when they departed. */
export interface OrgDeparture {
    /** Identifies the departure for as long as any of its work is archived. */
    key: string;
    /** Null once the departed account has been deleted. */
    member: {
        user_id: string;
        display_name: string | null;
        email: string | null;
    } | null;
    departed_at: string;
    /** When the earliest of its items is permanently deleted. */
    expires_at: string;
    items: OrgDepartureItem[];
}
/** Soonest deletion first. `truncated` when there was more than is listed. */
export interface OrgDepartureList {
    departures: OrgDeparture[];
    truncated: boolean;
    /** Present when projects are among the archived work: people in training, never offered to carry them. */
    in_training_user_ids?: string[];
}
/** `unresolved` items could not be reassigned or deleted and are still archived. */
export interface OrgDepartureResolution {
    resolved: number;
    unresolved: number;
}

/** A team organization still inside its owner-only recovery period. */
export interface DeletedOrganization {
    id: string;
    name: string;
    deleted_at: string;
    purge_after: string;
}

/** An identity visible in an authorized organization's audit history. */
export interface AuditActor {
  user_id: string;
  email: string | null;
  display_name: string | null;
  profile_photo: string | null;
}

export interface AuditActorPage {
  users: AuditActor[];
  nextOffset: number | null;
}

/** What account erasure removed, and what it kept and why. */
export interface AccountDeletionReceiptContent {
  deleted: string[];
  retained: { item: string; reason: string }[];
}

/**
 * `POST /user/account/deletion-receipt`. The person reads it with the token
 * `DELETE /user/account` returned, after their session has been revoked.
 */
export type AccountDeletionReceipt =
  | { status: "pending"; requested_at: string }
  | { status: "running"; requested_at: string }
  | { status: "failed"; requested_at: string }
  | ({
      status: "completed";
      requested_at: string;
      completed_at: string;
      /** The date (UTC) by which the last backup copy has been deleted. */
      backups_expire_on: string;
    } & AccountDeletionReceiptContent);

/** `DELETE /user/account` (202). */
export interface AccountDeletionStarted {
  receipt_token: string;
}

// LiTT training (docs/training.md). A stage applies to one person in one
// organization, for one practice area (`practice`, normalized as
// lower(btrim(...))) or for all of them (`practice: null`).
export type TrainingStage = "pasante" | "junior";

// --- Training layer 3, card 2: verdict, thermometer and backing (begin) ---
export type TrainingConfidenceLevel = 1 | 2 | 3 | 4;
export type TrainingVerdictValue = "coincide" | "parcial" | "no_coincide";
/** PUT /orgs/:orgId/training/pupils/:userId/notes/:noteId/verdict (the pupil's current mentor). */
export interface TrainingNoteVerdictBody {
  verdict: TrainingVerdictValue;
}
/** The note after the mentor's correction. */
export interface TrainingNoteVerdictResult {
  id: string;
  verdict: TrainingVerdictValue;
  verdict_source: "mentor";
  effective_verdict: TrainingVerdictValue;
}
// --- Training layer 3, card 2 (end) ---

export interface TrainingStageEntry {
    practice: string | null;
    stage: TrainingStage;
}
/** GET /training/me: one entry per organization where the caller has training. */
export interface TrainingMembership {
    org_id: string;
    is_mentor: boolean;
    mentor_user_id: string | null;
    /**
     * The mentor's display name (the name only), sent with the stage because a
     * pupil may not be able to list the organization's members. Null when the
     * mentor has set none.
     */
    mentor_display_name?: string | null;
    stages: TrainingStageEntry[];
}
/** GET /training/stage: the caller's effective stage where a turn would run. */
export interface TrainingEffectiveStage {
    stage: TrainingStage | null;
    /**
     * Whether a turn there must carry the caller's own attempt («Tu turno
     * primero»): a pasante's, unless an urgency pass on that project is in
     * force. The server decides again on every turn.
     */
    attempt_required: boolean;
    /** The urgency pass in force on that project (never in Word), or null. */
    urgency_pass: TrainingUrgencyPassInForce | null;
    /**
     * Whether a turn there must carry the thermometer mark (`confidence`,
     * 1 to 4) next to the attempt: exactly when `attempt_required`. Absent
     * from servers older than layer 3, which ask for no mark.
     */
    confidence_required?: boolean;
    /**
     * Layer 3, the counterparty's lawyer: the turn modes open to the caller
     * now (`TrainingTurnMode`), counted by the server from the caller's own
     * notes of `chat_id`. Empty when the turn owes no approach (another
     * stage, an urgency pass). A hint is not one (it is no turn): it is open
     * when `next_hint_level` is not null. Absent from older servers.
     */
    modes?: TrainingTurnMode[];
    /** The rung the next hint would be (asked from the card), or null when the ladder is used up or no hint is open. */
    next_hint_level?: 1 | 2 | 3 | null;
    /** The step the next counterpart turn would take, or null when the round is full or none is open. */
    counterpart_next_step?: 1 | 2 | 3 | null;
    /**
     * Whether a pasante may mark a message as a verification task (the
     * mentor can remove the option). False for anybody else. Absent from
     * servers older than the message kinds. The server decides again on every
     * turn (`message_kind`: "criterion" or "verification"; a missing one is a
     * criterion turn).
     */
    verification_allowed?: boolean;
    /**
     * A mentor, owner or admin marked the matter (or the type of request the
     * pasante is working on) as «revisión»: a turn there is a review task, or
     * a consultation in a tabular review, unless the pasante switches it.
     * False for anybody else, and for a pasante whose mentor removed the
     * option of review tasks. Absent from servers older than the marks.
     */
    review_marked?: boolean;
    /**
     * A pasante's level where a turn would run, 1 or 2 (per practice area);
     * null for anybody else. Absent from servers older than the levels.
     */
    level?: 1 | 2 | null;
    /**
     * Whether a criterion question in this chat owes the approach: always at
     * level 1, and at level 2 only before the chat holds one (`chat_id`).
     * False under an urgency pass and for anybody who is not a pasante.
     * `attempt_required` keeps its older meaning. A Word chat kept on the
     * device (`storage=local`) cannot be counted by the server: it says true
     * and the client lowers it from its own transcript. Absent from older servers.
     */
    criterion_attempt_owed?: boolean;
}

/**
 * The body of POST /training-notes/hints. On a chat that exists: `chat_id`. On
 * the first question of a chat that does not exist yet there is no `chat_id`
 * and the request says where the server starts the chat the hint is counted
 * on: `surface` "chat" (`project_id` of the matter, or `org_id` of the
 * workspace), "tabular" (`review_id`) or "word" (`document_id`), and the route
 * to pin it to (`model`, `credential_ref`), as the first turn would.
 */
export interface TrainingHintRequest {
    chat_id?: string;
    attempt: string;
    question: string;
    surface?: "chat" | "word" | "tabular";
    project_id?: string;
    org_id?: string;
    review_id?: string;
    document_id?: string;
    model?: string;
    credential_ref?: string;
}

/** GET /training-notes/chats/:chatId/hints: what the card of a chat already gave, for a card opened again. */
export interface TrainingCardHints {
    /** The open ladder's given hints, rung 1 first. */
    hints: { step: 1 | 2 | 3; text: string }[];
    /** The rung the next hint would be; null when the three are used. */
    next_hint_level: 1 | 2 | 3 | null;
}

/** POST /training-notes/hints: a hint from the card, with no chat turn. */
export interface TrainingHint {
    id: string;
    /** The rung it was: 1 approach, 2 where to look, 3 what to review. */
    step: 1 | 2 | 3;
    text: string;
    /** The rung the next hint would be; null when the three are used. */
    next_hint_level: 1 | 2 | 3 | null;
    /** Only when the hint started the chat (the first question): the chat the question is then sent into. */
    chat_id?: string;
    /** Only with `chat_id`: the model the chat was pinned to (it is the one the question is sent with). */
    model?: string;
}

/** GET /orgs/:orgId/training/review-marks: what a mentor, owner or admin has marked «revisión» (403 for anybody else). */
export interface TrainingReviewMarks {
    project_ids: string[];
    request_type_ids: string[];
}

// --- Training layer 3, card 4: own map, calibration and retake (begin) ---

/**
 * The state of one topic of the person's map, from their last events on it:
 * `few_data` (fewer than 3 events), `strong`, `weak` or `middle`. It describes
 * a coincidence with the AI's answer, according to the AI contrast.
 */
export type TrainingMapState = "few_data" | "strong" | "weak" | "middle";

/** One topic of the map. Counts of the person's own events, never a score. */
export interface TrainingMapTopic {
  /** The label normalized (no accents, lower case): what a retake is asked by. */
  key: string;
  label: string;
  state: TrainingMapState;
  /** Every event of the topic. */
  events: number;
  /** Of the last `window` events: how many coincided, out of how many. */
  window_hits: number;
  window_size: number;
  last_at: string;
  last_verdict: TrainingVerdictValue;
  /** Weak, and the last event is `retake_after_days` old or more. */
  retake_due: boolean;
}

export interface TrainingCalibrationLevel {
  /** 1 «casi adivino» … 4 «seguro». */
  level: 1 | 2 | 3 | 4;
  /** Turns marked at this level that count as evidence. */
  marked: number;
  /** Of those, how many coincided / coincided partly. */
  coincided: number;
  partial: number;
  /** `marked` reached `min_per_level`; otherwise the screen says «aún pocos datos». */
  enough: boolean;
}

/** «Cuando marcas "Seguro", coincidió 5 de 8 veces»: one person's counts by level. */
export interface TrainingCalibration {
  min_per_level: number;
  marked_turns: number;
  levels: TrainingCalibrationLevel[];
}

/** The hints the person asked for before sending: counts of their own turns. */
export interface TrainingHintsUsed {
  requested: number;
  /** The highest rung reached, 0 when none. */
  max_level: number;
}

export type TrainingRetakeStatus = "pending" | "open" | "answered" | "failed";

/** One retake: a question about a weak topic, the person's answer and its contrast. */
export interface TrainingRetake {
  id: string;
  org_id: string;
  topic_key: string;
  topic_label: string;
  /** A `pending` row the server lost track of reads as `open` if it has a question (the answer was never saved), else `failed`. */
  status: TrainingRetakeStatus;
  question: string | null;
  answer: string | null;
  /** The contrast of the answer with what the person wrote before; inferred by the AI. */
  contrast: string | null;
  verdict: TrainingVerdictValue | null;
  created_at: string;
  answered_at: string | null;
  /**
   * True only on the person's own map: the retake was made from notes of a work the person can no longer open, so
   * it is listed without its text or verdict (`question`, `answer`, `contrast` and `verdict` null, `topic_key` and
   * `topic_label` empty) and holds no slot: `open_retake_id` never names it, and starting a new retake closes it.
   * False otherwise. The mentor's view never sends such a retake; it counts them in `retakes_without_access`.
   */
  text_hidden: boolean;
}

interface TrainingCriterionBase {
  org_id: string;
  trainee_user_id: string;
  map: {
    topics: TrainingMapTopic[];
    min_events: number;
    window: number;
    retake_after_days: number;
  };
  calibration: TrainingCalibration;
  hints: TrainingHintsUsed;
  retakes: TrainingRetake[];
  /** The retake in progress (pending or open), if any. */
  open_retake_id: string | null;
}

/** GET /training/me/criterion?org_id= */
export interface TrainingMyCriterion extends TrainingCriterionBase {
  /** Whether the person can start a retake, and on which of their keys. */
  generation: TrainingReviewGeneration;
}

/** GET /orgs/:orgId/training/pupils/:userId/criterion (the current mentor). */
export interface TrainingPupilCriterion extends TrainingCriterionBase {
  /** Turn notes of works in matters the mentor cannot open: counted, never used. */
  notes_without_access: number;
  /** Retakes whose topic shows only in notes the mentor cannot open: counted, not listed (no label, status or verdict). */
  retakes_without_access: number;
}

/** POST /training/me/retakes */
export interface TrainingRetakeStartBody {
  org_id: string;
  topic_key: string;
  credential_ref?: string;
}

/** PUT /training/me/retakes/:id/answer */
export interface TrainingRetakeAnswerBody {
  answer: string;
  /** Only to judge the answer on another of the person's keys than the one the retake was made on. */
  credential_ref?: string;
}
// --- Training layer 3, card 4 (end) ---

// --- Training layer 4: gym (begin) ---

/** The kinds of seeded error. Scoring never reads them: a match of kind is shown beside the result. */
export type TrainingGymErrorKind =
  | "superseded_thesis"
  | "repealed_article"
  | "wrong_jurisdiction"
  | "invented_citation"
  | "other";

/** A seeded error: at most one per paragraph; `paragraph` counts from 1. */
export interface TrainingGymError {
  paragraph: number;
  kind: TrainingGymErrorKind;
  /** The why; the pupil sees it only once the attempt is submitted. */
  explanation: string;
  /** Written by the mentor; the pupil can ask for it before submitting. */
  hint?: string | null;
}

/** What a mentor writes (and what an AI draft returns). Every screen says «Caso ficticio de práctica». */
export interface TrainingGymCaseBody {
  /** Normalized as training_stages.practice. */
  practice: string;
  title: string;
  paragraphs: string[];
  errors: TrainingGymError[];
  time_limit_minutes: number;
  fictitious: true;
}

/** GET/POST/PUT /orgs/:orgId/training/gym/cases (the author only). */
export interface TrainingGymCase extends TrainingGymCaseBody {
  id: string;
  org_id: string;
  created_at: string;
  updated_at: string;
}

/** POST /orgs/:orgId/training/gym/cases/draft: not saved. `credential_ref` only to pick another of the mentor's keys. */
export interface TrainingGymDraftBody {
  practice: string;
  topic: string;
  /** 1 to 5. */
  error_count: number;
  credential_ref?: string;
}

/** POST …/pupils/:userId/gym/attempts (assign, or give another attempt). */
export interface TrainingGymAssignBody {
  case_id: string;
}

/** One paragraph the pupil marked. */
export interface TrainingGymFinding {
  paragraph: number;
  kind: TrainingGymErrorKind;
  note: string;
}

/** PUT /training/me/gym/attempts/:id/findings: replaces the whole list. */
export interface TrainingGymFindingsBody {
  findings: TrainingGymFinding[];
}

/** By paragraph number only: no text is read. `error_index` is the position in `errors`. */
export interface TrainingGymScore {
  found: { error_index: number; paragraph: number; kind_matches: boolean }[];
  missed: { error_index: number; paragraph: number }[];
  /** Findings in a paragraph with no seeded error: «aquí no había error sembrado». */
  extra: { paragraph: number }[];
}

export type TrainingGymAttemptStatus = "assigned" | "in_progress" | "submitted";

/**
 * An attempt. Until it is `submitted` the pupil gets `errors: null` and
 * `result: null`: only paragraphs, the deadline, their findings and the hints
 * already asked for. The mentor always gets `errors`. `server_now` lets the
 * browser compute its clock offset against `deadline_at`.
 */
export interface TrainingGymAttempt {
  id: string;
  org_id: string;
  trainee_user_id: string;
  /** Null once the case was deleted; the attempt keeps its copy. */
  case_id: string | null;
  title: string;
  practice: string;
  paragraphs: string[];
  time_limit_minutes: number;
  status: TrainingGymAttemptStatus;
  started_at: string | null;
  deadline_at: string | null;
  submitted_at: string | null;
  server_now: string;
  findings: TrainingGymFinding[];
  /** The texts of the hints already revealed, in the order asked. */
  hints: string[];
  hints_used: number;
  errors: TrainingGymError[] | null;
  result: TrainingGymScore | null;
  created_at: string;
}
// --- Training layer 4: gym (end) ---

/** The end of the urgency pass that lifts «Tu turno primero» on a project. */
export interface TrainingUrgencyPassInForce {
    project_id: string;
    expires_at: string;
}
/** GET /orgs/:orgId/training/mentors: who mentors whom, for owners and admins. */
export interface TrainingOrgOverview {
    mentors: string[];
    pupils: { trainee_user_id: string; mentor_user_id: string }[];
    /** Members with a training stage: they cannot be mentors. */
    in_training: string[];
}
/** GET /orgs/:orgId/training/pupils: a mentor's pupils and who they could take on. */
export interface TrainingMyPupils {
    pupils: { user_id: string; stages: TrainingStageEntry[] }[];
    candidates: string[];
}

// training turn notes (docs/training.md): a pasante's private record of a
// chat turn, readable only by its author and their current mentor.
export type TrainingContrastStatus = "pending" | "ready" | "failed" | "skipped";
export interface TrainingTurnNote {
  id: string;
  org_id: string;
  trainee_user_id: string;
  /** The chat the note belongs to, whichever surface it is from. */
  chat_id: string;
  /** The user message the note is about. */
  message_id: string;
  /** What the pasante wrote before asking ("Tu planteamiento"). */
  attempt: string;
  /** Coincide / No coincide / Faltó; null until ready. */
  contrast: string | null;
  /** `failed` also covers a contrast still pending long after the turn. */
  contrast_status: TrainingContrastStatus;
  created_at: string;
  // --- Layer 3: absent on the notes of layers 1 and 2, which read as before ---
  /** How sure the pasante said they were of their approach: 1 «casi adivino» to 4 «seguro». */
  confidence?: TrainingConfidenceLevel | null;
  /** How the approach matches the answer, according to the AI contrast or the mentor. */
  verdict?: TrainingVerdictValue | null;
  verdict_source?: "contrast" | "mentor" | null;
  /** The verdict that counts: `coincide` with a wrong foundation counts as `parcial`. */
  effective_verdict?: TrainingVerdictValue | null;
  /** The conclusion matched but the reasoning did not («acertaste por la razón equivocada»). */
  right_for_wrong_reason?: boolean;
  foundation?: "solid" | "weak" | "wrong" | null;
  /** One question about the basis of an approach whose conclusion matched. */
  foundation_question?: string | null;
  /** The pasante's answer to that question, written in the note (10 to 2000 characters); null until they answer. */
  foundation_answer?: string | null;
  foundation_answered_at?: string | null;
  /** What the pasante's approach lacked: one short sentence (up to 160 characters) from the same contrast; absent on older notes. */
  missing?: string | null;
  /** What to do next: one short sentence (up to 160 characters); absent on older notes. */
  next_step?: string | null;
  /** The pasante's level (1 or 2) when the turn ran; decides whether the strip shows the lines open. Absent on older notes. */
  level?: 1 | 2 | null;
  topics?: string[] | null;
  /** The answer carried a citation that could not be verified: the turn does not count as evidence. */
  answer_unverified?: boolean;
  /** `hint` (a rung asked from the card, never a turn) or `counterpart*` turns (card 6); `step` is the rung or the turn of the round. Absent on plain turns. */
  mode?: TrainingNoteMode | null;
  step?: 1 | 2 | 3 | null;
}

// --- Training layer 3, card 6: ladder hints and counterpart (begin) ---
/**
 * What a turn can be besides a plain question, sent as `training_mode`:
 * `counterpart` (a turn of a round with the counterparty's lawyer, up to
 * three) and `counterpart_close` (ends the round with a contrast). The server
 * picks the step. A hint is NOT one: it is never sent as a turn
 * (`training_mode: "hint"` is refused with `training_mode_not_allowed`); it is
 * asked from the card with `POST /training-notes/hints` (`TrainingHint`).
 */
export type TrainingTurnMode =
  | "counterpart"
  | "counterpart_close"
  | "criteria_contrast"
  | "criteria_explain";
/** What a turn note records: the turn modes, and `hint` for a rung asked from the card. */
export type TrainingNoteMode = "hint" | TrainingTurnMode;
// --- Training layer 3, card 6 (end) ---

/** GET /training-notes/chats/:chatId (200 with an empty list when the caller may read none). */
export interface TrainingTurnNotes {
  notes: TrainingTurnNote[];
}
/** PUT /training-notes/:noteId/foundation-answer (the note's author). 409 `training_note_no_question`, 409 `training_answer_locked`. */
export interface TrainingFoundationAnswerBody {
  answer: string;
}
export interface TrainingFoundationAnswer {
  id: string;
  foundation_answer: string;
  foundation_answered_at: string;
}
/**
 * PUT /training-notes/turns/:messageId/attempt (the turn's author): the stance
 * a turn owed and was sent without («Mientras LiTT trabaja»; the question went
 * with `attempt_later: true`). Validated like one sent with the question: 400
 * `training_attempt_required`, 400 `training_confidence_required`; 409
 * `training_attempt_given`, 409 `training_attempt_not_owed`.
 */
export interface TrainingTurnAttemptBody {
  attempt: string;
  confidence: TrainingConfidenceLevel;
}
/**
 * PUT /training-notes/turns/:messageId/kind (the turn's author): «Era tarea de
 * revisión», the way out of a held turn that was read as a judgment question.
 * 400/403 `training_verification_not_allowed` where the mentor removed the
 * option; 409 `training_attempt_given`, 409 `training_attempt_not_owed`.
 */
export interface TrainingTurnKindBody {
  message_kind: "verification";
}
export interface TrainingTurnKindResult {
  message_id: string;
  chat_id: string;
  kind: "verification";
}
export interface TrainingTurnAttempt {
  /** The note the stance made. */
  id: string;
  message_id: string;
  chat_id: string;
}
// Request bodies and queries of the training routes. `user_id` and
// `mentor_user_id` are user uuids of members of the organization.
/** POST /orgs/:orgId/training/mentors (owner or admin). */
export interface TrainingDesignateMentorBody {
    user_id: string;
}
/** POST /orgs/:orgId/training/pupils. Omitting `mentor_user_id` means the caller. */
export interface TrainingAssignPupilBody {
    user_id: string;
    mentor_user_id?: string | null;
}
/** PUT /orgs/:orgId/training/pupils/:userId/stages (the pupil's mentor). `practice: null` covers every practice area; a blank string is rejected. */
export interface TrainingSetStageBody {
    practice: string | null;
    stage: TrainingStage;
}
/** PUT /orgs/:orgId/training/pupils/:userId/stages/level (the pupil's mentor): a pasante's level in one practice area. `practice: null` is the stage that covers every practice area. Answers `{ practice, level }`. */
export interface TrainingSetLevelBody {
    practice: string | null;
    level: 1 | 2;
}
/** DELETE /orgs/:orgId/training/pupils/:userId/stages?practice= . Without `practice`, the stage that covers every practice area. */
export interface TrainingRemoveStageQuery {
    practice?: string;
}

// --- Training layer 3, card 8: accountability mode (begin) ---
/**
 * How well one conclusion of a junior's answer rests on a source LiTT can show.
 * Computed by the server from the citations it verified, never by the model:
 * `backed` has a verified passage of a document in LiTT; `citation_unverified`
 * names a citation whose quote the server could not find; `unbacked` has none.
 * A law named from memory is `unbacked` (LiTT has no corpus of laws).
 */
export type TrainingBackingStatus = "backed" | "citation_unverified" | "unbacked";

/** The exact passage a `backed` conclusion rests on, as the server found it in the document. */
export interface TrainingBackingPassage {
  ref: number;
  /** The cited document's name. */
  title: string | null;
  page: number | string | null;
  excerpt: string;
}

export interface TrainingBackingConclusion {
  id: string;
  text: string;
  /** The citation the AI proposed for it (a proposal; the person checks the passage). */
  citation_ref: number | null;
  status: TrainingBackingStatus;
  passage: TrainingBackingPassage | null;
  /** Legal references the conclusion names that the shown passage does not, e.g. `art. 27, fr. IV`. */
  unverified_references: string[];
  person_verified: boolean;
  /** Why the person keeps the conclusion; learning data. */
  person_note: string | null;
}

export interface TrainingBackingCheck {
  id: string;
  org_id: string;
  trainee_user_id: string;
  chat_id: string;
  message_id: string;
  status: "pending" | "ready" | "failed";
  conclusions: TrainingBackingConclusion[] | null;
  created_at: string;
  updated_at: string;
}

/** GET /training/me/chats/:chatId/backing[?message_id=]. Only the caller's own checks. */
export interface TrainingChatBacking {
  checks: TrainingBackingCheck[];
}

/** PUT /training/me/chats/:chatId/backing/:checkId/conclusions/:conclusionId. */
export interface TrainingBackingMark {
  person_verified?: boolean;
  /** At most 500 characters; null or empty clears it. */
  person_note?: string | null;
}

export interface TrainingPupilBackingWork {
  surface: "chat" | "word" | "tabular";
  chat_id: string;
  project_id: string | null;
  title: string | null;
  checks: TrainingBackingCheck[];
}

/** GET /orgs/:orgId/training/pupils/:userId/backing. The current mentor's only. */
export interface TrainingPupilBacking {
  org_id: string;
  trainee_user_id: string;
  works: TrainingPupilBackingWork[];
  /** Works in matters the mentor cannot open: counted, never listed. */
  works_without_access: number;
}
// --- Training layer 3, card 8 (end) ---

// --- Training «Tu postura»: findings of a verification task (begin) ---
export type TrainingVerificationDecision = "correct" | "not_error" | "other";

/** One finding LiTT closed a verification task with, and the pupil's decision on it. */
export interface TrainingVerificationFinding {
  /** 1-based, the position in the `litt-findings` block of the answer. */
  ordinal: number;
  where: string;
  finding: string;
  source: string;
  decision: TrainingVerificationDecision | null;
  /** At most 500 characters. */
  note: string | null;
  decided_at: string | null;
  /** The current mentor's answer on a dismissed finding; null until they give one. */
  mentor_verdict: "agree" | "disagree" | null;
  mentor_note: string | null;
}

/** GET /training/verification/findings?answer_message_id=. The person's own, or their current mentor's read. */
export interface TrainingVerificationFindings {
  turn_kind_id: string;
  answer_message_id: string;
  findings: TrainingVerificationFinding[];
}

/** PUT /training/verification/:turnKindId/findings/:ordinal. A note rides with the decision; leaving it out clears it. */
export interface TrainingVerificationDecisionBody {
  decision: TrainingVerificationDecision;
  note?: string | null;
}
// --- Training «Tu postura»: findings of a verification task (end) ---

// --- Training layer 3, card 13: criteria contrast (begin) ---
export type TrainingCriteriaContrastStatus = "awaiting_person" | "explained" | "failed";

/** What one of the two subagents ran on: identifiers only, never a credential. */
export interface TrainingCriteriaContrastRoute {
  /** The person's named route; absent when a neutral approach ran on the conversation's model. */
  name?: string;
  approach?: "literal" | "systematic";
  provider?: string;
  model?: string;
  /** The subagent's status, or "not_run" when it was never started. A failed one is never replaced. */
  status: string;
}

/** One contrast of the person's own, as GET /training/me/criteria-contrasts lists it. */
export interface TrainingCriteriaContrast {
  id: string;
  org_id: string;
  chat_id: string;
  /** The project the conversation lives in; null for a chat outside any project. */
  project_id: string | null;
  status: TrainingCriteriaContrastStatus;
  routes: TrainingCriteriaContrastRoute[];
  /** The two analyses, in the order of `routes`; "" for one that did not run. */
  briefs: string[] | null;
  person_explanation: string | null;
  /** The AI's explanation compared with the person's, in the three sections of every contrast. */
  comparison: string | null;
  created_at: string;
}

export interface TrainingMyCriteriaContrasts {
  contrasts: TrainingCriteriaContrast[];
}

/** What the pupil's current mentor sees of a contrast: not the analyses, which stay in the pupil's chat. */
export interface TrainingPupilCriteriaContrast {
  id: string;
  chat_id: string;
  project_id: string | null;
  title: string | null;
  status: TrainingCriteriaContrastStatus;
  routes: TrainingCriteriaContrastRoute[];
  person_explanation: string | null;
  comparison: string | null;
  created_at: string;
}

/** GET /orgs/:orgId/training/pupils/:userId/criteria-contrasts. The current mentor's only. */
export interface TrainingPupilCriteriaContrasts {
  org_id: string;
  trainee_user_id: string;
  contrasts: TrainingPupilCriteriaContrast[];
  /** Contrasts in matters the mentor cannot open: counted, never listed. */
  contrasts_without_access: number;
}
// --- Training layer 3, card 13 (end) ---


/** GET /training/stage?org_id=|project_id=|surface=word. `project_id` requires access to the project. */
export interface TrainingStageQuery {
    org_id?: string;
    project_id?: string;
    surface?: "word";
    /** The chat the turn would continue; the hint ladder is counted from its notes. */
    chat_id?: string;
}

// LiTT training, layer 2 «Supervisión» (docs/training.md). Learning data:
// only the pupil and their current mentor read it
// (training_can_read_learning); nothing here is a score or a ranking.
export type TrainingGenerationStatus = "pending" | "ready" | "failed";
/** One line of a work review, with where it comes from. */
export interface TrainingReviewItem {
    /** e.g. `attempt`, `contrast`, `citation`, `inferred`: inferred lines are marked as such. */
    source: string;
    text: string;
    /** Id of what the line points at (a note, a message, a version), when there is one. */
    ref?: string | null;
    /**
     * On a `version` line (a sealed draft still held): the document the
     * version belongs to, which with `ref` is what the existing approval
     * route takes. Absent on reviews generated before it existed.
     */
    document_id?: string | null;
}
/** Where a piece of work was done: the web or project chat, Word, a tabular review. */
export type TrainingWorkSurface = "chat" | "word" | "tabular";

// --- Training layer 3, card 9: bulk review designer (begin) ---

/** How a person (or, over theirs, the mentor) marked a sampled cell. */
export type TrainingAuditMark = "correct" | "incomplete" | "incorrect";
export type TrainingAuditOutcome = "adequate" | "needs_work";
export type TrainingAuditStatus = "open" | "complete" | "stale";
/** What the code-only review of a review's questions found. */
export type TrainingLintCode =
    | "empty_name"
    | "duplicate_name"
    | "empty_instruction"
    | "short_instruction"
    | "no_format";
export interface TrainingLintWarning {
    code: TrainingLintCode;
    /** The column the warning is about (its `index` in columns_config). */
    column_index: number;
    /** The other column of a duplicated name. */
    other_index?: number;
}
export interface TrainingAuditColumn {
    index: number;
    name: string;
    /** The instruction of the column. */
    prompt: string;
}
export interface TrainingAuditCell {
    row_id: string;
    column_index: number;
    column_name: string;
    row_label: string | null;
    /** The cell as it is now, only when the reader may read its sources. */
    summary: string | null;
    /** The reasoning with its inline citations, as the review stores it. */
    reasoning: string | null;
    /** The reader may not read the sources of this cell. */
    withheld: boolean;
    mark: TrainingAuditMark | null;
    note: string | null;
    /** The mentor's correction of the person's mark. */
    mentor_mark: TrainingAuditMark | null;
}
/** Counts of one person's own marks in one column: never a group figure. */
export interface TrainingAuditColumnTally {
    column_index: number;
    column_name: string;
    marked: number;
    incorrect: number;
    incomplete: number;
}
export interface TrainingReviewAudit {
    id: string;
    tabular_review_id: string;
    status: TrainingAuditStatus;
    columns: TrainingAuditColumn[];
    lint: TrainingLintWarning[];
    cells: TrainingAuditCell[];
    /** Sampled cells the reader may not read. */
    withheld: number;
    created_at: string;
    completed_at: string | null;
    /** Only once the audit is complete. */
    tally: TrainingAuditColumnTally[] | null;
    evaluation: {
        outcome: TrainingAuditOutcome;
        note: string | null;
        evaluated_at: string;
    } | null;
}
/** GET /tabular-review/:reviewId/training-audit */
export interface TrainingReviewAuditState {
    /** The review is one the caller audits, as a pasante or as a junior. */
    applies: boolean;
    /** The stage the caller audits as; absent when it does not apply. */
    stage?: "pasante" | "junior";
    /**
     * How many cells a new sample would hold (the offer on the review page);
     * null when no sample can be drawn or a live audit already shows. Absent when it does not apply.
     */
    sample_size?: number | null;
    /** Done cells enough to draw a sample. */
    ready: boolean;
    /** The review's questions now (names and instructions). */
    columns: TrainingAuditColumn[];
    /** The review of the current questions, by code. */
    lint: TrainingLintWarning[];
    audit: TrainingReviewAudit | null;
}
export interface TrainingAuditMarkBody {
    mark: TrainingAuditMark;
    note?: string | null;
}
/** GET /orgs/:orgId/training/pupils/:userId/review-audits */
export interface TrainingPupilReviewAudits {
    audits: (TrainingReviewAudit & { review_title: string | null })[];
    /** Audits of reviews in matters the mentor cannot open: counted, not shown. */
    without_access: number;
}
export interface TrainingAuditEvaluationBody {
    outcome: TrainingAuditOutcome;
    note?: string | null;
    /**
     * The mentor's own mark on sampled cells, over the person's. The current
     * mentor may change it again, or take it back with `mark: null`.
     */
    corrections?: { row_id: string; column_index: number; mark: TrainingAuditMark | null }[];
}

// --- Training layer 3, card 9 (end) ---

/** Counted, never generated: what the review's lines rest on. */
export interface TrainingWorkSignals {
    notes: number;
    contrasts_ready: number;
    citations: number;
    citations_unverified: number;
    edits_accepted: number;
    edits_rejected: number;
    edits_pending: number;
    /** The pupil's sealed drafts from this work still without an approval. */
    held_versions: number;
    /** Layer 3: hints asked and the highest rung reached, counted from the notes. Absent on older reviews. */
    hints_used?: number;
    max_hint_level?: number;
    /** Layer 3: counterparty rounds started, and how many were closed. */
    counterpart_rounds?: number;
    counterpart_closed?: number;
}
/**
 * The two-minute review of one piece of work: one chat with turn notes.
 * Exactly one of `chat_id`, `word_chat_id`, `tabular_chat_id` is set, the
 * one of `surface`. The lists are null unless `status` is `ready`.
 */
export interface TrainingWorkReview {
    id: string;
    org_id: string;
    trainee_user_id: string;
    surface: TrainingWorkSurface;
    chat_id: string | null;
    word_chat_id: string | null;
    tabular_chat_id: string | null;
    /** `failed` also covers a generation still pending long after it started. */
    status: TrainingGenerationStatus;
    /** The newest turn note it covers; a later note means new work. */
    covered_through: string | null;
    /** The pupil's own attempts, as written. */
    proposed: TrainingReviewItem[] | null;
    /** From the contrasts, put in order by the model. */
    ai_corrected: TrainingReviewItem[] | null;
    /**
     * Inferred by the model from the signals (source `inferred`), after the
     * lines the server computes from the notes (source `hint`, `confidence`,
     * `foundation`, `counterpart`; `ref` is the note).
     */
    doubts: TrainingReviewItem[] | null;
    /** Computed, never generated: unverified citations, held drafts, «Faltó». */
    unverified: TrainingReviewItem[] | null;
    signals: TrainingWorkSignals | null;
    /** The mentor's route that generated it (never the credential). */
    model_provider: string | null;
    model: string | null;
    generated_at: string | null;
    reviewed_at: string | null;
}
/** One piece of work of a pupil, with its review when there is one. */
export interface TrainingPupilWork {
    surface: TrainingWorkSurface;
    /** The chat's id in the table of its surface. */
    chat_id: string;
    /** The matter's project, when the work was done in one. */
    project_id: string | null;
    title: string | null;
    /** The first line of the work's first question, so works sharing a title can be told apart; null when unreadable. */
    first_question?: string | null;
    /** The title of the skill the work started with (its first message was the skill's start, not words of the pupil); null otherwise. */
    first_skill?: string | null;
    notes: number;
    last_note_at: string;
    review: TrainingWorkReview | null;
    /** A turn note newer than what the review covers. */
    has_new_work: boolean;
    /** The work's verification turns, counted; null when it has none. */
    verification: TrainingWorkVerification | null;
}
/**
 * What the mentor needs to know of a work's verification turns, counted from
 * the pupil's decisions (never ranked). `notes` of the work may be 0: a chat
 * with verification turns is a work too, and then `last_note_at` is the date of
 * its last verification turn.
 */
export interface TrainingWorkVerification {
    /** Verification turns in the chat. */
    tasks: number;
    findings: number;
    decided: number;
    correct: number;
    /** «Descartó»: decided as not an error. */
    dismissed: number;
    other: number;
    /** Dismissed findings still without the mentor's verdict. */
    dismissed_pending: number;
    /** Dismissed findings the mentor answered «Sí era error». */
    mistakes: number;
    /** A turn whose findings are all «Correcto», decided under 3 s apart. */
    quick_confirm: boolean;
    /** The pupil marked the turn as a review task although LiTT proposed a judgment question. */
    self_marked: boolean;
    /** When the mentor marked every verification turn reviewed; null while any is not. */
    reviewed_at: string | null;
    /** Whether the work belongs in «Por revisar» for its verification turns. */
    needs_mentor: boolean;
}
/** Whether the mentor can generate reviews, and on which of their keys. */
export type TrainingReviewGeneration =
    | {
          available: true;
          model: string;
          credential_options: { credential_ref: string; source: "personal" | "organization" | "deployment" | "operator" }[];
          /** What is used without an explicit choice; null: the mentor must choose. */
          default_credential_ref: string | null;
      }
    | { available: false; code: "training_review_key_required" };
/** GET /orgs/:orgId/training/pupils/:userId/works (the pupil's current mentor). */
export interface TrainingPupilWorks {
    org_id: string;
    trainee_user_id: string;
    works: TrainingPupilWork[];
    /** Works in matters the mentor cannot open: counted, never shown. */
    works_without_access: number;
    generation: TrainingReviewGeneration;
    /** «Puede marcar tareas de revisión y consultas» (training_pupils.verification_allowed). */
    verification_allowed: boolean;
}

/** A finding as the pupil's current mentor reads it; `id` is what the verdict route takes. */
export interface TrainingMentorFinding extends TrainingVerificationFinding {
    id: string;
}
/** GET /orgs/:orgId/training/pupils/:userId/works/:surface/:chatId/findings (the current mentor's). */
export interface TrainingWorkFindings {
    tasks: {
        turn_kind_id: string;
        created_at: string;
        /** LiTT proposed a judgment question and the pupil marked a review task. */
        self_marked: boolean;
        reviewed_at: string | null;
        findings: TrainingMentorFinding[];
    }[];
}
/** PUT /orgs/:orgId/training/pupils/:userId/findings/:findingId/verdict. A note rides with the verdict; leaving it out clears it. */
export interface TrainingFindingVerdictBody {
    verdict: "agree" | "disagree";
    /** At most 1000 characters. */
    note?: string | null;
}
/** PUT /orgs/:orgId/training/pupils/:userId/verification-allowed. */
export interface TrainingVerificationAllowedBody {
    allowed: boolean;
}

// --- Training layer 3, card 10: periodic full reading (begin) ---

/** Where a periodic full reading stands. `comparing` is the machine reading. */
export type TrainingReadingStatus = "assigned" | "submitted" | "comparing" | "compared" | "failed";

/** A finding of the machine and the passage of the document it rests on (located in its text). */
export interface TrainingReadingMachineFinding {
  text: string;
  excerpt: string;
}

/**
 * How the person's lines and the machine's findings compare. Every index
 * points into `person_items` or into the reading's `machine_findings`; the
 * pairing is proposed by the AI (inferred), the lists are not. `discarded`
 * counts machine findings dropped because their quote is not in the document.
 */
export interface TrainingReadingComparison {
  person_items: string[];
  both: { person: number; machine: number }[];
  only_person: number[];
  only_machine: number[];
  discarded: number;
}

export interface TrainingReading {
  id: string;
  org_id: string;
  trainee_user_id: string;
  /** The matter the document belongs to; null once it is gone. */
  project_id: string | null;
  status: TrainingReadingStatus;
  /** The proposed document was already changed once. */
  swapped: boolean;
  findings: string | null;
  submitted_at: string | null;
  machine_findings: TrainingReadingMachineFinding[] | null;
  comparison: TrainingReadingComparison | null;
  model_provider: string | null;
  model: string | null;
  created_at: string;
}

export interface TrainingReadingEligibility {
  /** Reading applies to people at the junior stage only. */
  is_junior: boolean;
  /** A reading can be started now (junior, none open, the interval passed). */
  due: boolean;
  open_reading_id: string | null;
  last_submitted_at: string | null;
  next_due_at: string | null;
}

/** GET /training/me/readings?org_id= */
export interface TrainingReadings {
  org_id: string;
  eligibility: TrainingReadingEligibility;
  /** The machine's reading runs on the caller's own key; null when it cannot. */
  generation: TrainingReviewGeneration;
  readings: TrainingReading[];
}

/** GET /orgs/:orgId/training/pupils/:userId/readings */
export interface TrainingPupilReadings {
  org_id: string;
  trainee_user_id: string;
  readings: TrainingReading[];
  /** Readings of documents in matters the mentor cannot open: counted, never shown. */
  readings_without_access: number;
}

/** GET /training/me/readings/:id/document: shown to read, never stored on the reading. */
export interface TrainingReadingDocument {
  reading_id: string;
  filename: string | null;
  text: string;
}

/** PUT /training/me/readings/:id/findings */
export interface TrainingReadingFindingsBody {
  findings: string;
}

/** POST /training/me/readings/:id/compare */
export interface TrainingReadingCompareBody {
  credential_ref?: string | null;
}
// --- Training layer 3, card 10 (end) ---

/** POST /orgs/:orgId/training/pupils/:userId/works/:surface/:chatId/review */
export interface TrainingWorkReviewBody {
    /** One of the mentor's credential options; omitted, the stored route or the default. */
    credential_ref?: string | null;
}
export type TrainingDefenseQuestionKind = "base" | "cambio_de_hechos";
export interface TrainingDefenseQuestion {
    kind: TrainingDefenseQuestionKind;
    text: string;
    /** What the mentor should listen for. */
    listen_for: string;
}
export type TrainingDefenseOutcome = "approved" | "not_approved";

// --- Training layer 3, card 12: correction to rule (begin) ---
// --- Training layer 3, card 12 (end) ---

/** Why a defense had its outcome: a closed list (learning data, never audited). */
export type TrainingDefenseReason =
    | "razonamiento_solido"
    | "razonamiento_incompleto"
    | "cambio_de_hechos_no_resuelto"
    | "sin_sustento"
    | "otro";
/** An oral defense: five questions (one a change of facts) and its outcome, recorded once. */
export interface TrainingDefense {
    id: string;
    org_id: string;
    trainee_user_id: string;
    practice: string | null;
    work_review_id: string | null;
    questions_status: "none" | TrainingGenerationStatus;
    /**
     * For the pupil, null until the outcome is recorded: before that they
     * see only that a defense is scheduled.
     */
    questions: TrainingDefenseQuestion[] | null;
    /** The mentor's route that generated the questions (never the credential). */
    model_provider: string | null;
    model: string | null;
    outcome: TrainingDefenseOutcome | null;
    outcome_reason: TrainingDefenseReason | null;
    /** For the pupil, null until the outcome is recorded, like `questions`. */
    outcome_note: string | null;
    held_at: string | null;
    created_at: string;
}
/** GET /orgs/:orgId/training/pupils/:userId/defenses (the pupil's current mentor). */
export interface TrainingDefenses {
    defenses: TrainingDefense[];
    /** Whether the mentor can generate questions, and on which of their keys. */
    generation: TrainingReviewGeneration;
}
/**
 * POST /orgs/:orgId/training/pupils/:userId/defenses. `practice` omitted:
 * the practice area of the work's matter when `work_review_id` names one,
 * otherwise every practice area (null).
 */
export interface TrainingCreateDefenseBody {
    practice?: string | null;
    work_review_id?: string | null;
}

// --- Training layer 3, card 13: criteria contrast (begin) ---
// --- Training layer 3, card 13 (end) ---

/** POST …/defenses/:id/questions */
export interface TrainingDefenseQuestionsBody {
    credential_ref?: string | null;
}
/** PUT …/defenses/:id/outcome: once (409 training_defense_already_recorded). */
export interface TrainingDefenseOutcomeBody {
    outcome: TrainingDefenseOutcome;
    reason: TrainingDefenseReason;
    /** Up to 500 characters. */
    note?: string | null;
}
/** A stage a promotion moves from and to; `abogado` means no stage. */
export type TrainingPromotionTarget = "junior" | "abogado";
/** One piece of evidence: what it is and when it happened, never a score. */
export interface TrainingPromotionEvidence {
    id: string;
    at: string;
}

// --- Training layer 3, card 14: firm criteria (begin) ---

/** `criterio`: a position of the firm. `voto_particular`: disagrees with a playbook rule. */
export type FirmCriterionKind = "criterio" | "voto_particular";

/**
 * A position a person of the firm wrote (docs/training.md, "One mold of
 * criterion"). It is the firm's content, not learning data, and LiTT gives it
 * no legal authority: it says who wrote what, and when.
 */
export type FirmCriterionSnapshot = {
  id: string;
  kind: FirmCriterionKind;
  /** Practice area, normalized; null for any. */
  practice: string | null;
  topic: string;
  position: string;
  /** Null when the author's account was erased. */
  author_user_id: string | null;
  /** The author's name as their profile gives it; null for a deleted user. */
  author_name: string | null;
  /** A dissenting opinion names the rule of a playbook it disagrees with. */
  playbook_id: string | null;
  rule_id: string | null;
  created_at: string;
  updated_at: string;
};

export type FirmCriterion = FirmCriterionSnapshot & {
  /** The caller wrote it. */
  mine: boolean;
};

export type FirmCriteriaList = {
  criteria: FirmCriterion[];
  /** The caller may write criteria (no training stage). */
  can_write: boolean;
  /** The caller may remove any criterion (owner or admin). */
  can_manage: boolean;
  max_per_organization: number;
};

export type FirmCriterionInput = {
  kind?: FirmCriterionKind;
  practice?: string | null;
  topic: string;
  position: string;
  /** Required with `voto_particular`: the playbook and the rule it disagrees with. */
  playbook_id?: string | null;
  rule_id?: string | null;
};

/**
 * Emitted by the server when the assistant consults the firm's criteria in a
 * trainee's turn: the criteria exactly as stored, with author and date, so the
 * attribution never depends on what the model says.
 */
export type FirmCriteriaEvent = {
  type: "firm_criteria";
  call_id: string;
  practice: string | null;
  topic: string | null;
  criteria: FirmCriterionSnapshot[];
  /** There were more matching criteria than the turn carries. */
  truncated: boolean;
  /** Set when the consultation failed; no criteria then. */
  error?: string;
};
// --- Training layer 3, card 14 (end) ---

/**
 * One of the pupil's stages and whether LiTT proposes the next one. The
 * evidence counts only since that stage last changed; for the stage that
 * covers every practice area, evidence of any practice area counts.
 */
export interface TrainingPromotionProposal {
    practice: string | null;
    from: TrainingStage;
    to: TrainingPromotionTarget;
    proposed: boolean;
    /**
     * What stops a proposal even once the counts are met, set whether or not
     * they are met yet; `proposed` also needs the counts (`required`).
     */
    blocked_by: "not_approved_after" | "general_stage_remains" | "overconfident" | null;
    approved_defenses: TrainingPromotionEvidence[];
    reviewed_works: TrainingPromotionEvidence[];
    /** The pupil's drafts approved by a mentor or a lawyer: shown, not required. */
    approved_versions: TrainingPromotionEvidence[];
    required: { approved_defenses: number; reviewed_works: number };
    /** Bulk-review audits the mentor evaluated since the stage changed: shown, not required. */
    evaluated_audits: TrainingPromotionAuditEvidence[];
    /** Full readings the pupil handed in since the stage changed: shown, not required. */
    readings: TrainingPromotionEvidence[];
    /** Layer 4: the gym attempts submitted since the stage changed. Evidence only: it blocks nothing. */
    gym: TrainingPromotionGym;
    /** Counts of the pupil's own marked turns: never a percentage or a comparison. */
    calibration: TrainingPromotionCalibration;
}
/** Gym counts for a stage's practice area (every area for the general stage). */
export interface TrainingPromotionGym {
    attempts: number;
    /** Seeded errors in those attempts, how many were found (a finding in their paragraph), and the hints used. */
    errors: number;
    found: number;
    hints: number;
}
export interface TrainingPromotionAuditEvidence extends TrainingPromotionEvidence {
    outcome: "adequate" | "needs_work";
}
/** The pupil's marked turns since the stage changed, and how their «Seguro» turns went. */
export interface TrainingPromotionCalibration {
    marked_turns: number;
    /** Below this many marked turns the calibration does not block (it shows «pocos datos»). */
    min_marked_turns: number;
    /** Turns marked «Seguro», and of them how many coincided with the AI's answer. */
    sure_marked: number;
    sure_coincided: number;
    min_sure_marked: number;
    enough: boolean;
}
/**
 * LiTT's evidence that a pasante could move from level 1 to level 2 in a
 * practice area (P11): counts of their own attempts, never a score. The mentor
 * decides; there is no suggestion to go down.
 */
export interface TrainingLevelSuggestion {
    to: 2;
    /** Criterion attempts in that area since the level (or stage) last changed. */
    attempts: number;
    /** The last `window` attempts are the ones weighed. */
    window: number;
    /** Of them, how many coincided with the AI's answer on a solid foundation. */
    solid_coincided: number;
    /** The attempts weighed, oldest first. */
    evidence: TrainingPromotionEvidence[];
}
/** One pasante stage's level, with the suggestion when there is one. `snoozed`: «Ahora no» hides it until 5 new attempts. */
export interface TrainingLevelEntry {
    practice: string | null;
    level: 1 | 2;
    /** Criterion attempts in that area since the level (or stage) last changed; 0 at level 2. */
    attempts: number;
    suggestion: TrainingLevelSuggestion | null;
    snoozed: boolean;
}
/** POST …/promotion/level-snooze: «Ahora no» on a level suggestion. */
export interface TrainingSnoozeLevelBody {
    practice: string | null;
}
/** GET /orgs/:orgId/training/pupils/:userId/promotion (the pupil's current mentor). */
export interface TrainingPromotion {
    proposals: TrainingPromotionProposal[];
    /** The level of each of the pupil's pasante stages and LiTT's suggestion to move up (N3). */
    levels: TrainingLevelEntry[];
    /**
     * Evidence in matters the mentor cannot open: counted, never used or
     * described (no practice area, no date, no id).
     */
    without_access: { turns: number; audits: number; readings: number };
}
/** POST …/promotion: accept a proposal still in force; the mentor always decides. */
export interface TrainingAcceptPromotionBody {
    practice: string | null;
    to: TrainingPromotionTarget;
}
export type TrainingUrgencyReason = "plazo" | "audiencia" | "cliente_urgente" | "otro";

// --- Training layer 3, card 15: authorship (begin) ---
/**
 * `GET /single-documents/:id/versions/:versionId/authorship`: an ESTIMATE of
 * how much of a version's text came from the assistant, from what LiTT
 * recorded (assistant edits, the generated or uploaded starting text). It is
 * computed on request and never stored. What cannot be attributed is
 * `undetermined`; it is not a detector of AI text.
 */
export type DocumentAuthorshipStatus =
  | "ok"
  /** The version's text is not extracted yet (or was never): nothing to attribute. */
  | "text_pending"
  | "text_failed"
  | "too_large"
  | "empty";
/** Where the version's starting text came from: the assistant, a file somebody uploaded, or no record. */
export type DocumentAuthorshipBaseline = "ai" | "file" | "unknown";
export interface DocumentAuthorshipWords {
  total: number;
  /** Text that entered through a person's own edits in LiTT. */
  person: number;
  /** Text equal to what the assistant inserted and a person accepted, or generated. */
  ai: number;
  undetermined: number;
}
export interface DocumentAuthorship {
  document_id: string;
  version_id: string;
  status: DocumentAuthorshipStatus;
  /** Always `true`: the figures are estimates by the rule the screen states. */
  estimate: true;
  baseline: DocumentAuthorshipBaseline;
  words: DocumentAuthorshipWords | null;
  /** Percent of `words.total`, rounded to multiples of 5 that add up to 100; `null` without text. */
  shares: { person: number; ai: number; undetermined: number } | null;
  /** Assistant edits recorded for this version and the ones it came from. */
  edits: { accepted: number; rejected: number; pending: number };
  /** Pages without a text layer: their text cannot be attributed. */
  textless_pages: number;
}
// --- Training layer 3, card 15 (end) ---

/**
 * A mentor's time-limited pass, for one matter's project, that lifts «Tu turno primero».
 * The mentor who cannot open that matter still sees that the pass exists and its dates, but
 * not the matter, the reason or the note: those are `null` and `details_withheld` is true.
 */
export interface TrainingUrgencyPass {
    id: string;
    org_id: string;
    trainee_user_id: string;
    project_id: string | null;
    starts_at: string;
    expires_at: string;
    reason_code: TrainingUrgencyReason | null;
    reason_note: string | null;
    revoked_at: string | null;
    details_withheld?: boolean;
}
/**
 * POST /orgs/:orgId/training/pupils/:userId/passes (the pupil's current
 * mentor). `duration_minutes` from 30 to 4320 (72 h), 480 (8 h) when
 * omitted; at most 5 passes in force per pupil. `reason_note` (up to 500
 * characters) is learning data and never reaches the audit; the audit keeps
 * `reason_code`.
 */
export interface TrainingGrantUrgencyPassBody {
    project_id: string;
    duration_minutes?: number;
    reason_code: TrainingUrgencyReason;
    reason_note?: string | null;
}
/** GET /orgs/:orgId/training/pupils/:userId/passes (the pupil's current mentor). */
export interface TrainingUrgencyPasses {
    passes: TrainingUrgencyPass[];
    /**
     * Only when the request named `?project_ids=`: those of them that a pass
     * can be granted on (the organization's, openable by the mentor and by
     * the pupil). The grant still refuses the others.
     */
    grantable_project_ids?: string[];
}
/** GET /training/me/supervision?org_id= : what the caller's mentor sees of them there. */
export interface TrainingSupervision {
    org_id: string;
    work_reviews: TrainingWorkReview[];
    defenses: TrainingDefense[];
    urgency_passes: TrainingUrgencyPass[];
    /** «Tu ruta»: the pupil's level and progress toward junior, as counts of their own evidence (N4). */
    progress: TrainingMyProgress;
}
/**
 * What «Tu ruta» shows (D2): counts of the pupil's own evidence toward junior
 * and the level of each practice area. There is no `blocked_by`, no proposal and
 * no level suggestion: those are the mentor's. Counted through the eyes of the
 * pupil's current mentor, so «Tu mentor también ve esto» is true.
 */
export interface TrainingMyProgress {
    /** False while the pupil has no mentor: nothing of the mentor's is counted then. */
    has_mentor: boolean;
    /** The level (1 or 2) of each pasante stage, the general stage first. */
    levels: { practice: string | null; level: 1 | 2 }[];
    /** One entry per pasante stage: what counts toward junior. */
    stages: TrainingMyProgressStage[];
}
export interface TrainingMyProgressStage {
    practice: string | null;
    stage: TrainingStage;
    to: "junior";
    /** The required counts, since the stage last changed. */
    reviewed_works: number;
    approved_defenses: number;
    required: { reviewed_works: number; approved_defenses: number };
    /** What the mentor also sees, with no minimum. */
    also_seen: {
        /** Of the last `of` attempts (at most 10), how many coincided with the AI's answer on a solid foundation. */
        solid_last: { count: number; of: number };
        /** «Sin duda» marks, and how many of them coincided. */
        sure: { coincided: number; marked: number };
        /** Findings of LiTT's review tasks the pupil decided. */
        findings_reviewed: number;
        /** Dismissals the mentor marked as an error. */
        discards_marked_error: number;
    };
}

// --- Training layer 3, card 16: promotion by evidence v2 (begin) ---
// --- Training layer 3, card 16 (end) ---

export interface TrainingSupervisionQuery {
    org_id: string;
}

/**
 * POST /single-documents/:documentId/versions/:versionId/training-approval:
 * the approval of a pasante's version, bound to the bytes it had
 * (docs/training.md).
 */
export interface TrainingVersionApproval {
    document_version_id: string;
    content_sha256: string;
    approved_at: string;
}

/**
 * POST /single-documents/:documentId/versions/markdown: a Markdown edit saved
 * as a new version (`source` 'user_edit'). Body `{ text, base_version_id }`;
 * 409 `document_version_conflict` when the base is no longer current.
 */
export interface MarkdownVersionSaved {
    id: string;
    version_number: number;
    source: string;
    created_at: string;
    filename: string;
    file_type: "md";
    size_bytes: number;
}

/** `text_status` of a version in a compare: `none` means it has no text to index. */
export type VersionCompareTextStatus = "ready" | "pending" | "failed" | "none";

/** One side of GET /single-documents/:documentId/versions/compare. */
export interface VersionCompareSide {
    id: string;
    version_number: number | null;
    filename: string | null;
    /** How the version was made (`assistant_edit` and `generated` are the AI's). */
    source: string | null;
    created_at: string;
    text_status: VersionCompareTextStatus;
    /** Only when `text_status` is `ready` and the text is within the size cap. */
    text: string | null;
    /** The text is ready but over the cap, so it was withheld. */
    too_large: boolean;
    /** PDF pages without a text layer; null = not measured. */
    textless_page_count: number | null;
}

/** GET /single-documents/:documentId/versions/compare?base=<id>&head=<id> */
export interface VersionCompare {
    base: VersionCompareSide;
    head: VersionCompareSide;
}

/** A document type a conversion starts from or produces. */
export type DocumentConversionType = "md" | "docx" | "pdf";

/**
 * What a conversion loses, as a fixed code per kind of loss. The client turns
 * a code into a sentence in the person's language; it never compares text.
 */
export type DocumentConversionLoss =
    | "md_raw_html"
    | "md_formulas"
    | "md_house_style"
    | "docx_comments"
    | "docx_tracked_changes"
    | "docx_headers_footers"
    | "docx_formatting"
    | "docx_legal_numbering"
    | "docx_images"
    | "docx_merged_cells"
    | "docx_footnotes_as_list"
    | "pdf_fonts_and_breaks"
    | "pdf_tracked_changes_as_shown"
    | "pdf_layout_lost";

/** What a Word file holds that a conversion changes; counted in the file itself. */
export interface DocumentConversionDetected {
    comments: number;
    tracked_insertions: number;
    tracked_deletions: number;
    images: number;
    /** Footnotes and endnotes. */
    footnotes: number;
    /** Header parts that carry text. */
    headers: number;
    /** Footer parts that carry text. */
    footers: number;
}

/** Why a conversion that is valid in general cannot run on this document. */
export type DocumentConversionBlocked = "pdf_without_text";

/**
 * GET /single-documents/:documentId/convert/preview?target=md|docx|pdf: the
 * notice shown before converting. Nothing is created. 404 without access,
 * 409 `training_approval_required` for a trainee's unapproved draft, 400
 * `convert_not_supported` for a pair that does not exist (PDF → Word).
 */
export interface DocumentConversionPreview {
    source_type: DocumentConversionType;
    target: DocumentConversionType;
    /** The fixed list of losses of this conversion. */
    losses: DocumentConversionLoss[];
    /** Counts from the Word file; null when the source is not a Word file. */
    detected: DocumentConversionDetected | null;
    /** Set when the conversion cannot run on this document (a PDF with no text). */
    blocked: DocumentConversionBlocked | null;
    /**
     * PDF source: pages with no text, which will not carry over. 0 when all
     * pages have text; null when the source is not a PDF or the count is unknown.
     * When every page is textless `blocked` is set as well.
     */
    textless_page_count: number | null;
    /** The name the new document would get. */
    new_filename: string;
}

/**
 * POST /single-documents/:documentId/convert, body `{ target }`: a NEW
 * document in the same project and folder, version 1, `source` 'converted'.
 * The original is not changed. 201 on success.
 */
export interface DocumentConversionResult {
    document_id: string;
    version_id: string;
    filename: string;
    file_type: DocumentConversionType;
    size_bytes: number;
    project_id: string | null;
    folder_id: string | null;
}

/**
 * POST /single-documents/:documentId/compare, body `{ against_document_id }`:
 * compares the current version of :documentId (the original) with that of the
 * other document (the negotiated one) into a NEW Word document with the
 * differences as tracked changes, in the original's folder, version 1,
 * `source` 'compared'. Neither source changes. 201 on success. 404 without
 * access to either, 409 `training_approval_required`, 403 without edit rights
 * on the original, 400 `compare_not_supported` (not both Word, not the same
 * project, the same document), `compare_unreadable`, `compare_source_too_large`;
 * 503 `compare_unavailable`.
 */
export type DocumentCompareResult = DocumentConversionResult;

/**
 * A document type Split sorts pages into. Product data (the built-in list is
 * Spanish and is never translated), not interface text.
 */
export interface SplitClass {
    name: string;
    description: string;
    identifier?: string;
}

/**
 * `GET`/`PUT /user/split-classes` and `/orgs/:orgId/split-classes`: the list in
 * force for that scope (its own, else the built-in one), whether it is the
 * scope's own, the built-in list to restore, and the limit (19, Split's).
 * `can_manage` only on the firm's.
 */
/**
 * The firm's profile (docs/firm-profile.md): every field optional. `hq_state`
 * and `other_states` are ISO 3166-2:MX codes; the label is the client's.
 */
export interface FirmProfile {
    hq_state?: string;
    hq_city?: string;
    other_states?: string[];
    size?: "1" | "2-5" | "6-20" | "21-50" | "51+";
    practice_areas?: string[];
    client_type?: "individuals" | "companies" | "public_sector" | "mixed";
    industries?: string[];
    brief_language?: "es-MX" | "en-US";
    description?: string;
}

/** `GET/PUT /orgs/:orgId/profile`. `profile` is null until an owner or admin saves one. */
export interface FirmProfileSettings {
    profile: FirmProfile | null;
    can_manage: boolean;
}

/**
 * The file name convention (docs/download-naming.md): what names every file
 * that leaves LiTT. The elements go in the listed order, `document` always
 * among them.
 */
export type DownloadNamingElement =
    | "matter_number"
    | "matter_name"
    | "document"
    | "version"
    | "date"
    | "label"
    | "initials";

export interface DownloadNaming {
    elements: DownloadNamingElement[];
    separator: "_" | "-" | " ";
    date: "DDMMYYYY" | "YYYY-MM-DD" | "YYYYMMDD" | "DD-MM-YYYY";
}

/**
 * `GET`/`PUT /user/download-naming` and `/orgs/:orgId/download-naming`: the
 * convention in force for that scope (its own, else the included one) and
 * whether it is the scope's own. `PUT` takes `{ naming }`, where null restores
 * the included one. `can_manage` only on the firm's.
 */
export interface DownloadNamingSettings {
    naming: DownloadNaming;
    custom: boolean;
    can_manage?: boolean;
}

export interface SplitClassesSettings {
    classes: SplitClass[];
    custom: boolean;
    defaults: SplitClass[];
    max: number;
    can_manage?: boolean;
}

/**
 * `GET /single-documents/:documentId/split`: what "Separar expediente" would
 * do to the current version of a PDF, computed locally. Nothing is sent to
 * LandingAI. `estimated_*` is Split's price for the text (1 credit per 5,000
 * characters, 1 credit = 0.01 USD). Decide by the booleans, never by text.
 */
export interface DocumentSplitState {
    version_id: string;
    page_count: number;
    characters: number;
    estimated_credits: number;
    estimated_cost_usd: number;
    /** Pages with no text layer and no scan reading: Split must wait until the scan is read (automatic; it can be retried from the document). */
    unread_pages: number;
    needs_scan_reading: boolean;
    /** More pages (400) or text (4 MiB) than Split takes. */
    too_large: boolean;
    key_available: boolean;
    can_edit: boolean;
    classes: SplitClass[];
    classes_source: "user" | "org" | "default";
}

/** One proposed document. `type` is a name from `classes`, or null when none fits. Pages are 1-indexed. */
export interface DocumentSplitGroup {
    type: string | null;
    identifier: string | null;
    pages: number[];
}

/**
 * `POST /single-documents/:documentId/split`: sends the text to LandingAI and
 * returns its proposal. Nothing is stored and nothing is created. The groups
 * partition the pages of `version_id`.
 */
export interface DocumentSplitProposal {
    version_id: string;
    page_count: number;
    groups: DocumentSplitGroup[];
    classes: SplitClass[];
    /** What LandingAI charged, in credits. */
    credits: number;
}

/** A group the person confirmed, in `POST /single-documents/:documentId/split/create`. */
export interface DocumentSplitCreateGroup {
    pages: number[];
    name: string;
    type: string | null;
}

/**
 * `POST /single-documents/:documentId/split/create`, body `{ version_id,
 * groups }`: one NEW PDF per group, with the original pages, in the original's
 * folder, version 1, `source` 'split'. The original is not changed. 201.
 * 409 `document_version_conflict` if `version_id` is no longer the current
 * version; 400 `split_invalid_groups`.
 */
export interface DocumentSplitCreateResult {
    documents: DocumentConversionResult[];
}

/**
 * Interface language a user can choose (`uiLocale` in `GET`/`PATCH
 * /user/profile`, `locale` in `POST /auth/signup`). `null` in the profile
 * means automatic: the client negotiates from the browser or Word language
 * and falls back to `es-MX`.
 */
export type UiLocale = "en-US" | "es-MX";

/**
 * The text size a person picks in Settings > Appearance: 100 %, 112.5 % and
 * 125 % of the browser's base size. `normal` is the default.
 */
export type TextSize = "normal" | "large" | "xlarge";

/** The theme a person chose: Claro, Oscuro, or Automático (follows the device). */
export type Theme = "light" | "dark" | "system";

/** `GET /platform/me`: what the invite-only beta lets the caller do. */
export interface PlatformMe {
    admin: boolean;
    can_create_org: boolean;
}

/** Uses of each feature, by count. */
export type PlatformStatsUsage = Record<
    "chats" | "documents" | "compared" | "converted" | "scans" | "split" | "tabular" | "training",
    number
>;

/** `GET /platform/stats`, administrators only: counts, never content. */
export interface PlatformStats {
    generated_at: string;
    legal_version: string;
    totals: { users: number; deleted_users: number; organizations: number; awaiting_acceptance: number };
    breakdowns: Record<"scope" | "title" | "jurisdiction" | "practice_area", { key: string | null; count: number }[]>;
    usage: { last_7_days: PlatformStatsUsage; last_30_days: PlatformStatsUsage };
    organizations: { name: string; members: number; usage: PlatformStatsUsage }[];
    people: {
        deleted: boolean;
        name: string | null;
        email: string | null;
        organizations: string[];
        scope: string | null;
        title: string | null;
        jurisdiction: string | null;
        practice_areas: string[];
        usage: PlatformStatsUsage;
        last_activity: string | null;
    }[];
    /** Silent citation check: stored results by UTC day and band, last 30 days. Counts only. */
    citation_check: {
        totals: Record<"not_supported" | "review" | "supported", number>;
        days: ({ day: string } & Record<"not_supported" | "review" | "supported", number>)[];
    };
}

/** A platform (beta) invitation; `/platform/invitations`, administrators only. */
export interface PlatformInvitation {
    id: string;
    email: string;
    status: "pending" | "used" | "cancelled";
    expires_at: string;
    created_at: string;
    used_at: string | null;
    /** Only on the create response: whether GoTrue sent the invitation email
     *  (false: the person has an account, or sending failed). */
    email_sent?: boolean;
}

// ---------------------------------------------------------------------------
// Requests inside a retainer matter (docs/matter-requests.md)
// ---------------------------------------------------------------------------

export type MatterRequestStatus =
  | "received"
  | "in_review"
  | "with_client"
  | "with_counterparty"
  | "closed"
  | "cancelled";

export type MatterRequestComplexity = "routine" | "standard" | "complex";

/** The cost level of the person a request is assigned to. */
export type MatterRequestLevel = "apprentice" | "junior" | "senior" | "partner";

export type MatterRequestTypeSeed =
  | "contracts_clients"
  | "contracts_suppliers"
  | "intellectual_property"
  | "shareholder_meetings"
  | "corporate_books"
  | "client_query"
  | "other";

/** One entry of the firm's catalog. A default entry has `seed_key` and, until
 *  it is renamed, no `name`: the app words it in the reader's language. */
export type MatterRequestType = {
  id: string;
  seed_key: MatterRequestTypeSeed | null;
  name: string | null;
  sort_order: number;
  archived: boolean;
  /** The firm marked the type as good for training people: only then can a
   *  routine, not urgent request of it be offered as a training route. */
  formative: boolean;
};

export type MatterRequestTypeList = {
  types: MatterRequestType[];
  /** The caller may edit the catalog (owner or admin of the firm). */
  can_manage: boolean;
};

/** A ready playbook linked to a request type of the firm. */
export type RequestTypePlaybook = {
  type_id: string;
  playbook_id: string;
  name: string;
  linked_at: string;
};

/** A ready playbook shared with the firm: one that can be linked. */
export type RequestTypePlaybookOption = { id: string; name: string };

export type RequestTypePlaybookLinks = {
  /** Open links only; an unlinked one stays in the history, not here. */
  links: RequestTypePlaybook[];
  available: RequestTypePlaybookOption[];
  /** The caller may link and unlink (owner or admin of the firm). */
  can_manage: boolean;
};

export type RequestTypePlaybookUnlinked = {
  type_id: string;
  playbook_id: string;
  unlinked: true;
};

export type MatterRequestRound = {
  id: string;
  round_number: number;
  /** ISO date (YYYY-MM-DD). */
  round_date: string;
  document_id: string;
  version_id: string;
  version_number: number | null;
  filename: string | null;
};

export type MatterRequest = {
  id: string;
  matter_id: string;
  type_id: string;
  title: string;
  complexity: MatterRequestComplexity;
  status: MatterRequestStatus;
  assignee_user_id: string | null;
  assignee_level: MatterRequestLevel | null;
  /** ISO dates (YYYY-MM-DD). */
  received_on: string;
  closed_on: string | null;
  /** Distinct round numbers linked to the request: the effort measure. */
  round_count: number;
  /** Set when a WhatsApp group made the request: the group's name. Null for any other origin. */
  source?: { kind: "whatsapp"; group: string } | null;
  /** Set when the client's assistant handed a question to the lawyer: the question, why, and whether it looked urgent. */
  client_question?: {
    text: string;
    reason: ClientAssistantEscalationReason;
    urgent: boolean;
    /** The last four digits of the number of the authorized person who asked, when the question came through WhatsApp; null when they are no longer on the list. */
    asked_by_last4?: string | null;
  };
  version: number;
  created_at: string;
  updated_at: string;
};

export type MatterRequestEvent = {
  id: string;
  actor_user_id: string | null;
  action:
    | "created"
    | "edited"
    | "status_changed"
    | "assigned"
    | "unassigned"
    | "round_linked"
    | "round_unlinked"
    | "triage_proposed"
    | "triage_accepted"
    | "triage_edited"
    | "triage_discarded"
    | "member_added";
  detail: Record<string, unknown>;
  created_at: string;
};

// ---- Donna triage of a request (docs/request-triage.md) ----

export type TriageUrgency = "low" | "normal" | "urgent";
export type TriageKind =
  | "type"
  | "complexity"
  | "urgency"
  | "candidate"
  | "strategy"
  | "question"
  | "document";
export type TriageDecisionAction = "accepted" | "edited" | "discarded";

export type TriageDecision = {
  action: TriageDecisionAction;
  actor_user_id: string | null;
  created_at: string;
  /** What the lawyer chose or wrote when editing. */
  edited_type_id: string | null;
  edited_enum: string | null;
  edited_user_id: string | null;
  edited_text: string | null;
  edited_purpose: string | null;
};

export type TriageItem = {
  id: string;
  kind: TriageKind;
  position: number;
  /** type: a catalog type id. complexity/urgency: the enumeration. candidate: a matter member. */
  type_id: string | null;
  enum_value: string | null;
  user_id: string | null;
  /** The candidate's name or email, for display to the lawyer only. */
  user_label: string | null;
  /** A draft: a strategy step, a question, or the name of a document to draft. */
  text: string | null;
  purpose: string | null;
  playbook: { id: string; name: string } | null;
  confidence: number | null;
  low_confidence: boolean;
  forced_by_alarm: boolean;
  /** The step rests on a passage of a document that was found in it. */
  cited: boolean;
  decision: TriageDecision | null;
};

export type TriageRun = {
  id: string;
  trigger: "auto" | "manual";
  created_at: string;
  /** unavailable: Jev did not answer («clasificación no disponible»); invalid: its answer did not fit. */
  classify_status: "ok" | "unavailable" | "invalid";
  /** no_key: the firm has no AI key, so the drafts did not run. */
  generative_status: "ok" | "empty" | "no_key" | "unavailable" | "invalid";
  docs_total: number;
  docs_read: number;
  docs_partial: number;
  /** The versions this run read: what its drafts are computed from. */
  read_version_ids: string[];
  unread: { version_id: string; filename: string | null }[];
  quotes_rejected: number;
};

export type TriageCard = {
  /** The project's Donna switch. */
  enabled: boolean;
  /** The caller may accept, edit or discard (owner or editor of the matter, not in training). */
  can_decide: boolean;
  /** A run for this request is under way. */
  pending: boolean;
  usage: { used: number; limit: number };
  run: TriageRun | null;
  items: TriageItem[];
  /** The reader can no longer open one of the documents the run read: every draft's text and purpose are null. */
  drafts_withheld: boolean;
  /** Playbooks linked to the suggested type (or the request's type when none was suggested). */
  playbooks: { id: string; name: string }[];
  /** Who could take the request, with reasons. Only for somebody who decides on
   *  the card; null for everybody else and when it could not be made. */
  suggested_owner: SuggestedOwner | null;
  /** A request a direct rule of the email intake made that Donna did not read because the firm
   *  has not chosen her model, or has no key of its own for it. Null otherwise, and once set. */
  not_run_reason: "donna_model_missing" | "donna_key_missing" | null;
};

/** A reason is a code with a small value; the screen words it. Never a number
 *  of requests open, hours or a rating. */
export type SuggestedOwnerReason =
  | { code: "level_fits"; complexity: MatterRequestComplexity }
  | { code: "practice_match"; practice: string }
  | { code: "practice_other" }
  | { code: "practice_no_data" }
  | { code: "load_within" }
  | { code: "load_near" }
  | { code: "load_no_data" }
  /** Requests of the same type the person closed in this matter. */
  | { code: "history"; count: number }
  | { code: "mentor_in_matter" };

export type SuggestedOwnerOption = {
  user_id: string;
  user_label: string | null;
  /** The cost level the firm's roles suggest for the person; null when they do not say. */
  level: MatterRequestLevel | null;
  reasons: SuggestedOwnerReason[];
  /** Jev's candidate too (shown beside the list, never merged into it). */
  jev: boolean;
};

/** A request that is good for training: a pupil of the matter, the stage they hold
 *  for its practice area, and their mentor. A suggestion, never an assignment. */
export type TrainingRouteOption = {
  user_id: string;
  user_label: string | null;
  stage: "pasante" | "junior";
  mentor_user_id: string;
  mentor_label: string | null;
  /** The mentor can open the matter. When not, the card offers to add them, to
   *  somebody who may (the matter owner or a firm admin) and to nobody else. */
  mentor_on_matter: boolean;
};

/** Up to three people, in order, made in code from the matter's own owners and
 *  editors, and up to three training routes (empty unless the firm marked the type). */
export type SuggestedOwner = { options: SuggestedOwnerOption[]; training: TrainingRouteOption[] };

export type TriageDecisionInput = {
  action: TriageDecisionAction;
  /** Needed to accept or edit a type or a complexity: it changes the request. */
  version?: number;
  type_id?: string;
  complexity?: MatterRequestComplexity;
  urgency?: TriageUrgency;
  user_id?: string;
  text?: string;
  purpose?: string;
};

export type DonnaUsage = {
  month: string;
  limit: number;
  used: number;
  remaining: number;
  engines: {
    jev: { runs: number; input_tokens: number; output_tokens: number; cost_usd: number };
    byok: { runs: number };
  };
  /** An opaque label per project («Proyecto 1»): a private matter's name is not shown outside its team. */
  projects: { label: string; runs: number }[];
};

/**
 * One member's monthly limit on jobs run with the firm's key (null: no limit;
 * 0: nothing runs on the firm's key).
 */
export type FirmKeyMemberLimit = {
  user_id: string;
  monthly_limit: number | null;
};

/** What the firm's owner or administrators read: each member's month of work with the firm's key. */
export type FirmKeyUsage = {
  /** The month the counts are of, `YYYY-MM` (Mexico City). */
  month: string;
  members: (FirmKeyMemberLimit & { jobs: number })[];
};

export type MatterRequestDetail = MatterRequest & {
  rounds: MatterRequestRound[];
  events: MatterRequestEvent[];
};

/** A matter member a request can be assigned to. */
export type MatterRequestAssignee = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  role: "matter_owner" | "editor";
  /** The level the firm's roles suggest; null when they do not say. */
  suggested_level: MatterRequestLevel | null;
  /** Only for somebody who assigns work in the matter: whether this person is
   *  within or near their capacity (never a number); null when they set none.
   *  Absent when the reader cannot assign. */
  load_status?: PersonLoadStatus | null;
};

export type MatterRequestList = {
  /** The matter is marked as a retainer; only then does it take requests. */
  retainer: boolean;
  /** The caller may mark or unmark the retainer (matter owner). */
  can_manage_retainer: boolean;
  requests: MatterRequest[];
  types: MatterRequestType[];
  assignees: MatterRequestAssignee[];
  /** The caller may create and change requests (matter owner or editor). */
  can_write: boolean;
  /** The caller may also give a request an assignee: `can_write` and not in training. */
  can_assign: boolean;
  /** The caller may add a person to the matter to assign work: the matter owner
   *  or a firm admin who can open it, and not in training. */
  can_add_member: boolean;
};

/** A person of the firm who is not on the matter and could be added to it. */
export type MatterRequestMemberCandidate = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  /** The level the firm's roles suggest; null when they do not say. */
  suggested_level: MatterRequestLevel | null;
};

export type MatterRequestMemberCandidates = { candidates: MatterRequestMemberCandidate[] };

/** What adding a person to the matter wrote: always an editor. */
export type MatterRequestMemberAdded = { user_id: string; role: "editor" };

export type MatterRequestInput = {
  title: string;
  type_id: string;
  complexity: MatterRequestComplexity;
  /** ISO date; defaults to today. */
  received_on?: string;
  assignee_user_id?: string | null;
  assignee_level?: MatterRequestLevel | null;
};

export type MatterRequestPatch = {
  /** The version the caller read; a stale one answers 409. */
  version: number;
  title?: string;
  type_id?: string;
  complexity?: MatterRequestComplexity;
  status?: MatterRequestStatus;
  received_on?: string;
  closed_on?: string;
  assignee_user_id?: string | null;
  assignee_level?: MatterRequestLevel | null;
};

export type MatterRequestRoundInput = {
  version_id: string;
  /** Defaults to the next number of the request. */
  round_number?: number;
  /** ISO date; defaults to today. */
  round_date?: string;
};

/** Counts of the requests of the firm's retainer matters. Numbers and opaque
 *  labels only: never a title, a matter name, a person or any request text. */
export type MatterRequestCountsPeriod = "month" | "quarter";

export type MatterRequestCountBreakdown = {
  total: number;
  open: number;
  closed: number;
  cancelled: number;
};

export type MatterRequestCounts = {
  period: MatterRequestCountsPeriod;
  /** ISO dates (YYYY-MM-DD), both inclusive. */
  period_start: string;
  period_end: string;
  totals: {
    /** Received in the period. */
    received: number;
    open: number;
    closed: number;
    cancelled: number;
    /** Not closed or cancelled at the end of the period. */
    open_at_end: number;
    closed_in_period: number;
    cancelled_in_period: number;
    /** Distinct negotiation rounds of the requests received in the period. */
    rounds: number;
    /** Median calendar days from received to closed of the requests closed
     *  in the period (never hours); null when none closed. */
    median_days: number | null;
  };
  /** One row per retainer matter, labelled by its position, never by name. */
  by_matter: Array<
    MatterRequestCountBreakdown & { ordinal: number; rounds: number; median_days: number | null }
  >;
  by_type: Array<
    MatterRequestCountBreakdown & {
      type_id: string;
      seed_key: MatterRequestTypeSeed | null;
      name: string | null;
      archived: boolean;
    }
  >;
  by_complexity: Array<MatterRequestCountBreakdown & { key: MatterRequestComplexity }>;
  by_level: Array<MatterRequestCountBreakdown & { key: MatterRequestLevel | "unassigned" }>;
  by_status: Array<{ key: MatterRequestStatus; total: number }>;
};

// ---------------------------------------------------------------------------
// Client profile of a retainer matter (docs/client-profile.md)
// ---------------------------------------------------------------------------

export type ProfileFactKind = "contract" | "date" | "power_of_attorney" | "obligation" | "other";

/** What a fact says, by kind. Dates are ISO (YYYY-MM-DD) and stored as entered. */
export type ProfileFactData = {
  /** contract */
  counterparty?: string;
  object?: string;
  /** date: which date this is */
  date_kind?: "effective" | "expiry" | "renewal_notice";
  date_on?: string;
  /** date: the rule as the document words it, when there is no single date */
  rule_text?: string;
  /** date: a notice period, in days of the unit named by `notice_day_type` */
  notice_days?: number;
  notice_day_type?: "calendar" | "business";
  /** power_of_attorney */
  grantee?: string;
  scope?: string;
  granted_on?: string;
  expires_on?: string;
  /** obligation */
  description?: string;
  periodicity?: string;
  /** other */
  note?: string;
};

/** The state the lawyer gave a fact. `pending` until somebody decides. */
export type ProfileFactStatus = "pending" | "confirmed" | "rejected";

/** Why the cited passage can no longer be trusted as read. */
export type ProfileFactStaleReason =
  | "version_missing"
  | "text_unavailable"
  | "text_changed";

export type ProfileFactSource = {
  document_id: string;
  version_id: string;
  /** Null when the version no longer exists. */
  version_number: number | null;
  filename: string | null;
  start_char: number;
  end_char: number;
  quote: string;
  text_sha256: string;
};

export type ProfileFactEvent = {
  id: string;
  actor_user_id: string | null;
  action: "created" | "confirmed" | "rejected";
  reason: string | null;
  created_at: string;
};

export type ProfileFact = {
  id: string;
  matter_id: string;
  kind: ProfileFactKind;
  label: string;
  data: ProfileFactData;
  status: ProfileFactStatus;
  /** Null unless the cited text changed or went away. A rejected fact is never stale. */
  stale_reason: ProfileFactStaleReason | null;
  /** `stale` when pending or confirmed but the source changed; else the status. */
  effective_status: ProfileFactStatus | "stale";
  source: ProfileFactSource;
  created_by: string | null;
  created_at: string;
  /** Who last decided and when; null while pending. */
  decided_by: string | null;
  decided_at: string | null;
  events: ProfileFactEvent[];
};

/** A document version of the matter's project a fact can cite. */
export type ProfileSourceVersion = {
  document_id: string;
  version_id: string;
  version_number: number | null;
  filename: string | null;
};

/** Somebody who captured or decided a fact, named for the reader. */
export type ProfilePerson = {
  user_id: string;
  name: string | null;
};

export type ClientProfile = {
  /** The matter is a private retainer; only then does it take facts. */
  retainer: boolean;
  /** The caller may add, confirm and reject facts (matter owner or editor). */
  can_write: boolean;
  /** The caller may confirm and reject facts: `can_write` and not in training. */
  can_decide: boolean;
  facts: ProfileFact[];
  /** Offered to editors for the add-fact form; empty for the rest. */
  versions: ProfileSourceVersion[];
  /** Names of the people the facts and their events point at. */
  people: ProfilePerson[];
};

/** The closed list of areas of law of a client's line of business (the eleven ContextLex MX uses). */
export type ClientMateria =
  | "penal"
  | "civil"
  | "mercantil"
  | "fiscal"
  | "laboral"
  | "administrativo"
  | "electoral"
  | "constitucional"
  | "ambiental"
  | "salud"
  | "educacion";

/** The client's line of business (giro) and materias of an iguala, as the lawyer captured them. */
export type ClientLineOfBusiness = {
  /** The matter is a private retainer; only then does it take a giro. */
  retainer: boolean;
  /** The caller may save it: matter owner or editor who is not in training. */
  can_write: boolean;
  /** Short text (at most 120 characters) the lawyer wrote; null while nothing is captured. */
  giro: string | null;
  materias: ClientMateria[];
  /** Giro and at least one materia are captured: what the law-change radar needs to run. */
  has_law_alert_profile: boolean;
  /** Who saved it and when; null while nothing is saved. */
  captured_by: ProfilePerson | null;
  captured_at: string | null;
};

export type ClientLineOfBusinessInput = {
  giro: string;
  materias: ClientMateria[];
};

export type ProfileFactInput = {
  kind: ProfileFactKind;
  label: string;
  data: ProfileFactData;
  source: {
    version_id: string;
    /** The passage of the document that backs the fact, as the document words it. */
    quote: string;
  };
};

/**
 * Where the text of a version would go if the lawyer asks the space's AI to
 * propose facts: the provider and model the project chat uses for this person.
 * `null` when there is no such route (no key, no model) or the caller only reads.
 */
export type ProfileExtractionRoute = {
  provider: string;
  model: string;
};

/** What one assisted-extraction run did. Proposals are pending facts, to be confirmed one by one. */
export type ProfileExtraction = {
  proposed: number;
  /** The model's quote is not in the version's text: discarded, never saved. */
  discarded_quote_not_found: number;
  /** Beyond the cap of 25, outside the closed schema, or refused by the profile's own rules. */
  discarded_invalid: number;
  /** The same fact from the same passage already exists in the profile. */
  discarded_duplicate: number;
  /** The facts this run saved, in order. */
  fact_ids: string[];
};

export type ProfileFactDecisionInput = {
  /** Optional note kept with the decision (up to 500 characters). */
  reason?: string;
};

/** Batch decision: confirm or reject up to 50 facts, one outcome per fact. */
export type ProfileFactBatchInput = ProfileFactDecisionInput & {
  action: "confirm" | "reject";
  factIds: string[];
};

export type ProfileFactBatchResult = {
  results: {
    fact_id: string;
    outcome: "ok" | "conflict" | "not_found" | "forbidden" | "error";
    /** e.g. fact_already_decided, fact_stale */
    code?: string;
  }[];
};

// ---------------------------------------------------------------------------
// Deadline radar of a retainer matter (docs/deadline-radar.md)
// ---------------------------------------------------------------------------

/**
 * `expiry`: a contract's end date. `notice`: the last day to give notice
 * (the date minus the notice period, in calendar days). `power_expiry`: a
 * power of attorney's expiration.
 */
export type RadarItemType = "expiry" | "notice" | "power_expiry" | "obligation_due";

/** `open` and `acknowledged` are alive; `dismissed` and `done` are closed. */
export type RadarItemState = "open" | "acknowledged" | "dismissed" | "done";

/**
 * Where the item sits relative to today (America/Mexico_City): `overdue`
 * (before today), `next_30` (today to 30 days ahead), `later`, or `review`
 * (no date was computed).
 */
export type RadarBucket = "overdue" | "next_30" | "later" | "review";

/**
 * Why an item has no computed date. `business_days`: the notice is in
 * business days, which LiTT never computes. `missing_date`: the fact names a
 * rule or a period but no date to count from.
 */
export type RadarReviewReason = "business_days" | "missing_date" | "anchor_unavailable";

export type RadarItem = {
  /**
   * Stable name of the item: `<fact_id>:<type>`, or, for an obligation rule,
   * `<rule_code>@<version>:<anchor fact id>`.
   */
  key: string;
  /** The fact the item comes from (for an obligation item, the anchor the lawyer chose). */
  fact_id: string;
  type: RadarItemType;
  /** The fact's label; for an obligation item, the rule's code (the page words the name). */
  label: string;
  /** ISO date (YYYY-MM-DD), computed in code. Null for a `review` item. */
  due_on: string | null;
  /** Calendar days from today to `due_on` (negative when overdue); null without a date. */
  days_left: number | null;
  bucket: RadarBucket;
  review_reason: RadarReviewReason | null;
  /** Date and period the day was computed from, when it is a notice. */
  base_on: string | null;
  notice_days: number | null;
  /** The rule as the document words it, when the fact has one. */
  rule_text: string | null;
  state: RadarItemState;
  /** Who last acted and when; null while untouched. */
  acted_by: string | null;
  acted_at: string | null;
  /** The reason given when it was dismissed. */
  reason: string | null;
  /** The cited passage of the fact the item comes from; null when the anchor fact no longer counts. */
  source: ProfileFactSource | null;
  /** The rule behind an `obligation_due` item; null for the rest. */
  obligation: RadarItemObligation | null;
};

/** What an obligation item says about its rule (docs/obligation-rules.md). */
export type RadarItemObligation = {
  rule_key: string;
  name_key: string;
  kind: ObligationRuleKind;
  /** First day of a `window` rule; null otherwise or when it has no date. */
  starts_on: string | null;
  milestones: ObligationRuleMilestone[];
  requires_business_days: boolean;
  citations: ObligationRuleCitation[];
  /** Legal's notes, plain text. */
  notes: string | null;
};

// ---------------------------------------------------------------------------
// Obligation rules of a retainer matter (docs/obligation-rules.md)
// ---------------------------------------------------------------------------

/** `deadline`: one last day. `window`: opens and closes. `expiry`: a validity that ends. */
export type ObligationRuleKind = "deadline" | "window" | "expiry";
/** One step of a count, applied in order: calendar days, months, years (negative counts back), business days (never computed), or an adjustment to the month's first or last day. */
export type ObligationRuleOp =
  | { unit: "days" | "months" | "years" | "business_days"; amount: number }
  | { adjust: "month_start" | "month_end" };
export type ObligationRuleMilestone = { kind: "due" | "opens" | "closes"; ops: ObligationRuleOp[] };
export type ObligationRuleCitation = {
  source_code: string;
  law: string;
  location: string;
  /** The words of the law, as the official source gives them. */
  text: string;
  url: string;
  /** As the official source states it, e.g. `DOF 20-10-2023`. */
  last_reform: string;
};
export type ObligationRuleVerification = {
  status: "verified" | "unverified";
  verified_by: string | null;
  verified_on: string | null;
};
export type ObligationAnchorMode = "direct" | "first_cycle";

export type ObligationRule = {
  /** `<code>@<version>`. */
  key: string;
  code: string;
  version: number;
  name_key: string;
  applies_when_key: string;
  /** i18n key of the sentence naming the date the rule counts from. */
  anchor_key: string;
  /** How the first anchor is worked out from the date a right was granted, when the rule allows it. */
  first_cycle: { from: string; ops: ObligationRuleOp[]; only_if: string | null; cap_years: number | null } | null;
  kind: ObligationRuleKind;
  milestones: ObligationRuleMilestone[];
  /** Counts business days: LiTT never computes it, the item is left to review. */
  requires_business_days: boolean;
  citations: ObligationRuleCitation[];
  notes: string | null;
  /** ISO date the official sources were consulted. */
  consulted_on: string;
  verification: ObligationRuleVerification;
  /** Turned on for this matter. Only a verified rule can be. */
  active: boolean;
  /** The confirmed fact the active rule counts from, and how. */
  anchor: { fact_id: string; mode: ObligationAnchorMode } | null;
  changed_by: string | null;
  changed_at: string | null;
};

/** A confirmed fact with a date: what a rule can count from. */
export type ObligationAnchorChoice = {
  fact_id: string;
  label: string;
  date_on: string;
  date_kind: "effective" | "expiry" | "renewal_notice" | null;
};

export type MatterObligationRules = {
  /** The matter is a private retainer; only then does it have rules. */
  retainer: boolean;
  /** The caller may turn rules on and off (owner or editor). */
  can_write: boolean;
  rules: ObligationRule[];
  /** The matter's confirmed, not stale dated facts the lawyer can pick as an anchor. */
  anchor_choices: ObligationAnchorChoice[];
  people: ProfilePerson[];
};

/**
 * Why a suggestion no longer stands (computed when it is read): the cited text
 * changed or is gone, or the catalog rule is no longer the verified version
 * the suggestion pointed at.
 */
export type RuleSuggestionStaleReason =
  | "text_changed"
  | "version_missing"
  | "text_unavailable"
  | "rule_changed"
  | "rule_unverified";

/**
 * An AI suggestion that a catalog rule may apply to the client
 * (docs/obligation-rules.md, "Rule suggestions"). It carries no date: dates are
 * computed by the engine once a lawyer turns the rule on from a confirmed fact.
 * `reason` is the model's own words and is not verified; `quote` is a passage
 * of the document that the code found in its text.
 */
export type RuleSuggestion = {
  id: string;
  matter_id: string;
  /** `<code>@<version>`, as in `ObligationRule.key`. */
  rule_key: string;
  rule_code: string;
  rule_version: number;
  /**
   * `document`: the AI cited a passage of a document (`quote`, `source`).
   * `lawyer_answer` (S8c): the lawyer answered "yes" to a closed question; there
   * is no passage, no document and no model words (`reason` is null): it reads
   * "according to the answer of {creator}", the lawyer who answered.
   */
  evidence: "document" | "lawyer_answer";
  /** The passage as the document words it; null for `lawyer_answer`. */
  quote: string | null;
  reason: string | null;
  page: number | null;
  /** Null for `lawyer_answer`. */
  source: {
    document_id: string;
    version_id: string;
    version_number: number | null;
    filename: string | null;
    start_char: number;
    end_char: number;
    text_sha256: string;
  } | null;
  /** The question a `lawyer_answer` suggestion answers. */
  question_id: string | null;
  /** The last decision; `pending` when nobody decided. */
  status: "pending" | "accepted" | "discarded";
  stale_reason: RuleSuggestionStaleReason | null;
  /** `obsolete` when the suggestion no longer stands and was not discarded. */
  effective_status: "pending" | "accepted" | "discarded" | "obsolete";
  created_by: string | null;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
};

export type RuleSuggestions = {
  retainer: boolean;
  /** The caller may ask for suggestions and decide them (owner or editor, not in training). */
  can_write: boolean;
  suggestions: RuleSuggestion[];
  /** Document versions a run can read; empty for readers. */
  versions: ProfileSourceVersion[];
  /** S8c: closed yes/no questions still open (nobody answered, and no document settles the rule). */
  questions: RuleQuestion[];
  people: ProfilePerson[];
};

/**
 * S8c: a closed yes/no question about a catalog rule whose applicability
 * depends on a fact the documents do not state. The AI only said WHICH rule needs
 * one; the question is `applies_when` (legal's own wording of the rule's
 * condition, from the catalog), asked by the UI in a fixed sentence. No model
 * text. The answer is the lawyer's and is never sent to any AI; a "no" is only
 * recorded and is never shown as "the rule does not apply".
 */
export type RuleQuestion = {
  id: string;
  matter_id: string;
  rule_key: string;
  rule_code: string;
  rule_version: number;
  applies_when: string;
  created_at: string;
};

export type RuleQuestionAnswerInput = { answer: "yes" | "no" };

/** "yes" creates a pending suggestion (evidence `lawyer_answer`); "no" only records. */
export type RuleQuestionAnswerResult = {
  question_id: string;
  answer: "yes" | "no";
  suggestion: RuleSuggestion | null;
};

export type RuleReadDocument = {
  version_id: string;
  document_id: string;
  version_number: number | null;
  filename: string | null;
  chars: number;
};

export type RuleReadSkipped = {
  version_id: string;
  version_number: number | null;
  filename: string | null;
  /** `too_long`: above 120,000 characters, never sent. `no_text`: no ready text. */
  reason: "too_long" | "no_text";
};

/** What reading all the documents would do: whole documents grouped into calls, and what is left out. */
export type RuleReadPlan = {
  max_chars: number;
  batches: { chars: number; documents: RuleReadDocument[] }[];
  skipped: RuleReadSkipped[];
};

export type RuleReadBatchInput = { runId: string; versionIds: string[] };

/** What one call of a multi-document read did (a `RuleSuggestionRun` plus the questions). */
export type RuleReadBatchResult = RuleSuggestionRun & {
  questions_asked: number;
  discarded_question_invalid: number;
  /** Earlier suggestions of this run replaced by a better citation of the same rule. */
  superseded: number;
};

/** What one suggestion run did: how many it kept and why the rest were discarded. */
export type RuleSuggestionRun = {
  suggested: number;
  discarded_unknown_rule: number;
  discarded_already_active: number;
  discarded_quote_not_found: number;
  discarded_duplicate: number;
  /** Beyond the cap of 20, outside the closed schema, or a repeated rule. */
  discarded_invalid: number;
  suggestion_ids: string[];
};

export type RuleSuggestionDecisionInput = {
  /** Optional note kept with the decision (up to 500 characters). */
  reason?: string;
};

export type RuleSuggestionBatchInput = {
  action: "accept" | "discard";
  suggestionIds: string[];
  reason?: string;
};

export type RuleSuggestionBatchResult = {
  results: { suggestion_id: string; outcome: "ok" | "conflict" | "not_found" | "forbidden" | "error"; code?: string }[];
};

/** Why a proposal no longer stands on its text (computed when it is read). */
export type RuleProposalStaleReason = "text_changed" | "version_missing" | "text_unavailable";

/**
 * An AI proposal of a NEW obligation rule from a law text (docs/obligation-rules.md,
 * "Rule proposals"): an UNVERIFIED draft. It cannot be turned on and no calculation
 * reads it. `plazo_propuesto` is the model's free draft text (never a calendar date).
 * `quote` is a passage of the uploaded text that the code found in it.
 */
export type RuleProposal = {
  id: string;
  project_id: string;
  law: string;
  article: string;
  obligation: string;
  anchor_name: string;
  plazo_propuesto: string | null;
  quote: string;
  page: number | null;
  source: {
    document_id: string;
    version_id: string;
    version_number: number | null;
    filename: string | null;
    start_char: number;
    end_char: number;
    text_sha256: string;
  };
  ai_provider: string | null;
  ai_model: string | null;
  /** The last decision; `pending` when nobody decided. */
  status: "pending" | "sent_to_legal" | "implemented" | "discarded";
  stale_reason: RuleProposalStaleReason | null;
  effective_status: "pending" | "sent_to_legal" | "implemented" | "discarded" | "obsolete";
  /** The catalog code a person recorded once a pull request added the rule. */
  catalog_code: string | null;
  created_by: string | null;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
};

export type RuleProposals = {
  /** The caller may propose and decide (owner or editor of the project, not in training). */
  can_write: boolean;
  proposals: RuleProposal[];
  /** Document versions a run can read; empty for readers. */
  versions: ProfileSourceVersion[];
  people: ProfilePerson[];
};

export type RuleProposalRun = {
  proposed: number;
  discarded_quote_not_found: number;
  discarded_duplicate: number;
  /** Beyond the cap of 25 or outside the closed schema (any date or operation field). */
  discarded_invalid: number;
  /** Proposals kept whose term wrote a calendar date: the term was dropped. */
  discarded_term_has_date: number;
  proposal_ids: string[];
};

export type RuleProposalDecisionInput = {
  /** Optional note kept with the decision (up to 500 characters). */
  reason?: string;
  /** `implemented` only: the code the rule got in the catalog. */
  catalog_code?: string;
};

export type RuleProposalExport = {
  filename: string;
  /** The Markdown file for legal. */
  content: string;
  count: number;
};

export type ObligationRuleActivationInput = {
  /** The confirmed fact the rule counts from. */
  anchor_fact_id: string;
  /** `first_cycle`: the fact is the date the right was granted, and the rule works the first expiry out. */
  anchor_mode?: ObligationAnchorMode;
};

export type MatterRadar = {
  /** The matter is a private retainer; only then does it have a radar. */
  retainer: boolean;
  /** The caller may acknowledge, dismiss and complete items (owner or editor). */
  can_write: boolean;
  /** ISO date of today in America/Mexico_City. */
  today: string;
  time_zone: string;
  items: RadarItem[];
  /** Names of the people who acted on items. */
  people: ProfilePerson[];
};

export type RadarTodayItem = RadarItem & {
  project_id: string;
  matter_id: string;
  matter_name: string | null;
};

export type RadarToday = {
  today: string;
  time_zone: string;
  /** Open items due today or before, within 30 days, and items to review. */
  items: RadarTodayItem[];
  /** True when more matters than the cap were left out. */
  truncated: boolean;
};

// ---------------------------------------------------------------------------
// «Cambios de ley»: the Diario Oficial notices that may touch a retainer client
// (docs/law-alerts.md). An alert informs the lawyer; it sends nothing.
// ---------------------------------------------------------------------------

export type LawAlertFailureCode =
  | "no_connection" | "revoked" | "quota" | "service_down" | "invalid_response"
  | "switch_off" | "not_allowed" | "too_many_notices" | "not_recorded" | "internal";
export type LawAlertState = "off" | "needs_profile" | "paused" | "unreviewed" | "waiting" | "ok";
export type LawAlertClassification = "probablemente" | "tal_vez" | "no" | "unclassified";
export type LawAlertDecision = "pending" | "accepted" | "dismissed";
export type LawAlertMateria =
  | "penal" | "civil" | "mercantil" | "fiscal" | "laboral" | "administrativo"
  | "electoral" | "constitucional" | "ambiental" | "salud" | "educacion";

export type LawAlertStatus = {
  matter_id: string;
  state: LawAlertState;
  titular_user_id: string | null;
  enabled_at: string | null;
  since_date: string | null;
  last_ok_day: string | null;
  unreviewed_since: string | null;
  last_failure: { code: LawAlertFailureCode; label: LegalSourceFailure; day: string } | null;
  paused_reason: "no_account_to_review" | null;
};

export type LawAlertItem = {
  id: string;
  title: string;
  published_at: string;
  effective_from: string | null;
  effective_rule: string | null;
  /** The law the notice names, when it resolved. */
  work: string | null;
  /** The https link to the Diario Oficial; null for a notice that is not official. */
  notice_url: string | null;
  official: boolean;
  materia: LawAlertMateria | null;
  outside_materias: boolean;
  classification: LawAlertClassification;
  status: LawAlertDecision;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
};

/** The query the last review sent, shown beside the result. */
export type LawAlertSweepQuery = { since: string; consulted_at: string };

/** Counts of every alert of the iguala, each in exactly one bucket (they add up to the total). Nothing here turns anything off. */
export type LawAlertStats = {
  /** Reviewed («Revisar»), whatever Jev or the filter said. */
  accepted: number;
  /** Dismissed with a reason, whatever Jev or the filter said. */
  dismissed: number;
  /** Still to decide, shown (within the client's materias, not classed «no»), classified. */
  pending: number;
  /** Still to decide and set aside by the filter (classed «no» or outside the client's materias). */
  filtered_out: number;
  /** Still to decide, shown, and Jev gave no valid answer. */
  unclassified: number;
};

export type MatterLawAlerts = {
  retainer: boolean;
  status: LawAlertStatus;
  titular_name: string | null;
  /** May accept or dismiss: owner or editor of the iguala, never a person in training. */
  can_write: boolean;
  /** The caller is in training: why a lawyer of the iguala may still be unable to decide. */
  in_training: boolean;
  /** May turn the radar on or off: the Responsable or a firm owner/admin on the team, never a person in training. */
  can_switch: boolean;
  /** The client's giro and materias are both filled in: without them the radar does not run. */
  profile_ready: boolean;
  /** The caller's own way to start a review; null for a person who cannot turn it on. */
  connection: "connected" | "not_connected" | "switch_off" | null;
  last_query: LawAlertSweepQuery | null;
  people: ProfilePerson[];
  /** Within the client's materias and not classed «no»: pending first (probablemente, tal vez, sin clasificar), then decided. */
  alerts: LawAlertItem[];
  /** Classed «no» or outside the client's materias, kept so an omission can be caught. */
  filtered: LawAlertItem[];
  /** Counts over all the iguala's alerts, not only the ones listed. */
  stats: LawAlertStats;
  truncated: boolean;
};

export type LawAlertTodayItem = {
  id: string;
  project_id: string;
  matter_id: string;
  matter_name: string | null;
  title: string;
  published_at: string;
  classification: "probablemente" | "tal_vez";
};

export type LawAlertToday = { items: LawAlertTodayItem[]; truncated: boolean };

export type LawAlertDecided = {
  id: string;
  status: LawAlertDecision;
  decided_by: string;
  decided_at: string;
  decision_reason: string | null;
};

export type LawAlertSettings = {
  matter_id: string;
  enabled: boolean;
  titular_user_id: string | null;
  enabled_at: string | null;
  since_date: string | null;
};

export type RadarAction = "ack" | "dismiss" | "done";

export type RadarActionInput = {
  /** Required to dismiss (1 to 500 characters); optional otherwise. */
  reason?: string;
};

// ---------------------------------------------------------------------------
// Retainer report: the document a lawyer sends to a retainer client
// (docs/retainer-report.md). LiTT sends nothing; it computes the report from
// confirmed data and records, when the lawyer says so, that it was sent.
// ---------------------------------------------------------------------------

export type RetainerReportLocale = "es-MX" | "en-US";

/** Length of a rolling report's period, in calendar days. */
export type RetainerReportDays = 30 | 60 | 90;

/** `days`: the last N days ending today. `quarter`: a calendar quarter. */
export type RetainerReportPeriodKind = "days" | "quarter";

/**
 * The figures of one period of a retainer's requests as the client's report
 * shows them: results and service level. Never effort (level, complexity,
 * rounds, hours). Judged by dates, so a past quarter says what was open on its
 * last day.
 */
export type RetainerReportFigures = {
  /** Received in the period, closed in it, or still open at its end. */
  total: number;
  received: number;
  closed: number;
  open_at_end: number;
  /** Calendar days from received to closed, one decimal; null when nothing closed. */
  average_calendar_days: number | null;
  median_calendar_days: number | null;
};

export type RetainerReportQuarterRef = { year: number; number: 1 | 2 | 3 | 4; start: string; end: string };

/** A quarterly report's comparison with the quarter before it: numbers only. */
export type RetainerReportComparison = {
  previous_period: RetainerReportQuarterRef;
  /** False when either quarter has fewer requests than the minimum: nothing is compared. */
  compared: boolean;
  /** False when the quarter before ended before the retainer's first recorded request: "no data", never zero. */
  previous_has_data: boolean;
  /** The previous quarter's figures; null when not compared. */
  previous: RetainerReportFigures | null;
  by_type: { type_id: string; seed_key: MatterRequestTypeSeed | null; name: string | null; current: number; previous: number }[];
};

export type RetainerReportTypeCount = {
  type_id: string;
  seed_key: MatterRequestTypeSeed | null;
  name: string | null;
  count: number;
};

/** A request the report lists: its result and dates only. No hours, level, complexity or rounds. */
export type RetainerReportRequest = {
  id: string;
  title: string;
  type_id: string;
  seed_key: MatterRequestTypeSeed | null;
  type_name: string | null;
  /** As of the period's last day: a request still open then is `open_at_end` in a past period, never its state today. */
  status: MatterRequestStatus | "open_at_end";
  received_on: string;
  closed_on: string | null;
  /** Calendar days from received to closed; to the period's last day when it was still open then. */
  calendar_days: number;
};

export type RetainerReportFact = {
  id: string;
  kind: ProfileFactKind;
  label: string;
  confirmed_on: string;
};

export type RetainerReportRadarItem = {
  key: string;
  type: RadarItem["type"];
  label: string;
  due_on: string;
  days_left: number;
  state: RadarItemState;
};

export type RetainerReport = {
  locale: RetainerReportLocale;
  matter_name: string | null;
  /** The period ends today (America/Mexico_City) and has `days` calendar days, both ends included. */
  period: {
    kind: RetainerReportPeriodKind;
    /** Length of the period in calendar days (a quarter in progress runs up to today). */
    days: number;
    start: string;
    end: string;
    time_zone: string;
    /** False for a quarter that ended before the retainer's first recorded request: "no data", never zero. */
    has_data: boolean;
    /** Set for a quarterly report. */
    quarter: { year: number; number: 1 | 2 | 3 | 4; in_progress: boolean } | null;
  };
  /** From today to `days` calendar days after it. */
  horizon: { start: string; end: string };
  requests: {
    /** Requests received in the period, closed in it, or still open at its end. */
    total: number;
    by_type: RetainerReportTypeCount[];
    /** As of the period's last day; a past period adds `open_at_end` for what was still open then (closed + open_at_end match the figures). */
    by_status: Record<MatterRequestStatus, number> & { open_at_end?: number };
    closed: RetainerReportRequest[];
    open: RetainerReportRequest[];
    /** Mean calendar days from received to closed, one decimal; null when nothing closed. */
    closed_average_calendar_days: number | null;
  };
  profile: {
    /** Confirmed facts whose cited text has not changed, today. */
    confirmed_total: number;
    by_kind: Record<ProfileFactKind, number>;
    confirmed_in_period: RetainerReportFact[];
  };
  radar: { upcoming: RetainerReportRadarItem[] };
  /** The period's figures (the same computation for every kind of period). */
  figures: RetainerReportFigures;
  /** Only for a quarterly report. */
  comparison: RetainerReportComparison | null;
  /** The fixed planning-aid text, in the report's language. */
  disclaimer: string;
  /** Said right after the disclaimer: only confirmed data is included, so some deadlines may be missing. */
  scope_note: string;
};

export type RetainerReportSent = {
  id: string;
  period_start: string;
  period_end: string;
  period_days: number;
  period_kind: RetainerReportPeriodKind;
  note: string | null;
  sent_by: string | null;
  sent_by_name: string | null;
  created_at: string;
};

export type RetainerReportSentList = {
  retainer: boolean;
  /** Owner or editor who is not in training: may generate the report and mark it as sent. */
  can_write: boolean;
  /** An owner or editor who is in training: reads the history, does not generate the report. */
  in_training: boolean;
  sent: RetainerReportSent[];
};

export type RetainerReportSentInput = {
  /** At most 500 characters. */
  note?: string;
};

// ---------------------------------------------------------------------------
// The client library of a retainer matter (docs/client-library.md): the
// document versions a lawyer marked as "for the client". Computed when read
// from the lawyer's insert-only decisions and the live document.
// ---------------------------------------------------------------------------

/**
 * `current`: the marked version is the document's current version, so the piece
 * counts. `newer_version`: the document has a newer version without a mark; the
 * piece does not count until a lawyer marks the current version. `edited`: the
 * marked version is still the current one but its file was replaced in place (or
 * the mark predates the record of its bytes), so the piece does not count until
 * a lawyer marks the version again.
 */
export type ClientLibraryPieceState = "current" | "newer_version" | "edited";

export type ClientLibraryPiece = {
  document_id: string;
  /** The file name of the document's current version. */
  filename: string | null;
  state: ClientLibraryPieceState;
  marked_version_id: string;
  marked_version_number: number | null;
  current_version_id: string;
  current_version_number: number | null;
  marked_by: string | null;
  marked_by_name: string | null;
  marked_at: string;
};

export type ClientLibrary = {
  retainer: boolean;
  /** An owner or editor of an open retainer matter who is not in training: may mark and unmark. */
  can_write: boolean;
  /** Only what the caller can open now, newest mark first. */
  pieces: ClientLibraryPiece[];
  /** The answers a lawyer wrote for the client and saved as pieces («Respuesta del abogado»), newest approval first. */
  answers: ClientLibraryAnswer[];
};

/** An answer a lawyer approved and saved as a piece of the library: its text is frozen and the assistant may cite it. */
export type ClientLibraryAnswer = {
  answer_id: string;
  /** The request (the client's question) the answer belongs to. */
  request_id: string;
  /** The client's question, as one line. */
  title: string;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string;
};

export type ClientLibraryAnswerRemoveResult = {
  answer_id: string;
  removed: true;
  /** False when the piece was already removed. */
  changed: boolean;
};

// ---------------------------------------------------------------------------
// The lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»): written inside the request,
// a draft until a lawyer approves it; only then is it queued for the client's WhatsApp group, as written.
// ---------------------------------------------------------------------------

/** Why an approved answer was not sent to the group. */
export type ClientAnswerNotSentReason =
  | "no_message"
  | "matter_not_open"
  | "switch_off"
  | "group_unassigned"
  | "sender_not_authorized"
  | "sender_unknown"
  | "hourly_bound"
  | "send_failed"
  | "check_failed";

/**
 * What became of an approved answer. `queued`: waiting for the WhatsApp worker. `sent`: delivered to the group. `no_whatsapp`: the
 * question has no WhatsApp message to answer (nothing is sent). `not_sent`: not sent, and why.
 */
export type ClientRequestAnswerDelivery =
  | { state: "queued" }
  | { state: "sent"; at: string }
  | { state: "no_whatsapp" }
  | { state: "not_sent"; reason: ClientAnswerNotSentReason; at?: string };

export type ClientRequestAnswer = {
  id: string;
  /** The text exactly as approved (and as sent). */
  body: string;
  approved_at: string;
  approved_by: string | null;
  approved_by_name: string | null;
  /** Saved as a «para el cliente» piece when it was approved. */
  as_piece: boolean;
  /** The piece was removed from the library afterwards. */
  piece_removed: boolean;
  delivery: ClientRequestAnswerDelivery;
};

export type ClientRequestAnswers = {
  request_id: string;
  /** An owner or editor of an open retainer matter who is not in training: may write, approve and send. */
  can_write: boolean;
  /** False when the question has no WhatsApp message to answer: approving sends nothing. */
  will_send: boolean;
  /** The open draft; only for those who may write. */
  draft: { id: string; body: string; updated_at: string } | null;
  /** Approved answers, newest first. */
  answers: ClientRequestAnswer[];
};

export type ClientAnswerDraftInput = { body: string };
export type ClientAnswerApproveInput = {
  /** The text the lawyer is approving: it is what is frozen and sent. */
  body: string;
  /** Also save it as a «para el cliente» piece. Default: no. */
  save_as_piece?: boolean;
};

export type ClientLibraryMarkInput = {
  /** The document's current version. */
  version_id: string;
};

export type ClientLibraryMarkResult = {
  document_id: string;
  /** The marked version; null once the mark is removed. */
  version_id: string | null;
  marked: boolean;
  /** False when the request found things as asked (nothing was recorded). */
  changed: boolean;
};

// ---------------------------------------------------------------------------
// «Probar como cliente» (docs/client-library.md): the lawyer asks the client's assistant a question and
// sees what the client would get: an answer from the matter's pieces with the pieces it cites, or why Donna
// would hand the question to the lawyer. Nothing is sent and no request is created.
// ---------------------------------------------------------------------------

export type ClientAssistantInput = {
  question: string;
};

/**
 * Why Donna would hand the question to the lawyer. `no_piece`: the pieces do not answer it (or there are none that
 * count); `excluded_topic`: deadlines, terms, amounts, fees, strategy or new advice; `action`: a request to do something;
 * `urgent`: urgent and not answered from the pieces; `no_key`: the firm has no Donna model or no key of its own for it;
 * `unavailable`: the model could not answer now; `cap_reached`: the matter's monthly cap of answers was used.
 */
export type ClientAssistantEscalationReason = "no_piece" | "excluded_topic" | "action" | "urgent" | "no_key" | "unavailable" | "cap_reached";

export type ClientAssistantCitation =
  | {
      document_id: string;
      version_id: string;
      /** The file name of the cited version. */
      title: string;
      version_number: number | null;
    }
  /** An answer a lawyer wrote for the client and saved as a piece: shown as «Respuesta del abogado del <fecha>». */
  | { kind: "answer"; answer_id: string; title: string; approved_at: string };

export type ClientAssistantResult =
  | { kind: "answered"; text: string; citations: ClientAssistantCitation[]; urgent: boolean }
  | {
      kind: "escalated";
      reason: ClientAssistantEscalationReason;
      urgent: boolean;
      /** Present when `reason` is `no_key`: what the firm has not set. */
      key_issue?: "donna_model_missing" | "donna_key_missing";
      /** The fixed phrase the client would receive (es-MX), the same for every reason. «Probar como cliente» creates no request. */
      client_reply: string;
    };

// ---------------------------------------------------------------------------
// The people of the client a lawyer authorized to ask the assistant, per retainer matter
// (docs/client-library.md). Computed when read from insert-only decisions. The WhatsApp number is never
// returned: only its last four digits.
// ---------------------------------------------------------------------------

/** `active`: counts now. `expired`: 12 months passed since it was added or last reconfirmed; counts as not authorized until reconfirmed. */
export type ClientAuthorizedPersonStatus = "active" | "expired";

/**
 * An invitation to a client account as the list of people shows it (docs/client-accounts.md). `none`: no account yet, or the last
 * invitation was withdrawn. `sent`: open now. `expired`: the last one ran out. `used`: the person set up their access. `closed`: the
 * account was closed (the person was removed).
 */
export type ClientInvitationStatus = "none" | "sent" | "expired" | "used" | "closed";

export type ClientInvitationView = {
  status: ClientInvitationStatus;
  /** When the newest invitation was sent, and when it stops being valid. Null with no invitation. */
  sent_at: string | null;
  expires_at: string | null;
};

export type ClientAuthorizedPerson = {
  person_id: string;
  name: string;
  /** The person's position at the client, as the lawyer wrote it. */
  role_title: string | null;
  /** The last four digits of the WhatsApp number, for display. Null for a person with no number (they cannot ask by WhatsApp). */
  phone_last4: string | null;
  /** The person's email (normalized), when they have one: the invitation to the portal goes there. */
  email: string | null;
  invitation: ClientInvitationView;
  status: ClientAuthorizedPersonStatus;
  added_by: string | null;
  added_by_name: string | null;
  added_at: string;
  /** The lawyer who added the person or reconfirmed them last, and when. */
  confirmed_by: string | null;
  confirmed_by_name: string | null;
  confirmed_at: string;
  /** When the authorization stops counting unless reconfirmed. */
  expires_at: string;
};

export type ClientAuthorizedPeople = {
  retainer: boolean;
  /** An owner or editor of an open retainer matter who is not in training: may add, remove and reconfirm. */
  can_write: boolean;
  /** People not removed, oldest first, the expired ones included. */
  people: ClientAuthorizedPerson[];
  /** What the invitation to the portal needs: the firm's switch «Cuentas de cliente» on, and a way to send the email configured. */
  client_accounts: { enabled: boolean; mail_available: boolean };
};

/** The monthly cap of answers of the client's assistant of a retainer matter (docs/client-library.md). Its own cap, apart from the retainer's cap of requests. */
export type ClientAssistantCap = {
  retainer: boolean;
  /** An owner or editor of an open retainer matter who is not in training, or an administrator member: may change it. */
  can_write: boolean;
  /** The cap in force this month (the default when nobody ever set one). 0: the assistant never answers. */
  monthly_cap: number;
  is_default: boolean;
  default_cap: number;
  /** The calendar month of Mexico City, `YYYY-MM`. */
  month: string;
  /** Answers given this month plus the ones in flight. Escalations (requests) are not counted. */
  used: number;
  /** Every change, newest first. */
  history: {
    monthly_cap: number;
    changed_at: string;
    changed_by: string | null;
    changed_by_name: string | null;
  }[];
};

/**
 * What became of the reply a door sent for a question (docs/client-library.md, «Conversaciones con Donna»): `sent`, `not_sent`
 * (with the reason code), or `unconfirmed` (a WhatsApp reply with no outcome recorded: the process stopped before it was written).
 * `not_applicable` is the lawyer's test, which sends nothing.
 */
export type ClientDonnaDelivery =
  | { state: "sent"; at: string; text: string }
  | { state: "not_sent"; reason: string; at: string; text: string }
  | { state: "unconfirmed" }
  | { state: "not_applicable" };

/** A piece an answer rests on, as the reader can open it now: a version of a document, or an answer a lawyer saved as a piece. */
export type ClientDonnaCitation =
  | { kind: "document"; document_id: string; version_id: string; version_number: number | null; title: string | null }
  | { kind: "answer"; answer_id: string; title: string | null; approved_at: string | null };

/** One question Donna received and what she did with it (one row of `client_assistant_events`, insert-only). */
export type ClientDonnaConversation = {
  id: string;
  seq: number;
  at: string;
  /** `prueba` is the lawyer's «Probar como cliente»; `whatsapp` is the client's group door; `portal` is the client's own signed-in portal; `mcp` is the client's own Claude or ChatGPT connected to LiTT (C7-6). */
  door: "prueba" | "whatsapp" | "portal" | "mcp";
  /** Who asked: a member of the firm (`prueba`) or the client's authorized person (`whatsapp`, `portal`; never a phone number or an email). */
  asker: { kind: "member" | "client_person"; name: string | null; role_title: string | null };
  /** False for a row written before the texts were kept: it has a result but neither text. */
  recorded_texts: boolean;
  question: string | null;
  /** The answer Donna composed, or the fixed phrase of a hand-over. */
  answer: string | null;
  result: "answered" | "escalated";
  reason: string | null;
  key_issue: string | null;
  urgent: boolean;
  /** The request a hand-over made for the matter's lawyers (WhatsApp door only). */
  request_id: string | null;
  /** Only the pieces the reader can open now. */
  citations: ClientDonnaCitation[];
  delivery: ClientDonnaDelivery;
};

/** The record of Donna's conversations of a retainer matter, newest first. `next_before` is the cursor of the next page (null at the end). */
export type ClientDonnaConversations = {
  retainer: boolean;
  conversations: ClientDonnaConversation[];
  next_before: number | null;
};

/** The switch «Donna responde en este grupo» of a retainer matter (docs/client-library.md). Off until a lawyer turns it on. */
export type ClientWhatsappDoorSwitch = {
  retainer: boolean;
  /** An owner or editor of an open retainer matter who is not in training: may turn it on and off. */
  can_write: boolean;
  enabled: boolean;
  /** When and by whom it last changed; null when it never did. */
  changed_at: string | null;
  changed_by: string | null;
};

export type ClientAuthorizedPersonInput = {
  name: string;
  role_title?: string | null;
  /** As typed: spaces, `+52`, a leading `1` and ten digits all reach the same number. Optional when the person has an email. */
  whatsapp_number?: string | null;
  /** The person's email. Optional when the person has a WhatsApp number; one of the two is required. */
  email?: string | null;
};

/** The invitation just sent to a person's email (the token is never returned: it is in the email only). */
export type ClientInvitationSent = {
  person_id: string;
  status: "sent";
  sent_at: string;
  expires_at: string;
};

/** What the public page of an invitation may know: its state and the firm's name. Reading it never uses the invitation up. */
export type ClientInvitationCheck = {
  state: "valid" | "expired" | "used" | "closed";
  firm_name: string;
};

/** What the page of an invitation shows to set up the second factor: the secret (for typing it by hand), the otpauth URI, the QR code as an SVG data URI, and the version of the client terms to accept. */
export type ClientTotpSetup = {
  secret: string;
  otpauth_uri: string;
  qr_code: string;
  terms_version: string;
  firm_name: string;
};

/** What a signed-in client's landing shows: the firm and the person, nothing of the matter. */
export type ClientSelf = {
  firm_name: string;
  name: string;
};

export type ClientAuthorizedRemoveResult = {
  person_id: string;
  removed: true;
  /** False when the person was already removed. */
  changed: boolean;
};

/** A piece an answer of the client's portal rests on: a document version the firm marked, or an answer a lawyer saved as a piece (docs/client-accounts.md, C7-5). `piece_id` opens it at `GET /client/pieces/:pieceId`. */
export type ClientPortalCitation =
  | { kind: "document"; piece_id: string; title: string | null; version_number: number | null }
  | { kind: "answer"; piece_id: string; title: string | null; approved_at: string | null };

/**
 * What the client is told for a question (`POST /client/questions`). `text` is exactly what the record keeps as sent: Donna's answer
 * (`answered`, with the pieces it rests on), the fixed phrase of a hand-over (`escalated`: the lawyers have the question), or the fixed
 * phrase of «Donna can't answer now» (`unavailable`: nobody has it; the person contacts the firm). Never a reason, a request, a
 * person of the firm, a model or a provider's error.
 */
export type ClientPortalAnswer = {
  result: "answered" | "escalated" | "unavailable";
  text: string;
  citations: ClientPortalCitation[];
};

/** One question of the signed-in person's own history (`GET /client/questions`): what they asked and what they were told. */
export type ClientPortalQuestion = {
  id: string;
  /** The page cursor: pass the last item's `seq` as `before` for the next page. */
  seq: number;
  at: string;
  question: string;
  answer: ClientPortalAnswer;
};

export type ClientPortalQuestions = {
  questions: ClientPortalQuestion[];
  /** The cursor of the next (older) page; null at the end. */
  next_before: number | null;
};

/**
 * What the client is told of the state of a request of its retainer (`GET /client/requests`, docs/client-accounts.md, C7-5b): four
 * values, not the firm's six. `in_progress` is in review, with the client or with the counterparty; `answered` is closed.
 */
export type ClientPortalRequestStatus = "received" | "in_progress" | "answered" | "cancelled";

/**
 * One request of the client's retainer that came in through a door of the client: its KIND, the day it was received and its state.
 * `type_name` is the name the firm gave its type when it renamed it, else null and `type_seed_key` names the default type the page
 * words in the reader's language. Nothing else of a request is ever sent: no title, question, reason, urgency, person, note or document.
 */
export type ClientPortalRequest = {
  id: string;
  type_name: string | null;
  type_seed_key: MatterRequestTypeSeed | null;
  /** The day it was received (YYYY-MM-DD). */
  received_on: string;
  status: ClientPortalRequestStatus;
  /** The day it was closed or cancelled; null while it is open. */
  closed_on: string | null;
};

export type ClientPortalRequests = {
  requests: ClientPortalRequest[];
  /** The cursor of the next (older) page: pass it as `before`. Null at the end. */
  next_before: string | null;
};

/**
 * What the portal's consent page shows of the AI app that asks to connect to the client's matter (C7-6, `GET /client/connect/authorizations/:id`):
 * the app, where it sends the person back to and the permissions it asks for. `app` is Claude or ChatGPT when the host of the client id says so
 * (never the name the app gives itself).
 */
export type ClientConnectConsent = {
  client: {
    id: string;
    name: string;
    kind: "dcr" | "cimd" | "preregistered";
    app: "claude" | "chatgpt" | null;
    uri: string | null;
    redirect_uri: string;
    redirect_host: string;
    /** Every registered return address is on the person's own computer. */
    loopback_only: boolean;
  };
  scopes: string[];
};

/** One AI app connected to the client's matter («Apps conectadas»): what it may do and when. Never what it did. */
export type ClientConnection = {
  id: string;
  client_id: string;
  client_name: string;
  app: "claude" | "chatgpt" | null;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
};

/** The client's live connections, and the address they paste into their AI app to connect. */
export type ClientConnections = { connections: ClientConnection[]; server_url: string };

/** A piece Donna answers from, as the client's list shows it. The file is not offered, only its text (`GET /client/pieces/:pieceId`). */
export type ClientPortalPiece = {
  piece_id: string;
  kind: "document" | "answer";
  title: string | null;
  /** The marked version of a document; null for a lawyer's answer. */
  version_number: number | null;
  /** When the firm marked it (or the lawyer approved the answer). */
  marked_at: string;
};

export type ClientPortalPieces = { pieces: ClientPortalPiece[] };

/** The text of one piece, the same text Donna reads. */
export type ClientPortalPieceText = ClientPortalPiece & { text: string };

/** The period a report route takes: `30d`, `60d`, `90d`, `quarter` (the last full one) or `current-quarter`. */
export type RetainerReportPeriod = `${RetainerReportDays}d` | "quarter" | "current-quarter";

// ---------------------------------------------------------------------------
// The partner's panel of a retainer (docs/retainer-panel.md): the firm's own
// reading of the retainer, an input to pricing it by the value it gives. Not
// part of the client's report, never exported, and not a performance review of
// anyone: counts of the retainer by quarter, by type, by complexity and (only
// for the quarter shown, and only as counts) by level. Nothing here crosses
// level or person with days, rounds or any measure of speed or effort.
// ---------------------------------------------------------------------------

export type RetainerPanelQuarter = RetainerReportQuarterRef & {
  in_progress: boolean;
  /** False for a quarter that ended before the retainer's first recorded request: "no data", never zero. */
  has_data: boolean;
};

export type RetainerPanelObservation = {
  /** `received`: requests received; `median_days`: median calendar days to close; `type`, `complexity`: requests of one type or complexity. */
  kind: "received" | "median_days" | "type" | "complexity";
  direction: "up" | "down";
  /** The two numbers the sentence states: the previous quarter's and this one's. */
  from: number;
  to: number;
  type_id?: string;
  seed_key?: MatterRequestTypeSeed | null;
  name?: string | null;
  complexity?: MatterRequestComplexity;
};

export type RetainerPanel = {
  matter_name: string | null;
  time_zone: string;
  /** The four quarters ending at `selected`, oldest first. `figures` is null without data. */
  series: { quarter: RetainerPanelQuarter; figures: RetainerReportFigures | null }[];
  selected: {
    quarter: RetainerPanelQuarter;
    figures: RetainerReportFigures | null;
    by_type: { type_id: string; seed_key: MatterRequestTypeSeed | null; name: string | null; count: number }[];
    by_complexity: Record<MatterRequestComplexity, number> | null;
    /** Distinct negotiation rounds of the requests closed in the quarter, total and by type (never by level or person). */
    rounds_total: number | null;
    rounds_by_type: { type_id: string; seed_key: MatterRequestTypeSeed | null; name: string | null; rounds: number }[];
    /** Counts of the quarter only; null with fewer requests than the minimum. Never compared or crossed with days or rounds. */
    by_level: Record<MatterRequestLevel | "unassigned", number> | null;
    /** Routine types that repeat (at least the minimum in the quarter): candidates for self-service. */
    repeated_routine_types: { type_id: string; seed_key: MatterRequestTypeSeed | null; name: string | null; count: number }[];
  };
  watch: { confirmed_facts: number; upcoming_90_days: number };
  /**
   * The retainer's optional cap of requests per quarter and how many the quarter shown has used
   * (`used_requests` is null without data). Internal to the firm: never part of the client's report.
   * `can_set` is true for the matter owner only.
   */
  cap: { included_requests: number | null; used_requests: number | null; can_set: boolean };
  /** Fixed sentences with the two numbers that support them; empty when nothing is compared. Never about level or person. */
  observations: RetainerPanelObservation[];
  /** Fewer requests than this in a quarter: the number is shown, nothing is compared and no level is shown. */
  min_requests: number;
};

/** The answer of setting the cap of a retainer (PUT .../report/cap). `changed` is false when the value was already the one in force: nothing is recorded. */
export type RetainerCapResult = { included_requests: number | null; previous_requests: number | null; changed: boolean };

/**
 * One row of "Mis igualas" (GET /orgs/:orgId/my-retainers): a retainer where the
 * caller is the matter owner or an editor, with the figures of the last full
 * quarter and the panel's own observations. Counts of the retainer only: no
 * level, person, title or time of anybody.
 */
export type MyRetainer = {
  project_id: string;
  matter_id: string;
  name: string | null;
  quarter: RetainerPanelQuarter;
  figures: RetainerReportFigures | null;
  observations: RetainerPanelObservation[];
  upcoming_90_days: number;
};

export type MyRetainers = {
  time_zone: string;
  retainers: MyRetainer[];
  /** More retainers than the list holds. */
  truncated: boolean;
};

/** What a storage space uses and its limit, in bytes (GET /user/storage, GET /orgs/:orgId/storage). */
export type StorageUsage = {
  usedBytes: number;
  limitBytes: number;
};

/** A person's capacity and practice areas (docs/person-capacity.md): how many
 *  open requests they can carry at once and up to five of the firm's practice
 *  areas. Requests, never hours. */
export type PersonCapacityValues = {
  /** 1 to 50, or null when nobody has set it. */
  open_cap: number | null;
  practice_areas: string[];
};

export type PersonCapacityPerson = PersonCapacityValues & {
  user_id: string;
  display_name: string | null;
  email: string | null;
  updated_at: string | null;
};

export type PersonCapacityChange = PersonCapacityValues & {
  changed_at: string;
  /** Null when the account was erased. */
  changed_by_name: string | null;
  changed_by_self: boolean;
};

export type PersonCapacityView = {
  /** The reader's own values: read-only for them unless they are also in `people`. */
  mine: PersonCapacityValues & { updated_at: string | null };
  /** Who changed the reader's values and when, newest first (at most 20). */
  history: PersonCapacityChange[];
  /** The firm's practice areas (its profile); a person's areas come from here. */
  practice_area_options: string[];
  /** The people the reader may change: everyone for an owner or admin, their
   *  pupils for a mentor, nobody otherwise. */
  people: PersonCapacityPerson[];
};

export type PersonCapacityInput = {
  open_cap: number | null;
  practice_areas: string[];
};

/** Where a person stands against their capacity: `near` from 80% of it up. */
export type PersonLoadStatus = "within" | "near";

/** The reader's own open requests (docs/person-capacity.md, "Load"). */
export type PersonOwnLoad = {
  open_count: number;
  open_cap: number | null;
  status: PersonLoadStatus | null;
};

/** One person's open requests as an owner or admin sees them: a number, or
 *  hidden (`count_hidden`, "fewer than 3") when it is 1 or 2. Never which
 *  matter or request holds them. */
export type PersonTeamLoadRow = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  open_count: number | null;
  count_hidden: boolean;
  open_cap: number | null;
  status: PersonLoadStatus | null;
};

export type PersonTeamLoad = { people: PersonTeamLoadRow[] };

// ---- Email intake (docs/email-intake.md) -------------------------------------

export type EmailIntakeRuleKind = "sender" | "domain";

/** Why a mailbox is not working. Never the mail server's own words. */
export type EmailIntakeMailboxError = "auth" | "connect" | "tls" | "folder" | "limit" | "other";

/** The firm's one mailbox as an owner or admin reads it. The password is never sent. */
export type EmailIntakeMailbox = {
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  /** The mail system whose Authentication-Results header is believed (set by the firm, not learned). */
  authserv_id: string;
  status: "active" | "error";
  last_error: EmailIntakeMailboxError | null;
  last_polled_at: string | null;
  connected_at: string;
};

export type EmailIntakeRule = {
  id: string;
  kind: EmailIntakeRuleKind;
  pattern: string;
  project_id: string | null;
  matter_id: string;
  /** The matter's name as the reader (who can open it) sees it. */
  matter_name: string | null;
  /**
   * Mail from a verified sender goes straight to Donna, without a lawyer's
   * acceptance (owner or admin's switch, off by default). Only for a rule of
   * the firm's mailbox; the request is made as the rule's creator.
   */
  direct: boolean;
  created_at: string;
};

export type EmailIntakeSettings = {
  mailbox: EmailIntakeMailbox | null;
  rules: EmailIntakeRule[];
};

/** A matter that may receive intake: a private retainer the reader can write in. */
export type EmailIntakeMatter = { matter_id: string; project_id: string; name: string };

export type EmailIntakeMessageFailure =
  | "matter_unavailable"
  | "access_denied"
  | "source_unavailable"
  | "too_large"
  | "unreadable"
  | "storage_full"
  | "parser_busy"
  | "queue_failed"
  // Historical: no delivery sends a message back for these any more (the request is made and
  // Donna does not read it); rows from before still wait «Por revisar» with them, so they stay readable.
  | "donna_model_missing"
  | "donna_key_missing"
  | "other";

/** One message «Por revisar»: who, what about, when, attachment names. Never the body. */
export type EmailIntakeInboxMessage = {
  id: string;
  from_address: string | null;
  subject: string | null;
  received_at: string;
  /** The receiving mail system vouched for the sender. */
  sender_verified: boolean;
  failure_code: EmailIntakeMessageFailure | null;
  /** File names only, never the files. */
  attachment_names: string[];
  /** The matter a rule pre-selected, when the reader can write in it. A person still accepts. */
  suggested: EmailIntakeMatter | null;
};

export type EmailIntakeInbox = {
  messages: EmailIntakeInboxMessage[];
  /** Messages being delivered to a matter right now. */
  delivering: number;
};

export type EmailIntakeTestResult = { ok: true };

/** The members an owner or admin allowed to connect a personal mailbox. */
export type EmailIntakeAuthorizations = { user_ids: string[] };

/** A person's own mailbox and rules (authorized by an owner or admin); it records only mail a rule matches. */
export type EmailIntakePersonal = {
  mailbox: EmailIntakeMailbox | null;
  rules: EmailIntakeRule[];
  matters: EmailIntakeMatter[];
};

// ---- WhatsApp link (docs/whatsapp.md) -----------------------------------------

/** Where a firm's linked WhatsApp number stands. */
export type WhatsappSessionStatus = "starting" | "waiting_qr" | "connected" | "disconnected" | "closed";

/** Why WhatsApp ended the session, as far as it can be told (never WhatsApp's own words). */
export type WhatsappClosedReason = "logged_out" | "banned" | "other";

export type WhatsappSession = {
  status: WhatsappSessionStatus;
  closed_reason: WhatsappClosedReason | null;
  /** Why a link did not complete or the connection dropped. */
  last_error: "qr_expired" | "connection" | null;
  /** The last four digits of the linked number; never the whole number. */
  account_tail: string | null;
  linked_at: string | null;
  /** The last time the worker confirmed the number was connected. */
  last_seen_at: string | null;
  closed_at: string | null;
  /** The service that holds the connection has not reported for a while. */
  worker_stale: boolean;
  /** The server cannot keep what the groups send (no file storage): the page says to tell support. Null when all is well. */
  intake_problem: "storage" | null;
};

/** A matter (a project of the firm) a group may be assigned to. `matter_id` is set only for a project bound to a private team. */
export type WhatsappProject = {
  project_id: string;
  matter_id: string | null;
  name: string;
};

/** A group the number is in: only what assigning it to a matter needs. */
export type WhatsappGroup = {
  id: string;
  subject: string;
  participant_count: number;
  /** The matter (project) the group is assigned to; null = ignored. */
  project_id: string | null;
  /** Set only when that project is bound to a private team. */
  matter_id: string | null;
  /** The matter's name for a reader who can open it; null when the reader cannot. */
  matter_name: string | null;
  assigned_at: string | null;
  /** When the last message of the group was received; null before the first. */
  last_message_at: string | null;
  /** Set when the group goes to an iguala and Donna cannot read it: the firm has no model or no key for her. */
  donna_not_run: "donna_model_missing" | "donna_key_missing" | null;
};

export type WhatsappStatus = {
  /** False when the server does not offer the WhatsApp link (WHATSAPP_ENABLED is off). */
  available: boolean;
  session: WhatsappSession | null;
  groups: WhatsappGroup[];
  /** Matters (projects) the reader may assign a group to. */
  projects: WhatsappProject[];
};

/** The pairing code, drawn by the server as an SVG; shown only to an owner or admin. */
export type WhatsappQr = {
  status: WhatsappSessionStatus;
  qr_svg: string | null;
  expires_at: string | null;
};

// ---------------------------------------------------------------------------
// GET /usage: the tokens of model calls made on API keys (docs/ai-key-usage.md)
// ---------------------------------------------------------------------------

/** Requests and tokens in one group of usage, with an estimate at list price. */
export type ApiKeyUsageRow = {
  /**
   * The group: a UTC day (YYYY-MM-DD), model id, provider id, key source
   * ("user", "org" or "env"), feature id or user id. The page names it.
   */
  key: string;
  requests: number;
  /** Input tokens not read from or written to a provider's cache. */
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  /** Credits of a service billed that way (LandingAI scan reading and Extract); 0 for a model. */
  credits: number;
  /**
   * What the priced part of the usage costs at the providers' list prices,
   * in micro-dollars (millionths of a US dollar); null when none of it is
   * on a model with a known price. An estimate: the key's provider bills it.
   */
  cost_micros: number | null;
  /**
   * True when part of the usage is on a model with no known price, which
   * `cost_micros` then leaves out: the amount is a floor, not the whole.
   */
  cost_partial: boolean;
};

export type ApiKeyUsageMemberRow = ApiKeyUsageRow & {
  user_id: string;
  name: string | null;
  email: string | null;
};

export type ApiKeyUsage = {
  /** The firm the read covers; null for the caller's own usage. */
  org_id: string | null;
  /**
   * "own": the caller's usage in every workspace, on any key.
   * "firm_keys": a firm's usage on the firm's own keys, for its owners and
   * administrators.
   */
  scope: "own" | "firm_keys";
  /** Start of the range, inclusive (a UTC midnight, ISO 8601). */
  from: string;
  /** End of the range, exclusive. */
  to: string;
  totals: ApiKeyUsageRow;
  by_day: ApiKeyUsageRow[];
  by_model: ApiKeyUsageRow[];
  by_provider: ApiKeyUsageRow[];
  by_key_source: ApiKeyUsageRow[];
  by_feature: ApiKeyUsageRow[];
  /** Empty for the caller's own usage. */
  by_member: ApiKeyUsageMemberRow[];
};
