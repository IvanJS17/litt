import { describe, expect, it } from "vitest";
import {
    MAX_PLAN_OPS,
    planHash,
    renderMatterIndex,
    renderPlan,
    rulePlan,
    treeHash,
    validatePlan,
    type Op,
    type Tree,
} from "../projects.organizePlan";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const folder = (n: number, name: string, parent: number | null = null, system_kind: string | null = null) => ({
    id: id(n),
    name,
    parent_folder_id: parent === null ? null : id(parent),
    system_kind,
});
const doc = (n: number, filename: string, folderN: number | null = null) => ({
    id: id(100 + n),
    filename,
    file_type: filename.split(".").pop() ?? null,
    folder_id: folderN === null ? null : id(folderN),
    created_at: "2026-11-02T10:00:00Z",
});
const INDEX_ID = id(900);
const tree = (over: Partial<Tree> = {}): Tree => ({ folders: [], documents: [], indexDocumentId: null, ...over });

describe("treeHash", () => {
    it("does not depend on the order of the rows", () => {
        const a = tree({ folders: [folder(1, "A"), folder(2, "B")], documents: [doc(1, "x.pdf"), doc(2, "y.pdf", 1)] });
        const b = tree({ folders: [folder(2, "B"), folder(1, "A")], documents: [doc(2, "y.pdf", 1), doc(1, "x.pdf")] });
        expect(treeHash(a)).toBe(treeHash(b));
    });
    it("changes when a document moves, a name changes, or a folder is added", () => {
        const base = tree({ folders: [folder(1, "A")], documents: [doc(1, "x.pdf")] });
        const moved = tree({ folders: [folder(1, "A")], documents: [doc(1, "x.pdf", 1)] });
        const renamed = tree({ folders: [folder(1, "A")], documents: [doc(1, "z.pdf")] });
        const added = tree({ folders: [folder(1, "A"), folder(2, "B")], documents: [doc(1, "x.pdf")] });
        const hashes = new Set([base, moved, renamed, added].map(treeHash));
        expect(hashes.size).toBe(4);
    });
    it("leaves the index document out, so rewriting it never makes a plan stale", () => {
        const without = tree({ documents: [doc(1, "x.pdf")] });
        const withIndex = tree({ documents: [doc(1, "x.pdf"), { ...doc(2, "00 - Índice del asunto.md"), id: INDEX_ID }], indexDocumentId: INDEX_ID });
        expect(treeHash(withIndex)).toBe(treeHash(without));
    });
});

describe("planHash", () => {
    it("is the same for the same operations and differs when one changes", () => {
        const ops: Op[] = [{ op: "move_document", document_id: id(101), to: id(1) }];
        expect(planHash(ops)).toBe(planHash(JSON.parse(JSON.stringify(ops))));
        expect(planHash(ops)).not.toBe(planHash([{ op: "move_document", document_id: id(101), to: id(2) }]));
    });
});

