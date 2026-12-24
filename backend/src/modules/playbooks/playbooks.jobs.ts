// Playbook reviews and imports as durable db_jobs.
//
// Both take minutes of model time, so the routes answer 202 with the stored
// row and leave the work to a job. The job row in db_jobs is what survives a
// restart: a worker that dies mid-run leaves its claim to go stale, and the
// runner re-claims it (lib/dbq/runner.ts). The handlers below make that
// re-run safe — a finished row is left alone, and every outcome is written
// with a guard on the row still running (see runPlaybookReview and
// compilePlaybookImport), so two claims of one job cannot both record one.

import { releaseFirmKeyJob, reserveIfFirmKey } from "../../lib/firmKeyJobs";
import { deleteFile, downloadFile, headFile } from "../../lib/storage";
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { safeError } from "../../lib/safeError";
import { AppError } from "../../lib/appError";
import { reportError, setOperation } from "../../lib/observability/report";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import { dbJobsEnabled } from "../../lib/dbq/runner";
import {
  DbJobDeferredError,
  type Db,
  type DbJob,
  type DbJobHandler,
} from "../../lib/dbq/types";
import { createServerSupabase } from "../../lib/supabase";
import {
    beginPlaybookImport,
    beginPlaybookReview,
    compilePlaybookImport,
    INTERRUPTED_DRAFT_ERROR,
    INTERRUPTED_IMPORT_ERROR,
    INTERRUPTED_CORRECTION_ERROR,
    INTERRUPTED_PROPOSAL_ERROR,
    INTERRUPTED_RUN_ERROR,
    MAX_PLAYBOOK_IMPORT_BYTES,
    playbookImportDocument,
    type PlaybookImportFile,
    playbookImportJobKey,
    PlaybookRequestError,
    playbookReviewJobKey,
    playbookReviewWork,
    playbookWorkAttended,
    runPlaybookReview,
} from "./playbooks.operations";
import {
    type PlaybookImport,
    type PlaybookImportRequest,
    type PlaybookImportWork,
    type PlaybookReviewInput,
    type PlaybookReviewRequest,
} from "./playbooks.types";
import { isStagedPlaybookImportKey } from "./playbooks.staging";
import {
  beginPlaybookDraft,
  compilePlaybookDraft,
  discardDraftPlaybook,
  recordDraftAudit,
  stagedDraftKeys,
} from "./playbooks.draft";
import type {
  PlaybookCorrectionWork,
  PlaybookDraftRequest,
  PlaybookDraftWork,
  PlaybookProposalWork,
} from "./playbooks.types";
import {
  beginPlaybookCorrections,
  compilePlaybookCorrections,
  discardCorrections,
  recordCorrectionAudit,
  type PlaybookCorrectionRequest,
} from "./playbooks.corrections";
import {
  beginPlaybookProposals,
  compilePlaybookProposals,
  discardProposal,
  recordProposalAudit,
  type PlaybookProposalRequest,
} from "./playbooks.proposals";
import {
  removePlaybookObjects,
  reportPlaybookFailure,
  type PlaybookJobKind,
} from "./playbooks.reporting";
import {
  recordPlaybookImportAudit,
  recordPlaybookRunAudit,
} from "./playbooks.audit";

import { DocumentReviewRetryableError } from "../documents/documents.service";

export const PLAYBOOK_REVIEW_JOB = "playbook.review";
export const PLAYBOOK_IMPORT_JOB = "playbook.import";
/**
 * LiTT: a draft from the questionnaire (playbooks.draft.ts), or changes
 * proposed for a copy (playbooks.proposals.ts): one job kind, told apart by
 * the payload's and the row's `kind`.
 */
export const PLAYBOOK_DRAFT_JOB = "playbook.draft";

type PlaybookDraftJobPayload =
  | PlaybookDraftWork
  | PlaybookProposalWork
  | PlaybookCorrectionWork;

function isProposal(payload: PlaybookDraftJobPayload): payload is PlaybookProposalWork {
  return (payload as { kind?: unknown }).kind === "proposal";
}

