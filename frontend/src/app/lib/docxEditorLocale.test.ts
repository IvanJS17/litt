import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@docx-editor.dev/i18n/en";
import enUS from "../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../packages/i18n/messages/es-MX.json";
import { docxEditorStrings } from "./docxEditorLocale";

type Tree = { [key: string]: string | Tree };
const flatten = (tree: Tree, prefix = ""): Record<string, string> =>
    Object.fromEntries(
        Object.entries(tree).flatMap(([key, value]) =>
            typeof value === "object" && value
                ? Object.entries(flatten(value, `${prefix}${key}.`))
                : [[`${prefix}${key}`, value as string]],
        ),
    );

const words = { comments: "Comentarios", copyFormattingShortcut: "Ctrl+Alt+C" };
const spanish = flatten(docxEditorStrings("es-MX", words) as Tree);
const english = flatten(en as Tree);

// What the editor shows in es-MX comes from its Spanish dictionary plus LiTT's
// own words. A word the package leaves in English, or a key it forgot, is what
// the reviewer saw: «Editing», «Bold (Ctrl+B)», «Document content» and the raw
// key `contextMenu.copyFormattingShortcut`.
describe("the editor's dictionary in es-MX", () => {
    it("has a value for every key the English dictionary has", () => {
        expect(Object.keys(english).filter((key) => !(key in spanish))).toEqual([]);
    });

    it("never shows an English string where the English dictionary has the same one", () => {
        // Words that are the same in Spanish (proper names, loan words, formats).
        // A new entry here is a decision, not a default: a package update that
        // adds an untranslated string fails this test until someone looks at it.
        const sameInSpanish = new Set([
            "toolbar.exportMarkdown",
            "toolbar.bookmarkShortcut",
            "styles.normal",
            "font.sansSerif",
            "font.serif",
            "zoom.ariaLabel",
            "colorPicker.colors.magenta",
            "dialogs.pageSetup.pageSizes.legal",
            "dialogs.pageSetup.pageSizeNames.legal",
            "dialogs.pageSetup.pageSizeOption",
            "dialogs.watermark.color",
            "dialogs.watermark.horizontal",
            "dialogs.watermark.diagonal",
            "dialogs.paragraph.general",
            "dialogs.paragraph.tabAlignDecimal",
            "dialogs.paragraph.tabPositionLabelCm",
            "contextMenu.pasteWithoutFormattingShortcut",
            "contextMenu.copyFormattingShortcut",
            "errors.errorLabel",
            "table.borderStyles.triple",
            "hyperlinkPopup.urlPlaceholder",
            "notes.editingRegion",
            "review.original",
            "chart.data.cellLabel",
            "shape.pane.widthPoints",
            "formattingBar.groups.zoom",
        ]);
        const untranslated = Object.keys(english).filter(
            (key) =>
                spanish[key] === english[key] &&
                !sameInSpanish.has(key) &&
                // Key chords (Ctrl+O) are the same in every language.
                !/Shortcut(Apple)?$/.test(key) &&
                /[A-Za-z]{4}/.test(english[key]),
        );
        expect(untranslated).toEqual([]);
    });

    it("speaks the names the reviewer saw in English", () => {
        expect(spanish["editingMode.editing"]).toBe("Edición");
        expect(spanish["editor.documentContent"]).toBe("Contenido del documento");
        expect(spanish["formattingBar.bold"]).toBe("Negrita");
        expect(spanish["formattingBar.commentsAndChanges"]).toBe("Comentarios");
        expect(spanish["contextMenu.copyFormattingShortcut"]).toBe("Ctrl+Alt+C");
    });

    it("has every key the editor's code looks up, so no raw key is ever drawn", () => {
        const source = readFileSync(
            resolve(process.cwd(), "node_modules/@docx-editor.dev/react/dist/index.mjs"),
            "utf8",
        );
        const namespaces = new Set(Object.keys(english).map((key) => key.split(".")[0]));
        const used = new Set<string>();
        for (const match of source.matchAll(/[A-Za-z]*Key:"([A-Za-z]+(?:\.[A-Za-z0-9]+)+)"/g)) {
            if (namespaces.has(match[1].split(".")[0])) used.add(match[1]);
        }
        expect(used.size).toBeGreaterThan(50);
        expect([...used].filter((key) => !(key in spanish))).toEqual([]);
    });
});

describe("the editor in en-US", () => {
    it("takes only LiTT's own words over the editor's English", () => {
        expect(docxEditorStrings("en-US", words)).toEqual({
            formattingBar: { commentsAndChanges: "Comentarios" },
            contextMenu: { copyFormattingShortcut: "Ctrl+Alt+C" },
        });
    });
});

// The viewer's own strings (not the editor's): none may be left as the English
// text in the es-MX catalog.
describe("the viewer's own strings in es-MX", () => {
    const namespaces = ["docxView", "eigenpalDocxRenderer", "docxSaveErrorPopup", "documentTitleRow"] as const;
    for (const name of namespaces) {
        it(`shared.${name} is translated`, () => {
            const source = flatten((enUS as unknown as { shared: Tree }).shared[name] as Tree);
            const target = flatten((esMX as unknown as { shared: Tree }).shared[name] as Tree);
            const same = Object.keys(source).filter(
                (key) => target[key] === source[key] && /[A-Za-z]{4}/.test(source[key]) && !/^(Ctrl|Cmd)/.test(source[key]),
            );
            expect(same).toEqual([]);
        });
    }
});
