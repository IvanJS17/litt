// «Descargar resumen en PDF» (docs/document-summary.md): the stored summary as its own file, never appended to the
// document. Written as Word with `docx` and turned into PDF by the same LibreOffice conversion the documents use.
// The words of the page come from the shared catalog (packages/i18n, shared.documentSidePanel.summary), so the tab
// and the file say the same.

import { readFileSync } from "node:fs";
import path from "node:path";
import { BorderStyle, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { ConversionError, docxToPdf } from "../../lib/convert";
import { ExtractionBusyError } from "../../lib/extraction/limits";
import { CATALOG_DIR } from "../../lib/methodology/messages";
import { DEFAULT_UI_LOCALE, isUiLocale, type MethodologyLocale } from "../../lib/methodology/locale";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { loadRow, openTarget } from "./summaries.generate";
import type { Db, SummaryCitation, SummaryContent } from "./summaries.shared";

type Tree = { [key: string]: string | Tree };

/** A message of `shared.documentSidePanel.summary`, with its `{name}` arguments filled in. */
function catalog(locale: MethodologyLocale) {
    const all = JSON.parse(readFileSync(path.join(CATALOG_DIR, `${locale}.json`), "utf8")) as Tree;
    const root = ["shared", "documentSidePanel", "summary"].reduce<Tree>((node, key) => node[key] as Tree, all);
    return (key: string, args: Record<string, string | number> = {}): string => {
        let node: string | Tree | undefined = root;
        for (const part of key.split(".")) node = typeof node === "object" ? node[part] : undefined;
        if (typeof node !== "string") throw new Error(`Missing summary message: ${key}`);
        return node.replace(/\{(\w+)\}/g, (whole, name: string) => (name in args ? String(args[name]) : whole));
    };
}
type Say = ReturnType<typeof catalog>;

/** Characters XML cannot hold would leave a file LibreOffice cannot open. */
const printable = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, " ");
const run = (text: string, options: { bold?: boolean; color?: string; size?: number } = {}) =>
    new TextRun({ text: printable(text), font: "Times New Roman", size: 22, ...options });
const paragraph = (text: string, options: Parameters<typeof run>[1] = {}) =>
    new Paragraph({ spacing: { after: 120 }, children: [run(text, options)] });
const heading = (text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_2, size = 24) =>
    new Paragraph({ heading: level, spacing: { before: 200, after: 120 }, children: [run(text, { bold: true, size, color: "151A26" })] });

function pagesOf(say: Say, citations: readonly (SummaryCitation | null)[]): string {
    const pages = [...new Set(citations.map((citation) => citation?.page).filter((page): page is number => !!page))];
    return pages.map((page) => say("page", { page })).join(", ");
}
const inBrackets = (pages: string) => (pages ? ` (${pages})` : "");

function keyDataTable(say: Say, content: SummaryContent): Table {
    const cell = (text: string, width: number, color?: string) =>
        new TableCell({ width: { size: width, type: WidthType.DXA }, margins: { top: 60, bottom: 60, right: 120 }, children: [new Paragraph({ children: [run(text, { size: 20, color })] })] });
    const line = { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" };
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    return new Table({
        columnWidths: [2400, 5760, 1200],
        borders: { top: line, bottom: line, left: none, right: none, insideHorizontal: line, insideVertical: none },
        rows: content.key_data.map(
            (datum) =>
                new TableRow({
                    cantSplit: true,
                    children: [
                        cell(datum.label ?? say(`field.${datum.field}`), 2400, "555555"),
                        cell(datum.status === "found" ? (datum.value ?? "") : say(datum.status === "absent" ? "absent" : "unconfirmed"), 5760, datum.status === "found" ? undefined : "555555"),
                        cell(datum.status === "found" ? pagesOf(say, [datum.citation]) : "", 1200, "555555"),
                    ],
                }),
        ),
    });
}

export type SummaryPdfSource = {
    content: SummaryContent;
    model: string | null;
    generated_at: string | null;
    filename: string;
    version_number: number | null;
};

/** The Word file the PDF is made from. */
export async function summaryDocx(source: SummaryPdfSource, locale: MethodologyLocale): Promise<Buffer> {
    const say = catalog(locale);
    const { content } = source;
    const date = source.generated_at
        ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(source.generated_at))
        : "—";
    const children: (Paragraph | Table)[] = [
        heading(say("pdf.title"), HeadingLevel.HEADING_1, 32),
        paragraph(say("pdf.document", { name: source.filename })),
        paragraph(say("pdf.version", { version: source.version_number ?? "—", date }), { color: "555555" }),
    ];
    if (source.model) children.push(paragraph(say("pdf.model", { model: source.model }), { color: "555555" }));
    if (content.extract?.status === "done") children.push(paragraph(say("extract.source"), { color: "555555" }));
    if (content.about.length) {
        children.push(heading(say("pdf.about")));
        children.push(paragraph(content.about.map((sentence) => `${sentence.text}${inBrackets(pagesOf(say, sentence.citations))}`).join(" ")));
    }
    if (content.key_data.length) children.push(heading(say("keyData")), keyDataTable(say, content));
    if (content.points.length) {
        children.push(heading(say("points")));
        let section: string | null = null;
        for (const point of content.points) {
            if (point.section && point.section !== section) children.push(paragraph(point.section, { bold: true }));
            section = point.section;
            children.push(
                new Paragraph({
                    bullet: { level: 0 },
                    spacing: { after: 80 },
                    children: [...(point.title ? [run(`${point.title}: `, { bold: true })] : []), run(`${point.text}${inBrackets(pagesOf(say, point.citations))}`)],
                }),
            );
        }
    }
    if (content.truncated)
        children.push(paragraph(content.truncated.last_page ? say("truncatedAt", { page: content.truncated.last_page }) : say("truncated"), { color: "555555" }));
    children.push(paragraph(say("pdf.verify"), { bold: true }), paragraph(say("pdf.disclaimer"), { color: "555555", size: 18 }));
    const document = new Document({
        sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } }, children }],
    });
    return Packer.toBuffer(document);
}

/** The PDF of the ready summary of a version, for a reader who can open the document now; nothing otherwise. */
export async function getDocumentSummaryPdf(
    db: Db,
    args: { documentId: string; userId: string; userEmail: string | undefined; versionId?: string | null; locale?: unknown },
): Promise<ServiceResult<{ bytes: Buffer; filename: string }>> {
    try {
        const opened = await openTarget(db, args);
        if (!opened.ok) return opened;
        const { version } = opened.data;
        const row = await loadRow(db, version.id);
        if (!row || row.source_revision !== version.text_revision || row.status !== "ready" || !row.content)
            return failure("not_found", "This version has no summary");
        const locale = isUiLocale(args.locale) ? args.locale : DEFAULT_UI_LOCALE;
        const filename = version.filename?.trim() || "documento";
        const docx = await summaryDocx(
            { content: row.content, model: row.model, generated_at: row.generated_at, filename, version_number: version.version_number },
            locale,
        );
        const dot = filename.lastIndexOf(".");
        return ok({
            bytes: await docxToPdf(docx),
            filename: `${catalog(locale)("pdf.filename", { name: dot > 0 ? filename.slice(0, dot) : filename })}.pdf`,
        });
    } catch (error) {
        if (error instanceof ExtractionBusyError || error instanceof ConversionError)
            return failure("unavailable", "The PDF cannot be made right now. Try again in a moment.", "convert_unavailable");
        return internalFailure(error);
    }
}
