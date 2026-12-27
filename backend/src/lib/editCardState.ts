// A tracked-change card is stored with a message or a playbook run as it was the day it was proposed. Its
// row (document_edits) says what is true now: the decision, a close, and the numbers of its marks, which
// change when a file another program saved becomes current.

import type { EditAnnotation } from "@mike/contracts";

export type EditRowState = { status: string; del_w_id?: string | null; ins_w_id?: string | null };

/** The columns `cardAsRecorded` reads, with `id` to match the card. */
export const EDIT_ROW_STATE_COLUMNS = "id, status, del_w_id, ins_w_id";

const STATUSES: readonly string[] = ["pending", "accepted", "rejected", "gone"] satisfies EditAnnotation["status"][];

/**
 * The stored card brought to its row. A card whose numbers are not the row's takes the row's and loses
 * `w_ids`, which no column holds and which named the old ones.
 */
export function cardAsRecorded<T extends object>(card: T, row: EditRowState): T {
    const next = { ...card } as Record<string, unknown>;
    if (STATUSES.includes(row.status)) next.status = row.status;
    const numbers = ["del_w_id", "ins_w_id"] as const;
    if (numbers.some((key) => row[key] !== undefined && (next[key] ?? null) !== row[key])) {
        for (const key of numbers) {
            if (row[key]) next[key] = row[key];
            else delete next[key];
        }
        delete next.w_ids;
    }
    return next as T;
}
