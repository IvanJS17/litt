import type { Response } from "express";
import { streamRunDeadlines } from "./runtimeConfig";

/**
 * Server-owned streaming runs.
 *
 * A *run* is a unit of generation the server owns rather than the HTTP
 * response that asked for it. Before this module existed, generation lived
 * inside its request: the SSE socket closing (a refresh, a closed tab, a
 * dropped connection) aborted the work. Now the route registers a run, writes
 * frames into the run's buffer instead of the socket, and any number of
 * responses attach to it: the original request, a reload, a second tab. A
 * response attaching late gets the buffered frames replayed from the sequence
 * number it last saw, then tails the live ones. Closing a response detaches it
 * and nothing else; only `stop()` (an explicit Stop endpoint) aborts the work.
 *
 * Frames keep their wire form (`data: <json>\n\n`) and gain an SSE `id:` line
 * carrying the sequence number, which is what a client sends back as `from`
 * when it reconnects.
 *
 * A run is identified two ways: by `id` (what a client resumes) and by `key`
 * (what may only have one run at a time — `chat:<chatId>` for an assistant
 * turn, `review:<reviewId>` for a tabular generation). The surface that owns
 * the run keeps its own state in the opaque `meta` object.
 *
 * Scope: one process. A run lives in this process's memory, so a resume has to
 * reach the replica that is generating (single replica, or sticky routing). A
 * finished run is kept for a short grace period so a client that reconnects
 * just after the end still receives the terminal frames.
 */

export const FINISHED_RUN_RETENTION_MS = 60_000;
/**
 * Defaults for the two run deadlines (see `streamRunDeadlines` in
 * runtimeConfig.ts for the env overrides). The idle deadline catches a hung
 * provider or tool: useful model progress and data frames re-arm it, while
 * transport keep-alives do not. The lifetime is a backstop for a
 * run that emits forever.
 *
 * Ceiling: with keep-alives (SSE comments, `event: ping`) a provider step is
 * governed by STREAM_CHUNK_TIMEOUT_MS (compose: 180000), but those frames do
 * not re-arm this idle deadline. A run that shows no useful progress for
 * IDLE_RUN_TIMEOUT_MS (5 min; STREAM_IDLE_TIMEOUT_MS, 30 s-1 h) is aborted
 * without a retry, so a reasoning model that thinks silently longer than that
 * needs STREAM_IDLE_TIMEOUT_MS raised, not only the chunk timeout.
 */
export const MAX_RUN_LIFETIME_MS = 4 * 60 * 60_000;
export const IDLE_RUN_TIMEOUT_MS = 5 * 60_000;
/**
 * Most bytes one run may hold for replay, and the most one model call may
 * produce (see `streamAiSdk`). A run is held in the memory of the process
 * every user shares; past this it is stopped with an error.
 *
 * Sized against the largest legitimate shapes: an answer streamed as many
 * one-token frames counts `FRAME_OVERHEAD_BYTES` for each of them, and an
 * answer with many citations holds one snapshot, because each snapshot
 * replaces the one before it. 32 MiB leaves a margin over both.
 */
export const MAX_RUN_BUFFERED_BYTES = 32 * 1024 * 1024;
/**
 * What one buffered frame costs beyond its text: the frame object, the string
 * header and the array slot, rounded up so that the byte count follows the
 * memory held and not only the text.
 */
export const FRAME_OVERHEAD_BYTES = 128;
/**
 * Unfinished runs one person may hold at once, across every surface. A run
 * that is only HELD (its answer is made and waits for the pupil's stance, see
 * `run.hold`) is not generating anything and does not count here.
 */
export const MAX_LIVE_RUNS_PER_USER = 8;
/**
 * Held runs one person may keep. What a held run keeps is the answer in this
 * process's memory (bounded by the run's own byte ceiling) and nothing else:
 * no stream is open for it and nothing is stored with the answer. Past this
 * the oldest is released: its answer is dropped, and the pupil's question and
 * stance stay (docs/training.md, «If the stance never comes»).
 */
