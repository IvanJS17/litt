import { describe, expect, it } from "vitest";
import {
    LEVEL_SNOOZE_NEW_ATTEMPTS,
    LEVEL_SUGGEST_MIN_ATTEMPTS,
    LEVEL_SUGGEST_SOLID_COINCIDED,
    proposeLevelChange,
    type LevelStage,
    type LevelTurn,
} from "./trainingLevel";

const STAGE_AT = "2026-11-01T00:00:00Z";
const stage = (over: Partial<LevelStage> = {}): LevelStage => ({
    practice: "corporativo",
    stage: "pasante",
    level: 1,
    updated_at: STAGE_AT,
    level_updated_at: null,
    level_suggestion_snoozed_at: null,
    ...over,
});
const day = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, 0, 0) + n * 86_400_000).toISOString();
/** `good` solid coincidences followed by `bad` ones that are not, oldest first, in `corporativo`. */
function turns(good: number, bad: number, over: Partial<LevelTurn> = {}): LevelTurn[] {
    return Array.from({ length: good + bad }, (_, i) => ({
        id: `t${i}`,
        practice: "corporativo",
        at: day(i + 1),
        verdict: i < good ? "coincide" : "parcial",
        foundation: i < good ? "solid" : "weak",
        ...over,
    })) as LevelTurn[];
}
const suggestionOf = (s: LevelStage[], t: LevelTurn[]) => proposeLevelChange({ stages: s, turns: t })[0]!.suggestion;

describe("proposeLevelChange (P11)", () => {
    it("exposes the thresholds: 10 attempts, 8 of the last 10, 5 new ones after «Ahora no»", () => {
        expect([LEVEL_SUGGEST_MIN_ATTEMPTS, LEVEL_SUGGEST_SOLID_COINCIDED, LEVEL_SNOOZE_NEW_ATTEMPTS]).toEqual([10, 8, 5]);
    });

    it("does not suggest with 7 of 10", () => {
        expect(suggestionOf([stage()], turns(7, 3))).toBeNull();
    });

    it("suggests with 8 of 10, with the counts and the dated evidence of the last 10", () => {
        const suggestion = suggestionOf([stage()], turns(8, 2));
        expect(suggestion).toMatchObject({ to: 2, attempts: 10, window: 10, solid_coincided: 8 });
        expect(suggestion!.evidence).toHaveLength(10);
    });

    it("needs at least 10 attempts since the level changed: 9 of 9 is not enough", () => {
        expect(suggestionOf([stage()], turns(9, 0))).toBeNull();
    });

    it("only weighs the LAST 10: older misses do not count, older hits do not rescue", () => {
        const older = turns(0, 5).map((t, i) => ({ ...t, id: `old${i}`, at: day(i + 1) }));
        const recent = turns(8, 2).map((t, i) => ({ ...t, id: `new${i}`, at: day(i + 10) }));
        expect(suggestionOf([stage()], [...older, ...recent])).toMatchObject({ attempts: 15, solid_coincided: 8 });
        const rescued = turns(10, 0).map((t, i) => ({ ...t, id: `h${i}`, at: day(i + 1) }));
        const lately = turns(0, 3).map((t, i) => ({ ...t, id: `m${i}`, at: day(i + 20) }));
        expect(suggestionOf([stage()], [...rescued, ...lately])).toBeNull();
    });

    it("a coincidence on a weak or wrong foundation does not count; neither does a null foundation", () => {
        expect(suggestionOf([stage()], turns(10, 0, { foundation: "weak" }))).toBeNull();
        expect(suggestionOf([stage()], turns(10, 0, { foundation: "wrong" }))).toBeNull();
        expect(suggestionOf([stage()], turns(10, 0, { foundation: null }))).toBeNull();
    });

    it("the mentor's verdict wins: the loader hands the effective verdict, and a non-coincide does not count", () => {
        expect(suggestionOf([stage()], turns(10, 0, { verdict: "no_coincide" }))).toBeNull();
    });

    it("counts only attempts since the level last changed, not the stage's date alone", () => {
        const s = stage({ level_updated_at: day(8) });
        // 10 attempts, but only 3 after day 8
        expect(suggestionOf([s], turns(10, 0))).toBeNull();
        expect(suggestionOf([stage({ level_updated_at: day(0.5) })], turns(10, 0))).not.toBeNull();
    });

    it("attempts before the stage last changed never count", () => {
        expect(suggestionOf([stage({ updated_at: day(6) })], turns(10, 0))).toBeNull();
    });

    it("never suggests going down, nor from level 2, nor for a junior", () => {
        expect(suggestionOf([stage({ level: 2 })], turns(0, 12))).toBeNull();
        expect(suggestionOf([stage({ level: 2 })], turns(10, 0))).toBeNull();
        expect(proposeLevelChange({ stages: [stage({ stage: "junior" })], turns: turns(10, 0) })).toEqual([]);
    });

    it("a practice stage counts only its own practice; the general stage counts any", () => {
        const other = turns(10, 0, { practice: "laboral" });
        expect(suggestionOf([stage()], other)).toBeNull();
        expect(suggestionOf([stage({ practice: null })], other)).not.toBeNull();
    });

    it("«Ahora no» hides it until 5 new attempts come after it", () => {
        const base = turns(10, 0);
        const snoozed = stage({ level_suggestion_snoozed_at: day(10.5) });
        const entry = (extra: number) =>
            proposeLevelChange({
                stages: [snoozed],
                turns: [
                    ...base,
                    ...Array.from({ length: extra }, (_, i) => ({ ...base[0]!, id: `n${i}`, at: day(11 + i) })),
                ],
            })[0]!;
        expect(entry(0)).toMatchObject({ suggestion: null, snoozed: true });
        expect(entry(4)).toMatchObject({ suggestion: null, snoozed: true });
        expect(entry(5)).toMatchObject({ snoozed: false, suggestion: { to: 2 } });
    });

    it("a snooze older than the stage or level change is forgotten", () => {
        const s = stage({ level_updated_at: day(0.2), level_suggestion_snoozed_at: day(0.1) });
        expect(proposeLevelChange({ stages: [s], turns: turns(10, 0) })[0]).toMatchObject({ snoozed: false });
    });

    it("reports each pasante stage with its level, in a stable order, with no ranking of any kind", () => {
        const out = proposeLevelChange({
            stages: [stage({ practice: "laboral", level: 2 }), stage({ practice: null }), stage({ practice: "corporativo" })],
            turns: [],
        });
        expect(out.map((e) => [e.practice, e.level])).toEqual([
            [null, 1],
            ["corporativo", 1],
            ["laboral", 2],
        ]);
        expect(out.every((e) => e.suggestion === null && e.attempts === 0)).toBe(true);
        expect(proposeLevelChange({ stages: [stage()], turns: turns(3, 0) })[0]).toMatchObject({ attempts: 3, suggestion: null });
    });
});
