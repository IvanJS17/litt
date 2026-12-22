// Composition root: domain handlers are reached through their public facades.
import { handleChatTurnAudit } from "../modules/audit/audit.service";
import { handleAccountDelete } from "../application/jobs/accountDelete";
import { handleExportBuild } from "../application/jobs/exportBuild";
import { handleMcpRefreshToken } from "../modules/user/user.service";
import { handleDocumentText, markDocumentTextJobFailed } from "../application/jobs/documentText";
import { handleDocumentCleanup, handleDocumentPrecomputeText, handleConversionConvert, markConversionFailed, handleDocumentOcr, markDocumentOcrFailed } from "../modules/documents/documents.service";
import { handleDocumentSummary, markDocumentSummaryFailed } from "../modules/summaries/summaries.service";
import { handleExtractionExtract, markExtractionJobFailed } from "../modules/tabular/tabular.service";
import { handleMemoryConsolidation, markMemoryConsolidationFailed } from "../modules/memory/memory.service";
import { handlePlaybookDraft, handlePlaybookImport, handlePlaybookReview, markPlaybookDraftJobFailed, markPlaybookImportJobFailed, markPlaybookReviewJobFailed } from "../modules/playbooks/playbooks.service";
import { handleEmailIntakeDeliver, handleEmailIntakePoll, markEmailIntakeDeliverFailed } from "../modules/email-intake/emailIntake.service";
import { handleLawAlertSweep } from "../modules/law-alerts/lawAlerts.service";
import { handleStorageCleanup } from "../lib/dbq/storageCleanup";
import { type DbJobHandlers } from "../lib/dbq/types";
import { type DbJobFailureHook } from "../lib/dbq/runner";

export const DB_JOB_HANDLERS: DbJobHandlers = {
  "audit.chat_turn": handleChatTurnAudit,
  "account.delete": handleAccountDelete,
  "storage.cleanup": handleStorageCleanup,
  "document.cleanup": handleDocumentCleanup,
  "export.build": handleExportBuild,
  "conversion.convert": handleConversionConvert,
  "extraction.extract": handleExtractionExtract,
  "mcp.refresh_token": handleMcpRefreshToken,
  "document.precompute_text": handleDocumentPrecomputeText,
  "document.extract_text": handleDocumentText,
  "document.ocr": handleDocumentOcr,
  "document.summary": handleDocumentSummary,
  "memory.consolidate": handleMemoryConsolidation,
  "playbook.review": handlePlaybookReview,
  "playbook.import": handlePlaybookImport,
  "playbook.draft": handlePlaybookDraft,
  "email_intake.poll": handleEmailIntakePoll,
  "email_intake.deliver": handleEmailIntakeDeliver,
  "law_alerts.sweep": handleLawAlertSweep,
};
export const DB_JOB_FAILURE_HOOKS: Record<string, DbJobFailureHook> = {
  "conversion.convert": markConversionFailed,
  "document.extract_text": markDocumentTextJobFailed,
  "document.ocr": markDocumentOcrFailed,
  "document.summary": markDocumentSummaryFailed,
  "extraction.extract": markExtractionJobFailed,
  "memory.consolidate": markMemoryConsolidationFailed,
  "playbook.review": markPlaybookReviewJobFailed,
  "playbook.import": markPlaybookImportJobFailed,
  "playbook.draft": markPlaybookDraftJobFailed,
  "email_intake.deliver": markEmailIntakeDeliverFailed,
};
export {
  handleChatTurnAudit,
  handleAccountDelete,
  handleExportBuild,
  handleMcpRefreshToken,
  handleDocumentPrecomputeText,
  handleStorageCleanup,
};
export { MAX_ZIP_EXPORT_DOCUMENTS } from "../application/exports/exportContracts";
export { MCP_TOKEN_REFRESH_WINDOW_MS } from "../modules/user/user.service";
