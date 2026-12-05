import { describe, expect, it } from "vitest";
import { memoryDb, type Row } from "../__tests__/helpers/memoryDb";
import { resolveTrainingLevel } from "./training";

const ORG = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const PROJECT = "00000000-0000-4000-8000-000000000020";

const stage = (practice: string | null, stageName: string, level: number): Row => ({
    org_id: ORG,
    trainee_user_id: USER,
    practice,
    stage: stageName,
    level,
});

function world(rows: Row[], projectPractice: string | null = "corporativo") {
    return memoryDb({
        training_stages: rows,
        projects: [{ id: PROJECT, practice: projectPractice }],
        matters: [],
    }).db;
}

describe("resolveTrainingLevel", () => {
    it("is 1 for a person with no stage, and outside an organization", async () => {
        expect(await resolveTrainingLevel(world([]), USER, { orgId: ORG })).toBe(1);
        expect(await resolveTrainingLevel(world([stage(null, "pasante", 2)]), USER, { orgId: null })).toBe(1);
    });

    it("reads the level of the row that gives the effective stage: the practice area first", async () => {
        const rows = [stage(null, "pasante", 1), stage("corporativo", "pasante", 2)];
        expect(await resolveTrainingLevel(world(rows), USER, { orgId: ORG, projectId: PROJECT })).toBe(2);
        // Another practice area falls back to the general row.
        expect(await resolveTrainingLevel(world(rows, "laboral"), USER, { orgId: ORG, projectId: PROJECT })).toBe(1);
        expect(await resolveTrainingLevel(world(rows), USER, { orgId: ORG })).toBe(1);
        expect(await resolveTrainingLevel(world([stage(null, "pasante", 2)]), USER, { orgId: ORG })).toBe(2);
    });

    it("is 1 for a junior, whatever the column says, and for a value that is not 1 or 2", async () => {
        expect(await resolveTrainingLevel(world([stage(null, "junior", 2)]), USER, { orgId: ORG })).toBe(1);
        expect(await resolveTrainingLevel(world([stage(null, "pasante", 7)]), USER, { orgId: ORG })).toBe(1);
    });

    it("throws when the stage cannot be read, as the stage does", async () => {
        const { db, failNext } = memoryDb({ training_stages: [], projects: [], matters: [] });
        failNext("training_stages", "select", { message: "down" });
        await expect(resolveTrainingLevel(db, USER, { orgId: ORG })).rejects.toBeTruthy();
    });
});
