import { describe, expect, it } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { getChatMessages } from "../chat.messages";

// A stored edit card keeps what the proposal had. On load it is brought to its
// row, which a file from outside may have renumbered or closed.
const card = (edit_id: string, del: string, ins: string) => ({
    kind: "edit", edit_id, document_id: "66666666-6666-4666-8666-666666666666", status: "pending", del_w_id: del, ins_w_id: ins, w_ids: [del, ins],
});

const READER = "44444444-4444-4444-8444-444444444444";
const DOC = "66666666-6666-4666-8666-666666666666";
const VERSION = "55555555-5555-4555-8555-555555555555";

describe("stored edit cards on load", () => {
    it("takes the row's numbers in place of its own, and the row's status, gone included", async () => {
        const { db } = memoryDb({
            documents: [{ id: DOC, user_id: READER, project_id: null, org_id: null, trashed_at: null }],
            document_versions: [{ id: VERSION, document_id: DOC, version_number: 1, deleted_at: null }],
            chat_messages: [{
                id: "a1", chat_id: "chat", role: "assistant", created_at: "2026-12-01T00:00:00Z",
                content: [{ type: "doc_edited", document_id: DOC, version_id: VERSION, annotations: [card("same", "1", "2"), card("renumbered", "3", "4"), card("closed", "5", "6")] }],
            }],
            document_edits: [
                { id: "same", status: "pending", del_w_id: "1", ins_w_id: "2" },
                { id: "renumbered", status: "pending", del_w_id: "43", ins_w_id: null },
                { id: "closed", status: "gone", del_w_id: "5", ins_w_id: "6" },
            ],
        });

        const [message] = await getChatMessages(db, "chat", { userId: READER, userEmail: null });
        const [same, renumbered, closed] = (message.content as { annotations: Record<string, unknown>[] }[])[0].annotations;

        expect(same).toEqual(card("same", "1", "2"));
        expect(renumbered).toEqual({ kind: "edit", edit_id: "renumbered", document_id: DOC, status: "pending", del_w_id: "43" });
        expect(closed).toEqual({ ...card("closed", "5", "6"), status: "gone" });
    });
});
