import { describe, expect, it } from "vitest";
import { AUDIT_EXPORT_LIMIT, AUDIT_LEGACY_VALUES, parseQuery, queryEvents } from "../auditExport";

// audit_events is insert-only: rows written before workflows became skills keep
// action "workflow.applied" and surface "workflows". Choosing the skill value in
// the history filter must return both (ledger §43). This double applies eq/in to
// real rows, so the assertion is on what comes back, not on the call made.
const ROWS = [
    { id: "old-action", user_id: "u1", action: "workflow.applied", surface: "workflows" },
    { id: "new-action", user_id: "u1", action: "skill.applied", surface: "skills" },
    { id: "other", user_id: "u1", action: "document.edited", surface: "project" },
];

function makeDb() {
    function builder(table: string) {
        const filters: ((row: Record<string, unknown>) => boolean)[] = [];
        const b: Record<string, unknown> = {
            select: () => b,
            or: () => b,
            is: () => b,
            ilike: () => b,
            not: () => b,
            gte: () => b,
            lte: () => b,
            order: () => b,
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
            eq: (column: string, value: unknown) => {
                if (table === "audit_events") filters.push((r) => r[column] === value);
                return b;
            },
            in: (column: string, values: unknown[]) => {
                if (table === "audit_events") filters.push((r) => values.includes(r[column]));
                return b;
            },
            range: () => {
                const data = ROWS.filter((r) => filters.every((f) => f(r)));
                return Promise.resolve({ data, error: null, count: data.length });
            },
            then: (resolve: (v: unknown) => unknown) =>
                Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return b;
    }
    return { from: (table: string) => builder(table) } as never;
}

async function ids(raw: Record<string, string>) {
    const parsed = parseQuery(raw, AUDIT_EXPORT_LIMIT);
    if (!parsed.ok) throw new Error("query rejected");
    const { data } = await queryEvents(makeDb(), "u1", undefined, parsed.query, false);
    return (data ?? []).map((e) => String((e as { id?: unknown }).id)).sort();
}

describe("the audit filter and the names rows were recorded with", () => {
    it("«Skill applied» returns the rows recorded as workflow.applied too", async () => {
        expect(await ids({ action: "skill.applied" })).toEqual(["new-action", "old-action"]);
    });
    it("«Skills» (the application) returns the rows recorded as workflows too", async () => {
        expect(await ids({ surface: "skills" })).toEqual(["new-action", "old-action"]);
    });
    it("any other value still matches by equality", async () => {
        expect(await ids({ action: "document.edited" })).toEqual(["other"]);
        expect(await ids({ surface: "project" })).toEqual(["other"]);
    });
    it("only the legacy names are aliased", () => {
        expect(AUDIT_LEGACY_VALUES).toEqual({
            action: { "skill.applied": ["workflow.applied"] },
            surface: { skills: ["workflows"] },
        });
    });
});