export const MAX_HELD_RUNS_PER_USER = 8;
/**
 * How long a held run nobody is connected to waits for the stance, counted from
 * the last reader leaving (a reader coming back restarts it). While a reader is
 * connected (the card is open) only the run's lifetime ends it. Keep-alives,
 * polling and title frames do not extend it.
 */
export const HELD_RUN_IDLE_MS = 30 * 60_000;
let heldIdleMsForTests: number | null = null;
/** Test hook: a shorter held limit (null restores the real one). */
export function setHeldRunIdleMsForTests(ms: number | null) {
    heldIdleMsForTests = ms;
}

/**
 * Refusal to start a run: the person already has the most unfinished ones.
 * The code is the throttling code the clients already turn into a "try again
 * shortly" notice.
 */
export class StreamRunLimitError extends Error {
    readonly status = 429;
    readonly code = "rate_limited";
    constructor() {
        super("Too many responses are being generated for your account at once. Wait for one to finish and try again.");
        this.name = "StreamRunLimitError";
    }
}
const liveRunsByUser = new Map<string, number>();
/** Held runs by person, oldest first (a Set keeps insertion order). */
const heldRunsByUser = new Map<string, Set<StoredRun>>();
let runByteLimitForTests: number | null = null;
/** The ceiling in force: the constant, or the small one a test injected. */
export function runByteLimit(): number {
    return runByteLimitForTests ?? MAX_RUN_BUFFERED_BYTES;
}
/** Test hook: use a small ceiling (null restores the real one). */
export function setRunByteLimitForTests(limit: number | null) {
    runByteLimitForTests = limit;
}

/** Why a run was stopped. Only "user" is an explicit cancel. */
export type StreamStopReason = "user" | "idle" | "max_lifetime" | "output_limit" | "held_released";

/** The terminal SSE records for a run that hit one of its deadlines. */
export function deadlineMessage(reason: Exclude<StreamStopReason, "user">): string {
    if (reason === "output_limit") {
        return "The response grew larger than the maximum allowed size and was stopped.";
    }
    if (reason === "held_released") {
        return "The answer was no longer kept because the stance was not given in time. Ask again.";
    }
    return reason === "idle"
        ? "The request timed out because it stopped responding. Please try again."
        : "The request ran longer than the maximum allowed time and was stopped.";
}

/**
 * The frame a reader still attached to a released held run gets instead of an
 * error: the card is gone, nothing failed. (`state: "lost"` is no «preparing»
 * nor «ready», so the client drops the card; the question and what the pupil
 * wrote stay, and a reload says the answer was lost.)
 */
const HELD_LOST_FRAME = `data: ${JSON.stringify({ type: "training_hold", state: "lost" })}\n\n`;

export function deadlineFrames(reason: Exclude<StreamStopReason, "user">): string[] {
    if (reason === "held_released") return [HELD_LOST_FRAME, "data: [DONE]\n\n"];
    return [
        `data: ${JSON.stringify({
            type: "error",
            message: deadlineMessage(reason),
            safe_to_display: true,
        })}\n\n`,
        "data: [DONE]\n\n",
    ];
}

/**
 * The outcome record a route writes after it unwinds from an abort: `cancelled`
 * for an explicit Stop, an error for a deadline. (A route writes `[DONE]`
 * itself.)
 */
export function stopOutcomeFrame(
    run: { readonly stopReason: StreamStopReason | null } | null | undefined,
): string {
    return !run || run.stopReason === null || run.stopReason === "user"
        ? `data: ${JSON.stringify({ type: "cancelled" })}\n\n`
        : deadlineFrames(run.stopReason)[0];
}
/**
 * How long a STOPPED run may take to finish on its own before the registry
 * finishes it. `stop()` only aborts the signal; the route is expected to unwind,
 * persist its partial and call `finish()`. A route that never does (a provider
 * or tool call that ignores the abort, a throw before the route's try/finally)
 * would otherwise hold the key forever, and every later send into that chat or
 * review would answer 409 until the process restarted.
 */