function isCorrection(payload: PlaybookDraftJobPayload): payload is PlaybookCorrectionWork {
  return (payload as { kind?: unknown }).kind === "correction";
}

/** The row kind a payload must match, so a row and a payload that disagree run nothing. */
function draftJobKind(payload: PlaybookDraftJobPayload): "draft" | "proposal" | "correction" {
  return isProposal(payload) ? "proposal" : isCorrection(payload) ? "correction" : "draft";
}

/**
 * Attempts per job. Only a crash or an unrecordable outcome uses one: a
 * review or import that fails on its own terms (the model refused, the file
 * was unreadable) is recorded on its row and the job ends, because running
 * the model again on the same input costs the user money to fail again.
 */
const PLAYBOOK_JOB_ATTEMPTS = 3;
/** How long a re-claimed job waits for a still-heartbeating earlier claim. */
const DEFER_WHILE_ATTENDED_MS = 60_000;

/** Where an import's file is read from when its job runs. */
export type PlaybookImportSource =
  | { storageKey: string }
  | { documentId: string };

export type PlaybookImportJobPayload = PlaybookImportWork & PlaybookImportSource;

type Table = "playbook_runs" | "playbook_imports";

async function loadRow(
  db: Db,
  table: Table,
  id: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await db
    .from(table)
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

/**
 * Whether this claim should run the work, or leave the row alone.
 *
 * A row that is gone or no longer running is finished: nothing to do. A
 * re-claimed job (attempts > 1) whose row is still being heartbeated is a job
 * the runner took back from a worker that is in fact alive — the db_jobs
 * lease is shorter than a long review — so it defers rather than run the
 * model a second time beside it.
 */
async function claimRow(
  db: Db,
  table: Table,
  id: string,
  job: DbJob,
): Promise<Record<string, unknown> | null> {
  const row = await loadRow(db, table, id);
  if (!row || row.status !== "running") return null;
  if (job.attempts > 1 && playbookWorkAttended(row))
    throw new DbJobDeferredError(
      new Date(Date.now() + DEFER_WHILE_ATTENDED_MS).toISOString(),
      "playbook_work_attended",
    );
  return row;
}

/**
 * Run the work; if it throws, end the job anyway when the row recorded an
 * outcome (the failure is the user's to see, not the queue's to retry), and
 * rethrow only when the row is still running, so the queue tries again.
 */
async function untilRecorded(
  db: Db,
  table: Table,
  id: string,
  work: () => Promise<unknown>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    let row: Record<string, unknown> | null;
    try { row = await loadRow(db, table, id); }
    catch (readError) {
      // Preserve the retry marker through a failed reconciliation read,
      // especially for the inline dispatcher below.
      throw error instanceof DocumentReviewRetryableError ? error : readError;
    }
    if (!row || row.status !== "running") return;
    throw error;
  }
}

/**
 * Mark a row failed with a message written for the user, once. Returns the
 * row when this call is the one that failed it, so its outcome is audited by
 * exactly one caller.
 */
async function markFailed(
  db: Db,
  table: Table,
  id: string,
  message: string,
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown> | null> {
  const completedAt = new Date().toISOString();
  const { data, error } = await db
    .from(table)
    .update({
      ...extra,
      status: "failed",
      error: message,
      completed_at: completedAt,
      updated_at: completedAt,
    })
    .eq("id", id)
    .eq("status", "running")
    .select("*");
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? [])[0] ?? null;
}

/**
 * The job's payload with the address of the account as it is now. The one
 * copied into the payload when the work was requested decides nothing: shares
 * and grants are matched against the address the account has when it runs.
 */
async function actingNow<T extends { userId: string }>(db: Db, payload: T): Promise<T> {
  return { ...payload, userEmail: await currentConfirmedEmail(db, payload.userId) };
}

