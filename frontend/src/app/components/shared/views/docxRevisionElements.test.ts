import { expect, it } from "vitest";
import { docxEditElements, docxRevisionElements } from "./docxRevisionElements";

it("matches EigenPal revision IDs across runs without selecting another revision", () => {
    const root = document.createElement("div");
    root.innerHTML = `
        <span data-revision-kind="insert" data-revision-id="8">first</span>
        <span data-revision-kind="insert" data-revision-id="8">second</span>
        <span data-revision-kind="insert" data-revision-id="18">unrelated</span>
        <span data-revision-kind="delete" data-revision-id="7">old</span>`;
    expect(docxRevisionElements(root, "ins", "8").map((element) => element.textContent)).toEqual(["first", "second"]);
    expect(docxRevisionElements(root, "ins", "7")).toEqual([]);
    expect(docxRevisionElements(root, "del", "7").map((element) => element.textContent)).toEqual(["old"]);
});


it("does not substitute a visible revision with identical text for an unpainted ID", () => {
    const root = document.createElement("div");
    root.innerHTML = '<span data-revision-kind="insert" data-revision-id="18">sixty</span>';
    expect(docxRevisionElements(root, "ins", "8", "sixty")).toEqual([]);
    expect(docxRevisionElements(root, "ins", undefined, "sixty")).toHaveLength(1);
});


it("finds everything painted for one change by every id it carries, a paragraph's mark and its words", () => {
    const root = document.createElement("div");
    root.innerHTML = `
        <p data-revision-id="1002" data-revision-ids="1002 1001" data-revision-kind="insert"><span data-revision-id="1001" data-revision-kind="insert">words</span></p>
        <p data-revision-id="30" data-revision-kind="insert">other</p>`;
    const found = docxEditElements(root, { ins_w_id: "1002", w_ids: ["1002", "1001"] });
    expect(found.map((element) => element.dataset.revisionId)).toEqual(["1002", "1001"]);
    // The words' id alone finds the same change: the mark lists every revision made to it.
    expect(docxEditElements(root, { ins_w_id: "1001" }).map((element) => element.dataset.revisionId)).toEqual(["1002", "1001"]);
    // The paragraph mark lists every revision made to it.
    const mark = document.createElement("div");
    mark.innerHTML = '<span data-revision-id="1002" data-revision-ids="1002 1001"></span><span data-revision-id="1001">words</span>';
    expect(docxEditElements(mark, { ins_w_id: "1001" })).toHaveLength(2);
    // No ids at all: found by the words, as before.
    expect(docxEditElements(root, { inserted_text: "other" }).map((element) => element.dataset.revisionId)).toEqual(["30"]);
});
