/**
 * Turns any thrown value into something a person can act on.
 *
 * Every layer that can fail (fetch, the API client, Office.js, a stream)
 * throws its own shape. Screens should never guess at those shapes, and
 * they must never echo a raw `error.message` (stack text, provider names,
 * SQL) at a user. `describeError` is the single translation point: it
 * classifies the failure, picks a concise and accurate message, and says
 * whether a retry or a support hand-off makes sense.
 *
 * This module is shared by the web app and the Word add-in, so it must stay
 * framework-free and must not import from an application (`frontend/src/app/` or `word-addin/src/`).
 *
 * Its sentences live in the `errors` namespace of @litt/i18n and follow the
 * locale the app configured (./locale.ts); without one they are en-US.
 */
import { SOURCE_LOCALE, SOURCE_MESSAGES } from "@litt/i18n";
import { clientLocale, clientTranslator, sourceTranslator } from "./locale";

// LiTT support. Upstream wrote to its own maintainer; userError.test.ts guards it.
export const SUPPORT_EMAIL = "soporte@asteroitt.com";

export type UserErrorKind =
    | "offline"
    | "network"
    | "timeout"
    | "aborted"
    | "unauthenticated"
    | "forbidden"
    | "not_found"
    | "conflict"
    | "validation"
    | "payload_too_large"
    | "rate_limited"
    | "unavailable"
    | "server"
    | "unknown";

export interface UserFacingError {
    kind: UserErrorKind;
    /** Short headline, e.g. "Couldn't save the document". */
    title: string;
    /** One or two concise sentences that say what happened and what to do. */
    message: string;
    /** Whether offering "Retry" is honest for this failure. */
    retryable: boolean;
    /** Whether "Contact support" should be offered. */
    supportable: boolean;
    status: number | null;
    code: string | null;
    requestId: string | null;
    /** The original thrown value, for logging. Never render this. */
    cause: unknown;
}

export interface DescribeErrorOptions {
    /**
     * What the user was trying to do, in the imperative and lower case, e.g.
     * "save the document". Produces the title "Couldn't save the document".
     */
    action?: string;
    /** Message for failures this module cannot classify. */
    fallback?: string;
    /** Per-call-site overrides keyed by backend `code`. */
    codeMessages?: Readonly<Record<string, string>>;
}

/**
 * Throw this (or any object with `userVisible: true`) when the message is
 * written for the user and safe to display verbatim.
 */
export class UserVisibleError extends Error {
    readonly userVisible = true;
    readonly kind: UserErrorKind;
    readonly retryable: boolean;

    constructor(
        message: string,
        options: { kind?: UserErrorKind; retryable?: boolean; cause?: unknown } = {},
    ) {
        super(message, options.cause === undefined ? undefined : { cause: options.cause });
        this.name = "UserVisibleError";
        this.kind = options.kind ?? "unknown";
        this.retryable = options.retryable ?? false;
    }
}

/**
 * What an unclassifiable failure says, in the source language (en-US).
 * Screens show `describeError(...).message`, which is in the user's locale.
 */
export const GENERIC_FAILURE_MESSAGE = sourceTranslator("errors.message.unknown");

// Every kind, so a `kind` read off an unknown object can be checked.
const KINDS: Readonly<Record<UserErrorKind, true>> = {
    offline: true,
    network: true,
    timeout: true,
    aborted: true,
    unauthenticated: true,
    forbidden: true,
    not_found: true,
    conflict: true,
    validation: true,
    payload_too_large: true,
    rate_limited: true,
    unavailable: true,
    server: true,
    unknown: true,
};

/**
 * The one sentence shown when a request never reached the server.
 *
 * Both clients say this. The add-in passes the origin because Mike is
 * self-hostable and "check your connection" is useless advice to someone
 * whose own API container is down; the web app omits it because the API is
 * same-origin there and naming it would add noise, not information.
 */
export function networkMessage(origin?: string): string {
    // Naming the origin is for self-hosters, whose own server may be the
    // thing that is down, so that variant also says to check the server.
    const t = clientTranslator();
    return origin
        ? t("errors.networkAt", { origin })
        : t("errors.message.network");
}

/**
 * What a server failure says, in the source language. The add-in's API
 * client replaces every 5xx body with it; describeError never shows a 5xx
 * body, so the user reads the translated sentence of the `server` kind.
 */
export const SERVER_FAILURE_MESSAGE = sourceTranslator("errors.message.server");

const RETRYABLE: ReadonlySet<UserErrorKind> = new Set([
    "offline",
    "network",
    "timeout",
    "conflict",
    "rate_limited",
    "unavailable",
    "server",
    "unknown",
]);

