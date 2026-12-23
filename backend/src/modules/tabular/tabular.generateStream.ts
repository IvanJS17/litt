import { releaseFirmKeyJob } from "../../lib/firmKeyJobs";
import { createTextExtractionCache } from "../../lib/textExtractionCache";
// Async + reconnectable variants of the tabular generate stream.
//
// LAYERING EXCEPTION: unlike the other service files, the ASYNC half of this
// one takes `res` and owns an SSE response — the stream over the Redis
// progress channel IS the product here, and both routes (POST generate, GET
// generate/stream) share it. Do not copy this pattern into other service
// files. The synchronous half no longer does: its generation is a
// server-owned run (lib/streamRuns.ts) and it writes through the run.
//
// Extraction is handed to durable BullMQ jobs (one per row) that retry and
// survive a client disconnect or server restart. The HTTP request becomes a
// *view* over that work: it subscribes to the review's Redis progress channel
// and forwards each cell update as the same `cell_update` SSE frame the
// synchronous path emits, with a DB-poll backstop so a dropped pub/sub message
// can never leave the stream hung.
//
// Two entry points share the `tailTabularRun` core:
//   - streamTabularGenerateAsync — POST /:reviewId/generate: enqueues the work,
//     then tails it.
//   - streamTabularRunView — GET /:reviewId/generate/stream: tails an already-
//     running (or already-finished) run without enqueuing, so a client that
//     dropped can reconnect and catch up.
//
// THE GENERATION LEASE. The route claims the lease (and so returns main's 409
// review_running / review_stale) before calling in here, then HANDS IT OVER:
// the work outlives the request, so the request must not release the lease on
// its way out. Instead every targeted cell is stamped with the generation id
// before the jobs are enqueued, each worker renews the lease while it processes,
// and whichever worker sees the last stamp cleared releases it
// (`finishGenerationIfIdle`). The producer settles rows it could not enqueue
// and also checks for idleness, in case their stamps were the last ones left.