export const STOPPED_RUN_GRACE_MS = 30_000;

/**
 * Whether a buffered frame is still worth replaying to a client that attaches
 * later. Always true unless the writer said otherwise.
 */
type ReplayPredicate = () => boolean;

type Frame = { seq: number; line: string; replay: ReplayPredicate };

export type StreamRunSubscriber = {
    write: (chunk: string) => void;
    end: () => void;
};

export type StreamRunWriteOptions = {
    /**
     * Replay this frame to a late subscriber only while the predicate holds.
     * The frame still fans out LIVE to everyone attached when it is written —
     * this only governs the replay a later `subscribe` performs. Transient
     * state (a spinner, a "generating" cell that has since gone terminal) is
     * worth announcing as it happens and misleading to replay afterwards.
     */
    replay?: ReplayPredicate;
    /**
     * Frames written under one slot supersede each other: the new frame
     * replaces the previous one in the buffer (and its bytes are released), so
     * a reader that attaches late gets only the latest. Live readers still
     * receive every one as it is written.
     */
    slot?: string;
};

export type StreamRun<Meta = Record<string, unknown>> = {
    readonly id: string;
    /** What may only have one run at a time, e.g. `chat:<id>`, `review:<id>`. */
    readonly key: string;
    readonly userId: string;
    /** Surface-owned state. Opaque here. */
    readonly meta: Meta;
    readonly startedAt: number;
    /** Aborted by `stop()` only. Hand this to the model call. */
    readonly signal: AbortSignal;
    readonly seq: number;
    readonly finished: boolean;
    readonly stopped: boolean;
    /** Why `stop()` was called; null while the run has not been stopped. */
    readonly stopReason: StreamStopReason | null;
    /**
     * Every document a buffered or live frame has named (`document_id`,
     * `document_ids`), kept for the life of the run even when a later frame
     * supersedes the one that named it. What a run streams is derived from
     * these as well as from the documents it was started on.
     */
    readonly documentIds: ReadonlySet<string>;
    /**
     * Append one SSE record (`data: ...\n\n`) and fan it out. A COMMENT line
     * (one starting with `:`) is fanned out live but neither buffered nor
     * numbered — it is a keep-alive, not content.
     */
    write: (line: string, opts?: StreamRunWriteOptions) => boolean;
    /** Mark useful progress which does not need a client-facing frame. Does nothing while the run is held. */
    touch: () => void;
    /**
     * The answer is made and waits for the pupil's stance (`true`), or the
     * stance came and the run finishes the turn (`false`). A held run is not
     * generating: it leaves the live count; with no reader connected it is bounded by HELD_RUN_IDLE_MS (counted from the last reader leaving)
     * (nothing but the stance extends it) and by the person's held cap, past
     * which the oldest one is released (`stop("held_released")`).
     */
    hold: (held: boolean) => void;
    /** The work is over: end every attached response and start the retention clock. */
    finish: () => void;
    /**
     * Abort the work. The route decides what to persist. `reason` defaults to
     * an explicit user cancel; the registry's own deadlines pass theirs.
     */
    stop: (reason?: StreamStopReason) => void;
    /**
     * Replay frames with `seq >= from` (skipping any whose replay predicate no
     * longer holds), then tail. The subscriber is ended when the run finishes.
     * Returns the detach function.
     */
    subscribe: (from: number, subscriber: StreamRunSubscriber) => () => void;
};

type RunRecord<Meta> = StreamRun<Meta> & {
    frames: Frame[];
    subscribers: Set<StreamRunSubscriber>;
    controller: AbortController;
    retention: ReturnType<typeof setTimeout> | null;
    lifetime: ReturnType<typeof setTimeout> | null;
    idle: ReturnType<typeof setTimeout> | null;
    grace: ReturnType<typeof setTimeout> | null;
};

/** The registry is meta-agnostic; each caller casts back to its own shape. */
type StoredRun = RunRecord<unknown>;

