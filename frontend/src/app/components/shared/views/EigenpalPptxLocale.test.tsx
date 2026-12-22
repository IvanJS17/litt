import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import enUS from "../../../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import PptxRenderer from "./EigenpalPptxRenderer";

// The editor's translator falls back to its own English for every key the host's `locale`
// does not hold, so a missing key shows English in es-MX. Rather than cover keys one by one,
// this test reads the library's whole English catalog (the pinned version in node_modules)
// and requires every reachable key.

const state = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));

vi.mock("@pptx-editor.dev/core/styles/editor.css", () => ({}));
vi.mock("@pptx-editor.dev/react", () => {
    const editor = (props: Record<string, unknown> & { children?: ReactNode }) => {
        state.props = props;
        return <div>{props.children}</div>;
    };
    const PptxEditor = Object.assign(editor, { SlideRail: { Collapse: () => null, Expand: () => null } });
    return {
        PptxEditor,
        useEditorState: () => false,
        useOpenFailure: () => ({ failure: null }),
        useDocumentSearch: () => ({ find: vi.fn(), clear: vi.fn() }),
        usePptxEditor: () => null,
    };
});
afterEach(cleanup);

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
    const out = new Map<string, string>();
    for (const [key, value] of Object.entries(tree)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value === "object") for (const [k, v] of flatten(value, path)) out.set(k, v);
        else out.set(path, value);
    }
    return out;
}

/**
 * Namespaces left out, each because the read-only viewer cannot show them: the toolbar and
 * ribbon are not mounted (`toolbar={false}`); the canvas menu, the rail's slide menu and the
 * section menu are off (`contextMenu={false}` and `popups` turn off all three, which
 * `EigenpalPptxRailMenu.test.tsx` checks against the real editor, because the first one alone
 * leaves the rail's menu working); the rest are the dialogs, panels and formatting controls that
 * only open from those, or from the side panel, which the viewer does not mount. `toolbar` is
 * left out except the view switch (`presentationView` and `views.*`), which the editor's default
 * workspace floats over the slide next to the zoom pill and the read-only badge. The status bar
 * is not mounted (the sugar `PptxEditor` mounts the slide rail, the workspace, the find bar,
 * the edit notice, the loading and font notices, the notes pane and the slideshow), so its
 * `statusBar.*` keys are required only because they are cheap to keep. Everything else, errors and
 * `disabled` notices included, is required, so a key a future editor version starts showing in
 * viewing mode is caught here.
 */
const EDITING_ONLY = new Set([
    "toolbar", "shapes", "panel", "contextMenu", "menu", "fontDialog", "table", "pattern", "pictureFormat",
    "chartFormat", "paragraphDialog", "colors", "chartData", "pageSetup", "bulletsAndNumberingDialog",
    "inspector", "imageProperties", "background", "diagram", "equation", "gradient", "columnsDialog",
    "shapeGallery", "layoutGallery", "ribbon", "imageAltText", "comments", "selectionPane",
]);
const VIEW_SWITCH = ["toolbar.presentationView", "toolbar.views.normal", "toolbar.views.slideSorter", "toolbar.views.slideMaster"];

/** Spanish that is the English word, number or unit: the only values allowed to match. */
const SAME_IN_SPANISH = new Set([
    "app.productName", "app.extension", "app.adapter", "zoom.ariaLabel", "zoom.level", "zoom.levelAriaLabel", "toolbar.views.normal",
]);

/** English shortened on purpose: the library's wording does not fit a phone-width find bar. */
const SHORTER_IN_ENGLISH = new Map([["find.findPlaceholder", "Find"]]);

const english = flatten(
    JSON.parse(readFileSync(createRequire(import.meta.url).resolve("@pptx-editor.dev/i18n/en.json"), "utf8")) as Tree,
);
const required = [...english.keys()].filter((k) => !EDITING_ONLY.has(k.split(".")[0]) || VIEW_SWITCH.includes(k));

function localeFor(locale: "es-MX" | "en-US"): Map<string, string> {
    render(
        <IntlClientProvider locale={locale} messages={(locale === "es-MX" ? esMX : enUS) as never}>
            <PptxRenderer bytes={new ArrayBuffer(1)} onReady={vi.fn()} onRefused={vi.fn()} />
        </IntlClientProvider>,
    );
    return flatten(state.props?.locale as Tree);
}

describe("the PPTX editor's words", () => {
    it("reads the whole library catalog, minus the justified editing-only namespaces", () => {
        // 1638 keys in the pinned library; a smaller number means the path or the filter broke.
        expect(english.size).toBeGreaterThan(1500);
        expect(required.length).toBeGreaterThan(350);
        expect(required.length).toBeLessThan(english.size);
    });

    it("in es-MX provides every key the viewer can reach, none of them in English", () => {
        const es = localeFor("es-MX");
        const missing = required.filter((k) => !es.has(k));
        const inEnglish = required.filter((k) => es.get(k) === english.get(k) && !SAME_IN_SPANISH.has(k));
        expect({ missing, inEnglish }).toEqual({ missing: [], inEnglish: [] });
    });

    it("in en-US gives the library's English verbatim", () => {
        const en = localeFor("en-US");
        const different = required.filter((k) => en.get(k) !== (SHORTER_IN_ENGLISH.get(k) ?? english.get(k)));
        expect(different).toEqual([]);
    });

    it("keeps each hole ({index}, {url}, …) the library fills in", () => {
        const es = localeFor("es-MX");
        const holes = (text: string | undefined) => (text?.match(/\{\w+\}/g) ?? []).sort();
        const moved = required.filter((k) => JSON.stringify(holes(es.get(k))) !== JSON.stringify(holes(english.get(k))));
        expect(moved).toEqual([]);
    });
});
