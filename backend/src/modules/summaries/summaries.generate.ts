// The summary of a document version (docs/document-summary.md): who may ask for it, what opening a document starts,
// the job that writes it, and the state the «Resumen» tab shows. The summary is derived content: it is read only after
// the reader's access to the document is checked now (keepReadableDerived, AGENTS rule 2), written by the server after
// every citation was found in the text, and replaced, never versioned, when generated again.

import { assertAuthorizationStamp } from "../../lib/authorizationEpoch";
import { AppError } from "../../lib/appError";
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { DbJobDeferredError, type DbJob } from "../../lib/dbq/types";
import { liveDbJobDedupeKeys } from "../../lib/dbq/enqueue";
import { continueSummaryAfterScan, documentSummaryJobKey, enqueueDocumentSummary } from "../../lib/documentSummaryQueue";
import { cachedTextForModel, loadVersionTextState } from "../../lib/documentTextCache";
import { loadActiveVersion, type ActiveVersion } from "../../lib/documentVersions";
import { ensureDocAccess, keepReadableDerived } from "../../lib/access";
import { reserveIfModelOnFirmKey } from "../../lib/firmKeyJobs";
import { ExtractionBusyError, ExtractionLimitError, withExtractionRequest } from "../../lib/extraction/isolated";
import { withLargeFileOrBusy } from "../../lib/extraction/largeFile";
import { requiresLibreOfficeTextExtraction } from "../../lib/documentTypes";
import { ExtractionParseError } from "../../lib/extraction/failure";
import { completeText } from "../../lib/llm";
import { reportModelFailure } from "../../lib/llm/providerFailureReport";
import { usageKeySource, type UsageKeySource } from "../../lib/llm/usageRecorder";
import { reportError, setOperation } from "../../lib/observability/report";
import { OcrError } from "../../lib/ocr/landingai";
import { extractWithLandingAi } from "../../lib/ocr/landingaiExtract";
import { recordLandingAiUsage } from "../../lib/ocr/usage";
import { resolveScanKey } from "../../lib/ocr/key";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { downloadFile } from "../../lib/storage";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { getScanReadingState, requestScanReading } from "../documents/documents.service";
import { savedTabularModel, validateSelectedModel } from "../tabular/tabular.service";
import { boundSummarySource, checkSummaryAnswer } from "./summaries.check";
import { buildDeedDocument, DEED_MARKDOWN_FORMAT, DEED_SCHEMA, deedKeyData } from "./summaries.deed";
import { buildSummaryUserMessage, SUMMARY_SYSTEM_PROMPT } from "./summaries.prompt";
import {
    SUMMARY_FILE_TYPES,
    SUMMARY_OUTPUT_MAX_TOKENS,
    type Db,
    type DocumentSummaryState,
    type SummaryBlocked,
    type SummaryContent,
    type SummaryRecord,
    type SummaryStatus,
} from "./summaries.shared";

type Row = {
    version_id: string;
    source_revision: string;
    status: Exclude<SummaryStatus, "none">;
    content: SummaryContent | null;
    model: string | null;
    key_source: "user" | "org" | "env" | null;
    error_kind: string | null;
    requested_by: string | null;
    generated_at: string | null;
    updated_at: string;
};

const ROW_COLUMNS = "version_id, source_revision, status, content, model, key_source, error_kind, requested_by, generated_at, updated_at";

type Target = {
    doc: { id: string; org_id: string | null; current_version_id: string | null };
    version: ActiveVersion;
    canEdit: boolean;
};

/** A failed row whose kind is one of these is the «needs a model / a key» state, not an error to retry. */
const KIND_MODEL_REQUIRED = "summary_model_required";
const KIND_KEY_REQUIRED = "summary_key_required";
/** The member's monthly limit on the firm's key refused the job: the same typed state, with its own sentence. */
const KIND_FIRM_LIMIT = "summary_firm_limit";
/** Nothing was sent to a model: the person's «Volver a intentar» starts it again. */
const KIND_NOT_STARTED = "summary_unavailable";