const SUPPORTABLE: ReadonlySet<UserErrorKind> = new Set([
    "forbidden",
    "unavailable",
    "server",
    "unknown",
]);

// Refusals the person fixes themselves, whatever the kind: a declined or
// unfinished second-factor verification is answered by verifying again, not by
// writing to support.
const NOT_SUPPORTABLE_CODES: ReadonlySet<string> = new Set(["mfa_verification_required"]);

/**
 * Backend `code` values whose meaning is stable across routes.
 *
 * Every entry must be a code some server actually emits — the API
 * (`backend/src`) or the Next proxy route (`frontend/src/app/api`). An
 * invented code is worse than no entry: it looks like coverage while the
 * real failure falls through to the status-based classification below.
 */
export const CODE_KINDS: Readonly<Record<string, UserErrorKind>> = {
    // Throttling
    rate_limited: "rate_limited",
    upload_session_control_rate_limit: "rate_limited",
    upload_session_poll_rate_limit: "rate_limited",
    upload_session_rate_limit_exceeded: "rate_limited",
    // An MCP client already has its share of heavy jobs running (design §9.4); nothing was started.
    heavy_jobs_busy: "rate_limited",
    // Size limits
    request_too_large: "payload_too_large",
    upload_file_too_large: "payload_too_large",
    upload_batch_too_large: "payload_too_large",
    // The firm's or the person's storage space is full: only a new upload is
    // refused. The person frees space or asks the firm's administrator;
    // trying the same upload again cannot help.
    storage_quota_exceeded: "validation",
    // One person already holds as much as they may in that space with uploads
    // still in progress: waiting for them, or cancelling them, and trying again helps.
    uploads_in_progress_limit: "conflict",
    // Input the user can correct
    validation_failed: "validation",
    invalid_request: "validation",
    invalid_json: "validation",
    password_too_short: "validation",
    password_too_long: "validation",
    email_address_invalid: "validation",
    upload_incomplete: "validation",
    missing_api_key: "validation",
    // The provider refused an account the user or their organization owns
    // (out of credits, a model or plan it lacks); only they can fix it.
    provider_account_refused: "validation",
    model_unavailable: "validation",
    model_required: "validation",
    chat_route_credential_required: "validation",
    // Inviting someone to an organization: the address is not usable, or the
    // person already belongs (the actor included). Neither is fixed by trying
    // the same invitation again, so neither is a retryable conflict.
    invitation_email_invalid: "validation",
    invitation_already_member: "validation",
    // Invite-only beta: an invitation is needed to register or to create an
    // organization; only platform administrators manage invitations.
    signup_invite_only: "forbidden",
    org_creation_restricted: "forbidden",
    // A firm-managed account reached for personal content or keys.
    personal_workspace_disabled: "forbidden",
    platform_admin_required: "forbidden",
    platform_invitation_pending: "conflict",
    terms_version_mismatch: "conflict",
    // Identity
    authentication_failed: "unauthenticated",
    session_expired: "unauthenticated",
    cookie_session_required: "unauthenticated",
    mfa_verification_required: "forbidden",
    // The person has not accepted the current Terms; every client is told so.
    terms_acceptance_required: "forbidden",
    untrusted_origin: "forbidden",
    // An organization's owners have not allowed this in its workspace.
    member_data_action_disabled: "forbidden",
    // Account deletion: the last owner of an organization must hand it on
    // first; a receipt token that expired or never existed.
    org_successor_required: "conflict",
    account_deletion_receipt_not_found: "not_found",
    // Something else changed first
    review_running: "conflict",
    review_stale: "conflict",
    memory_revision_conflict: "conflict",
    upload_target_busy: "conflict",
    // A change LiTT proposed is no longer what the screen had of it (a decision taken in the document).
    changes_changed: "conflict",
    // Converting a document between Markdown, Word and PDF: a pair that does not
    // exist (PDF to Word), a PDF with no text (it needs OCR), a file too large
    // or unreadable. Retrying the same conversion cannot help; the converter
    // being unavailable or busy can.
    convert_not_supported: "validation",
    convert_pdf_without_text: "validation",
    convert_source_too_large: "payload_too_large",
    convert_unreadable: "validation",
    convert_unavailable: "unavailable",
    // Comparing two Word documents: not both Word or not the same project, a file
    // too large or unreadable cannot be fixed by retrying; the engine being busy can.
    compare_not_supported: "validation",
    compare_source_too_large: "payload_too_large",
    compare_unreadable: "validation",
    compare_unavailable: "unavailable",
    clean_copy_not_supported: "validation",
    clean_copy_too_large: "payload_too_large",
    clean_copy_unreadable: "validation",
    clean_copy_unavailable: "unavailable",
    // Deciding on a tracked change while another large file is being read.
    edit_unavailable: "unavailable",
    // A change made on the text of one still pending is accepted after it: reloading does not help.
    decide_first: "conflict",
    // Scan reading with the owner\'s own LandingAI key: a refused key, an empty
    // account, a file it will not read or a missing key are fixed by the
    // person, not by retrying; LandingAI being down is not.
    // An MCP call that sends a document to LandingAI without the person's
    // confirmed cost, or whose estimate grew after they confirmed it.
    cost_not_acknowledged: "validation",
    cost_changed: "validation",
    ocr_key_missing: "validation",
    ocr_key_invalid: "validation",
    ocr_no_credits: "validation",
    ocr_not_supported: "validation",
    ocr_too_large: "payload_too_large",
    ocr_unavailable: "unavailable",
    // Splitting a case file (layer 7): not a PDF it can read, too many pages or
    // too much text, scanned pages still unread, and groups the server refused.
    // The person fixes each of these; retrying does not.
    split_not_supported: "validation",
    split_too_large: "payload_too_large",
    split_needs_scan_reading: "validation",
    split_invalid_groups: "validation",
    // The person's or firm's list of types is longer than the database stores.
    split_classes_too_large: "validation",
    // The firm's profile is longer than the database stores.
    firm_profile_too_large: "validation",
    // A Markdown edit was made on a version that is no longer the current one.
    document_version_conflict: "conflict",
    // Requests of a retainer matter: another change came first; only the matter
    // owner and editors write.
    request_version_conflict: "conflict",
    matter_write_required: "forbidden",
    // Only the matter owner may do this (mark a retainer, set its cap); an editor is refused.
    matter_owner_required: "forbidden",
    // Donna's triage of a request: the firm's month of runs, or the person's day, is used up (429);
    // Donna is off in the project; people in training read the card and do not
    // decide on it; a run is already going; a proposal is decided once, and only
    // the latest run's can be decided.
    donna_monthly_cap: "rate_limited",
    donna_daily_cap: "rate_limited",
    // A member reached the firm's monthly limit on work run with the firm's key (409):
    // it resumes on the 1st or when an administrator raises it; no other key is used.
    firm_key_monthly_limit: "conflict",
    donna_disabled: "conflict",
    triage_trainee: "forbidden",
    // A person in training does not assign requests (403).
    assign_trainee: "forbidden",
    // A person in training does not generate, download or mark the retainer report as sent (403).
    report_trainee: "forbidden",
    // Adding a person to a matter from a request: only its owner or a firm admin (403),
    // never oneself, and not somebody who is already on it (409).
    add_member_forbidden: "forbidden",
    cannot_add_self: "validation",
    already_member: "conflict",
    // Changing who carries an asunto: only a firm owner or admin outside training (403);
    // the new carrier is another current member who is not in training (400); the same person (409).
    carrier_forbidden: "forbidden",
    carrier_target_invalid: "validation",
    carrier_target_trainee: "validation",
    carrier_unchanged: "conflict",
    // A handover of asuntos (departure, recovery) never names a person in training (400).
    successor_trainee: "validation",
    // Putting someone in training while they carry an asunto or lead an iguala (409): hand it over first.
    trainee_carries_asunto: "conflict",
    // The same refusal when the person only leads the TEAM of an iguala (names it in `params.iguala`).
    trainee_owns_iguala_team: "conflict",
    // A mentor is not put in training, and nobody in training is made a mentor (409).
    trainee_is_mentor: "conflict",
    mentor_is_trainee: "conflict",
    triage_in_progress: "conflict",
    triage_item_decided: "conflict",
    triage_item_obsolete: "conflict",
    triage_drafts_withheld: "forbidden",
    invalid_triage_decision: "validation",
    // Requests, client profile and radar exist only on retainer matters (409).
    matter_not_retainer: "conflict",
    // Client library: a person in training does not mark; only a retainer has one; a mark is for
    // the document's current version (a newer one appeared); an archived matter takes no marks.
    client_library_trainee: "forbidden",
    client_library_not_retainer: "conflict",
    client_library_version_not_current: "conflict",
    client_library_matter_archived: "conflict",
    // The client's portal (C7-5): the question is empty or too long, the id of the send or the page cursor is not valid (400).
    client_question_required: "validation",
    client_question_too_long: "validation",
    client_message_id_invalid: "validation",
    client_questions_bad_page: "validation",
    client_requests_bad_page: "validation",
    // The client's own AI (C7-6): the permissions chosen for a connection are not a valid choice (400), and the connection to remove is not theirs (404).
    mcp_invalid_scopes: "validation",
    connection_not_found: "not_found",
    // Client profile: a fact needs a citation that is in the cited text; a
    // decided or stale fact cannot be confirmed.
    citation_required: "validation",
    invalid_profile_fact: "validation",
    quote_not_found: "validation",
    source_text_unavailable: "validation",
    fact_already_decided: "conflict",
    fact_stale: "conflict",
    profile_fact_limit: "conflict",
    // Assisted extraction: the text is longer than one call takes; the model or
    // its provider failed (nothing was saved, trying again may help); the
    // provider refused the key or the request (the fix is in Settings).
    extraction_text_too_large: "payload_too_large",
    extraction_output_invalid: "unavailable",
    extraction_provider_failed: "unavailable",
    extraction_provider_refused: "validation",
    // Rule suggestions: the text is longer than one call takes (nothing was
    // sent); the model or its provider failed (nothing was saved, trying again
    // may help); the provider refused the key or the request (the fix is in
    // Settings); a suggestion is decided once and an out-of-date one cannot be
    // accepted.
    suggestion_text_too_large: "payload_too_large",
    suggestion_output_invalid: "unavailable",
    suggestion_provider_failed: "unavailable",
    suggestion_provider_refused: "validation",
    suggestion_already_decided: "conflict",
    suggestion_obsolete: "conflict",
    invalid_rule_suggestion: "validation",
    rule_suggestion_limit: "conflict",
    // A person in training neither requests nor decides rule suggestions or proposals.
    rule_suggestions_trainee: "forbidden",
    // Rule proposals (a law text in a firm project): a matter's project or a
    // personal one is not a source; only an owner or editor proposes; a draft
    // is decided in order; the catalog code must be a verified rule of this release.
    rule_proposal_firm_project_required: "conflict",
    rule_proposal_matter_project: "conflict",
    rule_proposal_write_required: "forbidden",
    rule_proposal_limit: "conflict",
    invalid_rule_proposal: "validation",
    proposal_already_decided: "conflict",
    proposal_obsolete: "conflict",
    proposal_unknown_catalog_code: "validation",
    // Deadline radar: dismissing needs a reason; an item already handled
    // cannot be handled again.
    radar_reason_required: "validation",
    invalid_radar_action: "validation",
    radar_item_closed: "conflict",
    // Law alerts («Cambios de ley»): who may switch the radar, what it needs
    // first, and an alert is decided once, dismissing with a reason.
    law_alert_forbidden: "forbidden",
    law_alert_not_a_retainer: "conflict",
    law_alert_switch_off: "conflict",
    law_alert_profile_missing: "conflict",
    law_alert_not_pending: "conflict",
    law_alert_reason_required: "validation",
    // Obligation rules: only a rule a lawyer verified can be turned on.
    obligation_rule_unverified: "conflict",
    obligation_anchor_required: "validation",
    obligation_anchor_unavailable: "conflict",
    access_inherited: "conflict",
    ask_inputs_stale: "conflict",
    // LiTT governed BYOK: a conversation keeps the route it was started on.
    // Retrying cannot help (the fix is a new conversation), so these read as
    // validation: the server's detail is shown and no Retry is offered.
    chat_route_pinned: "validation",
    chat_route_credential_unavailable: "validation",
    // LiTT training: a pasante's turn needs their own approach first; a
    // mentor with pupils, or a member who already has a mentor, needs an
    // owner or admin (or the mentor) to move the pupils first.
    training_attempt_required: "validation",
    training_mentor_has_pupils: "conflict",
    training_pupil_has_mentor: "conflict",
    // --- Training layer 3, card 2 codes (begin) ---
    // The thermometer mark is owed with the approach (reload for the scale);
    // a hint has no contrast to correct.
    training_confidence_required: "validation",
    training_note_not_judgeable: "conflict",
    // The answer to a basis question is written in the note: only a note that
    // has a question takes one, and not once the mentor reviewed the work.
    training_note_no_question: "conflict",
    training_answer_locked: "conflict",
    // «Mientras LiTT trabaja»: the stance of a turn is given once, and only a turn
    // that owed one takes it.
    training_attempt_given: "conflict",
    training_attempt_not_owed: "conflict",
    // --- Training layer 3, card 2 codes (end) ---
    // --- Training layer 3, card 4 codes (begin) ---
    // The retake of a weak topic: one at a time, only for a topic that is weak
    // and untouched for a while, and only while it waits for its answer.
    // Retrying the same request cannot help.
    training_retake_in_progress: "conflict",
    training_retake_not_due: "conflict",
    training_retake_not_open: "conflict",
    training_retake_source_gone: "conflict",
    // --- Training layer 3, card 4 codes (end) ---
    // Urgency passes (layer 2): a grant the mentor must change (duration,
    // reason, a matter the pupil cannot open) or one that already exists or
    // would pass the limit. Retrying the same grant cannot help.
    training_pass_invalid: "validation",
    training_pass_pupil_no_access: "validation",
    training_pass_duplicate: "conflict",
    training_pass_limit_reached: "conflict",
    // --- Training layer 3, card 6 codes (begin) ---
    // A hint or a counterpart round the server will not give right now: the
    // composer was stale (reload), the ladder is used up, or the round is
    // full. Retrying the same request cannot help.
    training_mode_not_allowed: "validation",
    training_hint_limit_reached: "validation",
    training_counterpart_rounds_done: "validation",
    // --- Training layer 3, card 6 codes (end) ---
    // The mentor removed the option of marking a message as a verification
    // task: the pasante asks it as a criterion question. Retrying cannot help.
    training_verification_not_allowed: "validation",
    // The same option on the tabular review's chat: the mentor removed the
    // pasante's way of skipping their position on a judgment question.
    training_consultation_not_allowed: "validation",
    // A pasante's version leaves LiTT only once approved for its current
    // bytes. Retrying cannot help, so the server's detail is shown as-is.
    training_approval_required: "validation",
    // --- Training layer 3, card 8 codes (begin) ---
    // A mark on a conclusion of the accountability check that the server
    // cannot take (unknown field, a note over 500 characters).
    training_backing_invalid: "validation",
    // --- Training layer 3, card 8 codes (end) ---
    // A decision on a finding of a verification task that the server cannot
    // take (unknown decision or field, a note over 500 characters).
    training_finding_invalid: "validation",
    // The mentor marks a work reviewed while a dismissal has no verdict.
    training_findings_pending: "conflict",
    // A verdict on a dismissed finding the server cannot take (unknown
    // verdict or field, a note over 1000 characters), and the switch
    // «Puede marcar tareas de revisión y consultas» with anything but a boolean.
    training_verdict_invalid: "validation",
    training_verification_allowed_invalid: "validation",
    // Nobody could approve a pasante's draft outside an organization, so it
    // is not copied there; retrying the same copy cannot help.
    training_copy_needs_organization: "validation",
    // --- Training layer 3, card 9 codes (begin) ---
    // The review was regenerated after the audit began: start another.
    training_review_audit_stale: "conflict",
    // --- Training layer 3, card 9 codes (end) ---
    // A mentor's work reviews run on the mentor's own key, never on another:
    // without one the review cannot be generated (the server's detail says
    // where to add it); a second request while one runs waits for it.
    training_review_key_required: "validation",
    training_review_in_progress: "conflict",
    // --- Training layer 3, card 10 codes (begin) ---
    // The periodic full reading: it is offered once a month to a junior, the
    // proposed document is changed once, the person's findings are written
    // once and before the machine's list, and the document must still be
    // readable. Retrying the same request cannot help.
    training_reading_not_due: "conflict",
    training_reading_no_document: "validation",
    training_reading_swap_used: "conflict",
    training_reading_findings_recorded: "conflict",
    training_reading_document_unavailable: "conflict",
    // --- Training layer 3, card 10 codes (end) ---
    // An oral defense's outcome is recorded once; a correction is a new
    // defense. A promotion is accepted only while LiTT still proposes it:
    // the evidence changed, so the panel reloads it.
    training_defense_already_recorded: "conflict",
    training_promotion_not_proposed: "conflict",
    // Gym: a case with an open attempt, a pupil not assigned to the mentor, an
    // attempt already closed and a hint with nothing left to reveal are all
    // states the screen reloads.
    training_gym_attempt_open: "conflict",
    training_gym_not_assigned: "conflict",
    training_gym_closed: "conflict",
    training_gym_no_hint: "conflict",
    // --- Training layer 3, card 12 codes (begin) ---
    // Corrections a mentor sends to turn into rules: the batch itself has to
    // change (none, too many, too long, no corrected text). Retrying the same
    // batch cannot help.
    training_correction_invalid: "validation",
    // --- Training layer 3, card 12 codes (end) ---
    // LiTT playbooks: a draft is used in reviews only once an editor marks
    // it ready, and a copy is marked ready only after every proposed change
    // is decided. Retrying cannot help, so the server's detail is shown.
    playbook_draft: "validation",
    playbook_changes_pending: "validation",
    // --- Training layer 3, card 13 codes (begin) ---
    // --- Training layer 3, card 13 codes (end) ---
    // A model is a starting point; one without rules cannot be marked.
    playbook_model_empty: "validation",
    // --- Training layer 3, card 14 codes (begin) ---
    // The firm's criteria: an organization holds a bounded number, and a
    // dissenting opinion has to name a rule of a playbook the author can open.
    // Retrying the same request cannot help.
    firm_criteria_limit_reached: "conflict",
    // A person in training does not write the firm's playbooks (they make theirs in the personal space).
    playbooks_firm_trainee: "forbidden",
    firm_criteria_rule_not_found: "validation",
    // --- Training layer 3, card 14 codes (end) ---
    // The rule changed after the change was proposed: reloading helps.
    playbook_change_stale: "conflict",
    // Proposed changes are for a draft copy, never for a ready playbook.
    playbook_not_draft: "validation",
    // The copy is read-only while its proposed changes are computed, and a
    // change decided by another click or editor is decided: reloading helps.
    playbook_proposals_running: "conflict",
    playbook_change_decided: "conflict",
    // LiTT does not publish a firm's skill to upstream's public catalog;
    // the route answers this code whatever the deployment's env says.
    skill_open_source_disabled: "not_found",
    // LiTT matters: a matter's new owner must be a current member of the
    // firm; choosing another member fixes it, retrying does not.
    matter_owner_target_invalid: "validation",
    // A matter that still has an active owner cannot be given another one;
    // retrying does not help (the list of matters without an owner does).
    matter_has_owner: "conflict",
    // Making an asunto an iguala: who may, and the team it needs. Retrying the
    // same request cannot help; the message says what to change.
    retainer_forbidden: "forbidden",
    retainer_trainee: "forbidden",
    matter_exists: "conflict",
    matter_team_invalid: "validation",
    matter_team_owner_missing: "validation",
    matter_team_trainee_owner: "validation",
    matter_team_project_owner_missing: "validation",
    // Ours, not theirs
    internal_error: "server",
    upstream_unavailable: "unavailable",
};

