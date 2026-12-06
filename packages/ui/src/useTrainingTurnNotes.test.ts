import { act, renderHook } from "@testing-library/react";
import type { TrainingTurnNote } from "@mike/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRAINING_NOTE_STALE_MS, isUndeliveredModeNote } from "./TrainingNoteUI";
import {
    TRAINING_NOTES_DELIVERY_GRACE_MS,
    TRAINING_NOTES_POLL_MAX_MS,
    TRAINING_NOTES_POLL_MS,
    matchTrainingNotes,
    offersCounterpart,
    useTrainingTurnNotes,
} from "./useTrainingTurnNotes";

const getTrainingTurnNotes = vi.fn();

const note = (
    id: string,
    message_id: string,
    status: TrainingTurnNote["contrast_status"] = "ready",
    created_at = `2026-01-01T00:00:0${id.slice(1)}Z`,
    attempt = "a",
): TrainingTurnNote => ({
    id,
    org_id: "o",
    trainee_user_id: "u",
    chat_id: "c1",
    message_id,
    attempt,
    contrast: status === "ready" ? "Coincide" : null,
    contrast_status: status,
    created_at,
});

describe("matchTrainingNotes", () => {
    it("matches saved messages by id and ignores assistants", () => {
        const matched = matchTrainingNotes(
            [
                { id: "m1", role: "user" },
                { id: "m2", role: "assistant" },
                { id: "m3", role: "user" },
            ],
            [note("n1", "m1")],
        );
        expect([...matched.keys()]).toEqual([0]);
    });

    it("gives a just-sent message the unclaimed note with its exact attempt", () => {
        const matched = matchTrainingNotes(
            [
                { id: "m1", role: "user" },
                { role: "user", attempt: "x" },
                { role: "user", attempt: " y " },
                { role: "user" },
            ],
            [
                note("n3", "m9", "ready", undefined, "y"),
                note("n1", "m1"),
                note("n2", "m8", "ready", undefined, "x"),
            ],
        );
        expect(matched.get(0)?.id).toBe("n1");
        expect(matched.get(1)?.id).toBe("n2");
        expect(matched.get(2)?.id).toBe("n3");
        expect(matched.has(3)).toBe(false);
    });

    it("tells a hint from the full answer asked with the same approach, by mode", () => {
        const withMode = (n: TrainingTurnNote, mode: TrainingTurnNote["mode"]) => ({ ...n, mode });
        const matched = matchTrainingNotes(
            [
                { role: "user", attempt: "x", training_mode: "hint" },
                { role: "user", attempt: "x", training_mode: "counterpart" },
                { role: "user", attempt: "x" },
            ],
            [
                withMode(note("n3", "m3", "ready", undefined, "x"), null),
                withMode(note("n1", "m1", "skipped", undefined, "x"), "hint"),
                withMode(note("n2", "m2", "skipped", undefined, "x"), "counterpart"),
            ],
        );
        expect(matched.get(0)?.id).toBe("n1");
        expect(matched.get(1)?.id).toBe("n2");
        expect(matched.get(2)?.id).toBe("n3");
    });

    it("does not give a hint the note of a full answer that has the same approach", () => {
        const matched = matchTrainingNotes(
            [{ role: "user", attempt: "x", training_mode: "hint" }],
            [note("n1", "m1", "ready", undefined, "x")],
        );
        expect(matched.size).toBe(0);
    });

    it("treats a just-sent message with a client id (Word) as just sent", () => {
        const matched = matchTrainingNotes(
            [
                { id: "m1", role: "user" },
                { id: "user-local-1", role: "user", attempt: "x" },
                { id: "user-local-2", role: "user" },
            ],
            [note("n1", "m1"), note("n2", "m8", "ready", undefined, "x")],
        );
        expect(matched.get(0)?.id).toBe("n1");
        expect(matched.get(1)?.id).toBe("n2");
        expect(matched.has(2)).toBe(false);
    });

    it("leaves a just-sent message bare when its note was never created", () => {
        // The newer turn's note failed: it must not borrow the older one's.
        const matched = matchTrainingNotes(
            [
                { role: "user", attempt: "x" },
                { role: "user", attempt: "y" },
            ],
            [note("n1", "m9", "ready", undefined, "x")],
        );
        expect([...matched.keys()]).toEqual([0]);
        expect(matched.get(0)?.id).toBe("n1");
    });

    it("pairs identical attempts newest with newest", () => {
        const matched = matchTrainingNotes(
            [
                { role: "user", attempt: "x" },
                { role: "user", attempt: "x" },
            ],
            [
                note("n2", "m8", "ready", undefined, "x"),
                note("n1", "m9", "ready", undefined, "x"),
            ],
        );
        expect(matched.get(0)?.id).toBe("n1");
        expect(matched.get(1)?.id).toBe("n2");
    });

    it("is empty without notes", () => {
        expect(matchTrainingNotes([{ role: "user", id: "m1" }], []).size).toBe(0);
    });
});

