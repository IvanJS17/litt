import { describe, expect, it } from "vitest";
import { buildUserFunctionExport as buildFunctionExport } from "../buildJsonExport";
import { makeExportDb, type Row } from "./exportDb.fixture";

// Privacidad y datos: the export of one function (projects, library,
// playbooks, skills) is a slice of the account export, so it carries only what
// the person can open today.

const userId = "u1";
const email = "u1@example.test";
const ids = (rows: Row[]) => rows.map((row) => row.id);
type Exported = Record<string, Row[]> & { held_back?: { counts: Record<string, number> } };
const buildUserFunctionExport = async (...args: Parameters<typeof buildFunctionExport>) =>
    (await buildFunctionExport(...args)) as unknown as Exported;

function fixtures(): Record<string, Row[]> {
    const mine = (id: string, fields: Row = {}): Row => ({
        id,
        user_id: userId,
        project_id: null,
        org_id: null,
        archived_at: null,
        ...fields,
    });
    return {
        organizations: [{ id: "firm", kind: "team" }, { id: "former", kind: "team" }],
        // The person is a member of "firm" and no longer of "former".
        org_members: [{ org_id: "firm", user_id: userId, role: "member" }],
        projects: [
            mine("project-open", { org_id: "firm", visibility: "organization" }),
            mine("project-former", { org_id: "former", visibility: "organization" }),
        ],
        documents: [
            mine("doc-library", { org_id: "firm" }),
            // Another member's library document in the same firm: never this person's rows.
            mine("doc-colleague", { org_id: "firm", user_id: "colleague" }),
            mine("doc-open", { org_id: "firm", project_id: "project-open" }),
            mine("doc-former", { org_id: "former", project_id: "project-former" }),
            mine("doc-skill", { org_id: "firm", skill_id: "skill-1" }),
        ],
        library_folders: [mine("folder-1", { org_id: "firm" }), mine("folder-colleague", { org_id: "firm", user_id: "colleague" })],
        skills: [mine("skill-1", { org_id: "firm" })],
    };
}

describe("export by function: what the person can open today", () => {
    it("the projects export of a firm the person has left holds back the matter and its documents", async () => {
        const { db } = makeExportDb(fixtures());
        const exported = await buildUserFunctionExport(db, userId, email, "former", "projects");
        expect(ids(exported.projects)).toEqual([]);
        expect(ids(exported.documents)).toEqual([]);
        expect(JSON.stringify(exported)).not.toMatch(/project-former|doc-former/);
        expect(exported.held_back?.counts).toMatchObject({ projects: 1 });
    });

    it("the library export carries the person's library only: no matter, skill or other member's document", async () => {
        const { db } = makeExportDb(fixtures());
        const exported = await buildUserFunctionExport(db, userId, email, "firm", "library");
        expect(ids(exported.documents)).toEqual(["doc-library"]);
        expect(ids(exported.library_folders)).toEqual(["folder-1"]);
        expect(JSON.stringify(exported)).not.toMatch(/colleague|doc-open|doc-skill/);
    });
});