type ErrorLike = {
    name?: unknown;
    message?: unknown;
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    requestId?: unknown;
    request_id?: unknown;
    userVisible?: unknown;
    kind?: unknown;
    retryable?: unknown;
};

function asErrorLike(error: unknown): ErrorLike | null {
    return error !== null && typeof error === "object"
        ? (error as ErrorLike)
        : null;
}

function readString(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value : null;
}

function readStatus(error: ErrorLike | null): number | null {
    const raw = error?.status ?? error?.statusCode;
    return typeof raw === "number" && Number.isFinite(raw) && raw >= 100
        ? raw
        : null;
}

export function isOffline(): boolean {
    return (
        typeof navigator !== "undefined" &&
        typeof navigator.onLine === "boolean" &&
        navigator.onLine === false
    );
}

const NETWORK_MESSAGE_PATTERN =
    /failed to fetch|fetch failed|networkerror|network request failed|load failed|network error|ERR_NETWORK|ECONNREFUSED|ECONNRESET|ENOTFOUND/i;

export function isNetworkError(error: unknown): boolean {
    const like = asErrorLike(error);
    if (!like) return false;
    if (like.name === "NetworkError") return true;
    const message = readString(like.message) ?? "";
    return error instanceof TypeError
        ? NETWORK_MESSAGE_PATTERN.test(message)
        : /^(ERR_NETWORK|ECONNREFUSED|ECONNRESET|ENOTFOUND)$/.test(
              readString(like.code) ?? "",
          );
}