/** The model a summary runs on and whose key pays: settled when the person asks, and kept on the row for the job. */
type Route = { model: string; key_source: UsageKeySource };

export async function openTarget(
    db: Db,
    args: { documentId: string; userId: string; userEmail: string | undefined; versionId?: string | null },
): Promise<ServiceResult<Target>> {
    const { data, error } = await db
        .from("documents")
        .select("id, user_id, project_id, org_id, skill_id, current_version_id, archived_at, trashed_at")
        .eq("id", args.documentId)
        .maybeSingle();
    if (error) return internalFailure(error);
    const doc = data as {
        id: string;
        user_id: string | null;
        project_id: string | null;
        org_id: string | null;
        skill_id: string | null;
        current_version_id: string | null;
        archived_at: string | null;
        trashed_at: string | null;
    } | null;
    if (!doc || doc.archived_at || doc.trashed_at) return failure("not_found", "Document not found");
    const access = await ensureDocAccess(doc, args.userId, args.userEmail, db);
    if (!access.ok) return failure("not_found", "Document not found");
    // The summary is content computed from the document: served only while the reader can open it now.
    const readable = await keepReadableDerived(db, { userId: args.userId, userEmail: args.userEmail }, [doc.id], (id) => [id]);
    if (readable.length !== 1) return failure("not_found", "Document not found");
    const version = await loadActiveVersion(doc.id, db, args.versionId ?? null);
    if (!version) return failure("not_found", "No file available");
    return ok({
        doc: { id: doc.id, org_id: doc.org_id, current_version_id: doc.current_version_id },
        version,
        canEdit: can(access.projectRole, "content.edit"),
    });
}

export async function loadRow(db: Db, versionId: string): Promise<Row | null> {
    const { data, error } = await db.from("document_version_summaries").select(ROW_COLUMNS).eq("version_id", versionId).maybeSingle();
    if (error) throw error;
    return (data as Row | null) ?? null;
}

const fileTypeOf = (version: ActiveVersion) => (version.file_type ?? "").toLowerCase();
const isPdf = (version: ActiveVersion) => fileTypeOf(version) === "pdf";
/** Every page is an image and nothing read them yet: there is no text to summarize. */
const isFullyScanned = (version: ActiveVersion) =>
    isPdf(version) && (version.textless_page_count ?? 0) > 0 && (version.page_count == null || (version.textless_page_count ?? 0) >= version.page_count);

/**
 * What a summary started now by this person would run on: their own tabular-review model and its key (no fallback to
 * another model). Or what stops it, in the order the interface asks them to fix it.
 */
async function routeOrBlock(db: Db, target: Target, userId: string): Promise<{ route: Route } | { blocked: SummaryBlocked }> {
    if (!SUMMARY_FILE_TYPES.includes(fileTypeOf(target.version))) return { blocked: "not_supported" };
    if (!target.canEdit) return { blocked: "no_permission" };
    const releasable = await assertVersionReleasable(db, target.version);
    if (!releasable.ok) return { blocked: "training_held" };
    const orgId = target.doc.org_id;
    const selected = await validateSelectedModel(await savedTabularModel(db, userId, orgId), userId, db, orgId);
    if (!selected.ok) return { blocked: selected.body.code === "missing_api_key" ? "key_required" : "model_required" };
    const key_source = usageKeySource(selected.model, selected.apiKeys);
    // Owner decision of 2026-12-22: the person's key or the firm's pays a summary, never the installation's.
    if (key_source === "env") return { blocked: "key_required" };
    return { route: { model: selected.model, key_source } };
}

function recordOf(row: Row, version: { id: string; version_number: number | null }): SummaryRecord | null {
    if (row.status !== "ready" || !row.content) return null;
    return {
        content: row.content,
        model: row.model,
        key_source: row.key_source,
        generated_at: row.generated_at,
        version_id: version.id,
        version_number: version.version_number,
    };
}