export async function handlePlaybookReview(db: Db, job: DbJob): Promise<void> {
  setOperation("playbooks.review");
  const queued = job.payload as unknown as PlaybookReviewInput & { userId: string };
  const row = await claimRow(db, "playbook_runs", queued.runId, job);
  if (!row) return;
  const input = await actingNow(db, { ...queued, userId: String(row.user_id) });
  // The worker takes the run's place itself, under the run's id: it is never
  // counted twice, and the release of an enqueue whose answer was lost can no
  // longer leave a review that reaches the model uncounted.
  const reserved = await reserveIfFirmKey(db, {
    userId: input.userId,
    credentialRef: row.credential_ref as string | null,
    kind: "playbook_review",
    jobRef: input.runId,
  });
  if (!reserved.ok) {
    await markFailed(db, "playbook_runs", input.runId, reserved.detail);
    return;
  }
  // Re-run from the row: the rules snapshot (content_json), model, mode, and
  // scope were fixed when the review was requested.
  await untilRecorded(db, "playbook_runs", input.runId, () =>
    runPlaybookReview(db, playbookReviewWork(row, input)),
  );
}

/** Retries exhausted: the run ends with the message an interrupted run shows. */
export async function markPlaybookReviewJobFailed(
  db: Db,
  job: DbJob,
): Promise<void> {
  const input = job.payload as unknown as PlaybookReviewInput;
  const row = await markFailed(
    db,
    "playbook_runs",
    input.runId,
    INTERRUPTED_RUN_ERROR,
  );
  if (row)
    await recordPlaybookRunAudit(db, playbookReviewWork(row, input), {
      status: "failed",
    });
}

/** Remove staged uploads once nothing will read them again. */
async function clearStagedKeys(
  userId: string,
  keys: readonly string[],
  attemptId: string,
  jobKind: PlaybookJobKind,
) {
  for (const key of keys) {
    // Only an object the upload route minted for this user (see
    // playbooks.staging.ts): the payload is ours, but a key is a delete target.
    if (!isStagedPlaybookImportKey(userId, key)) continue;
    await deleteFile(key).catch((error) => {
      // The upload is orphaned in storage: worth knowing, never worth failing
      // work that has already recorded its outcome.
      reportPlaybookFailure(error, {
        stage: "import.cleanup",
        level: "warning",
        jobKind,
        ids: { import_id: attemptId },
      });
      console.warn("[playbooks] staged upload cleanup failed", {
        storageKey: key,
        error: safeError(error),
      });
    });
  }
}

function clearStagedImport(payload: PlaybookImportJobPayload) {
  return clearStagedKeys(
    payload.userId,
    "storageKey" in payload ? [payload.storageKey] : [],
    payload.attemptId,
    "playbook.import",
  );
}

/** The file an import compiles, or a reason written for the user. */
async function findImportFile(
  db: Db,
  payload: PlaybookImportJobPayload,
): Promise<PlaybookImportFile> {
  const unreadable = () =>
    new PlaybookRequestError("The uploaded playbook could not be read.");
  let source: { key: string; size: number };
  if ("storageKey" in payload) {
    if (!isStagedPlaybookImportKey(payload.userId, payload.storageKey))
      throw new PlaybookRequestError("Upload the playbook before importing it.");
    const stat = await headFile(payload.storageKey);
    if (!stat) throw unreadable();
    source = { key: payload.storageKey, size: stat.size };
  } else {
    const document = await playbookImportDocument(
      db,
      payload.userId,
      payload.userEmail,
      payload.documentId,
    );
    source = { key: document.storagePath, size: document.size };
  }
  if (source.size > MAX_PLAYBOOK_IMPORT_BYTES)
    throw new PlaybookRequestError("The uploaded playbook is too large.");
  return {
    size: source.size,
    load: async () => {
      const bytes = await downloadFile(source.key);
      if (!bytes) throw unreadable();
      return bytes;
    },
  };
}

export async function handlePlaybookImport(db: Db, job: DbJob): Promise<void> {
  setOperation("playbooks.import");
  const queued = job.payload as unknown as PlaybookImportJobPayload;
  const row = await claimRow(db, "playbook_imports", queued.attemptId, job);
  const payload = row ? await actingNow(db, queued) : queued;
  if (row)
    await untilRecorded(db, "playbook_imports", payload.attemptId, () =>
      compilePlaybookImport(db, payload, () => findImportFile(db, payload)),
    );
  // Reached only once the attempt has an outcome; a retry still needs the file.
  await clearStagedImport(payload);
}