export function isAbortError(error: unknown): boolean {
    const like = asErrorLike(error);
    return like?.name === "AbortError";
}

export function isTimeoutError(error: unknown): boolean {
    const like = asErrorLike(error);
    return like?.name === "TimeoutError" || like?.code === "ETIMEDOUT";
}

function kindForStatus(status: number): UserErrorKind {
    if (status === 401) return "unauthenticated";
    if (status === 403) return "forbidden";
    if (status === 404 || status === 410) return "not_found";
    if (status === 409) return "conflict";
    if (status === 413) return "payload_too_large";
    if (status === 429) return "rate_limited";
    if (status === 408 || status === 504) return "timeout";
    if (status === 502 || status === 503) return "unavailable";
    if (status >= 500) return "server";
    if (status === 400 || status === 422 || status === 415) return "validation";
    if (status >= 400) return "validation";
    return "unknown";
}

/**
 * Drops trailing "." and "!" characters, as `.replace(/[.!]+$/, "")` did. That
 * regex retries from every punctuation run and is quadratic on a long run
 * followed by anything else; scanning back from the end is linear.
 */
function withoutTrailingPunctuation(text: string): string {
    let end = text.length;
    while (end > 0 && (text[end - 1] === "." || text[end - 1] === "!")) end--;
    return text.slice(0, end);
}

