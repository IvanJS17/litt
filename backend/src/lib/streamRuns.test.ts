import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import {
    FINISHED_RUN_RETENTION_MS,
    HELD_RUN_IDLE_MS,
    IDLE_RUN_TIMEOUT_MS,
    MAX_HELD_RUNS_PER_USER,
    MAX_RUN_LIFETIME_MS,
    STOPPED_RUN_GRACE_MS,
    attachStreamRunSse,
    getActiveStreamRun,
    getStreamRun,
    resetStreamRunsForTests,
    setRunByteLimitForTests,
    startStreamRun,
    stopRunsOfUser,
    stopOutcomeFrame,
} from "./streamRuns";

/** An Express response reduced to what SSE streaming touches. */
function fakeResponse() {
    const emitter = new EventEmitter();
    const chunks: string[] = [];
    const res = {
        headers: {} as Record<string, string>,
        writableEnded: false,
        setHeader(name: string, value: string) {
            res.headers[name] = value;
        },
        flushHeaders: vi.fn(),
        write(chunk: string) {
            chunks.push(chunk);
            return true;
        },
        end() {
            res.writableEnded = true;
        },
        on: emitter.on.bind(emitter),
        close() {
            emitter.emit("close");
        },
        chunks,
    };
    return res;
}

const forcedStopFrames = [
    'data: {"type":"cancelled"}\n\n',
    "data: [DONE]\n\n",
];

const start = (id = "run-1", key = "review:r1") =>
    startStreamRun({
        id,
        key,
        userId: "u1",
        meta: { label: id },
        forcedStopFrames,
    })!;

afterEach(() => {
    resetStreamRunsForTests();
    vi.useRealTimers();
});