/** Retries exhausted: the attempt ends as interrupted, and its upload goes. */
export async function markPlaybookImportJobFailed(
  db: Db,
  job: DbJob,
): Promise<void> {
  const payload = job.payload as unknown as PlaybookImportJobPayload;
  const row = await markFailed(
    db,
    "playbook_imports",
    payload.attemptId,
    INTERRUPTED_IMPORT_ERROR,
  );
  if (row)
    await recordPlaybookImportAudit(db, payload, {
      failedStage: typeof row.stage === "string" ? row.stage : null,
    });
  await clearStagedImport(payload);
}

export async function handlePlaybookDraft(db: Db, job: DbJob): Promise<void> {
  setOperation("playbooks.draft");
  const queued = job.payload as unknown as PlaybookDraftJobPayload;
  const row = await claimRow(db, "playbook_imports", queued.attemptId, job);
  const payload = row ? await actingNow(db, queued) : queued;
  // The answers are read from the row, never from the job's payload. A row
  // and a payload that disagree on what they are run nothing.
  if (row && (row.kind ?? "draft") === draftJobKind(payload))
    await untilRecorded(db, "playbook_imports", payload.attemptId, () =>
      isCorrection(payload)
        ? compilePlaybookCorrections(db, payload, row.request_json)
        : isProposal(payload)
          ? compilePlaybookProposals(db, payload, row.request_json)
          : compilePlaybookDraft(db, payload, row.request_json),
    );
  // Reached only once the draft has an outcome; a retry still needs the files.
  await clearStagedKeys(
    payload.userId,
    "stagedKeys" in payload ? (payload.stagedKeys ?? []) : [],
    payload.attemptId,
    "playbook.draft",
  );
}

/**
 * Retries exhausted: the draft ends as interrupted, and its answers, uploads
 * and any half-saved draft playbook go with it. Only a row this hook fails
 * (one whose outcome was never recorded) removes the playbook, so a draft
 * that completed is never deleted.
 */
export async function markPlaybookDraftJobFailed(
  db: Db,
  job: DbJob,
): Promise<void> {
  const payload = job.payload as unknown as PlaybookDraftJobPayload;
  if (isCorrection(payload)) {
    // A playbook is not the batch's to discard: it only loses its changes.
    const row = await markFailed(
      db,
      "playbook_imports",
      payload.attemptId,
      INTERRUPTED_CORRECTION_ERROR,
      { request_json: null },
    );
    if (row) {
      await discardCorrections(db, payload);
      await recordCorrectionAudit(db, payload, {
        failedStage: typeof row.stage === "string" ? row.stage : null,
      });
    }
    return;
  }
  if (isProposal(payload)) {
    // A copy is a draft too: a failed proposal never discards a playbook.
    const row = await markFailed(
      db,
      "playbook_imports",
      payload.attemptId,
      INTERRUPTED_PROPOSAL_ERROR,
      { request_json: null },
    );
    if (row) {
      await discardProposal(db, payload);
      await recordProposalAudit(db, payload, {
        failedStage: typeof row.stage === "string" ? row.stage : null,
      });
    }
    await clearStagedKeys(payload.userId, payload.stagedKeys ?? [], payload.attemptId, "playbook.draft");
    return;
  }
  const row = await markFailed(
    db,
    "playbook_imports",
    payload.attemptId,
    INTERRUPTED_DRAFT_ERROR,
    { request_json: null },
  );
  if (row) {
    await discardDraftPlaybook(db, payload);
    await recordDraftAudit(db, payload, {
      failedStage: typeof row.stage === "string" ? row.stage : null,
    });
  }
  await clearStagedKeys(payload.userId, payload.stagedKeys ?? [], payload.attemptId, "playbook.draft");
}

