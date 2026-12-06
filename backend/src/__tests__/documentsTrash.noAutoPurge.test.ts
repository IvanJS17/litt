// AGENTS, Retention (TD-008): no automatic deletion of real data without a
// recorded decision. A matter's Papelera is emptied by a person, never by
// time: «30 days» is only the undo window. This guard reads the source so a
// future job cannot quietly start purging by age.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
        return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
    });
}

describe("the Papelera is never emptied by time", () => {
    const files = sources(SRC).map((path) => ({ path, text: readFileSync(path, "utf8") }));

    it("no source compares trashed_at with a date to decide a deletion", () => {
        const offenders = files.filter(
            ({ text }) =>
                /\.(lt|lte)\(\s*["'`]trashed_at["'`]/.test(text) ||
                /trashed_at\s*(<|<=)\s*(now\(\)|current_)/i.test(text) ||
                /trashed_at[^\n]{0,60}interval/i.test(text),
        );
        expect(offenders.map(({ path }) => path)).toEqual([]);
    });

    it("the days are read only by the Papelera's own modules", () => {
        const users = files
            .filter(({ text }) => text.includes("TRASH_UNDO_DAYS"))
            .map(({ path }) => path.replace(SRC, ""));
        const stray = users.filter((path) => !/documents\.trash\.ts$|mcp\.tools\.trash\.ts$|projects\.trash\.ts$|documents\.service\.ts$/.test(path));
        expect(stray).toEqual([]);
    });

    it("the delete route answers move_to_trash_first for a document outside the Papelera", () => {
        const guarded = files
            .filter(({ text }) => text.includes("MOVE_TO_TRASH_FIRST_CODE"))
            .map(({ path }) => path.replace(SRC, ""));
        expect(guarded.some((path) => /documents\.routes\.ts$/.test(path))).toBe(true);
    });
});
