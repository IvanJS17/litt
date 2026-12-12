import es from "@docx-editor.dev/i18n/es";
import type { PartialLocaleStrings } from "@docx-editor.dev/i18n";

/** LiTT's own words in the editor, from the app's catalog (packages/i18n). */
export interface DocxEditorWords {
    /** The «Comentarios y cambios» button. */
    comments: string;
    /** The Copy formatting shortcut: the editor draws the KEY, not a word, when its dictionary lacks it. */
    copyFormattingShortcut: string;
}

const isTree = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function merge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(over)) {
        const current = out[key];
        out[key] = isTree(current) && isTree(value) ? merge(current, value) : value;
    }
    return out;
}

/**
 * What the editor shows, in the app's language. The editor ships a complete
 * Spanish dictionary (every key it has in English), so es-MX takes all of it,
 * with LiTT's words on top; English is the editor's own default and needs only
 * LiTT's words. `docxEditorLocale.test.ts` fails if a key goes missing or a
 * string stays in English, including the keys the editor's code looks up that
 * its own dictionaries lack (`contextMenu.copyFormattingShortcut`).
 */
export function docxEditorStrings(locale: string, words: DocxEditorWords): PartialLocaleStrings {
    const own = {
        formattingBar: { commentsAndChanges: words.comments },
        contextMenu: { copyFormattingShortcut: words.copyFormattingShortcut },
    };
    return (locale === "es-MX" ? merge(es as Record<string, unknown>, own) : own) as PartialLocaleStrings;
}
