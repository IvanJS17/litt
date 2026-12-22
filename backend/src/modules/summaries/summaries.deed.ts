// «Datos clave» of a Mexican deed or notarial instrument, read by LandingAI Extract (docs/document-summary.md).
//
// The text is sent as Markdown with a fixed marker before each page, so the range Extract gives for a value says
// which page it is on. The value is then looked up in that page's text with the check a tabular cell's citations
// get; a value that is not there is not kept (`unconfirmed`). Nothing here interprets the document's words.

import { createTextQuoteCheck } from "../tabular/tabular.service";
import { oneLine, pageMarks } from "./summaries.check";
import type { KeyDataField, KeyDatum, SummaryCitation } from "./summaries.shared";

/** The shape of the Markdown sent to Extract: `<!-- PAGE N -->`, a blank line, the page's text, a blank line. */
export const DEED_MARKDOWN_FORMAT = "page-marker-v1";

export type DeedPage = { page: number; text: string };
export type DeedDocument = {
    markdown: string;
    /** Each page's text and where its part of the Markdown begins and ends, in code points. */
    pages: (DeedPage & { start: number; textStart: number; end: number })[];
};

const PEOPLE_MAX = 20;
const RANGES_MAX = 20;
/** A range is a paragraph: one that claims more pages than this is only looked at on its first ones. */
const PAGES_PER_RANGE_MAX = 3;
const VALUE_MAX = 300;
const QUOTE_MAX = 600;
/** A quote shorter than this says nothing on its own: it takes the words before it. */
const QUOTE_CONTEXT_UNDER = 12;
const QUOTE_CONTEXT = 30;

/** The pages of a text with `[Page N]` marks, as the Markdown Extract reads. Null for a text with no pages. */
export function buildDeedDocument(source: string): DeedDocument | null {
    const marks = pageMarks(source);
    const pages: DeedDocument["pages"] = [];
    let markdown = "";
    let at = 0;
    marks.forEach((mark, index) => {
        const markEnd = source.indexOf("]", mark.start) + 1;
        const text = source.slice(markEnd, marks[index + 1]?.start ?? source.length).trim();
        const head = `<!-- PAGE ${mark.page} -->\n\n`;
        const block = `${head}${text}\n\n`;
        const length = codePoints(block);
        pages.push({ page: mark.page, text, start: at, textStart: at + head.length, end: at + length });
        markdown += block;
        at += length;
    });
    return pages.some((entry) => entry.text) ? { markdown, pages } : null;
}

function codePoints(text: string): number {
    let count = 0;
    for (const _ of text) count += 1;
    return count;
}

const text = (description: string, alternatives?: string[]) => ({
    type: ["string", "null"],
    description,
    ...(alternatives ? { "x-alternativeNames": alternatives } : {}),
});

/** The roles a person can have in a deed, and the word the tab shows for each. */
const ROLES = [
    "socio", "accionista", "otorgante", "compareciente", "vendedor", "comprador", "donante", "donatario",
    "arrendador", "arrendatario", "acreedor", "deudor", "apoderado", "representante legal", "administrador",
    "consejero", "comisario", "testigo",
] as const;