const ALREADY_A_FAILURE = /^(no\s|couldn['’]t\s|could not\s|can['’]t\s|cannot\s|unable to\s|failed to\s)/i;

function titleFor(kind: UserErrorKind, action?: string): string {
    const t = clientTranslator();
    if (action) {
        const trimmed = withoutTrailingPunctuation(action.trim());
        // An action that is already the failure sentence ("No se pudo guardar el giro", "Couldn't save the
        // line") is the title as it stands: wrapping it again said "No fue posible No se pudo guardar…".
        if (trimmed && ALREADY_A_FAILURE.test(trimmed)) return trimmed;
        if (trimmed) return t("errors.couldnt", { action: trimmed });
    }
    return t(`errors.title.${kind}`);
}

type CodeWithText = keyof typeof SOURCE_MESSAGES.errors.code;

/**
 * Codes whose server sentence is written in Spanish. Their catalog sentence
 * speaks the reader's language, so it is shown instead of the server's, in
 * every language. (The server's sentence stays Spanish for connected apps.)
 */
const SPANISH_SERVER_SENTENCE_CODES: ReadonlySet<string> = new Set([
    "firm_key_monthly_limit",
    "donna_monthly_cap",
    "donna_daily_cap",
    // The training modes' refusals are Spanish sentences too (lib/trainingTurn/modes.ts).
    "training_mode_not_allowed",
    "training_hint_limit_reached",
    "training_counterpart_rounds_done",
]);

