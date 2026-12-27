// Business logic + data-access for the documents module.
//
// These functions are the service layer behind documents.routes.ts. They take
// an explicit Supabase client (`db`) plus request-derived primitives, perform
// the storage / version / conversion orchestration, and RETURN values or
// typed error results. They never touch req/res — the thin route handlers map
// the results onto HTTP status codes, headers, and response bodies.
//
// This file is the module's stable facade: the implementation is decomposed
// into cohesive sibling files and re-exported here so importers never change.
//
//   documents.shared.ts    — shared types and helpers
//   documents.access.ts    — access guards + list/delete document
//   documents.download.ts  — display bytes, zip bundling, signed URLs, raw file
//   documents.versions.ts  — version lifecycle (list/create/rename/delete)
//   documents.edits.ts     — tracked-change ids + accept/reject edits
//   documents.comments.ts  — the Word comments of a version, as a list
//   documents.checks.ts    — what is left to fill in, decide or read in documents
//   documents.textFindings.ts, documents.companyNames.ts — its searches of a stored text
//   documents.paragraphs.ts — a Word version read by paragraph number
//   documents.timeline.ts — the dated history of a matter's documents
//   documents.trackedEdits.ts — apply tracked-change edits as a new version
//   documents.editBatch.ts — the same edits over several documents, all or none
//   documents.batchWithdrawal.ts — a connection takes a whole batch back, all or none
//   documents.batchCommit.ts — storage and the one database call of those two
//   documents.trainingApproval.ts — approve a pasante's sealed version
//   documents.authorship.ts — estimated authorship of a version (training)
//   documents.convert.ts   — convert between Markdown, Word and PDF as a new document
//   documents.compare.ts   — compare two Word files into a new one with tracked changes
//   documents.cleanCopy.ts — a new Word document with every tracked change accepted
//   documents.note.ts      — a Markdown note from text, and a new version of it (the MCP note tools)
//   documents.split.ts     — split a case-file PDF into one PDF per document (LandingAI Split)
//
// Upload sessions own transport and destination authorization; version metadata
// creation, activation, replacement, copying, and cleanup use this facade.

export {
    getDocument,
    deleteDocument,
} from "./documents.access";

export {
    trashDocument,
    restoreDocument,
    listTrashedDocuments,
    countTrashedSince,
    withinUndoWindow,
    TRASH_UNDO_DAYS,
    ALREADY_IN_TRASH_CODE,
    NOT_IN_TRASH_CODE,
    NOT_IN_MATTER_CODE,
    INDEX_DOCUMENT_CODE,
    UNDO_WINDOW_PASSED_CODE,
    MOVE_TO_TRASH_FIRST_CODE,
    type TrashChannel,
    type TrashedDocument,
    type RestoredDocument,
    type TrashListEntry,
} from "./documents.trash";

export {
    getDisplayableVersion,
    resolveZipExportDocuments,
    getDownloadUrl,
    describeDocumentExport,
    locateDocumentExport,
    readDocumentExport,
    DOCUMENT_EXPORT_MAX_BYTES,
    EXPORT_VARIANTS,
    getFileStreamSource,
    type ExportVariant,
} from "./documents.download";

export { recordDocumentDownload, type DownloadedVersion } from "./documents.downloadRecord";

export {
    readDocumentHistory,
    readTimelineDocuments,
    type AddedVersion,
    type DecidedChange,
    type DeletedVersion,
    type ProposedChange,
    type TimelineDocument,
} from "./documents.timeline";

// The names files leave with (docs/download-naming.md): a caller that takes
// several documents in one request shares one namer across them.
export { createDownloadNamer, type DownloadNamer } from "../../lib/downloadNamer";

export {
    documentIdsOfVersions,
    listVersions,
    createVersionFromDocument,
    renameVersion,
    setVersionLabel,
    MAX_VERSION_LABEL_CHARS,
    VERSION_LABEL_RULE,
    isVersionLabel,
    deleteVersion,
    restorePreviousVersion,
} from "./documents.versions";

export {
    resolveEdit,
} from "./documents.edits";

export { listDocumentComments, type CommentsSince, type ListedComment } from "./documents.comments";
export { readDocumentParagraphs } from "./documents.paragraphs";