describe("useTrainingTurnNotes", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        getTrainingTurnNotes.mockReset();
    });
    afterEach(() => vi.useRealTimers());

    it("reads nothing without a chat or while a response streams", () => {
        const { result, rerender } = renderHook(
            ({ id, loading }) => useTrainingTurnNotes(id, loading, getTrainingTurnNotes),
            { initialProps: { id: undefined as string | undefined, loading: false } },
        );
        rerender({ id: "c1", loading: true });
        expect(getTrainingTurnNotes).not.toHaveBeenCalled();
        expect(result.current).toEqual([]);
    });

    it("loads once when nothing is pending and drops them when the chat changes", async () => {
        getTrainingTurnNotes.mockResolvedValue([note("n1", "m1")]);
        const { result, rerender } = renderHook(
            ({ id }) => useTrainingTurnNotes(id, false, getTrainingTurnNotes),
            { initialProps: { id: "c1" } },
        );
        await act(async () => {});
        expect(result.current).toHaveLength(1);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS * 3);
        });
        expect(getTrainingTurnNotes).toHaveBeenCalledTimes(1);
        rerender({ id: "c2" });
        expect(result.current).toEqual([]);
    });

    it("shows no notes, without throwing, when the answer is not a list", async () => {
        getTrainingTurnNotes.mockResolvedValue(undefined);
        const { result } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        await act(async () => {});
        expect(result.current).toEqual([]);
    });

    it("polls every 5 s while pending, then stops once ready", async () => {
        getTrainingTurnNotes
            .mockResolvedValueOnce([note("n1", "m1", "pending")])
            .mockResolvedValueOnce([note("n1", "m1", "ready")]);
        const { result } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        await act(async () => {});
        expect(result.current[0].contrast_status).toBe("pending");
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS);
        });
        expect(result.current[0].contrast_status).toBe("ready");
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS * 4);
        });
        expect(getTrainingTurnNotes).toHaveBeenCalledTimes(2);
    });

    describe("a hint or counterpart note right after its turn", () => {
        const mode = (id: string, status: TrainingTurnNote["contrast_status"], m: "hint" | "counterpart", created_at: string) => ({
            ...note(id, "m1", status, created_at),
            mode: m,
            step: 1,
        });
        const NOW = Date.parse("2026-01-01T00:10:00Z");

        it.each(["hint", "counterpart"] as const)(
            "keeps looking up a %s note that settles just after the turn ended",
            async (m) => {
                vi.setSystemTime(NOW);
                // The note was created when the turn began, long before its answer finished streaming.
                const created = "2026-01-01T00:09:00Z";
                getTrainingTurnNotes
                    .mockResolvedValueOnce([mode("n1", "pending", m, created)])
                    .mockResolvedValueOnce([mode("n1", "skipped", m, created)]);
                const { result, rerender } = renderHook(
                    ({ loading }) => useTrainingTurnNotes("c1", loading, getTrainingTurnNotes),
                    { initialProps: { loading: true } },
                );
                rerender({ loading: false });
                await act(async () => {});
                // Held back: it is not read as undelivered while it may still settle.
                expect(result.current).toEqual([]);
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS);
                });
                expect(result.current.map((n) => n.contrast_status)).toEqual(["skipped"]);
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MAX_MS);
                });
                expect(getTrainingTurnNotes).toHaveBeenCalledTimes(2);
            },
        );

        it("shows a note that never settles as pending, to be read as undelivered, after about 10 s, and stops", async () => {
            vi.setSystemTime(NOW);
            getTrainingTurnNotes.mockResolvedValue([
                mode("n1", "pending", "hint", "2026-01-01T00:09:00Z"),
            ]);
            const { result, rerender } = renderHook(
                ({ loading }) => useTrainingTurnNotes("c1", loading, getTrainingTurnNotes),
                { initialProps: { loading: true } },
            );
            rerender({ loading: false });
            await act(async () => {});
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TRAINING_NOTES_DELIVERY_GRACE_MS - 1);
            });
            expect(result.current).toEqual([]);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1);
            });
            expect(result.current.map((n) => n.contrast_status)).toEqual(["pending"]);
            const calls = getTrainingTurnNotes.mock.calls.length;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MAX_MS);
            });
            expect(getTrainingTurnNotes).toHaveBeenCalledTimes(calls);
        });

        it("shows an old pending note as undelivered at once when the chat is only opened", async () => {
            vi.setSystemTime(NOW);
            getTrainingTurnNotes.mockResolvedValue([
                mode("n1", "pending", "counterpart", "2026-01-01T00:09:00Z"),
            ]);
            const { result } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
            await act(async () => {});
            expect(result.current).toHaveLength(1);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS * 4);
            });
            expect(getTrainingTurnNotes).toHaveBeenCalledTimes(1);
        });
    });

    describe("a round-closing note", () => {
        const closing = (created_at: string) => ({
            ...note("n1", "m1", "pending", created_at),
            mode: "counterpart_close" as const,
        });

        it("renders again as undelivered at the server's stale time, without another lookup", async () => {
            vi.setSystemTime(Date.parse("2026-01-01T00:00:00Z"));
            getTrainingTurnNotes.mockResolvedValue([closing("2026-01-01T00:00:00Z")]);
            const { result } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
            await act(async () => {});
            const first = result.current;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MAX_MS + TRAINING_NOTES_POLL_MS);
            });
            const lookups = getTrainingTurnNotes.mock.calls.length;
            expect(lookups).toBe(TRAINING_NOTES_POLL_MAX_MS / TRAINING_NOTES_POLL_MS + 1);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(TRAINING_NOTE_STALE_MS);
            });
            expect(result.current).not.toBe(first);
            expect(result.current[0]).toMatchObject({ mode: "counterpart_close", contrast_status: "pending" });
            expect(isUndeliveredModeNote(result.current[0])).toBe(true);
            expect(getTrainingTurnNotes).toHaveBeenCalledTimes(lookups);
        });
    });

    it("gives up after two minutes", async () => {
        getTrainingTurnNotes.mockResolvedValue([
            note("n1", "m1", "pending"),
        ]);
        renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MAX_MS * 2);
        });
        expect(getTrainingTurnNotes.mock.calls.length).toBe(
            TRAINING_NOTES_POLL_MAX_MS / TRAINING_NOTES_POLL_MS + 1,
        );
    });

    it("cancels the poll on unmount and ignores a late reply", async () => {
        let resolve!: (n: TrainingTurnNote[]) => void;
        getTrainingTurnNotes.mockReturnValueOnce(
            new Promise((r) => (resolve = r)),
        );
        const { unmount } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        unmount();
        await act(async () => resolve([note("n1", "m1", "pending")]));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS * 2);
        });
        expect(getTrainingTurnNotes).toHaveBeenCalledTimes(1);
    });

    it("clears a scheduled poll on unmount", async () => {
        getTrainingTurnNotes.mockResolvedValue([
            note("n1", "m1", "pending"),
        ]);
        const { unmount } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        await act(async () => {});
        unmount();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TRAINING_NOTES_POLL_MS * 2);
        });
        expect(getTrainingTurnNotes).toHaveBeenCalledTimes(1);
    });

    it("keeps quiet when the read fails", async () => {
        getTrainingTurnNotes.mockRejectedValue(new Error("down"));
        const { result } = renderHook(() => useTrainingTurnNotes("c1", false, getTrainingTurnNotes));
        await act(async () => {});
        expect(result.current).toEqual([]);
    });
});

