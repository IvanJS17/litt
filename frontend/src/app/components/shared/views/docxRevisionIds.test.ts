import { expect, it } from "vitest";
import type { ReviewItemPlacement } from "@docx-editor.dev/core/contracts/editor";
import { expandRevisionIds } from "./docxRevisionIds";

const item = (key: string, ids: string[], revisionKind: string, partName = "/word/document.xml") =>
    ({ kind: "revision", key, item: { revisionKind, addresses: ids.map((id) => ({ id })), ranges: [{ partName }] } }) as unknown as ReviewItemPlacement;

it("finds every id of an added paragraph from the id of its mark", () => {
    const items = [item("para", ["1002", "1001"], "insert"), item("other", ["30"], "insert")];
    expect(expandRevisionIds(items, ["1002"]).sort()).toEqual(["1001", "1002"]);
    expect(expandRevisionIds(items, ["1001"]).sort()).toEqual(["1001", "1002"]);
});

it("keeps what it was given when the editor knows no more", () => {
    expect(expandRevisionIds([item("a", ["8"], "insert")], ["8", "9"]).sort()).toEqual(["8", "9"]);
    expect(expandRevisionIds([], ["8"])).toEqual(["8"]);
});

it("does not widen a change through the pairing of a replacement, nor through another part of the file", () => {
    const items = [item("pair", ["7", "8", "9"], "replace"), item("header", ["8", "99"], "insert", "/word/header1.xml")];
    expect(expandRevisionIds(items, ["8"])).toEqual(["8"]);
});