import {
    assertAuthorizationStamp,
    readAuthorizationStamp,
    StaleAuthorizationError,
    type AuthorizationStamp,
} from "../../lib/authorizationEpoch";
import IORedis from "ioredis";
import type { Response } from "express";
import { REDIS_URL, withRedisTimeout } from "../../lib/queue/connection";
import { redisEnabled } from "../../lib/dbq/driver";
import { onResponseClosed } from "../../lib/responseClosed";
import { startSseHeartbeat } from "../../lib/sseHeartbeat";
import { createWatcherGate } from "../../lib/streamRuns";
import { createRowReadCheck, mayWatchRun } from "../../lib/tabularReadAccess";
import { enqueueExtraction } from "../../lib/queue/extractionQueue";
import {
    runProgressChannel,
    type CellUpdate,
    type RunProgressUpdate,
} from "../../lib/queue/runProgress";
import { type UserApiKeys } from "../../lib/llm";
import { providerFailureKind, providerFailureStatus } from "../../lib/llm/providerErrors";
import { AppError } from "../../lib/appError";
import { reportError } from "../../lib/observability/report";
import { extractRowColumns, finalizeCell } from "./tabular.extractRow";
import { createTabularCellCheck } from "./tabular.citationSupport";
import { gridErrorFrame, isRefusalShownToUser } from "./tabular.extraction";
import { type ReviewRow } from "./tabular.rows";
import { mutateInBatches, selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import {
    finishGeneration,
    finishGenerationIfIdle,
    parseCellContent,
    type Column,
    type Db,
    type Log,
} from "./tabular.shared";

/**
 * The progress channel could not be subscribed: the stream falls back to
 * polling the database, so nothing fails for the caller, but a Redis that is
 * down or misconfigured is one issue. Returns the reported object so the
 * caller logs that (the console bridge then files nothing twice).
 */
function reportStreamFailure(cause: unknown): AppError {
    const failure = new AppError(
        "tabular.stream_failed",
        "Tabular progress channel subscribe failed",
        { cause },
    );
    reportError(failure);
    return failure;
}

/** The documents a view's rows are built from, and who is watching them. */
const watcherOf = (
    rows: ReviewRow[],
    who: { userId: string; userEmail: string | null | undefined },
) => ({
    ...who,
    sourceDocumentIds: [...new Set(rows.flatMap((row) => row.source_document_ids ?? []))],
});

/** How often the DB-poll backstop reconciles cell state (ms). */
const RECONCILE_INTERVAL_MS = 3_000;
/** Hard ceiling on a single stream so a vanished job can't hold it open forever. */
const STREAM_MAX_MS = 15 * 60 * 1000;

const cellKey = (rowId: string, columnIndex: number) =>
    `${rowId}:${columnIndex}`;

/**
 * Given the review's columns, its rows, and current cell state, compute the
 * set of cells that still need extracting and the rows that own at least one
 * of them. Pure and side-effect free so it can be unit-tested.
 */
export function targetPendingCells(
    columns: Column[],
    rows: { id: string }[],
    cellMap: Map<string, Record<string, unknown>>,
): { rowIds: string[]; pending: Set<string> } {
    const pending = new Set<string>();
    const rowIds: string[] = [];
    for (const row of rows) {
        const rowId = row.id;
        let hasPending = false;
        for (const col of columns) {
            const cell = cellMap.get(`${rowId}:${col.index}`);
            if (!(cell?.status === "done" && cell?.content)) {
                pending.add(cellKey(rowId, col.index));
                hasPending = true;
            }
        }
        if (hasPending) rowIds.push(rowId);
    }
    return { rowIds, pending };
}

/**
 * Stamp every cell this run intends to fill with its generation id, BEFORE any
 * work starts. Three things depend on the stamp:
 *   - extraction's writes — the mark-generating one as much as the terminal
 *     one — are guarded by it, so a superseded run cannot overwrite the
 *     winner's results;
 *   - it is how the workers detect that the run is finished — a row still
 *     waiting in the queue keeps its stamp, so nobody releases the lease early.
 * Cells that do not exist yet are inserted `pending` so they carry a stamp too.
 *
 * Used by BOTH entry points. The async path calls it before enqueuing; the
 * synchronous path calls it immediately after claiming the lease, which is the
 * only window in which no other generation can be running. `cellMap` is
 * updated in place with the newly inserted rows so the caller's snapshot knows
 * their ids (otherwise extraction would try to insert them a second time).
 */
export async function claimCellsForGeneration(args: {
    db: Db;
    reviewId: string;
    generationId: string;
    columns: Column[];
    rows: ReviewRow[];
    cellMap: Map<string, Record<string, unknown>>;
}): Promise<void> {
    const { db, reviewId, generationId, columns, rows, cellMap } = args;
    const existingIds: string[] = [];
    const inserts: Record<string, unknown>[] = [];
    for (const row of rows) {
        for (const col of columns) {
            const cell = cellMap.get(cellKey(row.id, col.index));
            if (cell?.status === "done" && cell?.content) continue;
            if (cell?.id) {
                existingIds.push(cell.id as string);
            } else {
                inserts.push({
                    review_id: reviewId,
                    row_id: row.id,
                    document_id: row.document_id,
                    column_index: col.index,
                    status: "pending",
                    generation_id: generationId,
                });
            }
        }
    }
    await mutateInBatches("generation cell claim", existingIds, (batch) =>
        db
            .from("tabular_cells")
            .update({ generation_id: generationId })
            .in("id", batch),
    );
    if (inserts.length) {
        const { data, error } = await db
            .from("tabular_cells")
            .insert(inserts)
            .select("id, row_id, column_index, status, content, generation_id");
        if (error) throw new Error(error.message);
        for (const cell of (data ?? []) as Record<string, unknown>[])
            cellMap.set(
                cellKey(cell.row_id as string, cell.column_index as number),
                cell,
            );
    }
}

/**
 * The shared streaming core: open the SSE response, subscribe to the review's
 * progress channel, run `afterSubscribe` (POST enqueues here; GET does not),
 * then forward cell updates — resolving each pending cell on a terminal status —
 * until every targeted cell is terminal, the client disconnects, or the cap
 * elapses. A DB-poll backstop reconciles missed messages.
 */
async function tailTabularRun(args: {
    res: Response;
    db: Db;
    reviewId: string;
    log: Log;
    pending: Set<string>;
    afterSubscribe?: () => Promise<void>;
    /**
     * The person watching, and the documents the run's rows are built from.
     * They are asked again, at most every few seconds, before a frame is
     * written; once they can no longer open them all the stream ends.
     */
    watcher: { userId: string; userEmail: string | null | undefined; sourceDocumentIds: string[] };
}): Promise<void> {
    const { res, db, reviewId, log, pending, afterSubscribe, watcher } = args;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const stopHeartbeat = startSseHeartbeat(res);
    const refuse = () => {
        finished = true;
        cleanup();
        if (!res.writableEnded) res.end();
    };
    const gate = createWatcherGate(
        () =>
            mayWatchRun(
                db,
                { meta: { sourceDocumentIds: watcher.sourceDocumentIds } },
                { userId: watcher.userId, userEmail: watcher.userEmail },
            ),
        refuse,
    );
    const write = (payload: unknown) =>
        gate(() => {
            try {
                if (!res.writableEnded)
                    res.write(`data: ${JSON.stringify(payload)}\n\n`);
            } catch {
                // Client gone; the "close" handler will tear the stream down.
            }
        });

    let sub: IORedis | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let cap: ReturnType<typeof setTimeout> | null = null;
    let finished = false;

    const cleanup = () => {
        stopHeartbeat();
        if (poll) clearInterval(poll);
        if (cap) clearTimeout(cap);
        if (sub) void sub.quit().catch(() => {});
        sub = null;
    };
    // End the SSE response (client saw [DONE]). Any enqueued jobs keep running
    // regardless — this only closes the *view*.
    const finish = () => {
        if (finished) return;
        finished = true;
        cleanup();
        gate(() => {
            try {
                if (!res.writableEnded) res.write("data: [DONE]\n\n");
            } catch {
                /* client already gone */
            }
            if (!res.writableEnded) res.end();
        });
    };
    // Client disconnected first: stop tailing but do NOT end (already closed),
    // and leave any workers running so the extraction still completes.
    const abandon = () => {
        if (finished) return;
        finished = true;
        cleanup();
    };

    // Terminal update for a pending cell: forward it and drop it from the set.
    const resolve = (key: string, update: CellUpdate) => {
        if (!pending.delete(key)) return;
        write(update);
        if (pending.size === 0) finish();
    };
    const onUpdate = (update: RunProgressUpdate) => {
        if (update.type === "error") {
            write(update);
            return;
        }
        const key = cellKey(update.row_id, update.column_index);
        if (update.status === "generating") {
            if (pending.has(key)) write(update); // spinner feedback; still pending
            return;
        }
        resolve(key, update); // "done" | "error"
    };

    // At once for a client that has already left: it is then neither
    // subscribed for nor polled for.
    onResponseClosed(res, abandon);

    // Nothing to do — every targeted cell is already done.
    if (pending.size === 0) return void finish();

    // Subscribe BEFORE enqueuing so a fast worker can't publish into the void.
    // Only when the async flag is on: the GET view is also reachable in
    // synchronous (no-Redis) deployments, where dialing Redis would hang the
    // stream — there the DB-poll backstop below does all the resolving.
    if (!finished && process.env.ASYNC_TABULAR_EXTRACTION === "true" && redisEnabled()) {
        try {
            const opened = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
            sub = opened;
            await withRedisTimeout("progress subscribe", () => opened.subscribe(runProgressChannel(reviewId)));
            // The client left while this was being made: the subscription is
            // already being closed, and that is not a failed subscribe.
            if (!finished) {
                opened.on("message", (_channel, message) => {
                    try {
                        onUpdate(JSON.parse(message) as RunProgressUpdate);
                    } catch {
                        /* ignore malformed frame */
                    }
                });
            }
        } catch (err) {
            sub?.disconnect();
            sub = null;
            // The stream degrades to the DB-poll backstop; worth an issue
            // (the Redis error is the cause), not a failed response.
            log.error("[tabular/generate-async] subscribe failed", {
                err: reportStreamFailure(err),
                reviewId,
            });
        }
    }

    if (afterSubscribe) await afterSubscribe();
    // The client left meanwhile: the enqueued work goes on without a view.
    if (finished) return;

    // Backstop: reconcile against the DB in case a pub/sub frame was missed (or,
    // for a reconnecting view, to replay progress that happened while away).
    // One reconcile at a time: a tick is now ceil(pending rows / 50) reads,
    // and on a slow database overlapping ticks would pile up behind each
    // other. A tick that finds the previous one still running is skipped.
    let reconciling = false;
    poll = setInterval(() => {
        if (finished || reconciling) return;
        reconciling = true;
        void (async () => {
            // Only the rows still waiting, and only cells that reached a
            // terminal state: re-reading every cell's content of the whole
            // review every 3 s per viewer was both wasteful and, past
            // max_rows, blind to pending cells beyond the first page.
            type PolledCell = {
                id: string;
                row_id: string;
                column_index: number;
                status: string;
                content: unknown;
            };
            // Narrowed to the pending columns too, so the content of a
            // pending row's already-resolved columns is not re-sent each tick
            // (a row's cells still pending are a subset of these columns).
            const pendingColumns = [
                ...new Set([...pending].map((key) => Number(key.slice(key.lastIndexOf(":") + 1)))),
            ];
            const cells = await selectInBatches<PolledCell>(
                "reconcile poll",
                [...pending].map((key) => key.slice(0, key.lastIndexOf(":"))),
                (batch) =>
                    selectAllByKey<PolledCell>("reconcile poll", () =>
                          db
                            .from("tabular_cells")
                            .select("id, row_id, column_index, status, content")
                            .eq("review_id", reviewId)
                            .in("row_id", batch)
                            .in("column_index", pendingColumns)
                            .in("status", ["done", "error"])),
            );
            for (const c of cells) {
                const key = cellKey(c.row_id, c.column_index);
                if (!pending.has(key)) continue;
                if (c.status === "done" && c.content) {
                    resolve(key, {
                        type: "cell_update",
                        row_id: c.row_id,
                        column_index: c.column_index,
                        content: parseCellContent(c.content),
                        status: "done",
                    });
                } else if (c.status === "error") {
                    resolve(key, {
                        type: "cell_update",
                        row_id: c.row_id,
                        column_index: c.column_index,
                        content: null,
                        status: "error",
                    });
                }
            }
        })()
            .catch((err) =>
                log.error("[tabular/generate-async] reconcile poll failed", {
                    err,
                    reviewId,
                }),
            )
            .finally(() => {
                reconciling = false;
            });
    }, RECONCILE_INTERVAL_MS);
    if (typeof poll.unref === "function") poll.unref();

    cap = setTimeout(finish, STREAM_MAX_MS);
    if (typeof cap.unref === "function") cap.unref();
}

/**
 * Wait for one cell to reach a terminal state — the "view" half of an
 * async regenerate-cell. The job is already enqueued; this subscribes to the
 * review's progress channel (flag on) and polls the DB as a backstop, then
 * returns the cell's terminal content, or null if `timeoutMs` elapses first
 * (the job keeps running — the caller reports "still generating").
 *
 * Read-only with respect to the generation lease: the worker owns it, renews it
 * while it extracts, and releases it via `finishGenerationIfIdle` once the cell
 * goes terminal. This function must never write cell state or finish the lease
 * — a timeout here says nothing about the job, which is still running.
 */
export async function awaitCellTerminal(args: {
    db: Db;
    reviewId: string;
    rowId: string;
    columnIndex: number;
    log: Log;
    timeoutMs?: number;
    pollMs?: number;
}): Promise<
    | { status: "done"; content: ReturnType<typeof parseCellContent> }
    | { status: "error" }
    | null
> {
    const { db, reviewId, rowId, columnIndex, log } = args;
    const timeoutMs = args.timeoutMs ?? 120_000;
    const pollMs = args.pollMs ?? 1_000;

    let sub: IORedis | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
        return await new Promise((resolve) => {
            let settled = false;
            const settle = (
                value:
                    | {
                          status: "done";
                          content: ReturnType<typeof parseCellContent>;
                      }
                    | { status: "error" }
                    | null,
            ) => {
                if (settled) return;
                settled = true;
                resolve(value);
            };

            const checkDb = async () => {
                const { data: cell } = await db
                    .from("tabular_cells")
                    .select("status, content")
                    .eq("review_id", reviewId)
                    .eq("row_id", rowId)
                    .eq("column_index", columnIndex)
                    .maybeSingle();
                if (!cell) return;
                if (cell.status === "done" && cell.content)
                    settle({
                        status: "done",
                        content: parseCellContent(cell.content),
                    });
                else if (cell.status === "error") settle({ status: "error" });
            };

            if (process.env.ASYNC_TABULAR_EXTRACTION === "true" && redisEnabled()) {
                try {
                    sub = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
                    void sub
                        .subscribe(runProgressChannel(reviewId))
                        .catch(() => {});
                    sub.on("message", (_channel, message) => {
                        try {
                            const update = JSON.parse(message) as CellUpdate;
                            if (
                                update.row_id !== rowId ||
                                update.column_index !== columnIndex
                            )
                                return;
                            if (update.status === "done")
                                settle({
                                    status: "done",
                                    content: update.content as ReturnType<
                                        typeof parseCellContent
                                    >,
                                });
                            else if (update.status === "error")
                                settle({ status: "error" });
                        } catch {
                            /* ignore malformed frame */
                        }
                    });
                } catch (err) {
                    log.error("[tabular/regenerate-async] subscribe failed", {
                        err: reportStreamFailure(err),
                        reviewId,
                    });
                }
            }

            poll = setInterval(() => {
                void checkDb().catch((err) =>
                    log.error("[tabular/regenerate-async] poll failed", {
                        err,
                        reviewId,
                    }),
                );
            }, pollMs);
            if (typeof poll.unref === "function") poll.unref();
            timer = setTimeout(() => settle(null), timeoutMs);
            if (typeof timer.unref === "function") timer.unref();
        });
    } finally {
        if (poll) clearInterval(poll);
        if (timer) clearTimeout(timer);
        if (sub) void (sub as IORedis).quit().catch(() => {});
    }
}