export const DEED_SCHEMA = {
    type: "object",
    properties: {
        numero_escritura: text("Número de la escritura o instrumento público, tal como aparece.", ["Escritura número", "Instrumento número", "Acta número", "Póliza número"]),
        volumen_libro: text("Volumen o libro del protocolo del notario, tal como aparece.", ["Volumen", "Libro", "Tomo"]),
        fecha_otorgamiento: text("Fecha en que se otorgó la escritura, copiada como aparece en el texto.", ["Fecha de otorgamiento"]),
        notario_nombre: text("Nombre completo del notario o corredor público ante quien se otorga.", ["Notario Público", "Titular de la notaría"]),
        notaria_numero: text("Número de la notaría o correduría pública, tal como aparece.", ["Notaría Pública número"]),
        entidad_federativa: text("Entidad federativa o ciudad donde ejerce el notario.", ["Estado", "Ciudad de México"]),
        acto_juridico: text("Acto jurídico principal de la escritura (constitución de sociedad, compraventa, poder, protocolización).", ["Acto"]),
        objeto_inmueble: text("Inmueble o bien objeto del acto, con su ubicación. Nulo si el acto no recae sobre un bien.", ["Inmueble"]),
        precio_monto: text("Precio o contraprestación del acto, con su moneda, tal como aparece.", ["Precio de la operación", "Contraprestación"]),
        denominacion_social: text("Denominación o razón social de la sociedad a la que se refiere la escritura.", ["Denominación", "Razón social"]),
        capital_social: text("Monto del capital social, cifra y moneda, tal como aparece.", ["Capital mínimo fijo"]),
        domicilio_social: text("Domicilio social de la sociedad.", ["Domicilio de la sociedad"]),
        folio_mercantil: text("Folio mercantil electrónico o folio real, solo si aparece en el texto.", ["Folio mercantil electrónico", "Folio real"]),
        personas: {
            type: "array",
            description: "Cada persona física o moral que comparece, es parte, representa a otra o es nombrada en un cargo. UNA sola fila por persona, con todos sus papeles en «roles». No incluyas al notario.",
            items: {
                type: "object",
                properties: {
                    nombre: text("Nombre completo o denominación, tal como aparece."),
                    roles: {
                        type: "array",
                        description: "Todos los papeles de esta persona en la escritura. Un apoderado o representante no es parte del acto salvo que además actúe por su propio derecho.",
                        items: { type: "string", enum: [...ROLES] },
                    },
                    rfc: text("Registro Federal de Contribuyentes de esta persona, si aparece.", ["RFC", "R.F.C."]),
                },
            },
        },
    },
};

