// «Descargar resumen en PDF» (docs/document-summary.md): the stored summary as its own file, never appended to the
// document. Written as Word with `docx` and turned into PDF by the same LibreOffice conversion the documents use.
// The words of the page come from the shared catalog (packages/i18n, shared.documentSidePanel.summary), so the tab
// and the file say the same.

import { readFileSync } from "node:fs";
import path from "node:path";
import { AlignmentType, BorderStyle, Document, Footer, LevelFormat, Packer, PageNumber, Paragraph, Table, TableCell, TableRow, TabStopType, TextRun, WidthType } from "docx";
import { ConversionError, docxToPdf } from "../../lib/convert";
import { ExtractionBusyError } from "../../lib/extraction/limits";
import { CATALOG_DIR } from "../../lib/methodology/messages";
import { DEFAULT_UI_LOCALE, isUiLocale, type MethodologyLocale } from "../../lib/methodology/locale";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { loadRow, openTarget } from "./summaries.generate";
import type { Db, SummaryCitation, SummaryContent } from "./summaries.shared";

type Tree = { [key: string]: string | Tree };

/** Read once per language: the catalog is large and reading it blocks the process. */
const trees = new Map<MethodologyLocale, Tree>();

/** A message of `shared.documentSidePanel.summary`, with its `{name}` arguments filled in. */
function catalog(locale: MethodologyLocale) {
    let root = trees.get(locale);
    if (!root) {
        const all = JSON.parse(readFileSync(path.join(CATALOG_DIR, `${locale}.json`), "utf8")) as Tree;
        root = ["shared", "documentSidePanel", "summary"].reduce<Tree>((node, key) => node[key] as Tree, all);
        trees.set(locale, root);
    }
    return (key: string, args: Record<string, string | number> = {}): string => {
        let node: string | Tree | undefined = root;
        for (const part of key.split(".")) node = typeof node === "object" ? node[part] : undefined;
        if (typeof node !== "string") throw new Error(`Missing summary message: ${key}`);
        return node.replace(/\{(\w+)\}/g, (whole, name: string) => (name in args ? String(args[name]) : whole));
    };
}
type Say = ReturnType<typeof catalog>;

// The design system's fonts, installed in the image from backend/fonts: the text in Newsreader; metadata, table,
// section headings, page references and footer in Inter.
const SERIF = "Newsreader";
const SANS = "Inter";
const INK = "151A26";
const MUTED = "5B6170";
const RULE = "D9DBE0";

/** Characters XML cannot hold would leave a file LibreOffice cannot open. */
const printable = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, " ");
type RunOptions = { font?: string; size?: number; bold?: boolean; color?: string };
const run = (text: string, options: RunOptions = {}) => new TextRun({ text: printable(text), font: SERIF, size: 22, ...options });
const paragraph = (children: TextRun[], options: { before?: number; after?: number; line?: number; keepNext?: boolean } = {}) =>
    new Paragraph({ spacing: { before: options.before ?? 0, after: options.after ?? 120, line: options.line }, keepNext: options.keepNext, children });
const meta = (text: string) => paragraph([run(text, { font: SANS, size: 18, color: MUTED })], { after: 40 });
const heading = (text: string) => paragraph([run(text, { font: SANS, size: 18, bold: true, color: INK })], { before: 280, after: 100, keepNext: true });

/** «p. 1, p. 2». The space inside each reference does not break, so a line never ends on «p.». */
function pagesOf(say: Say, citations: readonly (SummaryCitation | null)[]): string {
    const pages = [...new Set(citations.map((citation) => citation?.page).filter((page): page is number => !!page))];
    return pages.map((page) => say("page", { page }).replace(" ", "\u00a0")).join(", ");
}
const pageRun = (say: Say, citations: readonly (SummaryCitation | null)[]) => run(pagesOf(say, citations), { font: SANS, size: 16, color: MUTED });