describe("stream runs", () => {
    it("survives the requesting response closing and only stops on stop()", () => {
        const run = start();
        const res = fakeResponse();
        const stream = attachStreamRunSse(res as unknown as Response, run);
        expect(res.headers["Content-Type"]).toBe("text/event-stream");
        expect(res.flushHeaders).toHaveBeenCalled();

        stream.write('data: {"type":"cell_update","status":"done"}\n\n');
        expect(res.chunks).toEqual([
            'id: 1\ndata: {"type":"cell_update","status":"done"}\n\n',
        ]);

        // The refresh: the socket goes away. The generation must not.
        res.close();
        expect(stream.signal.aborted).toBe(false);
        expect(stream.write("data: second\n\n")).toBe(true);
        expect(res.chunks).toHaveLength(1);
        expect(run.seq).toBe(2);
        expect(getActiveStreamRun("review:r1")).toBe(run);
        expect(getStreamRun("run-1")).toBe(run);
        expect(run.meta).toEqual({ label: "run-1" });

        run.stop();
        expect(stream.signal.aborted).toBe(true);
        expect(run.stopped).toBe(true);
        // Stopping twice is a no-op, and a finished run cannot be stopped.
        run.stop();
        run.finish();
        expect(run.finished).toBe(true);
    });

    it("replays buffered frames from a sequence number, then tails, then ends", () => {
        const run = start();
        run.write("data: 1\n\n");
        run.write("data: 2\n\n");
        run.write("data: 3\n\n");

        const late = fakeResponse();
        attachStreamRunSse(late as unknown as Response, run, 2);
        expect(late.chunks).toEqual(["id: 2\ndata: 2\n\n", "id: 3\ndata: 3\n\n"]);

        run.write("data: 4\n\n");
        expect(late.chunks).toHaveLength(3);
        expect(late.writableEnded).toBe(false);

        run.finish();
        expect(late.writableEnded).toBe(true);
        expect(run.write("data: late\n\n")).toBe(false);
        // Finishing twice is a no-op.
        run.finish();

        // Within the retention window a reconnect still gets the tail and an end.
        const after = fakeResponse();
        attachStreamRunSse(after as unknown as Response, run, 4);
        expect(after.chunks).toEqual(["id: 4\ndata: 4\n\n"]);
        expect(after.writableEnded).toBe(true);
    });

    it("replays a conditional frame only while its predicate holds", () => {
        const run = start();
        // A "generating" spinner is worth announcing live and misleading to
        // replay once the cell has gone terminal — which is exactly what a
        // client reconnecting mid-run would otherwise be told.
        let stillGenerating = true;
        run.write('data: {"status":"generating"}\n\n', {
            replay: () => stillGenerating,
        });
        run.write('data: {"status":"done"}\n\n');

        const early = fakeResponse();
        attachStreamRunSse(early as unknown as Response, run, 1);
        expect(early.chunks).toEqual([
            'id: 1\ndata: {"status":"generating"}\n\n',
            'id: 2\ndata: {"status":"done"}\n\n',
        ]);

        stillGenerating = false;
        const late = fakeResponse();
        attachStreamRunSse(late as unknown as Response, run, 1);
        expect(late.chunks).toEqual(['id: 2\ndata: {"status":"done"}\n\n']);

        // Live fan-out is unconditional: everyone attached sees the frame as
        // it is written, predicate or not.
        run.write('data: {"status":"generating"}\n\n', { replay: () => false });
        expect(late.chunks).toHaveLength(2);
    });

    it("fans out keep-alive comments live but never buffers or numbers them", () => {
        const run = start();
        const watching = fakeResponse();
        attachStreamRunSse(watching as unknown as Response, run, 1);

        run.write('data: {"type":"client_tool_call"}\n\n');
        // The adapter writes one of these every few seconds while a Word tool
        // call is outstanding. They keep an intermediary from idling the
        // connection out and mean nothing to anyone who was not there.
        run.write(": tool-wait\n\n");
        run.write(": tool-wait\n\n");
        run.write('data: {"type":"content_delta"}\n\n');

        expect(watching.chunks).toEqual([
            'id: 1\ndata: {"type":"client_tool_call"}\n\n',
            ": tool-wait\n\n",
            ": tool-wait\n\n",
            'id: 2\ndata: {"type":"content_delta"}\n\n',
        ]);
        // Two real frames, so two sequence numbers: a comment must not shift
        // the cursor a reconnecting client sends back as `from`.
        expect(run.seq).toBe(2);

        const late = fakeResponse();
        attachStreamRunSse(late as unknown as Response, run, 1);
        expect(late.chunks).toEqual([
            'id: 1\ndata: {"type":"client_tool_call"}\n\n',
            'id: 2\ndata: {"type":"content_delta"}\n\n',
        ]);
    });

    it("refuses a second concurrent run for the same key, and frees the slot on finish", () => {
        const first = start("run-1");
        expect(
            startStreamRun({
                id: "run-2",
                key: "review:r1",
                userId: "u1",
                forcedStopFrames,
            }),
        ).toBeNull();
        const other = start("other", "review:r2");
        expect(other.key).toBe("review:r2");
        expect(other.meta).toEqual({ label: "other" });
        first.finish();
        // The finished run still answers a lookup by key (a late reconnect
        // needs its terminal frames) but no longer blocks a successor.
        expect(getActiveStreamRun("review:r1")).toBe(first);
        const second = start("run-2");
        expect(getActiveStreamRun("review:r1")).toBe(second);
        expect(getActiveStreamRun("review:nothing")).toBeNull();
    });

    it("defaults meta to an empty object when the caller keeps no state", () => {
        const run = startStreamRun({
            id: "bare",
            key: "k",
            userId: "u1",
            forcedStopFrames,
        })!;
        expect(run.meta).toEqual({});
        expect(run.userId).toBe("u1");
        expect(run.startedAt).toBeLessThanOrEqual(Date.now());
    });

    it("forgets a finished run after the retention window and stops a run that outlives its lifetime", () => {
        vi.useFakeTimers();
        const run = start();
        run.finish();
        expect(getStreamRun("run-1")).toBe(run);
        vi.advanceTimersByTime(FINISHED_RUN_RETENTION_MS + 1);
        expect(getStreamRun("run-1")).toBeUndefined();
        expect(getActiveStreamRun("review:r1")).toBeNull();

        const hung = start("run-hung", "review:hung");
        vi.advanceTimersByTime(MAX_RUN_LIFETIME_MS + 1);
        expect(hung.signal.aborted).toBe(true);
    });

    it("frees the key of a stopped run its route never finishes, after the grace period", () => {
        // A provider that ignores the abort, or a route that threw before its
        // try/finally, never calls finish(). Without the grace timer the key
        // would stay claimed and every later send would 409 until restart.
        vi.useFakeTimers();
        const hung = start("run-hung", "review:hung");
        const events: string[] = [];
        hung.subscribe(1, {
            write: (chunk) => events.push(chunk),
            end: () => events.push("end"),
        });

        hung.stop();
        expect(hung.signal.aborted).toBe(true);
        expect(hung.finished).toBe(false);
        expect(
            startStreamRun({
                id: "run-next",
                key: "review:hung",
                userId: "u1",
                forcedStopFrames,
            }),
        ).toBeNull();

        vi.advanceTimersByTime(STOPPED_RUN_GRACE_MS + 1);
        expect(hung.finished).toBe(true);
        expect(events).toEqual([
            'id: 1\ndata: {"type":"cancelled"}\n\n',
            "id: 2\ndata: [DONE]\n\n",
            "end",
        ]);
        // Retained for late readers like any finished run, but no longer a
        // writer: the key accepts a successor.
        expect(getActiveStreamRun("review:hung")?.finished).toBe(true);
        const next = startStreamRun({
            id: "run-next",
            key: "review:hung",
            userId: "u1",
            forcedStopFrames,
        });
        expect(next).not.toBeNull();
        next!.finish();
    });

    it("lets a stopped route finish on its own inside the grace period, once", () => {
        vi.useFakeTimers();
        const run = start("run-stop", "review:stop");
        run.stop();
        expect(run.finished).toBe(false);
        run.finish();
        expect(run.finished).toBe(true);
        // The grace timer must not fire a second, spurious finish (which would
        // restart the retention clock) once the route has ended the run.
        vi.advanceTimersByTime(STOPPED_RUN_GRACE_MS + FINISHED_RUN_RETENTION_MS + 2);
        expect(getStreamRun("run-stop")).toBeUndefined();
    });

    it("drops a subscriber whose response throws and keeps serving the others", () => {
        const run = start();
        const healthy = fakeResponse();
        attachStreamRunSse(healthy as unknown as Response, run);
        const broken = {
            write: () => {
                throw new Error("EPIPE");
            },
            end: vi.fn(),
        };
        run.subscribe(1, broken);
        run.write("data: x\n\n");
        expect(healthy.chunks).toHaveLength(1);
        run.finish();
        expect(broken.end).not.toHaveBeenCalled();
        expect(healthy.writableEnded).toBe(true);
    });

    it("stops writing to a response that has already ended", () => {
        const run = start();
        const res = fakeResponse();
        attachStreamRunSse(res as unknown as Response, run);
        res.writableEnded = true;
        run.write("data: ignored\n\n");
        expect(res.chunks).toEqual([]);
    });

    describe("documents named by frames", () => {
        const D1 = "d0000000-0000-4000-8000-000000000001";
        const D2 = "d0000000-0000-4000-8000-000000000002";
        const D3 = "d0000000-0000-4000-8000-000000000003";

        it("keeps every document a frame names, wherever it names it, even after the frame is superseded", () => {
            const run = start();
            run.write(`data: ${JSON.stringify({ type: "doc_read", document_id: D1 })}\n\n`, { slot: "s" });
            run.write(`data: ${JSON.stringify({ type: "doc_find", document_ids: [D2] })}\n\n`, { slot: "s" });
            run.write(`data: ${JSON.stringify({ type: "citations", citations: [{ document: { document_id: D3 } }] })}\n\n`);
            expect([...run.documentIds].sort()).toEqual([D1, D2, D3]);
        });

        it("ignores text, malformed records, ids that are not documents and comments", () => {
            const run = start();
            run.write(`data: ${JSON.stringify({ type: "content_delta", text: `document_id ${D1}` })}\n\n`);
            run.write(`data: {"document_id": "${D1}"\n\n`);
            run.write(`data: ${JSON.stringify({ document_id: "doc-0" })}\n\n`);
            run.write(`: "document_id": "${D1}"\n\n`);
            run.write("data: [DONE]\n\n");
            expect(run.documentIds.size).toBe(0);
        });
    });

    describe("buffered output ceiling", () => {
        it("stops a run whose buffered frames pass the ceiling and ends readers with one error then DONE", () => {
            setRunByteLimitForTests(300);
            const run = startStreamRun({
                id: "run-big",
                key: "chat:big",
                userId: "u1",
                forcedStopFrames,
            })!;
            const reader = fakeResponse();
            attachStreamRunSse(reader as unknown as Response, run);

            expect(run.write("x".repeat(60))).toBe(true);
            expect(run.write("y".repeat(60))).toBe(false);

            expect(run.signal.aborted).toBe(true);
            expect(run.stopReason).toBe("output_limit");
            // Later writes from the unwinding route are dropped, not buffered.
            expect(run.write("Q".repeat(500))).toBe(false);
            const late = fakeResponse();
            run.subscribe(1, { write: (c) => late.write(c), end: () => late.end() });
            const text = late.chunks.join("");
            expect(text).not.toContain("x".repeat(60));
            expect(text).not.toContain("QQ");
            expect(text).toContain('"type":"error"');
            expect(text).toContain("[DONE]");
            expect(reader.chunks.join("")).toContain('"type":"error"');
        });

        it("stops a run at the real ceiling, about 32 MiB of frames", () => {
            const run = startStreamRun({ id: "run-real", key: "chat:real", userId: "u1", forcedStopFrames })!;
            const line = `data: ${"x".repeat(1024 * 1024)}\n\n`;
            let accepted = 0;
            while (accepted < 100 && run.write(line)) accepted += 1;
            expect(accepted).toBeGreaterThan(20);
            expect(accepted).toBeLessThan(33);
            expect(run.stopReason).toBe("output_limit");
        });

        it("counts what a frame occupies in memory, so many tiny frames stop early", () => {
            setRunByteLimitForTests(4_000);
            const run = startStreamRun({ id: "run-tiny", key: "chat:tiny", userId: "u1", forcedStopFrames })!;
            let accepted = 0;
            while (run.write("data: x\n\n") && accepted < 4_000) accepted += 1;
            // 4,000 bytes of ten-byte lines would otherwise admit about 400 frames.
            expect(accepted).toBeLessThan(40);
            expect(run.stopReason).toBe("output_limit");
        });

        it("keeps only the latest frame of a slot: superseded ones neither count nor replay", () => {
            setRunByteLimitForTests(1_000);
            const run = startStreamRun({ id: "run-slot", key: "chat:slot", userId: "u1", forcedStopFrames })!;
            const live: string[] = [];
            run.subscribe(1, { write: (c) => live.push(c), end: () => {} });
            for (let i = 1; i <= 50; i += 1) {
                expect(run.write(`data: snapshot-${i}\n\n`, { slot: "snapshot" })).toBe(true);
            }
            expect(run.stopReason).toBeNull();
            // Everyone attached when each was written still receives every one.
            expect(live).toHaveLength(50);
            const late = fakeResponse();
            run.subscribe(1, { write: (c) => late.write(c), end: () => late.end() });
            expect(late.chunks.join("")).toContain("snapshot-50");
            expect(late.chunks.join("")).not.toContain("snapshot-49");
        });
    });

    describe("live runs per person", () => {
        const start = (n: number, userId = "u1") =>
            startStreamRun({ id: `run-${userId}-${n}`, key: `chat:${userId}-${n}`, userId, forcedStopFrames });

        it("refuses a ninth unfinished run of one person with a stable code, and no other person's", () => {
            for (let n = 1; n <= 8; n += 1) expect(start(n)).not.toBeNull();
            expect(() => start(9)).toThrowError(expect.objectContaining({ code: "rate_limited", status: 429 }));
            expect(start(1, "u2")).not.toBeNull();
        });

        it("frees a place when a run finishes, and a finished run kept for reconnects takes none", () => {
            const runs = Array.from({ length: 8 }, (_, i) => start(i + 1)!);
            runs[0].finish();
            expect(start(9)).not.toBeNull();
            expect(() => start(10)).toThrow();
        });

        it("still answers null, not a refusal, for a second run under one key", () => {
            expect(start(1)).not.toBeNull();
            expect(startStreamRun({ id: "other", key: "chat:u1-1", userId: "u1", forcedStopFrames })).toBeNull();
        });
    });

    describe("held runs: an answer made and waiting for the pupil's stance", () => {
        const startFor = (n: number, userId = "u1") =>
            startStreamRun({ id: `run-${userId}-${n}`, key: `chat:${userId}-${n}`, userId, forcedStopFrames })!;

        it("does not count toward the live limit: nine abandoned cards, a tenth question still starts", () => {
            // Each question starts, makes its answer, and is left on its card.
            for (let n = 1; n <= 9; n += 1) startFor(n).hold(true);
            const tenth = startFor(10);
            expect(tenth).not.toBeNull();
            expect(tenth.stopped).toBe(false);
        });

        it("keeps at most MAX_HELD_RUNS_PER_USER held runs: the oldest is released quietly, the newest stay", () => {
            const held = Array.from({ length: MAX_HELD_RUNS_PER_USER + 1 }, (_, i) => {
                const run = startFor(i + 1);
                run.hold(true);
                return run;
            });
            expect(held[0].stopped).toBe(true);
            expect(held[0].stopReason).toBe("held_released");
            expect(held.slice(1).every((run) => !run.stopped)).toBe(true);
            // Another person's cards are theirs.
            const other = startFor(1, "u2");
            other.hold(true);
            expect(other.stopped).toBe(false);
        });

        it("is not kept alive by touch() or by writes: it ends at the held idle limit", () => {
            vi.useFakeTimers();
            const run = startFor(1);
            run.hold(true);
            vi.advanceTimersByTime(HELD_RUN_IDLE_MS - 1_000);
            run.touch();
            run.write(": keep-alive\n\n");
            run.write('data: {"type":"chat_title"}\n\n');
            vi.advanceTimersByTime(2_000);
            expect(run.stopped).toBe(true);
            expect(run.stopReason).toBe("held_released");
        });

        describe("a card that is open and connected", () => {
            const reader = () => ({ write: vi.fn(), end: vi.fn() });

            it("is not released by inactivity while a reader is connected, past the held idle limit", () => {
                vi.useFakeTimers();
                const run = startFor(1);
                run.hold(true);
                const detach = run.subscribe(1, reader());
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS * 3);
                expect(run.stopped).toBe(false);
                detach();
            });

            it("starts the held clock when the last reader leaves, not before", () => {
                vi.useFakeTimers();
                const run = startFor(1);
                run.hold(true);
                const first = run.subscribe(1, reader());
                const second = run.subscribe(1, reader());
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS * 2);
                first();
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS * 2);
                expect(run.stopped).toBe(false);
                second();
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS - 1_000);
                expect(run.stopped).toBe(false);
                vi.advanceTimersByTime(2_000);
                expect(run.stopReason).toBe("held_released");
            });

            it("restarts the clock when a reader comes back before it runs out", () => {
                vi.useFakeTimers();
                const run = startFor(1);
                run.hold(true);
                run.subscribe(1, reader())();
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS - 1_000);
                const back = run.subscribe(1, reader());
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS * 2);
                expect(run.stopped).toBe(false);
                back();
                vi.advanceTimersByTime(HELD_RUN_IDLE_MS - 1_000);
                expect(run.stopped).toBe(false);
                vi.advanceTimersByTime(2_000);
                expect(run.stopped).toBe(true);
            });

            it("still ends at the run's lifetime, with or without a reader", () => {
                vi.useFakeTimers();
                const run = startFor(1);
                run.hold(true);
                run.subscribe(1, reader());
                vi.advanceTimersByTime(MAX_RUN_LIFETIME_MS + 1);
                expect(run.stopReason).toBe("max_lifetime");
            });

            it("past the cap releases the oldest without a reader first, and keeps every open card", () => {
                const held = Array.from({ length: MAX_HELD_RUNS_PER_USER }, (_, i) => {
                    const run = startFor(i + 1);
                    run.hold(true);
                    return run;
                });
                // The oldest has its card open; the second oldest was abandoned.
                held[0].subscribe(1, reader());
                const extra = startFor(99);
                extra.hold(true);
                expect(held[1].stopReason).toBe("held_released");
                expect(held[0].stopped).toBe(false);
                expect(extra.stopped).toBe(false);
            });

            it("when every card is open, releases the oldest", () => {
                const held = Array.from({ length: MAX_HELD_RUNS_PER_USER }, (_, i) => {
                    const run = startFor(i + 1);
                    run.hold(true);
                    run.subscribe(1, reader());
                    return run;
                });
                const extra = startFor(99);
                extra.hold(true);
                expect(held[0].stopReason).toBe("held_released");
                expect(held.slice(1).every((run) => !run.stopped)).toBe(true);
            });
        });

        it("counts again once the stance comes (it is working to finish the turn), and idles as a live run", () => {
            vi.useFakeTimers();
            const runs = Array.from({ length: 8 }, (_, i) => startFor(i + 1));
            runs[0].hold(true);
            expect(startFor(9)).not.toBeNull();
            runs[0].hold(false);
            expect(() => startFor(10)).toThrowError(expect.objectContaining({ code: "rate_limited" }));
            vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS + 1);
            expect(runs[0].stopReason).toBe("idle");
        });

        it("frees its place when it finishes, so the held cap is not spent by finished runs", () => {
            const held = Array.from({ length: MAX_HELD_RUNS_PER_USER }, (_, i) => {
                const run = startFor(i + 1);
                run.hold(true);
                return run;
            });
            held[0].finish();
            const next = startFor(99);
            next.hold(true);
            expect(held[1].stopped).toBe(false);
        });

        it("ends a released run for its readers without a red error: the card is gone, nothing failed", () => {
            expect(stopOutcomeFrame({ stopReason: "held_released" })).toBe(
                `data: ${JSON.stringify({ type: "training_hold", state: "lost" })}\n\n`,
            );
        });
    });

    describe("deadlines", () => {
        it("aborts a run that goes silent and ends readers with one error then DONE", () => {
            vi.useFakeTimers();
            const run = start("run-idle", "review:idle");
            const reader = fakeResponse();
            attachStreamRunSse(reader as unknown as Response, run);

            vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS + 1);
            expect(run.signal.aborted).toBe(true);
            expect(run.stopReason).toBe("idle");

            // The route never unwinds: the grace timer ends it.
            vi.advanceTimersByTime(STOPPED_RUN_GRACE_MS + 1);
            expect(run.finished).toBe(true);
            expect(reader.chunks).toHaveLength(2);
            expect(reader.chunks[0]).toContain('"type":"error"');
            expect(reader.chunks[0]).toContain('"safe_to_display":true');
            expect(reader.chunks[0]).not.toContain("cancelled");
            expect(reader.chunks[1]).toContain("[DONE]");
        });

        it("keeps a run alive for as long as it keeps producing output", () => {
            vi.useFakeTimers();
            const run = start("run-busy", "review:busy");
            // Three times the idle window, but never silent for a full one.
            for (let i = 0; i < 6; i++) {
                vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS / 2);
                run.write(`data: {"n":${i}}\n\n`);
            }
            expect(run.signal.aborted).toBe(false);
            expect(run.stopReason).toBeNull();
        });

        it("does not let transport keep-alives mask a stalled run", () => {
            vi.useFakeTimers();
            const run = start("run-wait", "review:wait");
            for (let i = 0; i < 4; i++) {
                vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS - 1000);
                run.write(": tool-wait\n\n");
            }
            expect(run.signal.aborted).toBe(true);
            expect(run.stopReason).toBe("idle");
        });

        it("stops a run that outlives the lifetime cap even while it keeps emitting", () => {
            vi.useFakeTimers();
            vi.stubEnv("STREAM_MAX_LIFETIME_MS", String(10 * 60_000));
            const run = start("run-cap", "review:cap");
            for (let i = 0; i < 20; i++) {
                vi.advanceTimersByTime(60_000);
                run.write(`data: {"n":${i}}\n\n`);
            }
            expect(run.signal.aborted).toBe(true);
            expect(run.stopReason).toBe("max_lifetime");
            vi.unstubAllEnvs();
        });

        it("honours the env overrides", () => {
            vi.useFakeTimers();
            vi.stubEnv("STREAM_IDLE_TIMEOUT_MS", "60000");
            const run = start("run-env", "review:env");
            vi.advanceTimersByTime(59_000);
            expect(run.signal.aborted).toBe(false);
            vi.advanceTimersByTime(2_000);
            expect(run.signal.aborted).toBe(true);
            vi.unstubAllEnvs();
        });

        it("an explicit stop keeps the cancelled outcome and clears the deadline timers", () => {
            vi.useFakeTimers();
            const run = start("run-user", "review:user");
            run.stop();
            expect(run.stopReason).toBe("user");
            expect(stopOutcomeFrame(run)).toContain('"type":"cancelled"');
            // A later deadline must not re-stop or change the reason.
            vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS * 2);
            expect(run.stopReason).toBe("user");
        });

        it("clears the deadline timers when the run finishes", () => {
            vi.useFakeTimers();
            const run = start("run-done", "review:done");
            run.finish();
            expect(vi.getTimerCount()).toBe(1); // only the retention timer
            vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS * 2);
            expect(run.signal.aborted).toBe(false);
        });

        it("clears every timer when the registry resets an active run", () => {
            vi.useFakeTimers();
            start("run-reset", "review:reset");
            resetStreamRunsForTests();
            expect(vi.getTimerCount()).toBe(0);
        });

        it("does not arm a grace timer after a synchronous abort handler finishes", () => {
            vi.useFakeTimers();
            const run = start("run-sync", "review:sync");
            run.signal.addEventListener("abort", () => run.finish(), { once: true });
            run.stop();
            expect(vi.getTimerCount()).toBe(1); // retention only
        });

        it("a deadline outcome frame is an error, not cancelled", () => {
            vi.useFakeTimers();
            const run = start("run-frame", "review:frame");
            vi.advanceTimersByTime(IDLE_RUN_TIMEOUT_MS + 1);
            expect(stopOutcomeFrame(run)).toContain('"type":"error"');
        });
    });
});

describe("stopping a person's runs", () => {
    it("stops every live run of that person and no run of anybody else", () => {
        const mine = start("run-a", "chat:a");
        const alsoMine = start("run-b", "review:b");
        const other = startStreamRun({
            id: "run-c",
            key: "chat:c",
            userId: "u2",
            forcedStopFrames,
        })!;

        expect(stopRunsOfUser("u1")).toBe(2);

        expect(mine.signal.aborted).toBe(true);
        expect(alsoMine.signal.aborted).toBe(true);
        expect(mine.stopReason).toBe("user");
        expect(other.signal.aborted).toBe(false);
        expect(stopRunsOfUser("u1")).toBe(0);
    });
});