/** The newest ready summary of an earlier version of the document: what the tab shows dimmed until this version has its own. */
async function previousSummary(db: Db, documentId: string, versionId: string): Promise<SummaryRecord | null> {
    const { data: versions, error } = await db
        .from("document_versions")
        .select("id, version_number, text_revision")
        .eq("document_id", documentId)
        .is("deleted_at", null)
        .neq("id", versionId);
    if (error) throw error;
    const others = (versions ?? []) as { id: string; version_number: number | null; text_revision: string | null }[];
    if (!others.length) return null;
    const { data: rows, error: rowsError } = await db
        .from("document_version_summaries")
        .select(ROW_COLUMNS)
        .in("version_id", others.map((v) => v.id))
        .eq("status", "ready");
    if (rowsError) throw rowsError;
    const ready = ((rows ?? []) as Row[])
        .map((row) => ({ row, version: others.find((v) => v.id === row.version_id) }))
        // Bytes replaced in place since it was written: it is no longer that version's summary.
        .filter((entry): entry is { row: Row; version: (typeof others)[number] } => entry.version?.text_revision === entry.row.source_revision);
    ready.sort((a, b) => (b.version.version_number ?? -Infinity) - (a.version.version_number ?? -Infinity));
    return ready[0] ? recordOf(ready[0].row, ready[0].version) : null;
}

async function describe(
    db: Db,
    target: Target,
    args: { userId: string; userEmail: string | undefined },
    options: { row?: Row | null; blocked?: SummaryBlocked | null; scanProgress?: number | null } = {},
): Promise<DocumentSummaryState> {
    const { version, doc } = target;
    const stored = options.row === undefined ? await loadRow(db, version.id) : options.row;
    const row = stored && stored.source_revision === version.text_revision ? stored : null;
    const status: SummaryStatus = row?.status ?? "none";
    let blocked = options.blocked ?? null;
    if (!blocked && row?.status === "failed") {
        if (row.error_kind === KIND_MODEL_REQUIRED) blocked = "model_required";
        else if (row.error_kind === KIND_KEY_REQUIRED) blocked = "key_required";
        else if (row.error_kind === KIND_FIRM_LIMIT) blocked = "firm_limit";
    }
    if (!blocked && status === "none") {
        const now = await routeOrBlock(db, target, args.userId);
        if ("blocked" in now) blocked = now.blocked;
    }
    const summary = row ? recordOf(row, version) : null;
    return {
        version_id: version.id,
        version_number: version.version_number,
        status,
        blocked,
        can_generate: target.canEdit,
        error_kind: row?.status === "failed" ? row.error_kind : null,
        summary,
        previous: summary ? null : await previousSummary(db, doc.id, version.id),
        scan_progress: options.scanProgress ?? null,
        page_count: version.page_count,
    };
}

async function finishRow(db: Db, versionId: string, revision: string, patch: Record<string, unknown>): Promise<boolean> {
    const { data, error } = await db
        .from("document_version_summaries")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("version_id", versionId)
        .eq("source_revision", revision)
        .eq("status", "generating")
        .select("version_id");
    if (error) throw error;
    return (data ?? []).length > 0;
}

/** Claiming a row and queuing its job take milliseconds: a `generating` row older than this has its job behind it, or none. */
const CLAIM_GRACE_MS = 60_000;

/**
 * A process that ends between claiming the row and queuing its job leaves a row that says «generating» and that nobody
 * will finish. It ends here as a start that failed. A job moves its row before it ends, so a row whose job is live, or
 * has just finished, is left alone (`updated_at`: so is one that was claimed again meanwhile). True when the row that
 * was read may no longer be the stored one, whoever changed it.
 */
async function endRowWithoutJob(db: Db, row: Row): Promise<boolean> {
    if (!(Date.now() - Date.parse(row.updated_at) >= CLAIM_GRACE_MS)) return false;
    const key = documentSummaryJobKey(row.version_id, row.source_revision);
    if ((await liveDbJobDedupeKeys(db, [key])).has(key)) return false;
    const { error } = await db
        .from("document_version_summaries")
        .update({ status: "failed", error_kind: KIND_NOT_STARTED, updated_at: new Date().toISOString() })
        .eq("version_id", row.version_id)
        .eq("status", "generating")
        .eq("updated_at", row.updated_at);
    if (error) throw error;
    return true;
}

