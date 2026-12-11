import type { ReviewItemPlacement } from "@docx-editor.dev/core/contracts/editor";

const BODY_PART = "/word/document.xml";

/**
 * Every revision id of the changes that carry any of `ids`, as the editor
 * knows them. One change can be several native revisions: an added or removed
 * paragraph is its words AND its paragraph mark (which has no size on screen),
 * so a card that knows only the mark's id cannot find the change by it. The
 * editor lists all of them in one item and the change is found, highlighted
 * and decided as one.
 *
 * A native replacement is left as it is: the editor pairs a deletion with a
 * neighbouring insertion even when they are different edits, and that pairing
 * says nothing about which ids belong to one change. Only the body of the
 * document counts: another part can reuse the same number.
 */
export function expandRevisionIds(
    items: readonly ReviewItemPlacement[],
    ids: readonly string[],
): string[] {
    const known = new Set(ids);
    for (const item of items) {
        if (item.kind !== "revision" || item.item.revisionKind === "replace") continue;
        if (!item.item.ranges.some((range) => range.partName === BODY_PART)) continue;
        const own = item.item.addresses.map((address) => address.id);
        if (own.some((id) => ids.includes(id))) for (const id of own) known.add(id);
    }
    return [...known];
}