type Range = { start: number; end: number };
type Leaf = { value: string; ranges: Range[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/** One `{value, ranges}` of the answer, bounded; an empty value is none at all. */
function readLeaf(raw: unknown): Leaf | null {
    if (!isRecord(raw)) return null;
    const value = oneLine(typeof raw.value === "string" ? raw.value.slice(0, VALUE_MAX * 4) : "", VALUE_MAX);
    if (!value) return null;
    const ranges = (Array.isArray(raw.ranges) ? raw.ranges.slice(0, RANGES_MAX) : []).filter(
        (range): range is Range =>
            isRecord(range) && Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end) &&
            (range.start as number) >= 0 && (range.end as number) > (range.start as number),
    );
    return { value, ranges };
}

const isLetterOrDigit = (char: string) => !!char && /[\p{L}\p{N}]/u.test(char);

/** The value in `source`, as whole words («12» is not found inside «2012»). */
function findIn(source: string, value: string): { excerpt: string; start: number; end: number } | null {
    const found = createTextQuoteCheck(source)(value);
    if (!found || found.excerpt.length > QUOTE_MAX) return null;
    const { start, end, excerpt } = found;
    if (isLetterOrDigit(excerpt.charAt(0)) && isLetterOrDigit(source.charAt(start - 1))) return null;
    if (isLetterOrDigit(excerpt.charAt(excerpt.length - 1)) && isLetterOrDigit(source.charAt(end))) return null;
    return found;
}

/**
 * The page and the quote that prove `leaf`: looked for first in the very range Extract points at, then in the rest
 * of that page. A value with no range (Extract wrote it, it did not copy it) has no page and is not confirmed.
 */
function prove(document: DeedDocument, leaf: Leaf): SummaryCitation | null {
    for (const range of leaf.ranges) {
        const covered = document.pages.filter((page) => range.end > page.start && range.start < page.end);
        for (const page of covered.slice(0, PAGES_PER_RANGE_MAX)) {
            const points = Array.from(page.text);
            const from = Math.max(0, range.start - page.textStart);
            const inRange = points.slice(from, Math.max(from, range.end - page.textStart)).join("");
            const before = points.slice(0, from).join("");
            let found = findIn(inRange, leaf.value);
            if (found) found = { ...found, start: found.start + before.length, end: found.end + before.length };
            // A very short value («4», «12») is only believed where Extract points.
            else if (leaf.value.length >= 4) found = findIn(page.text, leaf.value);
            if (!found) continue;
            let quote = found.excerpt;
            if (quote.length < QUOTE_CONTEXT_UNDER) {
                const lineStart = page.text.lastIndexOf("\n", found.start) + 1;
                quote = page.text.slice(Math.max(lineStart, found.start - QUOTE_CONTEXT), found.end).trim();
            }
            return { page: page.page, quote };
        }
    }
    return null;
}

/** Lower case, no accents, single spaces: two rows of the same person compare equal. */
const folded = (name: string) =>
    name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");

type Person = { nombre: Leaf; roles: string[]; rfc: Leaf | null };

function readPeople(raw: unknown): Person[] {
    const people = new Map<string, Person>();
    for (const item of Array.isArray(raw) ? raw.slice(0, PEOPLE_MAX * 4) : []) {
        if (!isRecord(item)) continue;
        const nombre = readLeaf(item.nombre);
        if (!nombre) continue;
        const key = folded(nombre.value);
        const known = people.get(key);
        if (!known && people.size >= PEOPLE_MAX) continue;
        const person = known ?? { nombre: { value: nombre.value, ranges: [] }, roles: [], rfc: null };
        person.nombre.ranges = [...person.nombre.ranges, ...nombre.ranges].slice(0, RANGES_MAX);
        for (const entry of Array.isArray(item.roles) ? item.roles.slice(0, ROLES.length) : []) {
            const role = ROLES.find((name) => isRecord(entry) && name === entry.value);
            if (role && !person.roles.includes(role)) person.roles.push(role);
        }
        person.rfc ??= readLeaf(item.rfc);
        people.set(key, person);
    }
    return [...people.values()];
}

/** The fields every deed has: one that the document does not state says so. The others are left out. */
const ALWAYS_SHOWN: readonly KeyDataField[] = ["instrument", "date", "notary"];
const FIELDS: readonly [KeyDataField, string][] = [
    ["instrument", "numero_escritura"],
    ["volume", "volumen_libro"],
    ["date", "fecha_otorgamiento"],
    ["notary", "notario_nombre"],
    ["state", "entidad_federativa"],
    ["act", "acto_juridico"],
    ["party", "personas"],
    ["object", "objeto_inmueble"],
    ["amount", "precio_monto"],
    ["company", "denominacion_social"],
    ["capital", "capital_social"],
    ["address", "domicilio_social"],
    ["folio", "folio_mercantil"],
];

function datumOf(field: KeyDataField, label: string | null, value: string, citation: SummaryCitation | null): KeyDatum {
    return citation
        ? { field, label, status: "found", value, citation }
        : { field, label, status: "unconfirmed", value: null, citation: null };
}

/**
 * A line, with the RFC or notaría number that goes with it. That second piece has its own proof: it is written in
 * the same line only when it is on the same page, otherwise in a line of its own with its page and quote. One that
 * is not proved, or whose line is not, is left out.
 */
function pushWithExtra(
    out: KeyDatum[],
    field: KeyDataField,
    label: string | null,
    value: string,
    citation: SummaryCitation | null,
    extra: { label: string; value: string; inline: string; citation: SummaryCitation | null } | null,
): void {
    const proved = citation && extra?.citation ? { ...extra, citation: extra.citation } : null;
    const samePage = proved !== null && proved.citation.page === citation?.page;
    out.push(datumOf(field, label, samePage ? `${value}${proved.inline}` : value, citation));
    if (proved && !samePage) out.push(datumOf(field, proved.label, proved.value, proved.citation));
}

/** Extract's answer as the lines of «Datos clave», each value proved on its page. */
export function deedKeyData(document: DeedDocument, fields: Record<string, unknown>): KeyDatum[] {
    const out: KeyDatum[] = [];
    for (const [field, name] of FIELDS) {
        if (field === "party") {
            for (const person of readPeople(fields.personas)) {
                const roles = person.roles.join(", ");
                const label = roles ? roles.charAt(0).toUpperCase() + roles.slice(1) : null;
                pushWithExtra(out, "party", label, person.nombre.value, prove(document, person.nombre),
                    person.rfc && { label: "RFC", value: person.rfc.value, inline: ` · RFC ${person.rfc.value}`, citation: prove(document, person.rfc) });
            }
            continue;
        }
        const leaf = readLeaf(fields[name]);
        if (!leaf) {
            if (ALWAYS_SHOWN.includes(field)) out.push({ field, label: null, status: "absent", value: null, citation: null });
            continue;
        }
        const office = field === "notary" ? readLeaf(fields.notaria_numero) : null;
        pushWithExtra(out, field, null, leaf.value, prove(document, leaf),
            office && { label: "Notaría", value: office.value, inline: `, Notaría ${office.value}`, citation: prove(document, office) });
    }
    return out;
}