/**
 * Put the row of this version in the state that starts (or waits for) the summary. True only for the call that
 * changed the row, so opening the same document twice, or in two windows, starts one job. `keepContent`: a person
 * generating again keeps the old summary's content until the new one is ready.
 */
async function claimRow(
    db: Db,
    target: Target,
    args: { userId: string; route: Route },
    existing: Row | null,
    status: "generating" | "waiting_scan",
    keepContent: boolean,
): Promise<boolean> {
    const revision = target.version.text_revision;
    if (!revision) throw new Error("document_version_without_revision");
    const now = new Date().toISOString();
    const fresh = {
        source_revision: revision,
        status,
        error_kind: null,
        requested_by: args.userId,
        updated_at: now,
        ...args.route,
        ...(keepContent ? {} : { content: null, generated_at: null }),
    };
    if (existing) {
        let update = db.from("document_version_summaries").update(fresh).eq("version_id", target.version.id).eq("source_revision", existing.source_revision);
        // One request starts it: a row already running is left alone.
        update = update.eq("status", existing.status);
        const { data, error } = await update.select("version_id");
        if (error) throw error;
        return (data ?? []).length > 0;
    }
    const { data, error } = await db
        .from("document_version_summaries")
        .upsert({ version_id: target.version.id, ...fresh, content: null }, { onConflict: "version_id", ignoreDuplicates: true })
        .select("version_id");
    if (error) throw error;
    return (data ?? []).length > 0;
}

async function startJob(db: Db, target: Target, actor: { userId: string }): Promise<void> {
    const revision = target.version.text_revision as string;
    try {
        await enqueueDocumentSummary(db, {
            documentId: target.doc.id,
            versionId: target.version.id,
            revision,
            userId: actor.userId,
            orgId: target.doc.org_id,
        });
    } catch (error) {
        await finishRow(db, target.version.id, revision, { status: "failed", error_kind: KIND_NOT_STARTED }).catch(() => false);
        reportError(error, { level: "warning", tags: { component: "summaries", stage: "queue" } });
    }
}

/** A scan the person opened is read first: its summary row waits, and the reading's last step starts it. */
async function scanStep(
    db: Db,
    target: Target,
    args: { userId: string; userEmail: string | undefined },
    start: boolean,
): Promise<{ ready: boolean; blocked: SummaryBlocked | null; progress: number | null }> {
    if (target.version.id !== target.doc.current_version_id)
        return { ready: false, blocked: "scan_failed", progress: null };
    const scanArgs = { documentId: target.doc.id, userId: args.userId, userEmail: args.userEmail };
    let state = await getScanReadingState(db, scanArgs);
    if (!state.ok) return { ready: false, blocked: "scan_failed", progress: null };
    // Opening starts the reading (the same «auto» start the viewer uses): once, and only with a key and edit rights.
    if (start && state.data.status === "none" && state.data.key_available && target.canEdit) {
        await requestScanReading(db, { ...scanArgs, auto: true });
        const again = await getScanReadingState(db, scanArgs);
        if (again.ok) state = again;
    }
    const scan = state.data;
    if (scan.status === "ready") return { ready: true, blocked: null, progress: null };
    if (scan.status === "processing") return { ready: false, blocked: null, progress: scan.progress };
    // A reading refused for its size says so: trying again from Detalles would only end the same way.
    if (scan.status === "failed")
        return { ready: false, blocked: scan.error_code === "ocr_too_large" ? "scan_too_large" : "scan_failed", progress: null };
    // Nothing is being read, and the start attempt (if it was made) did not leave a reading running: the summary never
    // waits for a reading that does not exist. The reason is the one the reading's own state gives.
    if (!scan.applicable) return { ready: false, blocked: "not_supported", progress: null };
    if (!scan.key_available) return { ready: false, blocked: "scan_key_required", progress: null };
    if (!scan.can_edit) return { ready: false, blocked: "no_permission", progress: null };
    return { ready: false, blocked: "scan_not_started", progress: null };
}