/**
 * POST /:reviewId/generate — enqueue the outstanding work, then tail it.
 *
 * The caller has already claimed the generation lease. Resolves to `true` once
 * responsibility for that lease has moved off the request (either to the
 * workers, or because this function released it itself), which tells the route
 * not to release it in its own `finally`. A throw leaves the lease with the
 * route, which then releases it.
 */
export async function streamTabularGenerateAsync(args: {
    res: Response;
    db: Db;
    reviewId: string;
    userId: string;
    userEmail: string | undefined;
    generationId: string;
    columns: Column[];
    rows: ReviewRow[];
    cellMap: Map<string, Record<string, unknown>>;
    log: Log;
}): Promise<boolean> {
    const { res, db, reviewId, userId, generationId, columns, rows, cellMap, log } =
        args;
    const watcher = watcherOf(rows, { userId, userEmail: args.userEmail });
    const { rowIds, pending } = targetPendingCells(columns, rows, cellMap);

    // Nothing outstanding: no worker will ever run, so release the lease here
    // rather than leaving the review "running" until the lease expires.
    if (pending.size === 0) {
        await finishGeneration(
            db,
            reviewId,
            generationId,
            log,
            "[tabular/generate-async]",
        );
        await tailTabularRun({ res, db, reviewId, log, pending, watcher });
        return true;
    }

    // While no row has been accepted by the queue the run has not started: one
    // that ends here gives its place in the member's month back.
    let accepted = false;
    const giveBackPlace = () => releaseFirmKeyJob(db, { userId, jobRef: generationId });
    try {
    // LiTT C4: one stamp for the whole run, read before any cell is claimed.
    const { data: reviewOrg, error: reviewOrgError } = await db
        .from("tabular_reviews")
        .select("org_id")
        .eq("id", reviewId)
        .single();
    if (reviewOrgError) throw reviewOrgError;
    const authorization = await readAuthorizationStamp(
        db,
        (reviewOrg as { org_id?: string | null } | null)?.org_id ?? null,
    );

    await claimCellsForGeneration({
        db,
        reviewId,
        generationId,
        columns,
        rows,
        cellMap,
    });

    await tailTabularRun({
        res,
        db,
        reviewId,
        log,
        pending,
        watcher,
        afterSubscribe: async () => {
            // The first rejection ends submission. An unreachable queue costs
            // a full timeout per row, so the rows behind it are settled too.
            let rejectedRows: string[] = [];
            for (const [index, rowId] of rowIds.entries()) {
                try {
                    await enqueueExtraction({
                        reviewId,
                        userId,
                        rowId,
                        generationId,
                        authorization,
                    });
                    accepted = true;
                } catch (err) {
                    rejectedRows = rowIds.slice(index);
                    log.error("[tabular/generate-async] enqueue failed", {
                        err,
                        reviewId,
                        rowId,
                    });
                    break;
                }
            }
            if (!accepted) await giveBackPlace();
            if (!rejectedRows.length) return;

            // Revoke only this run's claims. A row may have completed even
            // though its enqueue acknowledgement was lost.
            try {
                await mutateInBatches("failed extraction submission", rejectedRows, (batch) =>
                    db.from("tabular_cells")
                        .update({ status: "error", content: null, generation_id: null })
                        .eq("review_id", reviewId)
                        .eq("generation_id", generationId)
                        .in("row_id", batch),
                );
                await finishGenerationIfIdle(db, reviewId, generationId, log, "[tabular/generate-async]");
            } catch (err) {
                // Keep the accepted jobs' lease if the database also fails.
                // The normal lease expiry still permits a subsequent retry.
                log.error("[tabular/generate-async] failed to settle rejected rows", err);
            }
        },
    });
    } catch (error) {
        if (!accepted) await giveBackPlace();
        throw error;
    }
    return true;
}