export {
    countPendingChanges,
    isChangeInstant,
    listPendingChanges,
    planResolution,
    resolveChanges,
    MAX_CHANGES_PER_DECISION,
    VERSION_CHANGED_CODE,
    CHANGES_CHANGED_CODE,
    NOT_YOUR_CHANGE_CODE,
    WOULD_CLOSE_OTHER_CHANGES_CODE,
    WITHDRAW_TOGETHER_CODE,
    DECIDE_FIRST_CODE,
} from "./documents.editResolution";

export {
    applyTrackedEditsToDocument,
    loadCurrentVersionBytes,
} from "./documents.trackedEdits";
export {
    previewDocumentEdits,
    applyDocumentEditBatch,
    currentStoredObject,
    type BatchDocumentEdits,
    type DocumentEditPreview,
} from "./documents.editBatch";
export {
    readDocumentBatch,
    withdrawDocumentBatch,
    BATCH_PARTLY_DECIDED_CODE,
    type BatchDocumentChanges,
    type WithdrawnBatchDocument,
} from "./documents.batchWithdrawal";

export {
    saveMarkdownEdit,
    compareVersionTexts,
    isVersionConflict,
    VERSION_CONFLICT_CODE,
} from "./documents.markdown";

export {
    previewDocumentConversion,
    convertDocument,
} from "./documents.convert";

export { compareDocuments } from "./documents.compare";
export { makeCleanCopy } from "./documents.cleanCopy";
export { createNoteDocument, updateNoteDocument, NOTE_MAX_MARKDOWN_CHARS, NOTE_MAX_TITLE_CHARS } from "./documents.note";

export { storeEmailIntakeDocument, type EmailIntakeDocument } from "./documents.emailIntake";
export { storeClientDraftDocument, type ClientDraftDocument } from "./documents.clientDraft";
export { appendConversation, conversationFilename, storeWhatsappFile, type WhatsappDocument } from "./documents.whatsapp";
export { renameDocument } from "./documents.rename";
export { deleteCollectionDocuments } from "./documents.cleanup";

export { handleDocumentPrecomputeText } from "./documents.textJobs";
export { handleConversionConvert, markConversionFailed } from "./documents.conversionJobs";
export { sweepStaleProcessingDocuments } from "./documents.maintenance";

export { createDocumentVersion, isUploadJobNotHeld } from "./documents.lifecycle";
export { handleDocumentCleanup } from "./documents.cleanupJobs";
export { askRoomForBatch, copyDocumentVersionFiles, sourceContentSha256, sourceStoredBytes } from "./documents.copyFiles";
export { captureInlineDocumentCleanup, completeInlineDocumentCleanup } from "./documents.cleanupJobs";
export { createDocumentVersions, activateDocumentVersion, updateDocumentVersion } from "./documents.lifecycle";
export { writeOverPendingChanges, isPendingChangesMoved } from "./documents.outsideFile";
export type { ChangesCounts, OutsideFile, PendingChangesAsRead } from "./documents.outsideFile";
export type { VersionAuthorship } from "./documents.lifecycle";
export { approveTrainingVersion } from "./documents.trainingApproval";
export { getDocumentAuthorship } from "./documents.authorship";

export { runConversionJob, setDocumentTerminalStatus } from "./documents.conversion";
export { isJobSetAside } from "./documents.jobStanding";

export { handleDocumentExtractText, markDocumentTextFailed, backfillDocumentText, claimVersionText } from "./documents.indexing";
export { fillMissingVersionSizes } from "./documents.versionSizes";
export { documentOpenableNow, findDocumentText, readStoredDocumentText, storedDocumentTextCurrent } from "./documents.textSearch";

export { getDocumentStatuses } from "./documents.status";
export { readDocumentStates, type DocumentState } from "./documents.states";
export { checkDocuments, type DocumentCheck } from "./documents.checks";
export { companyNameVariants } from "./documents.companyNames";

export {
    getScanReadingState,
    getScanWords,
    awaitScanReading,
    requestScanReading,
    queueScanReadingOnUpload,
    handleDocumentOcr,
    markDocumentOcrFailed,
} from "./documents.ocr";
export type { ScanReadingState } from "./documents.ocr";

export { getSplitState, proposeSplit, createSplitDocuments } from "./documents.split";
export { prepareDocumentReviewEdits, publishDocumentReview, discardUnpublishedReviewUpload, DocumentReviewRetryableError } from "./documents.reviewPublication";
