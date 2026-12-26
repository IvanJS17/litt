// The names of the files a connected application takes out of LiTT: the name a
// person asked for, checked as they wrote it, or the one LiTT gives the file
// (lib/downloadNaming.ts); in both cases no two files of one list share a name.
//
// An asked-for name is never corrected: the person confirms the names they will
// get, so a name a computer cannot keep is refused with the rule it breaks.

import { ALLOWED_UPLOAD_TYPES, documentSuffix } from "./documentTypes";
import { uniqueArchiveFilename } from "./zipExport";

export const MAX_EXPORT_FILENAME_CHARS = 200;

// Separators, the characters Windows keeps to itself, control characters, the ones that are not seen (text-direction
// marks, zero-width spaces: a name must read on screen as it is written) and halves of a surrogate pair.
const FORBIDDEN_CHARACTER = /[/\\:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/u;
const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** The text without the characters a file name cannot contain. */
export function withoutForbiddenCharacters(text: string): string {
    // `split` cuts at every match, so the one rule serves the check and the removal.
    return text.split(FORBIDDEN_CHARACTER).join("");
}

/** The asked-for name without surrounding spaces, or the rule it breaks. */
export function checkAskedFilename(asked: string): { ok: true; name: string } | { ok: false; rule: string } {
    const name = asked.trim();
    const length = [...name].length;
    const rule =
        length < 1 || length > MAX_EXPORT_FILENAME_CHARS
            ? `a file name has 1 to ${MAX_EXPORT_FILENAME_CHARS} characters`
            : FORBIDDEN_CHARACTER.test(name)
              ? `a file name cannot contain / \\ : * ? " < > |, a control character or an invisible one`
              : name === "." || name === ".."
                ? `a file name cannot be "." or ".."`
                : /[. ]$/.test(name)
                  ? "a file name cannot end in a dot or a space"
                  : RESERVED_WINDOWS_NAME.test(name.split(".")[0]!.trimEnd())
                    ? "CON, PRN, AUX, NUL, COM1 to COM9 and LPT1 to LPT9 are reserved names in Windows"
                    : null;
    return rule ? { ok: false, rule } : { ok: true, name };
}

export type ExportName = {
    /** The name asked for, already passed through `checkAskedFilename`. */
    asked?: string;
    /** The name LiTT gives the file when none is asked for. */
    current: string;
    /** The type of the file that actually leaves. */
    fileType: string | null;
};

/** The server gives the extension: the one of the file that leaves, added to an asked-for name that does not end in it. */
function askedWithExtension(asked: string, current: string, fileType: string | null): string {
    const known = [(fileType ?? "").toLowerCase(), documentSuffix(current)].find((type) => ALLOWED_UPLOAD_TYPES.has(type));
    if (!known) return asked;
    return asked.toLowerCase().endsWith(`.${known}`) ? asked : `${asked}.${known}`;
}

/** One final name per file, in the list's order; a repeated name gets " (2)", " (3)"… */
export function finalExportFilenames(files: readonly ExportName[]): string[] {
    const used = new Set<string>();
    return files.map((file) =>
        uniqueArchiveFilename(file.asked === undefined ? file.current : askedWithExtension(file.asked, file.current, file.fileType), used),
    );
}