/** Limits that stay reached until a date or a person's action: trying again is refused again. */
const LIMIT_REACHED_CODES: ReadonlySet<string> = new Set([
    "firm_key_monthly_limit",
    "donna_monthly_cap",
    "donna_daily_cap",
]);

/** A reached limit is settled by the calendar or the firm's administrator: not support's to answer, whoever asks for the link. */
export function isLimitReachedCode(code: string | null | undefined): boolean {
    return typeof code === "string" && LIMIT_REACHED_CODES.has(code);
}

/**
 * The catalog's sentence for a backend `code`, or null. Only codes whose
 * meaning is the same on every route have one (`errors.code`); a code whose
 * server sentence carries a value (a limit, a model, a name) does not, and
 * keeps the server's own words.
 */
function codeText(code: string | null): string | null {
    if (!code || !Object.hasOwn(SOURCE_MESSAGES.errors.code, code)) return null;
    return clientTranslator()(`errors.code.${code as CodeWithText}`);
}

/**
 * Classify a thrown value and produce the text the user should see.
 *
 * Message precedence, highest first:
 * 1. `codeMessages[code]` supplied by the call site.
 * 2. A `UserVisibleError` (or `userVisible: true`) message, verbatim.
 * 3. The API's own 4xx `detail`, which the backend writes for users, in
 *    English. In another locale the catalog's sentence for a known `code`
 *    (`errors.code`) comes first, and stands in for a missing detail in any.
 * 4. The generic message for the classified kind.
 * 5. `fallback`, for anything unclassifiable.
 */