const runs = new Map<string, StoredRun>();
const runsByKey = new Map<string, StoredRun>();

const alwaysReplay: ReplayPredicate = () => true;

const DOCUMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The documents one SSE record names, wherever in its payload it names them. */
function noteDocumentIds(line: string, into: Set<string>) {
    if (!line.includes('"document_id')) return;
    const start = line.indexOf("{");
    if (start < 0) return;
    let payload: unknown;
    try {
        payload = JSON.parse(line.slice(start).trim());
    } catch {
        return;
    }
    const visit = (value: unknown, depth: number) => {
        if (depth > 12 || !value || typeof value !== "object") return;
        for (const [key, item] of Object.entries(value)) {
            if (key === "document_id" && typeof item === "string" && DOCUMENT_ID.test(item)) into.add(item);
            else if (key === "document_ids" && Array.isArray(item)) {
                for (const entry of item) if (typeof entry === "string" && DOCUMENT_ID.test(entry)) into.add(entry);
            } else visit(item, depth + 1);
        }
    };
    visit(payload, 0);
}

function frameChunk(frame: Frame): string {
    return `id: ${frame.seq}\n${frame.line}`;
}

function remove(run: StoredRun) {
    if (run.retention) clearTimeout(run.retention);
    if (run.lifetime) clearTimeout(run.lifetime);
    if (run.grace) clearTimeout(run.grace);
    if (run.idle) clearTimeout(run.idle);
    runs.delete(run.id);
    if (runsByKey.get(run.key) === run) runsByKey.delete(run.key);
}

/**
 * Register a run under `key`. Returns null when a run is still generating
 * under that key: two concurrent writers on one chat thread interleave their
 * rows, and two concurrent generations on one review fight over its cells, so
 * the server refuses the one that did not know.
 *
 * A FINISHED run keeps its key entry until the retention window closes (that
 * is how a client reconnecting just after the end still finds the terminal
 * frames), but it never blocks a successor.
 */