/**
 * GET /:reviewId/generate/stream — reconnect to an in-flight (or finished) run
 * without re-triggering work. Pure observer: it tails progress and catches up
 * from the DB, so a client that dropped mid-run can resume. It takes NO lease —
 * watching a run must never be able to block the run itself.
 */
export async function streamTabularRunView(args: {
    res: Response;
    db: Db;
    reviewId: string;
    columns: Column[];
    rows: ReviewRow[];
    cellMap: Map<string, Record<string, unknown>>;
    log: Log;
    /** The person watching: asked again, now and then, whether they can still open the rows' documents. */
    userId: string;
    userEmail: string | undefined;
}): Promise<void> {
    const { res, db, reviewId, columns, rows, cellMap, log } = args;
    const { pending } = targetPendingCells(columns, rows, cellMap);
    await tailTabularRun({
        res,
        db,
        reviewId,
        log,
        pending,
        watcher: watcherOf(rows, { userId: args.userId, userEmail: args.userEmail }),
    });
}

// ---------------------------------------------------------------------------
// The synchronous stream
// ---------------------------------------------------------------------------

/** Rows extracted in parallel by the synchronous path. */
const TABULAR_GENERATION_CONCURRENCY = 3;

/**
 * Run extraction inline and stream each cell as it lands — the historical path,
 * taken when ASYNC_TABULAR_EXTRACTION is off (no Redis required).
 *
 * Unlike its async sibling this takes no `res`: the generation is a
 * server-owned run (lib/streamRuns.ts), so the frames go to `write`, which
 * buffers them and fans them out to every attached response — the original
 * request, a reload, a second tab. The route keeps the lease, the run and the
 * terminal `[DONE]` frame; this owns only the extraction fan-out and the
 * `cell_update` frames, which the async path emits in exactly the same shape.
 *
 * Returns true when the run finished on its own, false when it was aborted —
 * the caller uses that to decide whether to record the audit event and close
 * the stream cleanly.
 */