export function describeError(
    error: unknown,
    options: DescribeErrorOptions = {},
): UserFacingError {
    const like = asErrorLike(error);
    const status = readStatus(like);
    const code = readString(like?.code);
    const requestId =
        readString(like?.requestId) ?? readString(like?.request_id) ?? null;
    const apiMessage = readString(like?.message);

    let kind: UserErrorKind;
    let message: string | null = null;
    let detail: string | null = null;

    if (isAbortError(error)) {
        kind = "aborted";
    } else if (isTimeoutError(error)) {
        kind = "timeout";
    } else if (isOffline() && (status === null || isNetworkError(error))) {
        kind = "offline";
    } else if (isNetworkError(error)) {
        kind = "network";
    } else if (like?.userVisible === true && apiMessage) {
        kind =
            typeof like.kind === "string" && Object.hasOwn(KINDS, like.kind)
                ? (like.kind as UserErrorKind)
                : "unknown";
        message = apiMessage;
    } else if (status !== null) {
        kind = (code && CODE_KINDS[code]) || kindForStatus(status);
        // 4xx bodies are written for users by the backend; 5xx bodies never
        // are, and the API client already replaced them with a safe line.
        if (status < 500 && apiMessage && !/^API error: \d+$/.test(apiMessage)) {
            detail = apiMessage;
        }
    } else if (code && CODE_KINDS[code]) {
        kind = CODE_KINDS[code];
    } else {
        kind = "unknown";
    }

    if (code && options.codeMessages && options.codeMessages[code]) {
        message = options.codeMessages[code];
    }

    if (!message) {
        const known = codeText(code);
        message =
            (clientLocale() === SOURCE_LOCALE && !(code && SPANISH_SERVER_SENTENCE_CODES.has(code))
                ? detail ?? known
                : known ?? detail) ??
            (kind === "unknown" && options.fallback
                ? options.fallback
                : clientTranslator()(`errors.message.${kind}`));
    }

    let retryable = RETRYABLE.has(kind) && !(code && LIMIT_REACHED_CODES.has(code));
    if (like?.userVisible === true && typeof like.retryable === "boolean") {
        retryable = like.retryable;
    }

    return {
        kind,
        title: titleFor(kind, options.action),
        message,
        retryable,
        supportable: SUPPORTABLE.has(kind) && !(code && NOT_SUPPORTABLE_CODES.has(code)) && !isLimitReachedCode(code),
        status,
        code,
        requestId,
        cause: error,
    };
}