describe("validatePlan", () => {
    const t = tree({
        folders: [folder(1, "Contratos"), folder(2, "Anexos", 1), folder(3, "Pruebas")],
        documents: [doc(1, "a.pdf"), doc(2, "b.pdf", 1)],
        indexDocumentId: INDEX_ID,
    });

    it("accepts new folders referenced by later operations and reports before and after", () => {
        const result = validatePlan(t, [
            { op: "create_folder", ref: "new1", name: "Demanda", parent: null },
            { op: "move_document", document_id: id(101), to: "new1" },
            { op: "rename_document", document_id: id(102), filename: "b2.pdf" },
            { op: "move_folder", folder_id: id(3), to: id(1) },
        ]);
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        expect(result.items.map((i) => i.op)).toEqual(["create_folder", "move_document", "rename_document", "move_folder"]);
        expect(result.items[1]).toMatchObject({ from: null, to: "new1" });
        expect(result.items[2]).toMatchObject({ from: "b.pdf", to: "b2.pdf" });
        expect(result.items[3]).toMatchObject({ from: null, to: id(1) });
    });

    it("refuses an empty plan and one over the cap", () => {
        expect(validatePlan(t, [])).toMatchObject({ ok: false, code: "plan_empty" });
        const many: Op[] = Array.from({ length: MAX_PLAN_OPS + 1 }, (_, i) => ({ op: "rename_document", document_id: id(101), filename: `n${i}.pdf` }));
        expect(validatePlan(t, many)).toMatchObject({ ok: false, code: "plan_too_large" });
    });

    it("refuses an item that is not in the matter", () => {
        expect(validatePlan(t, [{ op: "move_document", document_id: id(777), to: null }])).toMatchObject({ ok: false, code: "not_found" });
        expect(validatePlan(t, [{ op: "move_document", document_id: id(101), to: id(888) }])).toMatchObject({ ok: false, code: "not_found" });
        expect(validatePlan(t, [{ op: "move_document", document_id: id(101), to: "new7" }])).toMatchObject({ ok: false, code: "not_found" });
    });

    it("refuses moving a folder into itself or into its own subfolder", () => {
        expect(validatePlan(t, [{ op: "move_folder", folder_id: id(1), to: id(1) }])).toMatchObject({ ok: false, code: "folder_cycle" });
        expect(validatePlan(t, [{ op: "move_folder", folder_id: id(1), to: id(2) }])).toMatchObject({ ok: false, code: "folder_cycle" });
    });

    it("keeps the index document out of every move and rename", () => {
        expect(validatePlan(t, [{ op: "move_document", document_id: INDEX_ID, to: id(1) }])).toMatchObject({ ok: false, code: "index_protected" });
        expect(validatePlan(t, [{ op: "rename_document", document_id: INDEX_ID, filename: "x.md" }])).toMatchObject({ ok: false, code: "index_protected" });
    });

    it("refuses an empty or over-long name and a repeated sibling name", () => {
        expect(validatePlan(t, [{ op: "create_folder", ref: "new1", name: "   ", parent: null }])).toMatchObject({ ok: false, code: "invalid_name" });
        expect(validatePlan(t, [{ op: "create_folder", ref: "new1", name: "x".repeat(201), parent: null }])).toMatchObject({ ok: false, code: "invalid_name" });
        expect(validatePlan(t, [{ op: "rename_document", document_id: id(101), filename: "" }])).toMatchObject({ ok: false, code: "invalid_name" });
        expect(validatePlan(t, [{ op: "create_folder", ref: "new1", name: " contratos ", parent: null }])).toMatchObject({ ok: false, code: "duplicate_name" });
        expect(
            validatePlan(t, [
                { op: "create_folder", ref: "new1", name: "Nueva", parent: null },
                { op: "create_folder", ref: "new2", name: "nueva", parent: null },
            ]),
        ).toMatchObject({ ok: false, code: "duplicate_name" });
    });

    it("refuses a folder tree deeper than the limit", () => {
        let parent: string | null = null;
        const ops: Op[] = [];
        for (let i = 1; i <= 9; i++) {
            ops.push({ op: "create_folder", ref: `new${i}`, name: `N${i}`, parent });
            parent = `new${i}`;
        }
        expect(validatePlan(tree(), ops)).toMatchObject({ ok: false, code: "too_deep" });
    });

    it("has no operation that deletes: an unknown operation is refused", () => {
        expect(validatePlan(t, [{ op: "delete_folder", folder_id: id(1) } as unknown as Op])).toMatchObject({ ok: false, code: "invalid_operation" });
    });
});

