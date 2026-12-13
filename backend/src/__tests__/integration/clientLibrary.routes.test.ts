import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The client library over HTTP, against an in-memory database and the REAL
// access checks (a project is open only to the active members of its matter):
// who marks and unmarks, that a mark is for the document's current version,
// what stops a piece from counting, and the insert-only record. Constraints,
// privileges and RLS of the table are covered against PostgreSQL in
// clientLibrary.postgres.test.ts; the second factor in
// clientLibraryStepUp.routes.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]> },
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../middleware/auth", async () => {
    const { authMock } = await import("../helpers/authMock.js");
    const mock = authMock();
    return {
        ...mock,
        requireAuth: (req: unknown, res: { locals: Record<string, unknown> }, next: () => void) =>
            mock.requireAuth(req, res, () => {
                res.locals.userId = h.caller.id;
                res.locals.userEmail = `${h.caller.id}@test.local`;
                next();
            }),
    };
});

import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const PLAIN_PROJECT = id(121);
const PUBLIC_PROJECT = id(122);
const OTHER_PROJECT = id(123);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const PUBLIC_MATTER = id(132);
const OTHER_MATTER = id(133);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const STRANGER = id(5);
const ADMIN = id(6);
const PASANTE = id(8);
const DOC = id(200);
const DOC_2 = id(201);
const PLAIN_DOC = id(202);
const OTHER_DOC = id(203);
const V1 = id(210);
const V2 = id(211);
const V3 = id(212);
const D2_V1 = id(213);
const PLAIN_V1 = id(214);
const OTHER_V1 = id(215);

/** What the database keeps in `text_revision`: it changes with the stored file (document_text_revision_changed). */
const rev = (versionId: string) => `r${versionId.slice(1)}`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const base = (project = PROJECT) => `/projects/${project}/client-library`;
const mark = (versionId: unknown, doc = DOC, project = PROJECT) =>
    request(app).put(`${base(project)}/documents/${doc}`).send({ version_id: versionId });
const unmark = (doc = DOC, project = PROJECT) => request(app).delete(`${base(project)}/documents/${doc}`);
const list = (project = PROJECT) => request(app).get(base(project));
const events = () => tables().client_library_events;
const doc = (docId: string) => tables().documents.find((row) => row.id === docId)!;