export function startStreamRun<Meta = Record<string, unknown>>(args: {
    id: string;
    key: string;
    userId: string;
    meta?: Meta;
    /**
     * Terminal SSE records to emit when a stopped route does not unwind during
     * the grace period. The owning surface supplies its own wire contract; the
     * registry only guarantees that readers see those records before EOF.
     */
    forcedStopFrames: readonly string[];
}): StreamRun<Meta> | null {
    const current = runsByKey.get(args.key);
    if (current && !current.finished) return null;
    if ((liveRunsByUser.get(args.userId) ?? 0) >= MAX_LIVE_RUNS_PER_USER) {
        throw new StreamRunLimitError();
    }
    liveRunsByUser.set(args.userId, (liveRunsByUser.get(args.userId) ?? 0) + 1);
    const controller = new AbortController();
    let seq = 0;
    let finished = false;
    let stopped = false;
    let stopReason: StreamStopReason | null = null;
    let bufferedBytes = 0;
    let capped = false;
    let terminating = false;
    let held = false;
    // Whether this run is counted in `liveRunsByUser` right now.
    let counted = true;
    const slotFrames = new Map<string, Frame>();
    const documentIds = new Set<string>();
    const deadlines = streamRunDeadlines();
    const armIdle = () => {
        if (run.idle) clearTimeout(run.idle);
        run.idle = setTimeout(() => run.stop("idle"), deadlines.idleMs);
        run.idle.unref?.();
    };
    // A held run waits for a person. While a reader is connected (the card is
    // open) nothing expires it but the run's lifetime; the held clock runs only
    // while nobody is connected, from the moment the last reader left.
    const settleHeld = () => {
        if (!held || finished || stopped) return;
        if (run.idle) clearTimeout(run.idle);
        run.idle = null;
        if (run.subscribers.size > 0) return;
        run.idle = setTimeout(() => run.stop("held_released"), heldIdleMsForTests ?? HELD_RUN_IDLE_MS);
        run.idle.unref?.();
    };
    const uncount = () => {
        if (!counted) return;
        counted = false;
        const live = (liveRunsByUser.get(args.userId) ?? 1) - 1;
        if (live > 0) liveRunsByUser.set(args.userId, live);
        else liveRunsByUser.delete(args.userId);
    };
    const unhold = () => {
        const set = heldRunsByUser.get(args.userId);
        set?.delete(run as StoredRun);
        if (set && set.size === 0) heldRunsByUser.delete(args.userId);
    };
    const run: RunRecord<Meta> = {
        id: args.id,
        key: args.key,
        userId: args.userId,
        meta: (args.meta ?? ({} as Meta)) as Meta,
        startedAt: Date.now(),
        signal: controller.signal,
        get seq() {
            return seq;
        },
        get finished() {
            return finished;
        },
        get stopped() {
            return stopped;
        },
        get stopReason() {
            return stopReason;
        },
        documentIds,
        frames: [],
        subscribers: new Set(),
        controller,
        retention: null,
        lifetime: null,
        idle: null,
        grace: null,
        touch() {
            // A held run waits for a person, not for progress: only the stance ends the wait.
            if (!finished && !stopped && !held) armIdle();
        },
        hold(next: boolean) {
            if (finished || stopped || held === next) return;
            held = next;
            if (next) {
                uncount();
                const set = heldRunsByUser.get(args.userId) ?? new Set<StoredRun>();
                set.add(run as StoredRun);
                heldRunsByUser.set(args.userId, set);
                settleHeld();
                // Past the cap the oldest card nobody is connected to is released
                // (an open card is in use); only if all are open, the oldest. This one stays.
                while (set.size > MAX_HELD_RUNS_PER_USER) {
                    const others = [...set].filter((other) => other !== (run as StoredRun));
                    const old = others.find((other) => other.subscribers.size === 0) ?? others[0];
                    if (!old) break;
                    old.stop("held_released");
                }
            } else {
                unhold();
                if (!counted) {
                    counted = true;
                    liveRunsByUser.set(args.userId, (liveRunsByUser.get(args.userId) ?? 0) + 1);
                }
                armIdle();
            }
        },
        write(line: string, opts?: StreamRunWriteOptions) {
            if (finished || capped) return false;
            // Transport keep-alives do not prove useful work is progressing.
            if (!line.startsWith(":")) run.touch();
            // SSE COMMENT lines (`: tool-wait`) are not records: they carry
            // no payload, exist only to stop an intermediary idling the
            // connection out, and mean nothing to a client that arrives
            // later. Fan them out live, but never buffer or number them —
            // otherwise a Word turn waiting on a client tool call would
            // replay hundreds of comments to a reattaching pane and push
            // every real frame's sequence number along with them.
            if (line.startsWith(":")) {
                for (const subscriber of [...run.subscribers]) {
                    try {
                        subscriber.write(line);
                    } catch {
                        run.subscribers.delete(subscriber);
                        settleHeld();
                    }
                }
                return true;
            }
            const size = Buffer.byteLength(line) + FRAME_OVERHEAD_BYTES;
            const superseded = opts?.slot ? slotFrames.get(opts.slot) : undefined;
            if (superseded) {
                run.frames.splice(run.frames.lastIndexOf(superseded), 1);
                bufferedBytes -= Buffer.byteLength(superseded.line) + FRAME_OVERHEAD_BYTES;
            }
            bufferedBytes += size;
            if (!terminating && bufferedBytes > runByteLimit()) {
                // Release what was buffered, tell readers why, and abort the
                // work; whatever the route still writes while it unwinds is dropped.
                run.frames.length = 0;
                slotFrames.clear();
                bufferedBytes = 0;
                terminating = true;
                for (const record of deadlineFrames("output_limit")) run.write(record);
                capped = true;
                run.stop("output_limit");
                return false;
            }
            noteDocumentIds(line, documentIds);
            seq += 1;
            const frame = { seq, line, replay: opts?.replay ?? alwaysReplay };
            run.frames.push(frame);
            if (opts?.slot) slotFrames.set(opts.slot, frame);
            const chunk = frameChunk(frame);
            for (const subscriber of [...run.subscribers]) {
                try {
                    subscriber.write(chunk);
                } catch {
                    run.subscribers.delete(subscriber);
                    settleHeld();
                }
            }
            return true;
        },
        finish() {
            if (finished) return;
            finished = true;
            uncount();
            unhold();
            for (const subscriber of [...run.subscribers]) {
                try {
                    subscriber.end();
                } catch {
                    /* the response is gone either way */
                }
            }
            run.subscribers.clear();
            if (run.lifetime) clearTimeout(run.lifetime);
            run.lifetime = null;
            if (run.idle) clearTimeout(run.idle);
            run.idle = null;
            if (run.grace) clearTimeout(run.grace);
            run.grace = null;
            run.retention = setTimeout(() => remove(run), FINISHED_RUN_RETENTION_MS);
            run.retention.unref?.();
        },
        stop(reason: StreamStopReason = "user") {
            if (finished || stopped) return;
            stopped = true;
            stopReason = reason;
            // A released run no longer holds a place of either kind.
            unhold();
            held = false;
            if (run.lifetime) clearTimeout(run.lifetime);
            run.lifetime = null;
            if (run.idle) clearTimeout(run.idle);
            run.idle = null;
            controller.abort();
            if (finished) return;
            // The route owns the orderly ending; this is the disorderly one.
            // Whatever it is still awaiting, the key is free again after the
            // grace period and attached readers get their terminal frame.
            run.grace = setTimeout(() => {
                const frames =
                    reason === "user"
                        ? args.forcedStopFrames
                        : deadlineFrames(reason);
                for (const frame of frames) run.write(frame);
                run.finish();
            }, STOPPED_RUN_GRACE_MS);
            run.grace.unref?.();
        },
        subscribe(from: number, subscriber: StreamRunSubscriber) {
            for (const frame of run.frames) {
                if (frame.seq >= from && frame.replay())
                    subscriber.write(frameChunk(frame));
            }
            if (finished) {
                subscriber.end();
                return () => {};
            }
            run.subscribers.add(subscriber);
            settleHeld();
            return () => {
                run.subscribers.delete(subscriber);
                settleHeld();
            };
        },
    };
    run.lifetime = setTimeout(() => run.stop("max_lifetime"), deadlines.maxMs);
    run.lifetime.unref?.();
    armIdle();
    runs.set(run.id, run as StoredRun);
    runsByKey.set(run.key, run as StoredRun);
    return run;
}