/**
 * GET: the state of the summary of a version (the current one by default). Starts nothing, except a waiting summary
 * whose scan has been read, and ends a row that was left without its job.
 */
export async function getDocumentSummary(
    db: Db,
    args: { documentId: string; userId: string; userEmail: string | undefined; versionId?: string | null },
): Promise<ServiceResult<DocumentSummaryState>> {
    try {
        const opened = await openTarget(db, args);
        if (!opened.ok) return opened;
        const target = opened.data;
        let row = await loadRow(db, target.version.id);
        let progress: number | null = null;
        if (row?.status === "generating" && row.source_revision === target.version.text_revision && (await endRowWithoutJob(db, row)))
            row = await loadRow(db, target.version.id);
        if (row?.status === "waiting_scan" && row.source_revision === target.version.text_revision) {
            const scan = await scanStep(db, target, args, false);
            progress = scan.progress;
            if (scan.ready) {
                await continueSummaryAfterScan(db, target.version.id);
                row = await loadRow(db, target.version.id);
            } else if (scan.blocked) {
                return ok(await describe(db, target, args, { row, blocked: scan.blocked }));
            }
        }
        return ok(await describe(db, target, args, { row, scanProgress: progress }));
    } catch (error) {
        return internalFailure(error);
    }
}

/**
 * POST. With `auto` (the document was just opened) it starts the summary only when none was ever started for these
 * bytes, and otherwise answers with the state, never an error: a missing model or key, a reader who may not edit,
 * a failed summary start nothing, because a failed one is the person's «Volver a intentar». Without `auto` it is
 * «Volver a generar» / «Volver a intentar»: it needs the right to edit the document and replaces the summary.
 */
export async function requestDocumentSummary(
    db: Db,
    args: { documentId: string; userId: string; userEmail: string | undefined; versionId?: string | null; auto?: boolean },
): Promise<ServiceResult<DocumentSummaryState>> {
    try {
        const opened = await openTarget(db, args);
        if (!opened.ok) return opened;
        const target = opened.data;
        const auto = args.auto === true;
        const stored = await loadRow(db, target.version.id);
        const current = stored && stored.source_revision === target.version.text_revision ? stored : null;

        if (auto && current) return getDocumentSummary(db, args);
        if (!auto) {
            if (!target.canEdit) return failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);
            if (current && (current.status === "generating" || current.status === "waiting_scan")) return getDocumentSummary(db, args);
        }

        const start = await routeOrBlock(db, target, args.userId);
        if ("blocked" in start) return ok(await describe(db, target, args, { row: current, blocked: start.blocked }));

        let status: "generating" | "waiting_scan" = "generating";
        let progress: number | null = null;
        if (isFullyScanned(target.version)) {
            const scan = await scanStep(db, target, args, true);
            progress = scan.progress;
            if (scan.blocked) return ok(await describe(db, target, args, { row: current, blocked: scan.blocked }));
            if (!scan.ready) status = "waiting_scan";
        }

        // Only a summary of these same bytes is kept: its Extract lines are reused (readDeedKeyData).
        const claimed = await claimRow(db, target, { userId: args.userId, route: start.route }, stored, status, !auto && current !== null);
        if (claimed && status === "generating") await startJob(db, target, args);
        // The reading may have finished between the check and the claim: the row would wait for a step that already ran.
        if (claimed && status === "waiting_scan") {
            const again = await scanStep(db, target, args, false);
            if (again.ready) await continueSummaryAfterScan(db, target.version.id);
        }
        return ok(await describe(db, target, args, { scanProgress: progress }));
    } catch (error) {
        return internalFailure(error);
    }
}

// --- the job ----------------------------------------------------------------

