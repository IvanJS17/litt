// What the API and the isolated parser process agree on for a Word edit: the
// request, the summary, the validation of a format edit and the packed answer.
// Pure data and checks: this file opens no Word package and imports no engine,
// so the API may import it. The work is in docxEdit.ts (parser process only).

import type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";

export const MAX_TEXT_EDITS = 200;
export const MAX_FORMAT_EDITS = 100;
export const MAX_RESOLVE_IDS = 400;
const MAX_LOCATOR_CHARS = 400;
const MAX_FONT_NAME_CHARS = 80;

/** One format change: font, size, bold, italic of a paragraph or of a range of it, or «format like» another paragraph. */
export interface FormatEditInput {
    /** Text that finds ONE paragraph (accepted view). */
    paragraph: string;
    /** A range inside that paragraph; the whole paragraph when absent. */
    find?: string;
    font_family?: string;
    /** Points, 1 to 200. */
    font_size_pts?: number;
    bold?: boolean;
    italic?: boolean;
    /** Text that finds ONE other paragraph whose font, size, bold, italic and paragraph layout are copied onto this one. */
    like?: string;
    reason?: string;
}

export type DocxEditArgs =
    | { kind: "edit"; author: string; edits: EditInput[]; formats: FormatEditInput[] }
    | { kind: "resolve"; changeIds: string[]; mode: "accept" | "reject" }
    | { kind: "cleanCopy"; comments: "keep" | "remove" };

export interface AppliedFormat {
    index: number;
    paragraph: string;
    /** What changed, in words the model can repeat: "font_family=Arial", "alignment=center"… */
    changes: string[];
}

export interface DocxEditSummary {
    kind: DocxEditArgs["kind"];
    changes: AppliedChange[];
    errors: EditError[];
    formats: AppliedFormat[];
    formatErrors: { index: number; reason: string }[];
    /** resolve: whether every id was found; too_large: the body is past the editable size. */
    found?: boolean;
    tooLarge?: boolean;
    /** cleanCopy: how many tracked changes and comments the copy lost. */
    accepted?: number;
    commentsRemoved?: number;
}

const FORMAT_KEYS = ["paragraph", "find", "font_family", "font_size_pts", "bold", "italic", "like", "reason"] as const;

/** A format edit as the engine may receive it, or why it is refused (the text goes to the model). */
export function validateFormatEdit(raw: unknown): { ok: true; edit: FormatEditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A format edit must be an object." };
    const input = raw as Record<string, unknown>;
    const unknown = Object.keys(input).filter((key) => !(FORMAT_KEYS as readonly string[]).includes(key));
    if (unknown.length)
        return { ok: false, reason: `Unsupported field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Supported: ${FORMAT_KEYS.join(", ")}.` };
    const text = (key: string, max: number): string | undefined | null => {
        const value = input[key];
        if (value === undefined) return undefined;
        if (typeof value !== "string" || !value.trim() || value.length > max) return null;
        return value;
    };
    const paragraph = text("paragraph", MAX_LOCATOR_CHARS);
    if (!paragraph) return { ok: false, reason: "paragraph must be text that finds one paragraph (up to 400 characters)." };
    const find = text("find", MAX_LOCATOR_CHARS);
    const like = text("like", MAX_LOCATOR_CHARS);
    const family = text("font_family", MAX_FONT_NAME_CHARS);
    if (find === null || like === null || family === null) return { ok: false, reason: "find, like and font_family must be non-empty text of a sensible length." };
    if (family && /[\u0000-\u001f<>"&]/.test(family)) return { ok: false, reason: "font_family has characters a font name cannot have." };
    const size = input.font_size_pts;
    if (size !== undefined && (typeof size !== "number" || !Number.isFinite(size) || size < 1 || size > 200))
        return { ok: false, reason: "font_size_pts must be a number of points between 1 and 200." };
    for (const key of ["bold", "italic"] as const)
        if (input[key] !== undefined && typeof input[key] !== "boolean") return { ok: false, reason: `${key} must be true or false.` };
    if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, reason: "reason must be text." };
    const sets = family !== undefined || size !== undefined || input.bold !== undefined || input.italic !== undefined;
    if (!sets && like === undefined) return { ok: false, reason: "Nothing to change: give font_family, font_size_pts, bold, italic or like." };
    if (like !== undefined && find !== undefined) return { ok: false, reason: "like formats a whole paragraph: do not combine it with find." };
    return {
        ok: true,
        edit: {
            paragraph,
            ...(find !== undefined ? { find } : {}),
            ...(family !== undefined ? { font_family: family } : {}),
            ...(size !== undefined ? { font_size_pts: size as number } : {}),
            ...(input.bold !== undefined ? { bold: input.bold as boolean } : {}),
            ...(input.italic !== undefined ? { italic: input.italic as boolean } : {}),
            ...(like !== undefined ? { like } : {}),
            ...(typeof input.reason === "string" ? { reason: input.reason } : {}),
        },
    };
}

// ---- the packed answer: 4-byte big-endian length of the JSON summary, the summary, then the file ----

export function packEditResult(summary: DocxEditSummary, bytes: Uint8Array): Uint8Array {
    const json = Buffer.from(JSON.stringify(summary), "utf8");
    const out = new Uint8Array(4 + json.length + bytes.byteLength);
    new DataView(out.buffer).setUint32(0, json.length, false);
    out.set(json, 4);
    out.set(bytes, 4 + json.length);
    return out;
}

export function unpackEditResult(packed: Uint8Array): { summary: DocxEditSummary; bytes: Buffer } {
    const length = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(0, false);
    if (length > packed.byteLength - 4) throw new Error("edit result is malformed");
    return {
        summary: JSON.parse(Buffer.from(packed.subarray(4, 4 + length)).toString("utf8")) as DocxEditSummary,
        bytes: Buffer.from(packed.subarray(4 + length)),
    };
}