/** Only a route belongs in diagnostics; URLs may carry auth tokens or user input. */
export function supportPageContext(page: string): string {
    try {
        const url = new URL(page);
        return `${url.origin}${url.pathname}`;
    } catch {
        return page.split(/[?#]/, 1)[0] ?? "";
    }
}

export interface SupportMailtoContext {
    /** Where it happened: a page URL or a screen name. */
    page?: string;
    when?: Date;
    /** Which client the user is in. */
    product?: string;
    /** Free text the caller wants included, e.g. the action attempted. */
    note?: string;
}

/**
 * The lines support uses to find a failure in the logs: request id, code,
 * status, category, page (query and hash stripped), client, time and user
 * agent. Shared by the support email and the add-in's clipboard block so the
 * two can never disagree on what is sent. Contains no credentials, no URL
 * query, and nothing the user typed.
 */
export function supportDetailLines(
    error: Pick<UserFacingError, "kind" | "status" | "code" | "requestId">,
    context: SupportMailtoContext & { userAgent?: string } = {},
): string[] {
    const when = context.when ?? new Date();
    const userAgent =
        context.userAgent ??
        (typeof navigator !== "undefined" ? navigator.userAgent : undefined);
    const lines: string[] = [];
    if (error.requestId) lines.push(`Request ID: ${error.requestId}`);
    if (error.code) lines.push(`Error code: ${error.code}`);
    if (error.status !== null) lines.push(`HTTP status: ${error.status}`);
    lines.push(`Category: ${error.kind}`);
    if (context.page) lines.push(`Page: ${supportPageContext(context.page)}`);
    if (context.product) lines.push(`Client: ${context.product}`);
    lines.push(`Time: ${when.toISOString()}`);
    if (userAgent) lines.push(`Browser: ${userAgent}`);
    return lines;
}

/**
 * Build a `mailto:` link to support that carries everything needed to
 * find the failure in the logs. Fields are omitted when unknown so the
 * draft never contains "null".
 */
export function buildSupportMailto(
    error: Pick<
        UserFacingError,
        "title" | "message" | "kind" | "status" | "code" | "requestId"
    >,
    context: SupportMailtoContext = {},
): string {
    const when = context.when ?? new Date();
    const t = clientTranslator();
    const lines: string[] = [
        t("errors.support.greeting"),
        "",
        t("errors.support.intro"),
        "",
        t("errors.support.whatHappened", { title: error.title }),
        t("errors.support.messageShown", { message: error.message }),
    ];
    if (context.note) lines.push(t("errors.support.note", { note: context.note }));
    lines.push("");
    lines.push(t("errors.support.diagnostics"));
    // The diagnostic lines stay in English whatever the locale: support
    // matches them against the logs.
    lines.push(...supportDetailLines(error, { ...context, when }));
    lines.push("", t("errors.support.thanks"));

    const subject = t("errors.support.subject", { title: error.title });
    const params = new URLSearchParams({
        subject,
        body: lines.join("\n"),
    });
    // URLSearchParams encodes spaces as "+", which mail clients render
    // literally. Percent-encode them so the draft reads as typed.
    return `mailto:${SUPPORT_EMAIL}?${params.toString().replace(/\+/g, "%20")}`;
}
