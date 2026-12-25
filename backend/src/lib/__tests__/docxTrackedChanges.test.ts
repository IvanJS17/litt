import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
    applyTrackedEdits,
    createParser,
    elAttrs,
    elChildren,
    elName,
    extractDocxBodyText,
    extractDocxReadingText,
    extractTrackedChangeIds,
    resolveTrackedChange,
    type XNode,
} from "../docxTrackedChanges";
import { extractDocumentText } from "../extraction/documentText";
import { EXTRACTION_OPS } from "../extraction/ops";

const W_NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/**
 * Build a minimal in-memory .docx: a zip whose word/document.xml wraps the
 * given body XML. No [Content_Types].xml etc. — the module only reads
 * word/document.xml, so this is the smallest fixture that exercises it.
 */
async function makeDocx(bodyXml: string): Promise<Buffer> {
    const zip = new JSZip();
    zip.file(
        "word/document.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<w:document ${W_NS}><w:body>${bodyXml}</w:body></w:document>`,
    );
    return zip.generateAsync({ type: "nodebuffer" });
}

function para(text: string): string {
    return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

async function readDocumentXml(bytes: Buffer): Promise<string> {
    const zip = await JSZip.loadAsync(bytes);
    return zip.file("word/document.xml")!.async("string");
}

describe("applyTrackedEdits on a very large document body", () => {
    const edit = { find: "applies", replace: "governs", context_before: " ", context_after: "." };
    const compressed = async (bodyXml: string) => {
        const zip = await JSZip.loadAsync(await makeDocx(bodyXml));
        return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    };
    const filler = para("Filler text that repeats and therefore compresses to almost nothing. ".repeat(40));

    it("leaves a body above the size budget unedited and says why, without reading it whole", async () => {
        const bytes = await compressed(para("12.10 applies.") + filler.repeat(Math.ceil((9 * 1024 * 1024) / filler.length)));
        expect(bytes.length).toBeLessThan(1024 * 1024);
        const result = await applyTrackedEdits(bytes, [edit, edit]);
        expect(result.changes).toEqual([]);
        expect(result.errors.map((error) => error.index)).toEqual([0, 1]);
        expect(result.errors[0].reason).toMatch(/too large/i);
        expect(result.bytes).toBe(bytes);
    });

    it("still edits a long document under the budget", async () => {
        const bytes = await compressed(para("12.10 applies.") + filler.repeat(Math.ceil((2 * 1024 * 1024) / filler.length)));
        const result = await applyTrackedEdits(bytes, [edit]);
        expect(result.errors).toEqual([]);
        expect(result.changes).toHaveLength(1);
    });
});

describe("extractDocxBodyText", () => {
    it("joins paragraph texts with newlines", async () => {
        const bytes = await makeDocx(para("First paragraph.") + para("Second."));
        await expect(extractDocxBodyText(bytes)).resolves.toBe(
            "First paragraph.\nSecond.",
        );
    });

    it("preserves numeric-looking text through an unrelated edit", async () => {
        const bytes = await makeDocx(
            `<w:p>` +
                `<w:r><w:t>12.10</w:t></w:r>` +
                `<w:r><w:t> applies.</w:t></w:r>` +
                `</w:p>`,
        );
        const result = await applyTrackedEdits(bytes, [
            {
                find: "applies",
                replace: "governs",
                context_before: " ",
                context_after: ".",
            },
        ]);

        expect(result.errors).toEqual([]);
        expect(await readDocumentXml(result.bytes)).toContain("<w:t>12.10</w:t>");
        await expect(extractDocxBodyText(result.bytes)).resolves.toBe(
            "12.10 governs.",
        );
        await expect(extractDocxBodyText(bytes)).resolves.toBe("12.10 applies.");
    });

    it("uses the accepted view: w:ins text included, w:del text excluded", async () => {
        const bytes = await makeDocx(
            `<w:p>` +
                `<w:r><w:t xml:space="preserve">Keep </w:t></w:r>` +
                `<w:ins w:id="1"><w:r><w:t>added</w:t></w:r></w:ins>` +
                `<w:del w:id="2"><w:r><w:delText>removed</w:delText></w:r></w:del>` +
                `</w:p>`,
        );
        await expect(extractDocxBodyText(bytes)).resolves.toBe("Keep added");
    });

    it("returns an empty string when word/document.xml is missing", async () => {
        const zip = new JSZip();
        zip.file("other.txt", "not a docx");
        const bytes = await zip.generateAsync({ type: "nodebuffer" });
        await expect(extractDocxBodyText(bytes)).resolves.toBe("");
    });
});

describe("applyTrackedEdits", () => {
    it("emits a w:del/w:ins pair for a replacement and reports the change", async () => {
        const bytes = await makeDocx(para("The fee is ten dollars."));
        const result = await applyTrackedEdits(bytes, [
            {
                find: "ten dollars",
                replace: "five dollars",
                context_before: "The fee is ",
                context_after: ".",
            },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.changes).toHaveLength(1);
        const change = result.changes[0];
        expect(change.deletedText).toBe("ten");
        expect(change.insertedText).toBe("five");
        expect(change.delId).toBeDefined();
        expect(change.insId).toBeDefined();

        const xml = await readDocumentXml(result.bytes);
        expect(xml).toContain("<w:del");
        expect(xml).toContain("<w:ins");
        expect(xml).toContain(`w:author="LiTT"`);
        expect(xml).toContain("<w:delText");

        // Accepted view of the output shows the replacement applied.
        await expect(extractDocxBodyText(result.bytes)).resolves.toBe(
            "The fee is five dollars.",
        );
    });

    it("trims common prefix/suffix so only the changed span is tracked", async () => {
        const bytes = await makeDocx(para("Payment due in 30 days."));
        const result = await applyTrackedEdits(bytes, [
            {
                find: "Payment due in 30 days",
                replace: "Payment due in 45 days",
                context_before: "",
                context_after: "",
            },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.changes[0].deletedText).toBe("30");
        expect(result.changes[0].insertedText).toBe("45");
    });

    it("honours a custom author", async () => {
        const bytes = await makeDocx(para("Hello world."));
        const result = await applyTrackedEdits(
            bytes,
            [{ find: "world", replace: "there", context_before: "", context_after: "" }],
            { author: "Reviewer" },
        );
        const xml = await readDocumentXml(result.bytes);
        expect(xml).toContain(`w:author="Reviewer"`);
    });

    it("supports a pure insertion anchored on context_before", async () => {
        const bytes = await makeDocx(para("Hello world."));
        const result = await applyTrackedEdits(bytes, [
            {
                find: "",
                replace: "brave ",
                context_before: "Hello ",
                context_after: "",
            },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.changes[0].delId).toBeUndefined();
        expect(result.changes[0].insId).toBeDefined();
        await expect(extractDocxBodyText(result.bytes)).resolves.toBe(
            "Hello brave world.",
        );
    });

    it("supports a pure deletion (empty replace)", async () => {
        const bytes = await makeDocx(para("Hello cruel world."));
        const result = await applyTrackedEdits(bytes, [
            {
                find: "cruel ",
                replace: "",
                context_before: "Hello ",
                context_after: "world",
            },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.changes[0].delId).toBeDefined();
        expect(result.changes[0].insId).toBeUndefined();
        await expect(extractDocxBodyText(result.bytes)).resolves.toBe(
            "Hello world.",
        );
    });

    it("numbers new tracked changes above the existing max w:id", async () => {
        const bytes = await makeDocx(
            `<w:p><w:ins w:id="7"><w:r><w:t>Existing insertion. </w:t></w:r></w:ins>` +
                `<w:r><w:t xml:space="preserve">Plain text.</w:t></w:r></w:p>`,
        );
        const result = await applyTrackedEdits(bytes, [
            {
                find: "Plain",
                replace: "Simple",
                context_before: "",
                context_after: " text.",
            },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.changes[0].delId).toBe("8");
        expect(result.changes[0].insId).toBe("9");
    });

    it("reports an error for a find that is not in the document", async () => {
        const bytes = await makeDocx(para("Hello world."));
        const result = await applyTrackedEdits(bytes, [
            {
                find: "goodbye",
                replace: "farewell",
                context_before: "",
                context_after: "",
            },
        ]);
        expect(result.changes).toEqual([]);
        expect(result.errors).toEqual([
            { index: 0, reason: expect.stringContaining("Could not locate") },
        ]);
        // The document itself is returned intact.
        await expect(extractDocxBodyText(result.bytes)).resolves.toBe(
            "Hello world.",
        );
    });

    it("reports an ambiguous match instead of guessing", async () => {
        const bytes = await makeDocx(para("alpha beta alpha"));
        const result = await applyTrackedEdits(bytes, [
            { find: "alpha", replace: "gamma", context_before: "", context_after: "" },
        ]);
        expect(result.changes).toEqual([]);
        expect(result.errors).toEqual([
            { index: 0, reason: expect.stringContaining("Ambiguous match") },
        ]);
    });

    it("rejects empty edits and uncontexted pure insertions", async () => {
        const bytes = await makeDocx(para("Hello world."));
        const result = await applyTrackedEdits(bytes, [
            { find: "", replace: "", context_before: "", context_after: "" },
            { find: "", replace: "orphan", context_before: "", context_after: "" },
        ]);
        expect(result.changes).toEqual([]);
        expect(result.errors).toEqual([
            { index: 0, reason: "Empty edit." },
            {
                index: 1,
                reason: "Pure insertion requires context_before or context_after.",
            },
        ]);
    });

    it("throws when word/document.xml is missing from the archive", async () => {
        const zip = new JSZip();
        zip.file("other.txt", "not a docx");
        const bytes = await zip.generateAsync({ type: "nodebuffer" });
        await expect(applyTrackedEdits(bytes, [])).rejects.toThrow(
            "document.xml missing from docx",
        );
    });

    it("rejects bytes that are not a zip archive at all", async () => {
        await expect(
            applyTrackedEdits(Buffer.from("plainly not a zip"), []),
        ).rejects.toThrow();
    });
});

/** Counts the bytes read from the body part of every package loaded while it runs. */
function countBodyBytesRead() {
    const original = JSZip.loadAsync.bind(JSZip);
    const state = { streams: 0, bytes: 0 };
    const spy = vi.spyOn(JSZip, "loadAsync").mockImplementation((async (...args: Parameters<typeof JSZip.loadAsync>) => {
        const zip = await original(...args);
        const entry = zip.file("word/document.xml") as unknown as { internalStream(type: string): { on(event: string, fn: (chunk: Buffer) => void): unknown } };
        const internalStream = entry.internalStream.bind(entry);
        entry.internalStream = (type: string) => {
            state.streams += 1;
            const stream = internalStream(type);
            stream.on("data", (chunk) => { state.bytes += chunk.byteLength; });
            return stream;
        };
        return zip;
    }) as typeof JSZip.loadAsync);
    return { state, restore: () => spy.mockRestore() };
}

describe("tracked changes cover whole words and figures", () => {
    const PLAIN = "El plazo vence el 30 de noviembre de 2026";
    const BOLD = " y cubre la entrega de los proyectos. El proyecto sigue vigente.";
    const original = () =>
        makeDocx(
            `<w:p><w:r><w:t xml:space="preserve">${PLAIN}</w:t><w:tab/></w:r>` +
                `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${BOLD}</w:t></w:r></w:p>`,
        );

    it("strikes and inserts whole words, and rejecting gives back the original exactly", async () => {
        const result = await applyTrackedEdits(await original(), [
            { find: "30 de noviembre de 2026", replace: "23 de diciembre de 2026", context_before: "vence el ", context_after: "" },
            { find: "de los proyectos", replace: "del proyecto Alfa", context_before: "entrega ", context_after: "." },
            { find: "proyecto", replace: "proyectos", context_before: "El ", context_after: " sigue" },
        ]);

        expect(result.errors).toEqual([]);
        const made = [
            ["30 de noviembre", "23 de diciembre"],
            ["de los proyectos", "del proyecto Alfa"],
            ["proyecto", "proyectos"],
        ];
        expect(result.changes.map((c) => [c.deletedText, c.insertedText])).toEqual(made);
        expect(result.changes.map((c) => [c.displayDeleted, c.displayInserted])).toEqual(made);
        const xml = await readDocumentXml(result.bytes);
        const marked = (tag: string, text: string) =>
            [...xml.matchAll(new RegExp(`<w:${tag} [^>]*>.*?</w:${tag}>`, "g"))].map((m) =>
                [...m[0].matchAll(new RegExp(`<w:${text}[^>]*>([^<]*)</w:${text}>`, "g"))].map((t) => t[1]).join(""),
            );
        expect(marked("del", "delText")).toEqual(made.map(([deleted]) => deleted));
        expect(marked("ins", "t")).toEqual(made.map(([, inserted]) => inserted));

        const ids = result.changes.flatMap((c) => [c.delId!, c.insId!]);
        /** The text as it reads, with a tab character where the tab sits. */
        const shown = async (docx: Buffer) =>
            [...(await readDocumentXml(docx)).matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/?>/g)].map((m) => m[1] ?? "\t").join("");
        const rejected = await resolveTrackedChange(result.bytes, ids, "reject");
        await expect(extractDocxBodyText(rejected.bytes)).resolves.toBe(PLAIN + BOLD);
        expect(await shown(rejected.bytes)).toBe(`${PLAIN}\t${BOLD}`);
        const accepted = await resolveTrackedChange(result.bytes, ids, "accept");
        const decided = "El plazo vence el 23 de diciembre de 2026";
        const rest = " y cubre la entrega del proyecto Alfa. El proyectos sigue vigente.";
        await expect(extractDocxBodyText(accepted.bytes)).resolves.toBe(decided + rest);
        expect(await shown(accepted.bytes)).toBe(`${decided}\t${rest}`);
    });

    it("keeps a footnote reference that shares the run with the widened word, once and in place", async () => {
        const bytes = await makeDocx(
            '<w:p><w:r><w:t xml:space="preserve">El proyecto</w:t><w:footnoteReference w:id="1"/><w:t xml:space="preserve"> sigue vigente.</w:t></w:r></w:p>',
        );
        /** The text as it reads, with «[1]» where the reference sits. */
        const shown = async (docx: Buffer) =>
            [...(await readDocumentXml(docx)).matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:footnoteReference /g)].map((m) => m[1] ?? "[1]").join("");

        const result = await applyTrackedEdits(bytes, [{ find: "proyecto", replace: "proyectos", context_before: "El ", context_after: "" }]);

        const ids = result.changes.flatMap((c) => [c.delId!, c.insId!].filter(Boolean));
        const rejected = await resolveTrackedChange(result.bytes, ids, "reject");
        const accepted = await resolveTrackedChange(result.bytes, ids, "accept");
        expect({
            references: (await readDocumentXml(result.bytes)).split("<w:footnoteReference ").length - 1,
            rejected: await shown(rejected.bytes),
            accepted: await shown(accepted.bytes),
            changes: result.changes.map((c) => [c.deletedText, c.insertedText]),
        }).toEqual({
            references: 1,
            rejected: "El proyecto[1] sigue vigente.",
            accepted: "El proyectos[1] sigue vigente.",
            changes: [["proyecto", "proyectos"]],
        });
    });

    it('changes every appearance with occurrence "all", and only the second with 2', async () => {
        const line = "La Parte A paga en diez días.";
        const bytes = await makeDocx(para(line) + para(line) + para(line));
        const edit = { find: "diez", replace: "quince", context_before: "en ", context_after: " días" };

        const every = await applyTrackedEdits(bytes, [{ ...edit, occurrence: "all" as const }]);
        expect(every.errors).toEqual([]);
        expect(every.changes).toHaveLength(3);
        expect(new Set(every.changes.map((c) => c.id)).size).toBe(3);

        const second = await applyTrackedEdits(bytes, [{ ...edit, occurrence: 2 }]);
        expect(second.changes).toHaveLength(1);
        await expect(extractDocxBodyText(second.bytes)).resolves.toBe(
            [line, line.replace("diez", "quince"), line].join("\n"),
        );
    });

    it('writes nothing when occurrence "all" would make more changes than one call may, and says how many there were', async () => {
        const bytes = await makeDocx(para("La Parte A paga en diez días.").repeat(4));

        const result = await applyTrackedEdits(
            bytes,
            [{ find: "diez", replace: "quince", context_before: "en ", context_after: " días", occurrence: "all" }],
            { maxChanges: 3 },
        );

        expect(result.changes).toEqual([]);
        expect(result.bytes).toBe(bytes);
        expect(result.errors).toEqual([{ index: 0, reason: expect.stringContaining("would make 4 changes") }]);
    });
});

describe("accepting, rejecting and listing tracked changes on a very large document body", () => {
    const filler = para("Filler text that repeats and therefore compresses to almost nothing. ".repeat(40));
    const BUDGET = 8 * 1024 * 1024;
    const largeBody = (megabytes: number) => para("12.10 applies.") + filler.repeat(Math.ceil((megabytes * 1024 * 1024) / filler.length));
    const compressed = async (bodyXml: string) => {
        const zip = await JSZip.loadAsync(await makeDocx(bodyXml));
        return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    };
    /** A package whose two zip headers declare 1,000 bytes for a body that inflates far past that. */
    const lying = async (megabytes: number) => {
        const bytes = Buffer.from(await compressed(largeBody(megabytes)));
        const name = Buffer.from("word/document.xml");
        let patched = 0;
        for (let i = 0; i < bytes.length - 46; i++) {
            if (bytes.readUInt32LE(i) === 0x04034b50 && bytes.subarray(i + 30, i + 30 + name.length).equals(name)) { bytes.writeUInt32LE(1000, i + 22); patched++; }
            if (bytes.readUInt32LE(i) === 0x02014b50 && bytes.subarray(i + 46, i + 46 + name.length).equals(name)) { bytes.writeUInt32LE(1000, i + 24); patched++; }
        }
        expect(patched).toBe(2);
        return bytes;
    };

    it.each(["accept", "reject"] as const)("%s leaves a body above the size budget alone and reads none of it", async (mode) => {
        const bytes = await compressed(largeBody(9));
        expect(bytes.length).toBeLessThan(1024 * 1024);
        const counter = countBodyBytesRead();
        try {
            const resolved = await resolveTrackedChange(bytes, ["1", "2"], mode);
            expect(resolved).toEqual({ bytes, found: false, foundIds: [], tooLarge: true });
            expect(counter.state.bytes).toBe(0);
        } finally {
            counter.restore();
        }
    });

    it.each(["accept", "reject"] as const)("%s stops reading a package that declares a small body but inflates past the budget", async (mode) => {
        const bytes = await lying(20);
        const counter = countBodyBytesRead();
        try {
            const resolved = await resolveTrackedChange(bytes, ["1", "2"], mode);
            expect(resolved).toEqual({ bytes, found: false, foundIds: [], tooLarge: true });
            expect(counter.state.streams).toBe(1);
            expect(counter.state.bytes).toBeGreaterThan(BUDGET);
            expect(counter.state.bytes).toBeLessThan(BUDGET + 4 * 1024 * 1024);
        } finally {
            counter.restore();
        }
    });

    it("listing the changes of a body above the budget refuses it, however the package declares its size", async () => {
        await expect(extractTrackedChangeIds(await compressed(largeBody(9)))).rejects.toThrow(/too large to edit/i);
        const counter = countBodyBytesRead();
        try {
            await expect(extractTrackedChangeIds(await lying(20))).rejects.toThrow(/too large to edit/i);
            expect(counter.state.bytes).toBeLessThan(BUDGET + 4 * 1024 * 1024);
        } finally {
            counter.restore();
        }
    });

    it("still resolves a long body under the budget", async () => {
        const base = await compressed(para("The fee is ten dollars.") + filler.repeat(Math.ceil((2 * 1024 * 1024) / filler.length)));
        const applied = await applyTrackedEdits(base, [{ find: "ten", replace: "twenty", context_before: "The fee is ", context_after: " dollars" }]);
        const { delId, insId } = applied.changes[0];
        const resolved = await resolveTrackedChange(applied.bytes, [delId!, insId!], "accept");
        expect(resolved.found).toBe(true);
        expect(resolved.tooLarge).toBeUndefined();
        await expect(extractTrackedChangeIds(resolved.bytes)).resolves.toEqual([]);
    });
});

describe("resolveTrackedChange with the ids of several changes at once", () => {
    const run = (id: string, text: string) => `<w:ins w:id="${id}" w:author="LiTT" w:date="2026-12-01T00:00:00Z"><w:r><w:t>${text}</w:t></w:r></w:ins>`;
    const mark = (id: string) => `<w:pPr><w:rPr><w:ins w:id="${id}" w:author="LiTT" w:date="2026-12-01T00:00:00Z"/></w:rPr></w:pPr>`;
    it("decides every change in one pass, reports the ids it found, and leaves the others alone", async () => {
        const bytes = await makeDocx(
            para("Uno.") +
                `<w:p>${mark("11")}${run("10", "Nueva cláusula.")}</w:p>` +
                `<w:p>${run("20", "Texto ")}<w:r><w:t>propuesto.</w:t></w:r></w:p>` +
                `<w:p>${run("30", "No se decide.")}</w:p>`,
        );
        const accepted = await resolveTrackedChange(bytes, ["11", "20", "99"], "accept");
        expect(accepted.found).toBe(true);
        expect([...accepted.foundIds].sort()).toEqual(["11", "20"]);
        const xml = await readDocumentXml(accepted.bytes);
        expect(xml).toContain("Nueva cláusula.");
        expect(xml).not.toContain('w:id="11"');
        expect(xml).not.toContain('w:id="10"');
        expect(xml).not.toContain('w:id="20"');
        expect(xml).toContain('w:id="30"');
        const rejected = await resolveTrackedChange(bytes, ["11", "20"], "reject");
        const back = await readDocumentXml(rejected.bytes);
        expect(back).not.toContain("Nueva cláusula.");
        expect(back).not.toContain("Texto ");
        expect(back).toContain("No se decide.");
    });
    it("565-W1: the mark of an inserted paragraph and the words inside it, named together, are both decided", async () => {
        const bytes = await makeDocx(para("Uno.") + `<w:p>${mark("11")}${run("10", "Nueva cláusula.")}</w:p>`);
        const accepted = await resolveTrackedChange(bytes, ["11", "10"], "accept");
        expect([...accepted.foundIds].sort()).toEqual(["10", "11"]);
        const xmlA = await readDocumentXml(accepted.bytes);
        expect(xmlA).toContain("Nueva cláusula.");
        expect(xmlA).not.toMatch(/w:id="1[01]"/);
        const rejected = await resolveTrackedChange(bytes, ["11", "10"], "reject");
        expect([...rejected.foundIds].sort()).toEqual(["10", "11"]);
        expect(await readDocumentXml(rejected.bytes)).not.toContain("Nueva cláusula.");
    });
    it("a change of the OTHER kind inside a kept paragraph, asked by its id, is decided like any change", async () => {
        const del = '<w:del w:id="12" w:author="X" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>viejo</w:delText></w:r></w:del>';
        const bytes = await makeDocx(`<w:p>${mark("11")}${run("10", "Nueva.")}${del}</w:p>`);
        const accepted = await resolveTrackedChange(bytes, ["11", "12"], "accept");
        expect([...accepted.foundIds].sort()).toEqual(["11", "12"]);
        const xml = await readDocumentXml(accepted.bytes);
        expect(xml).not.toContain('w:id="12"');
        expect(xml).not.toContain("viejo");
    });
    it("finds nothing when none of the ids is in the file", async () => {
        const out = await resolveTrackedChange(await makeDocx(para("Uno.")), ["1", "2"], "accept");
        expect(out).toMatchObject({ found: false, foundIds: [] });
    });
});

describe("resolveTrackedChange", () => {
    /** Apply one replace edit and return the output bytes + w:ids. */
    async function trackedFixture() {
        const bytes = await makeDocx(para("The fee is ten dollars."));
        const applied = await applyTrackedEdits(bytes, [
            {
                find: "ten",
                replace: "twenty",
                context_before: "The fee is ",
                context_after: " dollars",
            },
        ]);
        expect(applied.errors).toEqual([]);
        const { delId, insId } = applied.changes[0];
        return { bytes: applied.bytes, delId: delId!, insId: insId! };
    }

    it("accept collapses the change to the new text", async () => {
        const { bytes, delId, insId } = await trackedFixture();
        const resolved = await resolveTrackedChange(bytes, [delId, insId], "accept");
        expect(resolved.found).toBe(true);
        await expect(extractDocxBodyText(resolved.bytes)).resolves.toBe(
            "The fee is twenty dollars.",
        );
        await expect(extractTrackedChangeIds(resolved.bytes)).resolves.toEqual([]);
    });

    it("reject restores the original text, converting w:delText back to w:t", async () => {
        const { bytes, delId, insId } = await trackedFixture();
        const resolved = await resolveTrackedChange(bytes, [delId, insId], "reject");
        expect(resolved.found).toBe(true);
        await expect(extractDocxBodyText(resolved.bytes)).resolves.toBe(
            "The fee is ten dollars.",
        );
        await expect(extractTrackedChangeIds(resolved.bytes)).resolves.toEqual([]);
        const xml = await readDocumentXml(resolved.bytes);
        expect(xml).not.toContain("w:delText");
    });

    it("returns found=false and leaves the document alone for unknown ids", async () => {
        const { bytes } = await trackedFixture();
        const resolved = await resolveTrackedChange(bytes, ["999"], "accept");
        expect(resolved.found).toBe(false);
        await expect(extractTrackedChangeIds(resolved.bytes)).resolves.toHaveLength(2);
    });
});

describe("extractTrackedChangeIds", () => {
    it("lists w:ins/w:del wrappers in document order", async () => {
        const bytes = await makeDocx(
            `<w:p>` +
                `<w:ins w:id="3"><w:r><w:t>a</w:t></w:r></w:ins>` +
                `<w:del w:id="5"><w:r><w:delText>b</w:delText></w:r></w:del>` +
                `<w:ins w:id="9"><w:r><w:t>c</w:t></w:r></w:ins>` +
                `</w:p>`,
        );
        await expect(extractTrackedChangeIds(bytes)).resolves.toEqual([
            { kind: "ins", w_id: "3" },
            { kind: "del", w_id: "5" },
            { kind: "ins", w_id: "9" },
        ]);
    });

    it("returns [] when word/document.xml is missing", async () => {
        const zip = new JSZip();
        zip.file("other.txt", "not a docx");
        const bytes = await zip.generateAsync({ type: "nodebuffer" });
        await expect(extractTrackedChangeIds(bytes)).resolves.toEqual([]);
    });
});

describe("pure-insertion anchoring work", () => {
    it("finds the insertion point without comparing context at every character", async () => {
        // Before: every position of every paragraph sliced and compared the
        // context (two substring copies per character, per strategy). Count
        // slices taken of the long paragraph's normalized text.
        const filler = "lorem ipsum dolor sit amet ".repeat(800);
        const body = `${filler}ANCHOR here.${filler}`;
        const bytes = await makeDocx(para(body));
        const original = String.prototype.slice;
        let longSlices = 0;
        String.prototype.slice = function (this: string, ...args: [number?, number?]) {
            if (this.length >= filler.length) longSlices++;
            return original.apply(this, args);
        };
        let result;
        try {
            result = await applyTrackedEdits(bytes, [
                { find: "", replace: " NEW", context_before: "ANCHOR", context_after: " here." },
            ]);
        } finally {
            String.prototype.slice = original;
        }
        expect(result.errors).toEqual([]);
        expect(result.changes).toHaveLength(1);
        expect(longSlices).toBeLessThan(50);

        // The verdicts the per-position scan produced must not change.
        const small = await makeDocx(para("a. b. a. c."));
        const ambiguous = await applyTrackedEdits(small, [
            { find: "", replace: "X", context_before: "a.", context_after: "" },
        ]);
        expect(ambiguous.errors[0]?.reason).toMatch(/^Ambiguous/);
        const unique = await applyTrackedEdits(small, [
            { find: "", replace: "X", context_before: "a.", context_after: " c." },
        ]);
        expect(unique.errors).toEqual([]);
        expect(unique.changes).toHaveLength(1);
    });
});

describe("read-and-editable matching work", () => {
    it("normalizes a paragraph with a link once, and walks the places as read once, however many match", async () => {
        const times = 500;
        const text = "abc ".repeat(times);
        const bytes = await makeDocx(`<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r><w:hyperlink w:anchor="uno"><w:r><w:t>enlace</w:t></w:r></w:hyperlink></w:p>`);
        const replace = String.prototype.replace;
        const some = Array.prototype.some;
        let wholeReplaces = 0;
        let compared = 0;
        String.prototype.replace = function (this: string, ...args: unknown[]) {
            if (this.length === text.length) wholeReplaces++;
            return Reflect.apply(replace, this, args);
        } as typeof replace;
        // Only the places found in the text as read: those are the {start, end} ranges.
        Array.prototype.some = function (this: unknown[], test: Parameters<typeof some>[0], self?: unknown) {
            return some.call(this, (...item) => {
                const [place] = item;
                if (typeof place === "object" && place !== null && "start" in place) compared++;
                return test.apply(self, item);
            });
        };
        let result;
        try {
            result = await applyTrackedEdits(bytes, [{ find: "", replace: "X", context_before: "abc", context_after: "", occurrence: "all" }]);
        } finally {
            String.prototype.replace = replace;
            Array.prototype.some = some;
        }
        expect(result.errors).toEqual([]);
        expect(result.changes).toHaveLength(times);
        expect(wholeReplaces).toBeLessThan(50);
        expect(compared).toBeLessThan(20 * times);
    });
});

describe("paragraph flattening work", () => {
    it("reads body text without building per-character run maps", async () => {
        // extractDocxBodyText (every DOCX read, index and playbook source)
        // needs only the text. Before, flattening pushed three boxed numbers
        // per character into maps that only an edited paragraph uses.
        const text = "x".repeat(40_000);
        const bytes = await makeDocx(para(text) + para("short"));
        const original = Array.prototype.push;
        let pushes = 0;
        Array.prototype.push = function (this: unknown[], ...items: unknown[]) {
            pushes++;
            return original.apply(this, items);
        };
        let extracted;
        try {
            extracted = await extractDocxBodyText(bytes);
        } finally {
            Array.prototype.push = original;
        }
        expect(extracted).toBe(`${text}\nshort`);
        expect(pushes).toBeLessThan(1_000);
    });
});

describe("a tracked edit keeps everything it does not change", () => {
    const by = 'w:author="Parte B" w:date="2026-01-01T00:00:00Z"';
    const run = (text: string, rPr = "") => `<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r>`;
    const theirs = (inner: string) => `<w:ins w:id="5" ${by}>${inner}</w:ins>`;
    const link = `<w:hyperlink w:anchor="uno">${run("cláusula octava")}</w:hyperlink>`;
    const fieldMark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"></w:fldChar></w:r>`;
    const field =
        fieldMark("begin") + '<w:r><w:instrText xml:space="preserve"> REF uno </w:instrText></w:r>' + fieldMark("separate") + run("cláusula octava") + fieldMark("end");
    const around = (middle: string) => `<w:p>${run("El precio de la ")}${middle}${run(" se paga hoy.")}</w:p>`;
    const paragraphsOf = async (bytes: Buffer) => (await readDocumentXml(bytes)).match(/<w:p>.*?<\/w:p>/g)!;
    /**
     * Each piece of text and element of the body, in order, with the tracked changes and the formatting
     * over it: the same list however the text is cut into runs.
     */
    const shown = async (bytes: Buffer) => {
        const out: string[] = [];
        const visit = (node: XNode, over: string) => {
            const name = elName(node);
            if (!name || name === "w:rPr" || name === "w:pPr") return;
            const kids = elChildren(node);
            if (name === "w:t" || name === "w:delText") {
                const text = kids.map((kid) => String(kid["#text"])).join("");
                const last = out[out.length - 1];
                const head = `${over} ${name}:`;
                if (last?.startsWith(head)) out[out.length - 1] = last + text;
                else out.push(head + text);
                return;
            }
            if (name === "w:ins" || name === "w:del") {
                const mark = `${name}#${elAttrs(node)["@_w:id"]}(${elAttrs(node)["@_w:author"]})`;
                for (const kid of kids) visit(kid, `${over} ${mark}`);
                return;
            }
            if (name === "w:r") {
                const bold = kids.some((kid) => elName(kid) === "w:rPr") ? " bold" : "";
                for (const kid of kids) visit(kid, over + bold);
                return;
            }
            if (name !== "w:document" && name !== "w:body" && name !== "w:p") out.push(`${over} <${name}>`);
            for (const kid of kids) visit(kid, over);
        };
        for (const node of createParser().parse(await readDocumentXml(bytes)) as XNode[]) visit(node, "");
        return out;
    };
    const idsOf = (changes: { delId?: string; insId?: string }[]) =>
        changes.flatMap((change) => [change.delId, change.insId]).filter((id): id is string => !!id);

    it("changes a word of another person's insertion and leaves the rest of it pending, theirs", async () => {
        const bytes = await makeDocx(`<w:p>${theirs(run("El precio de la renta ") + run("se paga hoy.", "<w:rPr><w:b/></w:rPr>"))}</w:p>`);

        const result = await applyTrackedEdits(bytes, [{ find: "precio", replace: "costo", context_before: "El ", context_after: " de" }]);

        const rejected = await resolveTrackedChange(result.bytes, idsOf(result.changes), "reject");
        expect(await shown(rejected.bytes)).toEqual(await shown(bytes));
        const accepted = await resolveTrackedChange(result.bytes, idsOf(result.changes), "accept");
        await expect(extractDocxBodyText(accepted.bytes)).resolves.toBe("El costo de la renta se paga hoy.");
    });

    it("leaves a link where it is when one call changes the text on both sides of it", async () => {
        const bytes = await makeDocx(around(link));

        const result = await applyTrackedEdits(bytes, [
            { find: "precio", replace: "costo", context_before: "El ", context_after: "" },
            { find: "hoy", replace: "mañana", context_before: "paga ", context_after: "" },
        ]);

        expect(result.errors).toEqual([]);
        const rejected = await resolveTrackedChange(result.bytes, idsOf(result.changes), "reject");
        expect(await shown(rejected.bytes)).toEqual(await shown(bytes));
    });

    it("refuses a change across a link or a field, says why, and still applies the other edits", async () => {
        const bytes = await makeDocx(around(link) + around(field) + para("La renta vence hoy."));

        const result = await applyTrackedEdits(bytes, [
            { find: "precio de la  se paga", replace: "costo de la se cobra", context_before: "El ", context_after: "" },
            { find: "la cláusula octava se", replace: "el anexo se", context_before: "de ", context_after: "", paragraph: 2 },
            { find: "vence", replace: "termina", context_before: "renta ", context_after: "" },
        ]);

        expect(result.errors).toEqual([
            { index: 0, reason: expect.stringMatching(/across a link.*one edit for the text before it and another for the text after it/) },
            { index: 1, reason: expect.stringMatching(/across a field.*one edit for the text before it and another for the text after it/) },
        ]);
        expect(result.changes.map((change) => change.editIndex)).toEqual([2]);
        expect((await paragraphsOf(result.bytes)).slice(0, 2)).toEqual((await paragraphsOf(bytes)).slice(0, 2));
    });

    it("keeps another person's pending deletion that sits in the middle of a change", async () => {
        const bytes = await makeDocx(
            `<w:p>${run("El precio ")}<w:del w:id="7" ${by}><w:r><w:delText xml:space="preserve">viejo </w:delText></w:r></w:del>${run("se paga hoy.")}</w:p>`,
        );

        const result = await applyTrackedEdits(bytes, [{ find: "precio se paga", replace: "costo se cobra", context_before: "El ", context_after: "" }]);

        const rejected = await resolveTrackedChange(result.bytes, idsOf(result.changes), "reject");
        expect(await shown(rejected.bytes)).toEqual(await shown(bytes));
    });

    it("decides both parts of an insertion split around new text by its id", async () => {
        const bytes = await makeDocx(`<w:p>${run("Uno. ")}${theirs(run("El precio se paga hoy."))}</w:p>`);
        const result = await applyTrackedEdits(bytes, [{ find: "precio", replace: "costo", context_before: "El ", context_after: "" }]);
        expect((await extractTrackedChangeIds(result.bytes)).filter((mark) => mark.w_id === "5")).toHaveLength(2);

        const accepted = await resolveTrackedChange(result.bytes, ["5"], "accept");
        const rejected = await resolveTrackedChange(result.bytes, ["5"], "reject");

        expect((await extractTrackedChangeIds(accepted.bytes)).map((mark) => mark.w_id)).not.toContain("5");
        await expect(extractDocxBodyText(accepted.bytes)).resolves.toBe("Uno. El costo se paga hoy.");
        await expect(extractDocxBodyText(rejected.bytes)).resolves.toBe("Uno. costo");
    });
});

describe("text inside links, content controls, fields and moved text", () => {
    const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const by = 'w:author="Parte B" w:date="2026-01-01T00:00:00Z"';
    const deleted = `<w:del w:id="3" ${by}><w:r><w:delText>borrado</w:delText></w:r></w:del>`;
    const body =
        `<w:p>${run("Uno ")}<w:hyperlink w:anchor="alfa">${run("en enlace")}${deleted}</w:hyperlink>` +
        `${run(" dos ")}<w:sdt><w:sdtPr/><w:sdtContent>${run("en control")}</w:sdtContent></w:sdt>` +
        `${run(" tres ")}<w:fldSimple w:instr=" REF alfa ">${run("en campo")}</w:fldSimple>` +
        `${run(" cuatro ")}<w:moveTo w:id="4" ${by}>${run("movido aquí")}</w:moveTo>` +
        `<w:moveFrom w:id="5" ${by}>${run("movido de aquí")}</w:moveFrom>` +
        `<mc:AlternateContent><mc:Choice Requires="x">${run(".")}</mc:Choice><mc:Fallback>${run(".")}</mc:Fallback></mc:AlternateContent></w:p>`;
    const read = "Uno en enlace dos en control tres en campo cuatro movido aquí.";

    it("is read in its place, and stays out of the text that edits are located in", async () => {
        const bytes = await makeDocx(body);
        const raw = Uint8Array.from(bytes).buffer;

        await expect(extractDocumentText(raw, "docx")).resolves.toMatchObject({ text: read });
        await expect(EXTRACTION_OPS.docxText(raw)).resolves.toBe(read);
        await expect(extractDocxReadingText(bytes)).resolves.toBe(read);
        // The last period is inside mc:AlternateContent: read, not editable.
        await expect(extractDocxBodyText(bytes)).resolves.toBe("Uno  dos  tres  cuatro ");
    });

    it("says why an edit cannot rewrite it, and writes nothing", async () => {
        const bytes = await makeDocx(body);
        const edit = (find: string) => ({ find, replace: "otro texto", context_before: "", context_after: "" });

        const result = await applyTrackedEdits(bytes, [edit("en enlace"), edit("en ninguna parte")]);

        expect(result.changes).toEqual([]);
        expect(result.errors).toEqual([
            { index: 0, reason: expect.stringMatching(/inside a link, a content control, a field or moved text.*one edit for each side/) },
            { index: 1, reason: expect.stringContaining("Could not locate") },
        ]);
        // The same as a call that asks for nothing.
        expect(await readDocumentXml(result.bytes)).toBe(await readDocumentXml((await applyTrackedEdits(bytes, [])).bytes));
    });
});

describe("an edit changes only the place that was pointed at", () => {
    const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const link = (text: string) => `<w:hyperlink w:anchor="alfa">${run(text)}</w:hyperlink>`;
    const p = (inner: string) => `<w:p>${inner}</w:p>`;
    const near = p(run("La renta se ajusta según la ") + link("cláusula octava") + run(" cada año."));
    const far = p(run("Conforme a la cláusula octava, el pago vence hoy."));
    const edit = (find: string, replace: string, context_before = "", context_after = "") => ({ find, replace, context_before, context_after });
    const paragraphsOf = async (bytes: Buffer) => (await readDocumentXml(bytes)).match(/<w:p>.*?<\/w:p>/g)!;
    const changed = async (before: Buffer, after: Buffer) => {
        const old = await paragraphsOf((await applyTrackedEdits(before, [])).bytes);
        return (await paragraphsOf(after)).flatMap((xml, i) => (xml === old[i] ? [] : [i + 1]));
    };
    const enclosed = /is inside a link, a content control, a field or moved text/;

    it("refuses one that is inside a link, not changing the same words elsewhere", async () => {
        const bytes = await makeDocx(near + far);

        const result = await applyTrackedEdits(bytes, [edit("cláusula octava", "cláusula novena", "según la ", " cada año")]);

        expect(result.errors).toEqual([{ index: 0, reason: expect.stringMatching(enclosed) }]);
        expect(await changed(bytes, result.bytes)).toEqual([]);
    });

    it("finds by a context that is inside a link the place that context names", async () => {
        const bytes = await makeDocx(
            p(link("cláusula octava") + run(" se paga hoy.")) + p(run("La cláusula octava se paga siempre.")),
        );

        const result = await applyTrackedEdits(bytes, [edit("se paga", "se cobra", "cláusula octava ", " hoy")]);

        expect(result.errors).toEqual([]);
        expect(await changed(bytes, result.bytes)).toEqual([1]);
    });

    it("inserts after a link where it was asked, and refuses what would land on its other side", async () => {
        const bytes = await makeDocx(
            p(run("Ver ") + link("cláusula octava") + run(" vigente.")) +
                p(run("La cláusula octava rige.")) +
                p(run("Anexo de ") + link("la primera parte")),
        );

        const after = await applyTrackedEdits(bytes, [edit("", " y décima", "cláusula octava", " vigente")]);
        expect(after.errors).toEqual([]);
        expect(await changed(bytes, after.bytes)).toEqual([1]);
        await expect(extractDocxReadingText(after.bytes)).resolves.toContain("Ver cláusula octava y décima vigente.");

        const refused = await applyTrackedEdits(bytes, [
            edit("", "la ", "Ver "),
            edit("Ver ", "Ver la "),
            edit("", " firmada", "primera parte"),
        ]);
        expect(refused.errors.map((e) => e.index)).toEqual([0, 1, 2]);
        for (const error of refused.errors) expect(error.reason).toMatch(enclosed);
        expect(await changed(bytes, refused.bytes)).toEqual([]);
    });

    it("changes every editable place with «all», saying how many it left, and does not number them", async () => {
        const bytes = await makeDocx(near + far);
        const words = edit("cláusula octava", "cláusula novena");

        const all = await applyTrackedEdits(bytes, [{ ...words, occurrence: "all" }]);
        expect(all.errors).toEqual([{ index: 0, reason: expect.stringMatching(/^1 match\(es\).*cannot be changed/) }]);
        expect(await changed(bytes, all.bytes)).toEqual([2]);

        const first = await applyTrackedEdits(bytes, [{ ...words, occurrence: 1 }]);
        expect(first.errors).toEqual([{ index: 0, reason: expect.stringContaining("occurrence cannot be counted") }]);
        expect(await changed(bytes, first.bytes)).toEqual([]);
    });
});