async function loadSummaryText(db: Db, documentId: string, version: ActiveVersion): Promise<string> {
    const stored = await loadVersionTextState(db, documentId, version.id, version.storage_path);
    if (stored?.text != null) return cachedTextForModel(stored);
    // The index has no text for these bytes yet: extract it in the bounded worker, as a tabular review does.
    // A large file, or one LibreOffice reads (.doc/.ppt: null counts as large), is claimed before the admission slot
    // and the download; busy defers the job (handleDocumentSummary).
    const claimSize = requiresLibreOfficeTextExtraction(version.file_type) ? null : version.size_bytes;
    const extracted = await withLargeFileOrBusy(claimSize, () => withExtractionRequest(async (extract) => {
        const source = await downloadFile(version.storage_path);
        if (!source) throw new Error("document_text_source_unavailable");
        return extract("documentText", source, { fileType: version.file_type ?? "" });
    }));
    return cachedTextForModel({ revision: "", text: extracted.text, textlessPageCount: extracted.textlessPageCount ?? 0 });
}

/**
 * «Datos clave» of a deed from LandingAI Extract, on the key that reads the person's or the firm's scans. Null
 * leaves the model's lines as they are: not a deed, no pages, or no key. A version already extracted is not sent
 * again. A failed call is never repeated by itself (the job has one attempt and the row ends `ready`): only
 * «Volver a generar» sends it, and pays, again.
 */
async function readDeedKeyData(
    db: Db,
    args: { userId: string; orgId: string | null; previous: SummaryContent | null; content: SummaryContent; text: string },
): Promise<Partial<SummaryContent> | null> {
    // The row holds these bytes only (claimRow keeps its content when the person generates again).
    const { previous } = args;
    if (previous?.extract?.status === "done")
        return { document_kind: "escritura", key_data: previous.key_data, extract: previous.extract };
    if (args.content.document_kind !== "escritura") return null;
    const document = buildDeedDocument(args.text);
    if (!document) return null;
    const key = await resolveScanKey(db, args.userId, args.orgId);
    if (!key) return null;
    try {
        const result = await extractWithLandingAi(key, { markdown: document.markdown, schema: DEED_SCHEMA });
        // Spent whether or not the values are kept: «Datos clave con LandingAI Extract» in the use of AI keys.
        await recordLandingAiUsage(db, { userId: args.userId, orgId: args.orgId, surface: "deed_extract", model: result.model, credits: result.credits });
        const key_data = deedKeyData(document, result.fields);
        if (!key_data.some((datum) => datum.status === "found"))
            return { extract: { status: "failed", error: "extract_unverified", credits: result.credits } };
        return { key_data, extract: { status: "done", model: result.model, credits: result.credits, format: DEED_MARKDOWN_FORMAT } };
    } catch (error) {
        const code = error instanceof OcrError ? error.code : "ocr_unavailable";
        reportError(error, { level: "warning", tags: { component: "summaries", stage: "extract" } });
        return { extract: { status: "failed", error: code } };
    }
}