/**
 * Hand the work to the queue. With the runner switched off
 * (DB_JOBS_ENABLED=false) nothing would ever claim the job, so the same
 * handler runs here instead, detached from the request as reviews and imports
 * ran before they were jobs; the row heartbeat is then what keeps it from
 * reading as interrupted. If enqueueing fails the row is failed at once
 * rather than left running with no job behind it.
 */
async function dispatch(
  db: Db,
  kind: string,
  dedupeKey: string,
  payload: Record<string, unknown>,
  handler: DbJobHandler,
  onFailure: (db: Db, job: DbJob) => Promise<void>,
): Promise<void> {
  const now = new Date().toISOString();
  const job: DbJob = {
    id: `inline:${dedupeKey}`,
    kind,
    payload,
    status: "running",
    attempts: 1,
    max_attempts: 1,
    run_at: now,
    claimed_at: now,
    finished_at: null,
    last_error: null,
    dedupe_key: dedupeKey,
    result: null,
    created_at: now,
  };
  if (!dbJobsEnabled()) {
    void handler(db, job).catch(async (error) => {
      // The in-process twin of the runner's terminal report: with the
      // runner off, nothing else hears of a job that ended this way.
      reportPlaybookFailure(error, {
        stage: "job.terminal",
        jobKind: kind as PlaybookJobKind,
        ids: {
          run_id: typeof payload.runId === "string" ? payload.runId : undefined,
          import_id:
            typeof payload.attemptId === "string" ? payload.attemptId : undefined,
        },
      });
      console.warn("[playbooks] inline job failed", {
        kind,
        error: safeError(error),
      });
      // An inline transport fault has no automatic retry, but its RPC may
      // still commit. Leave the run unresolved rather than racing it with
      // a terminal failure. The history reader can report interrupted work.
      if (error instanceof DocumentReviewRetryableError) return;
      await onFailure(db, job).catch((hookError: unknown) =>
        reportFailureHookCrash(hookError, kind),
      );
    });
    return;
  }
  try {
    await enqueueDbJob(db, {
      kind,
      payload,
      dedupeKey,
      maxAttempts: PLAYBOOK_JOB_ATTEMPTS,
    });
  } catch (error) {
    await onFailure(db, job).catch((hookError: unknown) =>
      reportFailureHookCrash(hookError, kind),
    );
    throw error;
  }
}

/**
 * The failure hook could not record the row's outcome: the review or import
 * stays "running" until it reads as interrupted. The original failure is
 * already reported (or rethrown) by the caller, so this names the second,
 * independent fault the runner would otherwise have been the only one to see.
 */
function reportFailureHookCrash(hookError: unknown, kind: string): void {
  reportError(
    new AppError(
      "dbq.failure_hook_crashed",
      "Playbook job failure hook crashed",
      { cause: hookError },
    ),
    {
      tags: { component: "playbooks", stage: "failure-hook", job_kind: kind },
    },
  );
  console.warn("[playbooks] job failure hook crashed", {
    kind,
    error: safeError(hookError),
  });
}

/**
 * Checks and records a review, then queues it: the run is returned as soon as
 * it is stored, still running, and the job records how it ended.
 */
export async function queuePlaybookReview(args: PlaybookReviewRequest) {
  const db = args.db ?? createServerSupabase();
  const { run, work } = await beginPlaybookReview({ ...args, db });
  const input: PlaybookReviewInput = {
    runId: work.runId,
    userId: work.userId,
    documentText: work.documentText,
    ...(work.documentNotes ? { documentNotes: work.documentNotes } : {}),
    instructions: work.instructions,
    userEmail: work.userEmail,
    expectedVersion: work.expectedVersion,
    authorization: work.authorization ?? null,
  };
  try {
    await dispatch(
      db,
      PLAYBOOK_REVIEW_JOB,
      playbookReviewJobKey(work.runId),
      input,
      handlePlaybookReview,
      markPlaybookReviewJobFailed,
    );
  } catch (error) {
    // Never queued: the run takes no place in the member's month.
    await releaseFirmKeyJob(db, { userId: work.userId, jobRef: work.runId });
    throw error;
  }
  return run;
}