export async function streamTabularGenerateSync(args: {
    /** The run's frame sink; never the raw response. */
    write: (line: string) => boolean;
    db: Db;
    reviewId: string;
    columns: Column[];
    rows: ReviewRow[];
    cellMap: Map<string, Record<string, unknown>>;
    model: string;
    apiKeys: UserApiKeys;
    generationId: string;
    abortSignal: AbortSignal;
    onError?: (error: unknown) => void;
    onActivity?: () => void;
    /**
     * The person who started the run: whose opt-out and acceptance the citation
     * check reads, and whose access to each row's documents is asked afresh as
     * the run reaches the row. Their address matches the grants made to it.
     */
    userId: string;
    userEmail?: string | null;
    /**
     * The review's organization (null: personal) and the epoch the run was
     * authorized under, read before its rows were filtered. Required, so a
     * caller cannot leave the run without the check.
     */
    orgId: string | null;
    authorization: AuthorizationStamp | null;
    /** Stops the whole run; rows in flight hand their cells back to pending. */
    stop: () => void;
}): Promise<boolean> {
    const {
        write,
        db,
        reviewId,
        columns,
        rows,
        cellMap,
        model,
        apiKeys,
        generationId,
        abortSignal,
        onError,
    } = args;

    const textCache = createTextExtractionCache();
    const mayReadRow = createRowReadCheck({
        db,
        userId: args.userId,
        userEmail: args.userEmail,
    });
    const citationCheck = createTabularCellCheck({
        db,
        userId: args.userId,
        reviewId,
    });
    // Every row calls the same model with the same keys, so a refused key or
    // an outage fails each row alike: report each kind of failure once per run.
    // A user's own rejected key is not reported at all: the run sends the
    // grid its frame below (the extract-row warning is its log line).
    const reportedFailures = new Set<string>();
    const reportFailure = (error: unknown): boolean => {
        if (isRefusalShownToUser(error)) return false;
        const kind = providerFailureKind(error);
        // Unknown failures can be distinct adapter/application bugs with
        // different stacks. Only identified provider conditions repeat here;
        // the final transport owns sampling for everything else.
        if (kind === "chat.stream_failed") return true;
        const failure = `${kind}:${providerFailureStatus(error) ?? ""}`;
        if (reportedFailures.has(failure)) return false;
        reportedFailures.add(failure);
        return true;
    };
    // The run acts on the starter's authority for as long as it lasts, like a
    // queued row job (tabular.extraction.ts): once the organization's epoch
    // has moved, no further source text is loaded and no cell is written or
    // streamed. Failing to read the epoch is treated the same way.
    const stillAuthorized = async (): Promise<boolean> => {
        if (abortSignal.aborted) return false;
        try {
            await assertAuthorizationStamp(db, args.orgId, args.authorization);
            return true;
        } catch (error) {
            if (!(error instanceof StaleAuthorizationError)) onError?.(error);
            args.stop();
            return false;
        }
    };
    let sentErrorFrame = false;
    let nextRowIndex = 0;
    const cellFrame = (
        rowId: string,
        columnIndex: number,
        content: unknown,
        status: "generating" | "done" | "error" | "pending",
    ): void => {
        write(
            `data: ${JSON.stringify({ type: "cell_update", row_id: rowId, column_index: columnIndex, content, status })}\n\n`,
        );
    };

    const processRow = async (row: ReviewRow) => {
        const existingByColumn = new Map<number, Record<string, unknown>>();
        for (const col of columns) {
            const cell = cellMap.get(cellKey(row.id, col.index));
            if (cell) existingByColumn.set(col.index, cell);
        }

        // Shared extraction core — the async worker runs this same function.
        // It owns the generating/done DB writes (stamped with and guarded by
        // this run's generation id) and announces each transition through the
        // sink, which here writes SSE frames. It never decides the terminal
        // state of a column the model skipped; it reports those in `missing`.
        const { missing, error, unreadable } = await extractRowColumns({
            textCache,
            db,
            reviewId,
            row,
            columns,
            existingByColumn,
            model,
            apiKeys,
            usage: { userId: args.userId, orgId: args.orgId, surface: "tabular_extract" },
            generationId,
            abortSignal,
            citationCheck,
            reportFailure,
            stillAuthorized,
            mayReadRow,
            sink: {
                activity: args.onActivity,
                generating: (rowId, columnIndex) =>
                    cellFrame(rowId, columnIndex, null, "generating"),
                done: (rowId, columnIndex, result) =>
                    cellFrame(rowId, columnIndex, result, "done"),
            },
        });

        if (error) onError?.(error);
        const frame = error && !sentErrorFrame ? gridErrorFrame(error) : null;
        if (frame) {
            sentErrorFrame = true;
            write(`data: ${JSON.stringify({ type: "error", ...frame })}\n\n`);
        }

        // Stopped cells return to pending, and so do those of a row the person
        // can no longer open (left out, as at the start of the run); genuine
        // missing model output is still an error. Completed cells remain untouched.
        const incompleteStatus = abortSignal.aborted || unreadable ? "pending" : "error";
        for (const columnIndex of missing) {
            await finalizeCell(db, {
                reviewId,
                rowId: row.id,
                columnIndex,
                status: incompleteStatus,
                generationId,
            });
            cellFrame(row.id, columnIndex, null, incompleteStatus);
        }
    };

    const runWorker = async () => {
        while (!abortSignal.aborted) {
            const rowIndex = nextRowIndex++;
            if (rowIndex >= rows.length) return;
            if (!(await stillAuthorized())) return;
            await processRow(rows[rowIndex]);
        }
    };
    await Promise.all(
        Array.from(
            { length: Math.min(TABULAR_GENERATION_CONCURRENCY, rows.length) },
            () => runWorker(),
        ),
    );

    return !abortSignal.aborted;
}