export async function handleDocumentSummary(db: Db, job: DbJob): Promise<void> {
    setOperation("documents.summary");
    const { documentId, versionId, revision, userId } = job.payload;
    if (typeof documentId !== "string" || typeof versionId !== "string" || typeof revision !== "string" || typeof userId !== "string") return;

    const fail = async (kind: string) => void (await finishRow(db, versionId, revision, { status: "failed", error_kind: kind }));
    const v = await loadActiveVersion(documentId, db, versionId);
    if (!v) return fail(KIND_NOT_STARTED); // deleted while queued, or a read that failed (loadActiveVersion does not say which)
    if (v.text_revision !== revision) return; // replaced while queued: a row of other bytes is ignored

    const row = await loadRow(db, versionId);
    if (!row || row.source_revision !== revision || row.status !== "generating") return;

    const { data: docData, error: docError } = await db
        .from("documents")
        .select("id, user_id, project_id, org_id, skill_id, archived_at, trashed_at")
        .eq("id", documentId)
        .maybeSingle();
    if (docError) throw docError;
    const doc = docData as { id: string; user_id: string | null; project_id: string | null; org_id: string | null; skill_id: string | null; archived_at: string | null; trashed_at: string | null } | null;
    if (!doc || doc.archived_at || doc.trashed_at) return fail("summary_forbidden");
    const orgId = doc.org_id ?? null;
    // The standing the request had, checked again now (an organization's membership changes advance its epoch).
    await assertAuthorizationStamp(db, orgId, job.payload.authorization);
    const userEmail = await currentConfirmedEmail(db, userId);
    const access = await ensureDocAccess(doc, userId, userEmail, db);
    if (!access.ok || !can(access.projectRole, "content.edit")) return fail("summary_forbidden");
    const releasable = await assertVersionReleasable(db, v);
    if (!releasable.ok) return fail("summary_training_held");

    // The model the person had when they asked, on a key their workspace allows now; if it cannot run, or another
    // key would pay, the work is refused and never moved (AGENTS rule 7).
    const selected = await validateSelectedModel(row.model, userId, db, orgId);
    if (!selected.ok) return fail(selected.body.code === "missing_api_key" ? KIND_KEY_REQUIRED : KIND_MODEL_REQUIRED);
    const keySource = usageKeySource(selected.model, selected.apiKeys);
    if (keySource === "env") return fail(KIND_KEY_REQUIRED);
    if (keySource !== row.key_source) return fail(KIND_NOT_STARTED);

    let text: string;
    try {
        text = await loadSummaryText(db, documentId, v);
    } catch (err) {
        if (err instanceof ExtractionBusyError)
            throw new DbJobDeferredError(new Date(Date.now() + 30_000).toISOString(), "document_extraction_busy");
        if (err instanceof ExtractionLimitError || err instanceof ExtractionParseError) return fail("summary_unreadable");
        throw err;
    }
    if (text.trim().length < 20) return fail("summary_no_text");
    const source = boundSummarySource(text);

    // The firm's key is spent here: a member whose month is used up gets a typed refusal and the model is not called.
    const reserved = await reserveIfModelOnFirmKey(db, {
        orgId,
        userId,
        model: selected.model,
        apiKeys: selected.apiKeys,
        kind: "document_summary",
        jobRef: job.id,
    });
    if (!reserved.ok) return fail(reserved.status === 409 ? KIND_FIRM_LIMIT : "summary_forbidden");

    let raw: string;
    try {
        raw = await completeText({
            model: selected.model,
            systemPrompt: SUMMARY_SYSTEM_PROMPT,
            user: await buildSummaryUserMessage(v.filename ?? "", source.text),
            maxTokens: SUMMARY_OUTPUT_MAX_TOKENS,
            apiKeys: selected.apiKeys,
            usage: { userId, orgId, surface: "document_summary" },
        });
    } catch (err) {
        reportModelFailure(new AppError("summaries.generation_failed", "Document summary completion failed", { cause: err }), {}, "[summaries] completion failed");
        return fail("summary_model_failed");
    }

    const checked = checkSummaryAnswer(raw, source.text);
    if (!checked) return fail("summary_unverified");

    // The model took time: the person may have lost the document meanwhile, and then nothing of it is kept
    // (nor sent on to LandingAI).
    const readableNow = async () => (await keepReadableDerived(db, { userId, userEmail }, [documentId], (id) => [id])).length === 1;
    if (!(await readableNow())) return fail("summary_forbidden");

    const content: SummaryContent = { ...checked, truncated: source.truncated };
    const deed = await readDeedKeyData(db, { userId, orgId, previous: row.content, content, text: source.text });
    // Extract took time too.
    if (deed && !(await readableNow())) return fail("summary_forbidden");

    await finishRow(db, versionId, revision, {
        status: "ready",
        content: { ...content, ...deed },
        error_kind: null,
        generated_at: new Date().toISOString(),
    });
}

/** The job ran out of attempts (or was refused for good): say so on the row, so the person sees an error and can retry. */
export async function markDocumentSummaryFailed(db: Db, job: DbJob): Promise<void> {
    const { versionId, revision } = job.payload;
    if (typeof versionId !== "string" || typeof revision !== "string") return;
    await finishRow(db, versionId, revision, { status: "failed", error_kind: "summary_failed" });
}