describe("isUndeliveredModeNote", () => {
    const at = Date.parse("2026-01-01T00:00:00Z");
    const created_at = "2026-01-01T00:00:00Z";

    it("reads a pending hint or counterpart note as undelivered", () => {
        expect(isUndeliveredModeNote({ mode: "hint", contrast_status: "pending" })).toBe(true);
        expect(isUndeliveredModeNote({ mode: "counterpart", contrast_status: "pending" })).toBe(true);
        expect(isUndeliveredModeNote({ mode: "hint", contrast_status: "skipped" })).toBe(false);
    });

    it("reads a pending closing note as undelivered only from the server's stale time", () => {
        const closing = { mode: "counterpart_close" as const, contrast_status: "pending" as const, created_at };
        expect(isUndeliveredModeNote(closing, at + TRAINING_NOTE_STALE_MS - 1)).toBe(false);
        expect(isUndeliveredModeNote(closing, at + TRAINING_NOTE_STALE_MS)).toBe(true);
        expect(isUndeliveredModeNote({ ...closing, contrast_status: "ready" }, at + TRAINING_NOTE_STALE_MS)).toBe(false);
        expect(isUndeliveredModeNote({ mode: null, contrast_status: "pending", created_at }, at + TRAINING_NOTE_STALE_MS)).toBe(false);
        expect(isUndeliveredModeNote({ mode: "counterpart_close", contrast_status: "pending" }, at)).toBe(false);
    });
});

