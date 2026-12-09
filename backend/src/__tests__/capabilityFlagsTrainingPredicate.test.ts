import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A flag the page uses to offer an action (can_write, can_decide, can_switch, can_edit…) is computed with the
// SAME predicate the server's write refuses with. «In training» is one definition (isTrainingMember /
// listTrainingMemberIds: a stage OR a mentor assigned); resolveTrainingStage answers a different question (WHICH
// stage, for the release of work), so a module that computes a capability flag must not ask it: a pupil without a
// stage would be offered a form the save then refuses (the line-of-business form, t_924d504c). The flags are also
// checked against the real writes, with a pupil without a stage, in inTrainingPupils.supabase.test.ts.
const MODULES = path.resolve(__dirname, "../modules");

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) return name === "__tests__" ? [] : sources(file);
        return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [file] : [];
    });
}

const FLAG = /\bcan_(write|decide|switch|edit|assign|add_member|mark|approve)\w*\s*[:=]/;
const STAGE_LOOKUP = /\b(resolveTrainingStage|getEffectiveTrainingStage)\b|from\("training_stages"\)/;

/** Files that read a stage AND compute a capability flag, with the reason the stage is the right question there. */
const STAGE_BASED_ON_PURPOSE: Record<string, string> = {};

describe("capability flags use the training predicate the write uses", () => {
    const files = sources(MODULES).map((file) => ({ rel: path.relative(MODULES, file), text: readFileSync(file, "utf8") }));

    it("no module computes a can_* flag in a file that asks which stage somebody is at", () => {
        const offenders = files
            .filter(({ rel, text }) => FLAG.test(text) && STAGE_LOOKUP.test(text) && !(rel in STAGE_BASED_ON_PURPOSE))
            .map(({ rel }) => rel);
        expect(offenders).toEqual([]);
    });

    it("the scan sees the flags it is about (so an empty result means something)", () => {
        const flagged = files.filter(({ text }) => FLAG.test(text)).map(({ rel }) => rel);
        expect(flagged).toEqual(
            expect.arrayContaining([
                "client-profile/client-profile.lineOfBusiness.ts",
                "client-profile/client-profile.facts.ts",
                "law-alerts/lawAlerts.read.ts",
            ]),
        );
    });

    it("the line of business is offered by the same refusal its save uses", () => {
        const text = files.find(({ rel }) => rel === "client-profile/client-profile.lineOfBusiness.ts")!.text;
        expect(text).not.toMatch(STAGE_LOOKUP);
        expect(text.match(/refuseTrainee\(/g)?.length).toBeGreaterThanOrEqual(2);
    });
});
