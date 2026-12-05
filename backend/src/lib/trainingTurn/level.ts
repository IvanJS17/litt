// Per-practice levels (docs/training.md, "Levels"): at level 2 a pasante owes
// their own approach only on the first criterion question of a chat. Whether a
// chat already holds one is read from the pasante's own notes, which exist
// exactly when an approach was given (a verification task leaves none).

import { TURN_NOTE_CHAT_COLUMN, type TurnNoteSurface } from "../trainingNotes";
import type { Db } from "../supabase";

/** Whether the person's notes of this chat already hold an approach. A failed read throws: the turn never goes on guessing. */
export async function chatHoldsAttempt(
    db: Db,
    args: { userId: string; surface: TurnNoteSurface; chatId: string },
): Promise<boolean> {
    const { data, error } = await db
        .from("training_turn_notes")
        .select("id")
        .eq("trainee_user_id", args.userId)
        .eq(TURN_NOTE_CHAT_COLUMN[args.surface], args.chatId)
        .limit(1);
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
}

/** The same for a chat id whose surface the caller does not say (the stage endpoint); chat ids are uuids. */
export async function chatHoldsAttemptAnywhere(db: Db, args: { userId: string; chatId: string }): Promise<boolean> {
    for (const surface of Object.keys(TURN_NOTE_CHAT_COLUMN) as TurnNoteSurface[])
        if (await chatHoldsAttempt(db, { ...args, surface })) return true;
    return false;
}