function keyDataTable(say: Say, content: SummaryContent): Table {
    const cell = (text: string, width: number, color: string, right = false) =>
        new TableCell({
            width: { size: width, type: WidthType.DXA },
            margins: { top: 70, bottom: 70, right: 120 },
            children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : undefined, children: [run(text, { font: SANS, size: 18, color })] })],
        });
    const line = { style: BorderStyle.SINGLE, size: 4, color: RULE };
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    return new Table({
        columnWidths: [2400, 6000, 960],
        borders: { top: line, bottom: line, left: none, right: none, insideHorizontal: line, insideVertical: none },
        rows: content.key_data.map((datum) => {
            const found = datum.status === "found";
            return new TableRow({
                cantSplit: true,
                children: [
                    cell(datum.label ?? say(`field.${datum.field}`), 2400, MUTED),
                    cell(found ? (datum.value ?? "") : say(datum.status === "absent" ? "absent" : "unconfirmed"), 6000, found ? INK : MUTED),
                    cell(found ? pagesOf(say, [datum.citation]) : "—", 960, MUTED, true),
                ],
            });
        }),
    });
}

/** On every page: that this is not the document, and «Página X de Y» against the right margin. */
function pageFooter(say: Say): Footer {
    const pageOf = say("pdf.pageOf")
        .split(/(\{page\}|\{total\})/)
        .map((part) => (part === "{page}" ? PageNumber.CURRENT : part === "{total}" ? PageNumber.TOTAL_PAGES : part));
    return new Footer({
        children: [
            new Paragraph({
                tabStops: [{ type: TabStopType.RIGHT, position: 9360 }],
                border: { top: { style: BorderStyle.SINGLE, size: 4, color: RULE, space: 6 } },
                children: [
                    run(say("pdf.disclaimer"), { font: SANS, size: 15, color: MUTED }),
                    new TextRun({ font: SANS, size: 15, color: MUTED, children: ["\t", ...pageOf] }),
                ],
            }),
        ],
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
        paragraph([run(say("pdf.title"), { size: 36, bold: true, color: INK })]),
        meta(say("pdf.document", { name: source.filename })),
        meta(say("pdf.version", { version: source.version_number ?? "—", date })),
    ];
    if (source.model) children.push(meta(say("pdf.model", { model: source.model })));
    if (content.extract?.status === "done") children.push(meta(say("extract.source")));
    if (content.about.length) {
        const sentences = content.about.flatMap((sentence) => [run(`${sentence.text} `, { size: 23 }), pageRun(say, sentence.citations), run(" ")]);
        children.push(heading(say("pdf.about")), paragraph(sentences, { line: 300 }));
    }
    if (content.key_data.length) children.push(heading(say("keyData")), keyDataTable(say, content));
    if (content.points.length) {
        children.push(heading(say("points")));
        let section: string | null = null;
        for (const point of content.points) {
            if (point.section && point.section !== section) children.push(heading(point.section));
            section = point.section;
            children.push(
                new Paragraph({
                    numbering: { reference: "points", level: 0 },
                    spacing: { after: 80, line: 290 },
                    children: [...(point.title ? [run(`${point.title}: `, { bold: true })] : []), run(`${point.text} `), pageRun(say, point.citations)],
                }),
            );
        }
    }
    if (content.truncated)
        children.push(meta(content.truncated.last_page ? say("truncatedAt", { page: content.truncated.last_page }) : say("truncated")));
    children.push(paragraph([run(say("pdf.verify"), { font: SANS, size: 18, bold: true, color: INK })], { before: 280 }));
    const document = new Document({
        styles: { default: { document: { run: { font: SERIF } } } },
        // Our own bullet: the default one is a heavier glyph that neither font has.
        numbering: {
            config: [{
                reference: "points",
                levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } }, run: { font: SERIF } } }],
            }],
        },
        sections: [{
            properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440, footer: 600 } } },
            footers: { default: pageFooter(say) },
            children,
        }],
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