describe("rulePlan", () => {
    it("files by name into reused or new top-level folders and leaves the rest where it is", () => {
        const t = tree({
            folders: [folder(1, "Contratos"), folder(2, "Por clasificar", null, "unclassified")],
            documents: [
                doc(1, "Contrato de arrendamiento.pdf", 2),
                doc(2, "Demanda inicial.docx", 2),
                doc(3, "Sentencia 2026.pdf"),
                doc(4, "IMG_0032.jpg", 2),
                doc(5, "Acuse de recibo.pdf", 2),
                doc(6, "Convenio.pdf", 1),
            ],
        });
        const ops = rulePlan(t);
        const creates = ops.filter((o) => o.op === "create_folder").map((o) => (o as { name: string }).name);
        expect(new Set(creates)).toEqual(new Set(["Demanda y contestación", "Notificaciones y acuses", "Resoluciones y acuerdos"]));
        const moves = ops.filter((o) => o.op === "move_document") as { document_id: string; to: string | null }[];
        expect(moves.find((m) => m.document_id === id(101))?.to).toBe(id(1));
        expect(moves.map((m) => m.document_id).sort()).toEqual([id(101), id(102), id(103), id(105)].sort());
        expect(moves.some((m) => m.document_id === id(104))).toBe(false);
        expect(moves.some((m) => m.document_id === id(106))).toBe(false);
        expect(validatePlan(t, ops)).toMatchObject({ ok: true });
    });

    it("is deterministic and proposes nothing for a tidy tree", () => {
        const t = tree({ documents: [doc(1, "Demanda.pdf"), doc(2, "Contrato.pdf")] });
        expect(rulePlan(t)).toEqual(rulePlan(t));
        expect(rulePlan(tree({ folders: [folder(1, "Contratos")], documents: [doc(1, "Contrato.pdf", 1)] }))).toEqual([]);
    });

    it("never touches the index document", () => {
        const t = tree({ documents: [{ ...doc(1, "00 - Índice del asunto.md"), id: INDEX_ID }], indexDocumentId: INDEX_ID });
        expect(rulePlan(t)).toEqual([]);
    });
});

describe("renderPlan", () => {
    it("writes one numbered line per operation, naming folders by their name", () => {
        const t = tree({ folders: [folder(1, "Contratos")], documents: [doc(1, "a.pdf")] });
        const text = renderPlan(t, [
            { op: "create_folder", ref: "new1", name: "Pruebas", parent: null },
            { op: "move_document", document_id: id(101), to: "new1" },
            { op: "rename_document", document_id: id(101), filename: "b.pdf" },
        ]);
        expect(text.split("\n")).toEqual([
            "1. Create folder «Pruebas» at the top level",
            "2. Move «a.pdf» to «Pruebas»",
            "3. Rename «a.pdf» to «b.pdf»",
        ]);
    });
});

describe("renderMatterIndex", () => {
    const t = tree({
        folders: [folder(1, "Contratos"), folder(2, "Anexos", 1), folder(3, "Por clasificar", null, "unclassified")],
        documents: [doc(1, "Raíz.pdf"), doc(2, "Contrato [final].docx", 1), doc(3, "Sin clasificar.pdf", 3)],
    });
    const out = renderMatterIndex(t, { matterName: "Caso Pérez", matterNumber: "CM-12", now: new Date("2026-12-04T12:00:00Z") });

    it("says it is generated and shows the folders and documents with their dates", () => {
        expect(out).toContain("# Índice del asunto: Caso Pérez");
        expect(out).toContain("Generado por LiTT");
        expect(out).toContain("CM-12");
        expect(out).toContain("2026-12-04");
        expect(out).toMatch(/- \*\*Contratos\*\*/);
        expect(out).toMatch(/  - \*\*Anexos\*\*/);
        expect(out).toContain("Raíz.pdf");
        expect(out).toContain("Sin clasificar.pdf");
        expect(out).toContain("2026-11-02");
    });
    it("escapes characters that would change the page and is the same every time", () => {
        expect(out).toContain("Contrato \\[final\\].docx");
        expect(renderMatterIndex(t, { matterName: "Caso Pérez", matterNumber: "CM-12", now: new Date("2026-12-04T12:00:00Z") })).toBe(out);
    });
    it("lists the index document itself nowhere", () => {
        const withIndex = tree({ ...t, documents: [...t.documents, { ...doc(9, "00 - Índice del asunto.md"), id: INDEX_ID }], indexDocumentId: INDEX_ID });
        expect(renderMatterIndex(withIndex, { matterName: "x", matterNumber: null, now: new Date(0) })).not.toContain("Índice del asunto.md");
    });
});
