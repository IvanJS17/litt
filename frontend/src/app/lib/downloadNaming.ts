/**
 * The file name convention on screen (docs/download-naming.md): the ready-made
 * options and the example of Settings > File names. The server names the files
 * with its own copy (backend/src/lib/downloadNaming.ts);
 * packages/download-naming/cases.json holds the two to the same output.
 */

import type { DownloadNaming, DownloadNamingElement } from "@mike/contracts";

export const NAMING_ELEMENTS: readonly DownloadNamingElement[] = ["matter_number", "matter_name", "document", "version", "date", "label", "initials"];
export const NAMING_SEPARATORS: readonly DownloadNaming["separator"][] = ["_", "-", " "];
export const NAMING_DATE_FORMATS: readonly DownloadNaming["date"][] = ["DDMMYYYY", "YYYY-MM-DD", "YYYYMMDD", "DD-MM-YYYY"];

const preset = (elements: DownloadNamingElement[], date: DownloadNaming["date"] = "DDMMYYYY"): DownloadNaming => ({ elements, separator: "_", date });

/** The ready-made options. What is saved is always the convention itself, never an option's id. */
export const NAMING_PRESETS = [
    { id: "name", naming: preset(["document"]) },
    { id: "name_version", naming: preset(["document", "version"]) },
    { id: "name_version_date", naming: preset(["document", "version", "date"]) },
    { id: "date_name_version", naming: preset(["date", "document", "version"], "YYYY-MM-DD") },
    { id: "matter_name_version_date", naming: preset(["matter_name", "document", "version", "date"]) },
] as const;

/** The included option: what a workspace that saved none uses. */
export const DEFAULT_NAMING_PRESET = NAMING_PRESETS[1];
export const DEFAULT_DOWNLOAD_NAMING: DownloadNaming = DEFAULT_NAMING_PRESET.naming;

export const sameNaming = (a: DownloadNaming, b: DownloadNaming): boolean =>
    a.separator === b.separator && a.date === b.date && a.elements.join() === b.elements.join();

export const presetOf = (naming: DownloadNaming) => NAMING_PRESETS.find((option) => sameNaming(option.naming, naming));

/** The list with the element at `index` moved one place (`-1` up, `1` down). */
export function moveElement(elements: readonly DownloadNamingElement[], index: number, by: -1 | 1): DownloadNamingElement[] {
    const next = [...elements];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved!);
    return next;
}

const MAX_FILENAME_CHARS = 200;
const MAX_ELEMENT_CHARS = 60;
const MAX_INITIALS = 4;
const FORBIDDEN_CHARACTERS = /[/\\:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu;

export type DownloadNameFacts = {
    filename: string | null | undefined;
    versionNumber?: number | null;
    createdAt?: string | null;
    label?: string | null;
    matterNumber?: string | null;
    matterName?: string | null;
    authorName?: string | null;
};

function trimTail(text: string): string {
    let end = text.length;
    while (end > 0 && " .".includes(text[end - 1]!)) end--;
    return text.slice(0, end);
}

function trimEnds(text: string): string {
    const tail = trimTail(text);
    let start = 0;
    while (start < tail.length && " .".includes(tail[start]!)) start++;
    return tail.slice(start);
}

function element(text: string | null | undefined): string {
    const oneLine = (text ?? "").replace(/\s+/g, " ").replace(FORBIDDEN_CHARACTERS, "").replace(/ {2,}/g, " ");
    return trimEnds([...trimEnds(oneLine)].slice(0, MAX_ELEMENT_CHARS).join(""));
}

const MEXICO_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" });

/** The day of that instant in Mexico City, written as the format says. */
export function namingDate(instant: string | null | undefined, format: DownloadNaming["date"]): string {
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

/** The extension a file name ends in, with its dot, or "": a final dot and one to six letters or digits, one letter at least. */
function nameExtension(filename: string): string {
    const ending = /\.([a-z0-9]{1,6})$/i.exec(filename);
    return ending && /[a-z]/i.test(ending[1]!) ? ending[0] : "";
}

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
        date: () => namingDate(facts.createdAt, date),
        label: () => element(facts.label),
        initials: () => initials(facts.authorName),
    };
    const joined = (document: string) =>
        elements.map((name) => (name === "document" ? document : added[name]())).filter(Boolean).join(separator);
    const excess = [...joined(stem), ...extension].length - MAX_FILENAME_CHARS;
    if (excess <= 0) return joined(stem) + extension;
    // The document's own name gives way, never what LiTT adds to it.
    const chars = [...stem];
    const shorter = joined(trimTail(chars.slice(0, Math.max(0, chars.length - excess)).join("")));
    // What is added can fill the limit by itself (several long elements): then the end goes.
    const room = Math.max(0, MAX_FILENAME_CHARS - [...extension].length);
    return trimTail([...shorter].slice(0, room).join("")) + extension;
}