/** The run with this id, generating or retained. */
export function getStreamRun<Meta = Record<string, unknown>>(
    id: string,
): StreamRun<Meta> | undefined {
    return runs.get(id) as StreamRun<Meta> | undefined;
}

/**
 * The run registered under this key: the one generating, or — within the
 * retention window — the one that just ended. Callers that must distinguish
 * the two (a "is something running right now" report) check `finished`.
 */
export function getActiveStreamRun<Meta = Record<string, unknown>>(
    key: string,
): StreamRun<Meta> | null {
    return (runsByKey.get(key) as StreamRun<Meta> | undefined) ?? null;
}

/**
 * Stop every run of one person that is still generating (their account is
 * being erased). Returns how many were stopped.
 */
export function stopRunsOfUser(userId: string): number {
    let stopped = 0;
    for (const run of [...runs.values()]) {
        if (run.userId !== userId || run.finished || run.stopped) continue;
        run.stop();
        stopped += 1;
    }
    return stopped;
}

/**
 * How old the last answer to "may this reader still receive this?" may be
 * before it is asked again. Shared by every reader of a run's content
 * (a table's watchers, and the per-row question a running table asks).
 */
export const ACCESS_RECHECK_MS = 5_000;

/**
 * How long a question "may this reader still receive this?" may stay
 * unanswered. After it the question counts as "no", like one that fails.
 */
export const ACCESS_QUESTION_MAX_MS = 10_000;

