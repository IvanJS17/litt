// The name a file leaves LiTT with (docs/download-naming.md): the elements of
// the workspace's convention that have something to say, joined by its
// separator, and the extension of the stored name. The settings screen builds
// its example with its own copy (frontend/src/app/lib/downloadNaming.ts);
// packages/download-naming/cases.json holds the two to the same output.

import type { DownloadNaming, DownloadNamingElement } from "@mike/contracts";
import { nameExtension } from "./documentTypes";
import { MAX_EXPORT_FILENAME_CHARS, withoutForbiddenCharacters } from "./exportFilename";
import { trimChars } from "./modelJsonFence";

export type { DownloadNaming, DownloadNamingElement };

const ELEMENTS: readonly DownloadNamingElement[] = ["matter_number", "matter_name", "document", "version", "date", "label", "initials"];
const SEPARATORS: readonly DownloadNaming["separator"][] = ["_", "-", " "];
const DATE_FORMATS: readonly DownloadNaming["date"][] = ["DDMMYYYY", "YYYY-MM-DD", "YYYYMMDD", "DD-MM-YYYY"];

/** The included convention: what a workspace that saved none uses. */
export const DEFAULT_DOWNLOAD_NAMING: DownloadNaming = { elements: ["document", "version"], separator: "_", date: "DDMMYYYY" };

/** A label, a matter's number or its name adds at most this to a file name. */
const MAX_ELEMENT_CHARS = 60;
const MAX_INITIALS = 4;

/** The version that leaves; an element with nothing here is left out. */
export type DownloadNameFacts = {
    filename: string | null | undefined;
    versionNumber?: number | null;
    createdAt?: string | null;
    label?: string | null;
    matterNumber?: string | null;
    matterName?: string | null;
    /** The visible name of who wrote the version; never an address. */
    authorName?: string | null;
};

const trimEnds = (text: string) => trimChars(text, " .", " .", Infinity);

/** Text a person wrote, made fit to be part of a file name. */
function element(text: string | null | undefined): string {
    const oneLine = withoutForbiddenCharacters((text ?? "").replace(/\s+/g, " ")).replace(/ {2,}/g, " ");
    return trimEnds([...trimEnds(oneLine)].slice(0, MAX_ELEMENT_CHARS).join(""));
}

const MEXICO_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" });

/** The day of that instant in Mexico City, written as the format says. */
function day(instant: string | null | undefined, format: DownloadNaming["date"]): string {
    const at = new Date(instant ?? "");
    if (Number.isNaN(at.getTime())) return "";
    const part = Object.fromEntries(MEXICO_DAY.formatToParts(at).map(({ type, value }) => [type, value]));
    return format.replace("YYYY", part.year!).replace("MM", part.month!).replace("DD", part.day!);
}

const initials = (name: string | null | undefined) =>
    (name ?? "")
        .normalize("NFC")
        .split(/\s+/)
        .flatMap((word) => word.match(/\p{L}/u)?.[0] ?? [])
        .slice(0, MAX_INITIALS)
        .join("")
        .toUpperCase();

export function downloadName(naming: DownloadNaming | null, facts: DownloadNameFacts): string {
    const { elements, separator, date } = naming ?? DEFAULT_DOWNLOAD_NAMING;
    const stored = facts.filename?.trim() || "Untitled document.docx";
    // A name that is nothing but an ending (".docx") has no extension to set apart.
    const ending = nameExtension(stored);
    const extension = ending.length < stored.length ? ending : "";
    const stem = stored.slice(0, stored.length - extension.length);
    const added: Record<Exclude<DownloadNamingElement, "document">, () => string> = {
        matter_number: () => element(facts.matterNumber),
        matter_name: () => element(facts.matterName),
        version: () => ((facts.versionNumber ?? 0) >= 2 ? `V${facts.versionNumber}` : ""),
        date: () => day(facts.createdAt, date),
        label: () => element(facts.label),
        initials: () => initials(facts.authorName),
    };
    const joined = (document: string) =>
        elements.map((name) => (name === "document" ? document : added[name]())).filter(Boolean).join(separator);
    const excess = [...joined(stem), ...extension].length - MAX_EXPORT_FILENAME_CHARS;
    if (excess <= 0) return joined(stem) + extension;
    // The document's own name gives way, never what LiTT adds to it.
    const chars = [...stem];
    const shorter = joined(trimChars(chars.slice(0, Math.max(0, chars.length - excess)).join(""), "", " .", Infinity));
    // What is added can fill the limit by itself (several long elements): then the end goes.
    const room = Math.max(0, MAX_EXPORT_FILENAME_CHARS - [...extension].length);
    return trimChars([...shorter].slice(0, room).join(""), "", " .", Infinity) + extension;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value);

export type DownloadNamingCheck = { ok: true; naming: DownloadNaming } | { ok: false; detail: string };

/** A convention as a person or a firm sends it. Refused as a whole, never corrected. */
export function checkDownloadNaming(input: unknown): DownloadNamingCheck {
    if (!isRecord(input) || !Array.isArray(input.elements)) return { ok: false, detail: "naming needs a list of elements" };
    const elements = input.elements as DownloadNamingElement[];
    if (!elements.every((name) => ELEMENTS.includes(name))) return { ok: false, detail: `Each element is one of ${ELEMENTS.join(", ")}` };
    if (new Set(elements).size !== elements.length) return { ok: false, detail: "An element goes once" };
    if (!elements.includes("document")) return { ok: false, detail: "The elements must include document" };
    const separator = input.separator as DownloadNaming["separator"];
    if (!SEPARATORS.includes(separator)) return { ok: false, detail: 'separator is "_", "-" or " "' };
    const date = input.date as DownloadNaming["date"];
    if (!DATE_FORMATS.includes(date)) return { ok: false, detail: `date is one of ${DATE_FORMATS.join(", ")}` };
    return { ok: true, naming: { elements: [...elements], separator, date } };
}

/** A stored value, or null when there is none or it is no longer valid (a stale row never stops a download). */
export function readStoredDownloadNaming(stored: unknown): DownloadNaming | null {
    const checked = checkDownloadNaming(stored);
    return checked.ok ? checked.naming : null;
}

/** A PUT body: `{ naming: {...} }` saves a convention, `{ naming: null }` restores the included one. */
export function parseDownloadNamingBody(body: unknown): { ok: true; naming: DownloadNaming | null } | { ok: false; detail: string } {
    if (!isRecord(body) || !("naming" in body)) return { ok: false, detail: "Expected { naming: {...} | null }" };
    if (body.naming === null) return { ok: true, naming: null };
    return checkDownloadNaming(body.naming);
}

/** What a settings screen needs: the convention in force for this scope and whether it is the scope's own. */
export const downloadNamingSettings = (stored: DownloadNaming | null) => ({
    naming: stored ?? DEFAULT_DOWNLOAD_NAMING,
    custom: stored !== null,
});