describe("offersCounterpart", () => {
    const thread = (...roles: string[]) => roles.map((role) => ({ role }));
    const matched = (entries: Array<[number, TrainingTurnNote]>) => new Map<number, TrainingTurnNote>(entries);

    it("offers the round under a finished criterion answer: the last message is the answer to a turn that has its note", () => {
        const messages = thread("user", "assistant");
        expect(offersCounterpart(messages, matched([[0, note("n1", "m1")]]), false)).toBe(true);
    });

    it("offers nothing in a new chat, or while an answer is arriving", () => {
        expect(offersCounterpart([], new Map(), false)).toBe(false);
        expect(offersCounterpart(thread("user", "assistant"), matched([[0, note("n1", "m1")]]), true)).toBe(false);
    });

    it("offers nothing under a review task or a consultation: they leave no note", () => {
        expect(offersCounterpart(thread("user", "assistant"), new Map(), false)).toBe(false);
    });

    it("offers nothing when the last message is the pupil's own, or an older answer is not the last", () => {
        expect(offersCounterpart(thread("user", "assistant", "user"), matched([[0, note("n1", "m1")]]), false)).toBe(false);
        expect(offersCounterpart(thread("user", "assistant", "user", "assistant"), matched([[0, note("n1", "m1")]]), false)).toBe(false);
    });

    it("offers nothing under a hint or a turn of a round: the round has its own controls", () => {
        const hint = { ...note("n1", "m1"), mode: "hint" as const, step: 1 as const };
        const round = { ...note("n2", "m1"), mode: "counterpart" as const, step: 1 as const };
        expect(offersCounterpart(thread("user", "assistant"), matched([[0, hint]]), false)).toBe(false);
        expect(offersCounterpart(thread("user", "assistant"), matched([[0, round]]), false)).toBe(false);
    });
});
