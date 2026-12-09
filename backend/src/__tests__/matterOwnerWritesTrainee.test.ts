import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A person in training is never Responsable (matter_owner) of an iguala. Every
// SQL function that can write that role asks the one shared check
// (public.matter_member_in_training), directly or through matter_team_validate,
// so a new path cannot skip the rule. Judged on the final definition of each
// function in schema.sql (a later `create or replace` wins).
const schema = readFileSync(path.resolve(__dirname, "../../schema.sql"), "utf8");

function finalFunctionBodies(sql: string): Map<string, string> {
    const bodies = new Map<string, string>();
    const start = /create or replace function public\.(\w+)\s*\(/g;
    const starts = [...sql.matchAll(start)];
    starts.forEach((match, index) => {
        const end = index + 1 < starts.length ? starts[index + 1].index! : sql.length;
        bodies.set(match[1], sql.slice(match.index!, end));
    });
    return bodies;
}

/** Writes to matter_memberships that can set or keep a role. */
const WRITES = /(insert\s+into\s+public\.matter_memberships|update\s+public\.matter_memberships\s+set\s+role)/i;
const CHECKS = /matter_member_in_training\(|matter_team_validate\(/;
/** Functions that write a membership without ever giving matter_owner, with the reason. */
const EXEMPT: Record<string, string> = {
    // Revokes (status only) are not role writes; none listed today.
};

describe("a person in training is never given matter_owner in SQL", () => {
    const bodies = finalFunctionBodies(schema);
    const writers = [...bodies].filter(([, body]) => WRITES.test(body));

    it("finds the functions that write matter_memberships", () => {
        expect(writers.map(([name]) => name).sort()).toEqual(
            expect.arrayContaining([
                "assign_matter_owner",
                "create_retainer_matter",
                "matter_succession_on_departure",
                "set_matter_team",
            ]),
        );
    });

    it.each(writers.map(([name, body]) => [name, body]))("%s asks the shared formation check", (name, body) => {
        if (name in EXEMPT) return;
        expect(body, `${name} writes matter_memberships without matter_member_in_training`).toMatch(CHECKS);
    });

    it("the check itself is defined once: a stage or a mentor assigned, in the firm", () => {
        const body = bodies.get("matter_member_in_training") ?? "";
        expect(body).toMatch(/from public\.training_stages/);
        expect(body).toMatch(/from public\.training_pupils/);
        expect(body).toMatch(/trainee_user_id = p_user_id/);
    });

    it("the guard notices a writer that skips the check", () => {
        const skipping = "create or replace function public.rogue()\nas $$ insert into public.matter_memberships(matter_id,user_id,role) values (a,b,'matter_owner'); $$;";
        const found = [...finalFunctionBodies(skipping)].filter(([, b]) => WRITES.test(b) && !CHECKS.test(b));
        expect(found.map(([n]) => n)).toEqual(["rogue"]);
    });
});
