// «Mientras LiTT trabaja» (docs/training.md): the answer a pasante owes a
// stance for is made while they write the stance, and shown only after it.
//
// The pedagogy is the point: the pupil commits to a position BEFORE seeing the
// answer. So the answer must not reach them by any road until the stance is
// stored: not the stream, not the stored message, not a replay for a reader
// who attaches later. This file is that rule for the stream:
//
//   - The engine writes into `hold.write`, not into the run. Only the frames
//     that carry no answer pass (the chat id, the title, keep-alive comments);
//     every other frame is kept here, in memory, in order.
//   - The hold says «preparing» when it starts and «ready» when the answer is
//     made. Neither carries a word of it.
//   - `awaitStance` polls for the pupil's note (written by PUT
//     /training-notes/turns/:messageId/attempt) and, when it exists, lets the
//     kept frames out in order. The turn then ends as any other: the same
//     save, the same contrast (which needs the stance), the same [DONE].
//   - The stored message is the surface's reserved assistant row: it holds no
//     content until the turn saves it, and a row without content is not shown
//     to anybody. A turn stopped or failed before the stance saves what the
//     turn has said, never the held text (see `heldOut` in the turns).
//
// The answer lives only in this process, in `kept`: no stream is open for it
// and nothing of it is stored. While it waits the run is HELD (streamRuns.ts):
// it does not count as generating, it is not kept alive by this loop, and it
// ends at the held idle limit or, past the person's held cap, as the oldest.
// If the process or the run ends before the stance, the held answer is gone and
// nothing that was ever shown or stored is lost; the pupil asks again. Nothing
// of the pupil's own is deleted: their question and their stance stay.

import type { CreatedTurnNote } from "../trainingNotes";
import type { Db } from "../supabase";

/** How often the hold looks for the stance, ms. */
export const HOLD_POLL_MS = 1500;
let pollMsForTests: number | null = null;
/** Tests only: a faster poll; null puts it back. */
export function setHoldPollMsForTests(ms: number | null): void {
    pollMsForTests = ms;
}

/** The frames that carry no answer: they pass through the hold. */
const OPEN_FRAMES = new Set(["chat_id", "chat_title", "training_hold"]);

type Write = (line: string) => unknown;

export type AnswerHold = {
    /** The writer the engine gets: lets the open frames through and keeps the rest. */
    write: (line: string) => boolean;
    /** Tells the readers the answer is being prepared. */
    begin: () => void;
    /**
     * Says the answer is ready, waits for the stance and lets the kept frames
     * out. Resolves with the pupil's note, or null when the turn is stopped
     * first (nothing is let out).
     */
    awaitStance: () => Promise<CreatedTurnNote | null>;
    /** True once the kept frames were let out. */
    readonly released: boolean;
};

/** The note the pupil's stance made for this user message, if there is one. */
export async function readHeldStance(db: Db, userMessageId: string): Promise<CreatedTurnNote | null> {
    const { data, error } = await db
        .from("training_turn_notes")
        .select("id, attempt")
        .eq("message_id", userMessageId)
        .maybeSingle();
    if (error) throw error;
    const row = data as { id?: string; attempt?: string } | null;
    return row?.id && typeof row.attempt === "string" ? { id: row.id, attempt: row.attempt } : null;
}

/**
 * Whether the pupil said, in the held card, that the turn was a review task
 * («Era tarea de revisión»): its row now reads verification and owes no stance.
 */
export async function readHeldSwitch(db: Db, userMessageId: string): Promise<boolean> {
    const { data, error } = await db
        .from("training_turn_kinds")
        .select("kind, attempt_owed")
        .eq("message_id", userMessageId)
        .maybeSingle();
    if (error) throw error;
    const row = data as { kind?: string; attempt_owed?: boolean } | null;
    return row?.kind === "verification" && row.attempt_owed === false;
}

function isOpenFrame(line: string): boolean {
    // A comment (keep-alive) says nothing.
    if (line.startsWith(":")) return true;
    if (!line.startsWith("data: ")) return false;
    try {
        const parsed = JSON.parse(line.slice(6)) as { type?: unknown };
        return typeof parsed.type === "string" && OPEN_FRAMES.has(parsed.type);
    } catch {
        return false;
    }
}

const holdFrame = (state: "preparing" | "ready" | "released", messageId: string) =>
    `data: ${JSON.stringify({ type: "training_hold", state, messageId })}\n\n`;

export function createAnswerHold(args: {
    db: Db;
    /** The pupil's user message: the stance is the note of this message. */
    userMessageId: string;
    /** The run's own writer: what reaches readers. */
    write: Write;
    signal: AbortSignal;
    /**
     * The run's hold switch: while the answer waits for the stance the run is
     * HELD (not generating: it leaves the live count and is bounded, see
     * `run.hold` in streamRuns.ts). Nothing the hold does keeps the run alive.
     */
    held?: (held: boolean) => void;
    pollMs?: number;
}): AnswerHold {
    const kept: string[] = [];
    let released = false;
    const pollMs = args.pollMs ?? pollMsForTests ?? HOLD_POLL_MS;

    const write = (line: string): boolean => {
        if (released || isOpenFrame(line)) {
            args.write(line);
            return true;
        }
        kept.push(line);
        return true;
    };

    const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
            if (args.signal.aborted) return resolve();
            const done = () => {
                clearTimeout(timer);
                args.signal.removeEventListener("abort", done);
                resolve();
            };
            const timer = setTimeout(done, ms);
            args.signal.addEventListener("abort", done, { once: true });
        });

    return {
        write,
        begin: () => void args.write(holdFrame("preparing", args.userMessageId)),
        get released() {
            return released;
        },
        async awaitStance() {
            args.write(holdFrame("ready", args.userMessageId));
            args.held?.(true);
            let reported = false;
            while (!args.signal.aborted) {
                try {
                    const note = await readHeldStance(args.db, args.userMessageId);
                    // The turn was marked a review task: nothing is owed, so the answer
                    // goes out with no stance (and no note to contrast it with).
                    const switched = note ? false : await readHeldSwitch(args.db, args.userMessageId);
                    if (note || switched) {
                        released = true;
                        args.held?.(false);
                        args.write(holdFrame("released", args.userMessageId));
                        for (const line of kept.splice(0)) args.write(line);
                        return note;
                    }
                } catch (error) {
                    // A failed read is not a stance: look again.
                    if (!reported) {
                        reported = true;
                        console.warn("[training] held stance not read", { error });
                    }
                }
                await sleep(pollMs);
            }
            return null;
        },
    };
}