/**
 * The answer to `question`, or a rejection when it is still unanswered after
 * ACCESS_QUESTION_MAX_MS. An answer that comes later is ignored. The timer
 * does not keep the process alive and is cleared as soon as the question
 * answers.
 */
export function answeredInTime<T>(question: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error("access question unanswered")),
            ACCESS_QUESTION_MAX_MS,
        );
        timer.unref?.();
        question.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (cause: unknown) => {
                clearTimeout(timer);
                reject(cause);
            },
        );
    });
}

/**
 * Order the deliveries to one watcher and ask `stillAllowed` before a delivery
 * when the last answer is older than ACCESS_RECHECK_MS. A delivery that needs
 * no question is made at once; once a question is pending, later deliveries
 * wait behind it so the frames keep their order. A "no", or a question that
 * fails or stays unanswered for ACCESS_QUESTION_MAX_MS, calls `onRefused` and
 * nothing more is delivered.
 */
export function createWatcherGate(
    stillAllowed: () => Promise<boolean>,
    onRefused: () => void,
    now: () => number = Date.now,
): (deliver: () => void) => void {
    let answeredAt = now();
    let refused = false;
    let waiting: Promise<void> | null = null;
    return (deliver) => {
        if (refused) return;
        if (!waiting && now() - answeredAt < ACCESS_RECHECK_MS) return deliver();
        const step: Promise<void> = (waiting ?? Promise.resolve()).then(async () => {
            if (refused) return;
            if (now() - answeredAt >= ACCESS_RECHECK_MS) {
                let allowed = false;
                try {
                    allowed = await answeredInTime(stillAllowed());
                } catch {
                    allowed = false;
                }
                if (!allowed) {
                    refused = true;
                    try {
                        onRefused();
                    } catch {
                        /* the gate stays refused whatever the callback does */
                    }
                    return;
                }
                answeredAt = now();
            }
            try {
                deliver();
            } catch {
                /* the response is gone; its close handler detaches it */
            }
        });
        waiting = step;
        void step.finally(() => {
            if (waiting === step) waiting = null;
        });
    };
}

/**
 * Stream a run into an Express response as SSE, from `from` onwards, and end
 * the response when the run finishes. Closing the response only detaches.
 *
 * Returns the same `{ signal, write, finish }` shape `openAssistantSse` gives
 * the streaming routes, so a route that starts a run drives the generation
 * through the run without changing anything else: `write` buffers and fans
 * out, `signal` is the run's (Stop, not socket close), `finish` ends the run.
 */
export function attachStreamRunSse(
    res: Response,
    run: StreamRun<unknown>,
    from = 1,
    /**
     * Asked again, when the last answer is older than ACCESS_RECHECK_MS, before
     * a frame is written to this response. False (or a failure) ends this
     * response; the run goes on for everyone else.
     */
    stillAllowed?: () => Promise<boolean>,
): {
    signal: AbortSignal;
    write: (line: string, opts?: StreamRunWriteOptions) => boolean;
    finish: () => void;
} {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    let ended = false;
    const refuse = () => {
        if (ended) return;
        ended = true;
        detach();
        if (!res.writableEnded) res.end();
    };
    const gate = stillAllowed ? createWatcherGate(stillAllowed, refuse) : null;
    const deliver = gate ?? ((send: () => void) => send());
    const detach: () => void = run.subscribe(from, {
        write: (chunk) =>
            deliver(() => {
                if (ended || res.writableEnded) return;
                res.write(chunk);
            }),
        end: () =>
            deliver(() => {
                if (ended) return;
                ended = true;
                res.end();
            }),
    });
    res.on("close", () => {
        ended = true;
        detach();
    });

    return {
        signal: run.signal,
        write: run.write,
        finish: run.finish,
    };
}

/** Test hook: forget every run. */
export function resetStreamRunsForTests() {
    runByteLimitForTests = null;
    heldIdleMsForTests = null;
    liveRunsByUser.clear();
    heldRunsByUser.clear();
    for (const run of [...runs.values()]) remove(run);
    runsByKey.clear();
}