beforeEach(() => {
    const matterTeam = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    const teams = [
        ...matterTeam(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"], [VIEWER, "viewer"], [ADMIN, "editor"], [PASANTE, "editor"]]),
        ...matterTeam(PLAIN_MATTER, PLAIN_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
        ...matterTeam(PUBLIC_MATTER, PUBLIC_PROJECT, [[OWNER, "matter_owner"]]),
        ...matterTeam(OTHER_MATTER, OTHER_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
    ];
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" }))
                .concat([{ org_id: ORG, user_id: ADMIN, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, PLAIN_PROJECT, PUBLIC_PROJECT, OTHER_PROJECT].map((projectId) => ({
                id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null,
            })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private", status: "open" },
                { id: PUBLIC_MATTER, project_id: PUBLIC_PROJECT, workspace_id: WORKSPACE, name: "Pública", is_retainer: true, visibility: "public", status: "open" },
                { id: OTHER_MATTER, project_id: OTHER_PROJECT, workspace_id: WORKSPACE, name: "Otra iguala", is_retainer: true, visibility: "private", status: "open" },
            ],
            matter_memberships: teams.map(({ matter_id, user_id, role, status }) => ({ matter_id, user_id, role, status })),
            documents: [
                { id: DOC, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: V2 },
                { id: DOC_2, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: D2_V1 },
                { id: PLAIN_DOC, project_id: PLAIN_PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: PLAIN_V1 },
                { id: OTHER_DOC, project_id: OTHER_PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: OTHER_V1 },
            ],
            document_versions: [
                { id: V1, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null, text_revision: rev(V1) },
                { id: V2, document_id: DOC, version_number: 2, filename: "contrato.docx", deleted_at: null, text_revision: rev(V2) },
                { id: V3, document_id: DOC, version_number: 3, filename: "contrato.docx", deleted_at: null, text_revision: rev(V3) },
                { id: D2_V1, document_id: DOC_2, version_number: 1, filename: "poder.docx", deleted_at: null, text_revision: rev(D2_V1) },
                { id: PLAIN_V1, document_id: PLAIN_DOC, version_number: 1, filename: "demanda.docx", deleted_at: null, text_revision: rev(PLAIN_V1) },
                { id: OTHER_V1, document_id: OTHER_DOC, version_number: 1, filename: "otra.docx", deleted_at: null, text_revision: rev(OTHER_V1) },
            ],
            user_profiles: [
                { user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" },
                { user_id: ADMIN, display_name: "Ada Admin", email: "ada@example.test" },
            ],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            client_library_events: [],
        },
        {
            // The database's own rule: a private matter's project exists only for its active team.
            private_matter_denied_project_ids: (args, rows) => {
                const user = args.p_user_id as string;
                return (args.p_project_ids as string[]).filter((projectId) => {
                    const matter = rows.matters.find((m) => m.project_id === projectId);
                    return !!matter && matter.visibility === "private" &&
                        !rows.matter_memberships.some((m) => m.matter_id === matter.id && m.user_id === user && m.status === "active");
                });
            },
        },
        { maxRows: 1000, identity: { client_library_events: "seq" } },
    );
});

describe("who marks and unmarks", () => {
    it("a lawyer of the matter marks the current version, sees it listed, and removes it", async () => {
        as(EDITOR);
        const marked = await mark(V2);
        expect(marked.status).toBe(200);
        expect(marked.body).toEqual({ document_id: DOC, version_id: V2, marked: true, changed: true });
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({ matter_id: MATTER, document_id: DOC, version_id: V2, action: "marked", actor_user_id: EDITOR });

        const library = await list();
        expect(library.status).toBe(200);
        expect(library.body).toMatchObject({ retainer: true, can_write: true });
        expect(library.body.pieces).toHaveLength(1);
        expect(library.body.pieces[0]).toMatchObject({
            document_id: DOC, filename: "contrato.docx", state: "current",
            marked_version_id: V2, marked_version_number: 2, current_version_id: V2, current_version_number: 2,
            marked_by: EDITOR, marked_by_name: "Elena Editora",
        });

        const removed = await unmark();
        expect(removed.status).toBe(200);
        expect(removed.body).toEqual({ document_id: DOC, version_id: null, marked: false, changed: true });
        expect((await list()).body.pieces).toEqual([]);
        // Both decisions stay on record.
        expect(events().map((event) => [event.action, event.version_id, event.actor_user_id])).toEqual([
            ["marked", V2, EDITOR],
            ["unmarked", V2, EDITOR],
        ]);
    });

    it("the owner of the matter and a firm administrator who is a lawyer of it mark too", async () => {
        as(OWNER);
        expect((await mark(V2)).status).toBe(200);
        as(ADMIN);
        expect((await mark(D2_V1, DOC_2)).status).toBe(200);
        expect(events().map((event) => event.actor_user_id)).toEqual([OWNER, ADMIN]);
        expect((await list()).body.pieces.map((piece: { marked_by_name: string | null }) => piece.marked_by_name)).toEqual([
            "Ada Admin", null,
        ]);
    });

    it("a person in training is refused, with a code the web acts on, and nothing is written", async () => {
        as(EDITOR);
        await mark(V2);
        as(PASANTE);
        for (const res of [await mark(D2_V1, DOC_2), await unmark(), await list()]) {
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("client_library_trainee");
        }
        expect(events()).toHaveLength(1);
    });

    it("a viewer reads the list but cannot mark or unmark; a person outside the matter sees nothing of it", async () => {
        as(EDITOR);
        await mark(V2);
        as(VIEWER);
        const library = await list();
        expect(library.body).toMatchObject({ retainer: true, can_write: false });
        expect(library.body.pieces).toHaveLength(1);
        for (const res of [await mark(D2_V1, DOC_2), await unmark()]) {
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("matter_write_required");
        }
        as(STRANGER);
        for (const res of [await list(), await mark(D2_V1, DOC_2), await unmark()]) expect(res.status).toBe(404);
        expect(events()).toHaveLength(1);
    });

    it("a matter that is not a retainer has no library: marking is refused and the list is empty", async () => {
        as(OWNER);
        const res = await mark(PLAIN_V1, PLAIN_DOC, PLAIN_PROJECT);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("client_library_not_retainer");
        expect((await unmark(PLAIN_DOC, PLAIN_PROJECT)).status).toBe(409);
        expect((await list(PLAIN_PROJECT)).body).toEqual({ retainer: false, can_write: false, pieces: [], answers: [] });
        // A public matter that carries the retainer flag is not a retainer either.
        expect((await mark(id(999), DOC, PUBLIC_PROJECT)).status).toBe(409);
        expect(events()).toHaveLength(0);
    });

    it("refuses an id that is not a project of the caller or not a document of this matter", async () => {
        as(EDITOR);
        expect((await list("not-a-uuid")).status).toBe(404);
        expect((await mark(V2, id(777))).status).toBe(404);
        // A document of another matter cannot be marked through this one.
        expect((await mark(OTHER_V1, OTHER_DOC)).status).toBe(404);
        expect(events()).toHaveLength(0);
    });
});

describe("a mark is for one version", () => {
    it("refuses a version that is not the document's current one, and a body without a version", async () => {
        as(EDITOR);
        const old = await mark(V1);
        expect(old.status).toBe(409);
        expect(old.body.code).toBe("client_library_version_not_current");
        expect((await mark(D2_V1)).body.code).toBe("client_library_version_not_current");
        expect((await mark(undefined)).status).toBe(400);
        expect((await mark("v2")).status).toBe(400);
        expect((await request(app).put(`${base()}/documents/${DOC}`)).status).toBe(400);
        expect(events()).toHaveLength(0);
    });

    it("a version marked twice is recorded once; another version replaces the mark", async () => {
        as(EDITOR);
        await mark(V2);
        expect((await mark(V2)).body).toMatchObject({ marked: true, changed: false });
        expect(events()).toHaveLength(1);
        doc(DOC).current_version_id = V3;
        expect((await mark(V3)).body.changed).toBe(true);
        expect(events().map((event) => [event.action, event.version_id])).toEqual([["marked", V2], ["marked", V3]]);
    });

    it("a newer version does not count until the current one is marked: the piece is listed as a newer version", async () => {
        as(EDITOR);
        await mark(V2);
        doc(DOC).current_version_id = V3; // someone edits: version 3 becomes the current one
        const stale = (await list()).body.pieces;
        expect(stale).toHaveLength(1);
        expect(stale[0]).toMatchObject({
            state: "newer_version", marked_version_id: V2, marked_version_number: 2, current_version_id: V3, current_version_number: 3,
        });
        // Editing wrote nothing in the library.
        expect(events()).toHaveLength(1);
        await mark(V3);
        expect((await list()).body.pieces[0]).toMatchObject({ state: "current", marked_version_id: V3 });
    });

    it("going back to the marked version makes the piece count again, with no new mark", async () => {
        as(EDITOR);
        await mark(V2);
        doc(DOC).current_version_id = V3;
        expect((await list()).body.pieces[0].state).toBe("newer_version");
        doc(DOC).current_version_id = V2;
        expect((await list()).body.pieces[0].state).toBe("current");
        expect(events()).toHaveLength(1);
    });
});

describe("a mark is for the bytes it was given for (a file replaced in place keeps the version id)", () => {
    // The database changes `text_revision` when a version's stored file, hash or type changes
    // (document_text_revision_changed, covered against the schema in clientLibrary.revision.test.ts).
    const replaceFileInPlace = (versionId: string) => {
        const version = tables().document_versions.find((row) => row.id === versionId)!;
        version.text_revision = `${version.text_revision}-replaced`;
    };

    it("replacing the file of the marked, current version stops the piece from counting until it is marked again", async () => {
        as(EDITOR);
        await mark(V2);
        expect((await list()).body.pieces[0].state).toBe("current");
        replaceFileInPlace(V2); // same document, same version id, other bytes
        const edited = (await list()).body.pieces;
        expect(edited).toHaveLength(1);
        expect(edited[0]).toMatchObject({ state: "edited", marked_version_id: V2, current_version_id: V2 });
        // Edited wrote nothing in the library; marking the version again brings it back.
        expect(events()).toHaveLength(1);
        const again = await mark(V2);
        expect(again.body).toEqual({ document_id: DOC, version_id: V2, marked: true, changed: true });
        expect((await list()).body.pieces[0].state).toBe("current");
        expect(events().map((event) => event.version_revision)).toEqual([rev(V2), `${rev(V2)}-replaced`]);
    });

    it("a change that leaves the bytes alone (a rename) keeps the piece counting", async () => {
        as(EDITOR);
        await mark(V2);
        tables().document_versions.find((row) => row.id === V2)!.filename = "contrato-final.docx";
        expect((await list()).body.pieces[0]).toMatchObject({ state: "current", filename: "contrato-final.docx" });
        expect((await mark(V2)).body.changed).toBe(false);
    });

    it("a mark from before the bytes were recorded cannot be proven to match, so it does not count", async () => {
        as(EDITOR);
        await mark(V2);
        events()[0].version_revision = null;
        expect((await list()).body.pieces[0].state).toBe("edited");
        expect((await mark(V2)).body.changed).toBe(true);
        expect((await list()).body.pieces[0].state).toBe("current");
    });

    it("the revision is read from the database, never taken from the request", async () => {
        as(EDITOR);
        await request(app).put(`${base()}/documents/${DOC}`).send({ version_id: V2, version_revision: "forged" });
        expect(events()[0].version_revision).toBe(rev(V2));
    });
});

describe("what stops a piece from counting", () => {
    it("a document in the Papelera, a deleted one and an archived one are not listed; restoring brings the mark back", async () => {
        as(EDITOR);
        await mark(V2);
        await mark(D2_V1, DOC_2);
        expect((await list()).body.pieces).toHaveLength(2);

        doc(DOC).trashed_at = "2026-12-12T10:00:00Z";
        expect((await list()).body.pieces.map((piece: { document_id: string }) => piece.document_id)).toEqual([DOC_2]);
        expect((await mark(V2)).status).toBe(404);

        tables().documents.splice(tables().documents.indexOf(doc(DOC_2)), 1);
        expect((await list()).body.pieces).toEqual([]);

        tables().documents.push({ id: DOC_2, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: "2026-12-12T11:00:00Z", current_version_id: D2_V1 });
        expect((await list()).body.pieces).toEqual([]);
        // The record itself is untouched by any of it.
        expect(events()).toHaveLength(2);
        doc(DOC).trashed_at = null;
        expect((await list()).body.pieces.map((piece: { document_id: string }) => piece.document_id)).toEqual([DOC]);
    });

    it("a document moved out of the matter's project is not listed", async () => {
        as(EDITOR);
        await mark(V2);
        doc(DOC).project_id = OTHER_PROJECT;
        expect((await list()).body.pieces).toEqual([]);
    });

    it("an archived matter counts nothing and takes no new marks", async () => {
        as(EDITOR);
        await mark(V2);
        tables().matters.find((matter) => matter.id === MATTER)!.status = "archived";
        expect((await list()).body).toMatchObject({ retainer: true, can_write: false, pieces: [] });
        const res = await mark(D2_V1, DOC_2);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("client_library_matter_archived");
        // An archived matter takes no change at all, a removal included.
        expect((await unmark()).status).toBe(409);
        expect(events()).toHaveLength(1);
    });

    it("an archived or removed project is not reachable at all", async () => {
        as(EDITOR);
        await mark(V2);
        tables().projects.find((project) => project.id === PROJECT)!.archived_at = "2026-12-12T09:00:00Z";
        expect((await list()).status).toBe(404);
        tables().projects.splice(tables().projects.findIndex((project) => project.id === PROJECT), 1);
        expect((await list()).status).toBe(404);
    });

    it("lists only what the reader can open now: a member who lost their seat sees nothing", async () => {
        as(EDITOR);
        await mark(V2);
        as(VIEWER);
        expect((await list()).body.pieces).toHaveLength(1);
        tables().matter_memberships.find((member) => member.user_id === VIEWER && member.matter_id === MATTER)!.status = "revoked";
        expect((await list()).status).toBe(404);
    });
});

describe("the record", () => {
    it("unmarking something that is not marked records nothing", async () => {
        as(EDITOR);
        expect((await unmark()).body).toEqual({ document_id: DOC, version_id: null, marked: false, changed: false });
        expect(events()).toHaveLength(0);
    });

    it("marking, unmarking and marking again leaves every row, in order, with who and when", async () => {
        as(EDITOR);
        await mark(V2);
        as(OWNER);
        await unmark();
        as(EDITOR);
        await mark(V2);
        expect(events().map((event) => [event.seq, event.action, event.actor_user_id])).toEqual([
            [1, "marked", EDITOR],
            [2, "unmarked", OWNER],
            [3, "marked", EDITOR],
        ]);
        expect((await list()).body.pieces).toHaveLength(1);
    });

    it("a later decision never changes or removes an earlier row", async () => {
        as(OWNER);
        await mark(V2);
        const first = JSON.stringify(events()[0]);
        await unmark();
        await mark(V2);
        expect(events()).toHaveLength(3);
        expect(JSON.stringify(events()[0])).toBe(first);
    });

    it("answers a failed write as a plain server error that names nothing of the database", async () => {
        as(EDITOR);
        (h.state as unknown as { failNext: (t: string, o: string, e: unknown) => void }).failNext("client_library_events", "insert", { message: "secret db detail", code: "XX000" });
        const res = await mark(V2);
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("secret db detail");
        expect(events()).toHaveLength(0);
    });
});