/**
 * Checks and records an import, then queues its compile. A saved document is
 * checked (access, size) before anything is recorded; a staged upload has
 * already been checked by the route. The staged object then belongs to the
 * job, which removes it once the attempt has an outcome.
 */
export async function queuePlaybookImport(
  args: Omit<PlaybookImportRequest, "filename" | "size"> & {
    source:
      | { storageKey: string; filename: string; size: number }
      | { documentId: string };
  },
): Promise<PlaybookImport> {
  const db = args.db ?? createServerSupabase();
  const { source, ...request } = args;
  const file =
    "documentId" in source
      ? await playbookImportDocument(
          db,
          args.userId,
          args.userEmail,
          source.documentId,
        )
      : source;
  const { attempt, work } = await beginPlaybookImport({
    ...request,
    ...("documentId" in source ? { documentId: source.documentId } : {}),
    db,
    filename: file.filename,
    size: file.size,
  });
  const payload: PlaybookImportJobPayload = {
    ...work,
    ...("documentId" in source
      ? { documentId: source.documentId }
      : { storageKey: source.storageKey }),
  };
  await dispatch(
    db,
    PLAYBOOK_IMPORT_JOB,
    playbookImportJobKey(work.attemptId),
    payload,
    handlePlaybookImport,
    markPlaybookImportJobFailed,
  );
  return attempt;
}

/**
 * Checks and records a draft from the questionnaire, then queues its
 * compile. A refused request removes the caller's staged attachments; once
 * queued they belong to the job, which removes them at the draft's outcome.
 */
export async function queuePlaybookDraft(
  args: PlaybookDraftRequest,
): Promise<PlaybookImport> {
  const db = args.db ?? createServerSupabase();
  let begun: Awaited<ReturnType<typeof beginPlaybookDraft>>;
  try {
    begun = await beginPlaybookDraft({ ...args, db });
  } catch (error) {
    await removePlaybookObjects(stagedDraftKeys(args.userId, args.attachments), {
      stage: "import.cleanup",
    });
    throw error;
  }
  await dispatch(
    db,
    PLAYBOOK_DRAFT_JOB,
    playbookImportJobKey(begun.work.attemptId),
    begun.work,
    handlePlaybookDraft,
    markPlaybookDraftJobFailed,
  );
  return begun.attempt;
}

/**
 * LiTT training: checks and records a mentor's corrections for a playbook,
 * then queues their compile on the draft job. The corrections wait on the
 * import row, not in the job.
 */
export async function queuePlaybookCorrections(
  args: PlaybookCorrectionRequest,
): Promise<PlaybookImport> {
  const db = args.db ?? createServerSupabase();
  const begun = await beginPlaybookCorrections({ ...args, db });
  await dispatch(
    db,
    PLAYBOOK_DRAFT_JOB,
    playbookImportJobKey(begun.work.attemptId),
    begun.work,
    handlePlaybookDraft,
    markPlaybookDraftJobFailed,
  );
  return begun.attempt;
}

/**
 * LiTT: checks and records changes proposed for a copy, then queues their
 * compile on the draft job. A refused request removes the caller's staged
 * attachments; once queued they belong to the job.
 */
export async function queuePlaybookProposals(
  args: PlaybookProposalRequest,
): Promise<PlaybookImport> {
  const db = args.db ?? createServerSupabase();
  let begun: Awaited<ReturnType<typeof beginPlaybookProposals>>;
  try {
    begun = await beginPlaybookProposals({ ...args, db });
  } catch (error) {
    await removePlaybookObjects(stagedDraftKeys(args.userId, args.attachments), {
      stage: "import.cleanup",
    });
    throw error;
  }
  await dispatch(
    db,
    PLAYBOOK_DRAFT_JOB,
    playbookImportJobKey(begun.work.attemptId),
    begun.work,
    handlePlaybookDraft,
    markPlaybookDraftJobFailed,
  );
  return begun.attempt;
}
