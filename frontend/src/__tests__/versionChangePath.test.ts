// Every action that creates, activates, restores or deletes a document version must end in the
// ONE client path (`documentVersionChanged`), or the explorer, the head the chat reads and the
// open tab disagree about which version is current (PR #572: Markdown saves and deleting the
// current version escaped it). This fitness test makes a new route unable to skip it.
//
//   1. Every mikeApi function that writes to `/versions` is listed below, as one that changes the
//      document's current version (GUARDED) or as one that provably does not (EXEMPT, with why).
//      A new one is in neither list, so this test fails until its author decides.
//   2. Every CALL of a GUARDED function in production code has `documentVersionChanged` right after
//      it, in the same handler (ANNOUNCE_WINDOW lines), so a second, silent path inside a file that
//      already announces for another one is caught. A file listed in DELEGATES announces through
//      the file named there (UndoTurnEdits -> AssistantMessage).
//   3. Why announcing is enough (573-R3): a call site never moves the viewer itself. The viewer, the
//      explorer and the header follow the ONE announcement through its subscribers (the project page
//      listens with `onDocumentVersionChanged`; `followDocumentVersion` then moves the open tab). So
//      requiring each call site to also "move the viewer" would only duplicate that path and let the two
//      drift; the guard instead pins that the announcement has a production subscriber (last test).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const ROOT = join(SRC, "..", "..");

/** Writes that make or move the current version. */
const GUARDED = [
    "saveMarkdownVersion",
    "saveDocxVersion",
    "uploadDocumentVersion",
    "copyDocumentVersionFromDocument",
    "restorePreviousDocumentVersion",
    "deleteDocumentVersion",
];

/** Writes to /versions that leave the current version's id alone. */
const EXEMPT: Record<string, string> = {
    replaceDocumentVersionFile: "replaces the bytes of a version in place: same version id, same head",
    renameDocumentVersion: "renames a version: same version id, same head",
    approveTrainingVersion: "marks a version approved: same version id, same head",
};

/** File that calls a guarded function but announces through its caller. */
const DELEGATES: Record<string, string> = {
    "src/app/components/assistant/message/UndoTurnEdits.tsx": "src/app/components/assistant/AssistantMessage.tsx",
};

/** Lines after a guarded call within which the same handler must announce the change. */
const ANNOUNCE_WINDOW = 15;

/** The guarded calls in `code` that are not followed by an announcement within ANNOUNCE_WINDOW lines. */
export function unannouncedCalls(code: string, guarded: readonly string[]): string[] {
    // Comments name functions too; blank them (keeping every line number) so prose cannot trip the guard.
    const lines = code
        .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ""))
        .split("\n")
        .map((line) => line.replace(/\/\/.*$/, ""));
    const found: string[] = [];
    lines.forEach((line, index) => {
        const name = guarded.find((candidate) => new RegExp(`\\b${candidate}\\(`).test(line));
        if (!name) return;
        const after = lines.slice(index, index + ANNOUNCE_WINDOW + 1).join("\n");
        if (!/\bdocumentVersionChanged\(/.test(after)) found.push(`${name} (line ${index + 1})`);
    });
    return found;
}

function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
        return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

describe("one path for a change of version", () => {
    const api = readFileSync(join(SRC, "app/lib/mikeApi.ts"), "utf8");
    const writers = api
        .split("export async function ")
        .slice(1)
        .filter((body) => {
            const head = body.split("\nexport ")[0];
            // A plain fetch write to .../versions...; or an upload session whose purpose makes
            // or replaces a version (uploadDocumentVersion, saveDocxVersion, ... never say
            // "/versions" or "method:" themselves — uploadFilesWithSession does that for them).
            const restWrite = /\/versions/.test(head) && /method: "(POST|DELETE|PUT|PATCH)"/.test(head);
            const uploadWrite = /uploadFilesWithSession/.test(head) && /purpose: "document_version_(create|replace)"/.test(head);
            return restWrite || uploadWrite;
        })
        .map((body) => body.slice(0, body.indexOf("(")));

    it("every mikeApi write to /versions is classified (a new one must decide)", () => {
        expect(writers.length).toBeGreaterThanOrEqual(9);
        const known = new Set([...GUARDED, ...Object.keys(EXEMPT)]);
        expect(writers.filter((name) => !known.has(name))).toEqual([]);
        // and the lists name only functions that exist
        for (const name of known) expect(api).toContain(`export async function ${name}(`);
    });

    it("every caller of a guarded function announces the change", () => {
        const offenders: string[] = [];
        for (const dir of [join(SRC, "app"), join(ROOT, "word-addin/src")]) {
            for (const file of files(dir)) {
                const rel = relative(ROOT, file);
                if (rel === "frontend/src/app/lib/mikeApi.ts") continue;
                const code = readFileSync(file, "utf8");
                const key = rel.replace(/^frontend\//, "");
                const announcer = DELEGATES[key];
                if (announcer) {
                    const calls = GUARDED.filter((name) => new RegExp(`\\b${name}\\(`).test(code));
                    const text = readFileSync(join(ROOT, "frontend", announcer), "utf8");
                    if (calls.length > 0 && !/\bdocumentVersionChanged\(/.test(text)) offenders.push(`${rel} calls ${calls.join(", ")}`);
                    continue;
                }
                for (const call of unannouncedCalls(code, GUARDED)) offenders.push(`${rel}: ${call}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it("a second silent path in a file that already announces for another is caught", () => {
        const announced = "const a = await uploadDocumentVersion(id, file);\ndocumentVersionChanged({ documentId: id });\n";
        const silent = "const b = await deleteDocumentVersion(id, v);\nrefreshTable();\n" + "// filler\n".repeat(ANNOUNCE_WINDOW + 2) + "documentVersionChanged({ documentId: id });\n";
        expect(unannouncedCalls(announced, GUARDED)).toEqual([]);
        expect(unannouncedCalls(announced + silent, GUARDED)).toEqual(["deleteDocumentVersion (line 3)"]);
    });

    it("a function named only in a comment is not a call", () => {
        const code = "// restore with deleteDocumentVersion( id )\n/* uploadDocumentVersion(\n x */\nconst ok = 1;\n";
        expect(unannouncedCalls(code, GUARDED)).toEqual([]);
        expect(unannouncedCalls("await deleteDocumentVersion(id, v); // no announce\n", GUARDED)).toEqual(["deleteDocumentVersion (line 1)"]);
    });

    it("the announcement has a production listener that moves what is on screen (so announcing is enough)", () => {
        const listeners = files(join(SRC, "app")).filter(
            (file) => file !== join(SRC, "app/lib/documentVersionChanged.ts") && /\bonDocumentVersionChanged\(/.test(readFileSync(file, "utf8")),
        );
        expect(listeners.map((file) => relative(SRC, file))).toContain("app/(pages)/projects/[id]/assistant/chat/[chatId]/page.tsx");
    });
});
