import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AssistantEvent, EditAnnotation } from "@/app/components/shared/types";
import { cardAsServerHas, editCardsOf, noteServerCards, rereadEditCards, resetServerCards, useEditCardsReader, useServerCards } from "./serverEditCards";

const card = (over: Partial<EditAnnotation> = {}): EditAnnotation => ({
    kind: "edit", edit_id: "e1", document_id: "d1", version_id: "v1", change_id: "c1", deleted_text: "", inserted_text: "Alfa",
    context_before: "", context_after: "", status: "pending", ins_w_id: "1", w_ids: ["1", "2"], ...over,
});

beforeEach(resetServerCards);

// Protects: a card follows the latest read of its change, and a closed one is never shown pending again.
it("gives a card the state and numbers last read, without reopening a closed one", () => {
    const loaded = card();
    expect(cardAsServerHas(loaded)).toBe(loaded);
    noteServerCards([card({ del_w_id: "3", ins_w_id: "7", w_ids: undefined })]);
    expect(cardAsServerHas(loaded)).toMatchObject({ status: "pending", ins_w_id: "7" });
    expect(cardAsServerHas(loaded).w_ids).toBeUndefined();
    noteServerCards([card({ status: "gone" })]);
    expect(cardAsServerHas(loaded).status).toBe("gone");
    noteServerCards([card()]);
    expect(cardAsServerHas(card({ status: "accepted" })).status).toBe("accepted");
});

// Protects: a read that brings nothing new changes no card, for a deletion alone as for an insertion alone.
it("keeps the same card when the state and numbers are those it had", () => {
    const deletion = card({ edit_id: "e2", del_w_id: "4", ins_w_id: undefined });
    const insertion = card();
    noteServerCards([deletion, insertion, deletion]);
    noteServerCards([{ ...deletion }, { ...insertion }]);
    expect(cardAsServerHas(deletion)).toBe(deletion);
    expect(cardAsServerHas(insertion)).toBe(insertion);
});

// Protects: the screens on screen are read again, a failed read keeps the others, and drawing follows.
it("reads again only the screens still mounted and keeps what did answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answers = vi.fn().mockResolvedValue([card({ status: "gone" })]);
    const fails = vi.fn().mockRejectedValue(new Error("offline"));
    const left = vi.fn().mockResolvedValue([]);
    const drawn = renderHook(() => useServerCards());
    renderHook(() => useEditCardsReader(answers));
    const failing = renderHook(() => useEditCardsReader(fails));
    renderHook(() => useEditCardsReader(left)).unmount();
    renderHook(() => useEditCardsReader(null));
    expect(await rereadEditCards()).toEqual([card({ status: "gone" })]);
    expect(left).not.toHaveBeenCalled();
    drawn.rerender();
    expect(cardAsServerHas(card(), drawn.result.current).status).toBe("gone");
    failing.unmount();
    log.mockRestore();
});

it("takes the cards of an answer, those of delegated steps included", () => {
    const edited = { type: "doc_edited", annotations: [card()] } as unknown as AssistantEvent;
    const delegated = { type: "delegation", events: [{ type: "doc_edited", annotations: [card({ edit_id: "e2" })] }] } as unknown as AssistantEvent;
    expect(editCardsOf([edited, delegated]).map((each) => each.edit_id)).toEqual(["e1", "e2"]);
    expect(editCardsOf(undefined)).toEqual([]);
});
