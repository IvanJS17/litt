import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Marking a document version «para el cliente» and removing the mark decide
// what the client can reach, so each asks for the second factor: over HTTP,
// through the REAL requireAuth and requireMfaIfEnrolled, a signed-in account
// that has a second factor must have verified it in this session first; an
// account with no factor is not asked for one. Listing never asks.
const h = vi.hoisted(() => ({
    assurance: { currentLevel: "aal1", nextLevel: "aal1" },
    state: null as null | { db: any; tables: Record<string, Row[]> },
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../lib/userLookup", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/userLookup")>()),
    syncProfileEmail: vi.fn(async () => null),
}));
import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";
import { LEGAL_VERSION } from "../../modules/user/user.service";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FIRM = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const MATTER = id(130);
const DOC = id(200);
const DOC_2 = id(201);
const VERSION = id(210);
const VERSION_2 = id(211);
const AUTH = ["Authorization", "Bearer test"] as const;
const ORIGIN = "http://localhost:3000";

function world() {
    const tables: Record<string, Row[]> = {
        organizations: [{ id: FIRM, name: "Despacho Aurora", deleted_at: null, kind: "team" }],
        org_members: [{ id: "m1", org_id: FIRM, user_id: "owner", role: "owner" }],
        user_profiles: [{ user_id: "owner", email: "owner@firm.example", mfa_on_login: false, terms_accepted_version: LEGAL_VERSION }],
        workspaces: [{ id: WORKSPACE, organization_id: FIRM }],
        projects: [{ id: PROJECT, user_id: "owner", org_id: FIRM, name: "Iguala", visibility: "organization", archived_at: null }],
        matters: [{ id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Iguala", is_retainer: true, visibility: "private", status: "open" }],
        matter_memberships: [{ matter_id: MATTER, user_id: "owner", role: "matter_owner", status: "active" }],
        documents: [
            { id: DOC, project_id: PROJECT, user_id: "owner", org_id: FIRM, trashed_at: null, archived_at: null, current_version_id: VERSION },
            { id: DOC_2, project_id: PROJECT, user_id: "owner", org_id: FIRM, trashed_at: null, archived_at: null, current_version_id: VERSION_2 },
        ],
        document_versions: [
            { id: VERSION, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null },
            { id: VERSION_2, document_id: DOC_2, version_number: 1, filename: "poder.docx", deleted_at: null },
        ],
        training_stages: [],
        // Document 2 is already marked, so a removal has something to remove.
        client_library_events: [{ id: id(900), seq: 1, matter_id: MATTER, document_id: DOC_2, version_id: VERSION_2, action: "marked", actor_user_id: "owner" }],
    };
    const mem = memoryDb(tables, { private_matter_denied_project_ids: () => [] }, { identity: { client_library_events: "seq" } });
    (mem.db as { auth?: unknown }).auth = {
        getUser: async () => ({
            data: { user: { id: "owner", email: "owner@firm.example", email_confirmed_at: "2026-01-01" } },
            error: null,
        }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: h.assurance, error: null }) },
    };
    return { tables, db: mem.db };
}

beforeEach(() => {
    h.state = world();
    h.assurance = { currentLevel: "aal1", nextLevel: "aal1" };
    vi.stubEnv("SUPABASE_URL", "http://identity.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-key");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ users: [] })));
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

const send = (method: "put" | "delete" | "get", path: string, body?: object) =>
    request(app)[method](path).set(...AUTH).set("Origin", ORIGIN).send(body);

type Tables = Record<string, Row[]>;
const library = `/projects/${PROJECT}/client-library`;
// Each change: its request and what it leaves recorded.
const CHANGES: [string, () => request.Test, (t: Tables) => boolean][] = [
    ["mark a version", () => send("put", `${library}/documents/${DOC}`, { version_id: VERSION }), (t) => t.client_library_events.some((e) => e.document_id === DOC && e.action === "marked")],
    ["remove a mark", () => send("delete", `${library}/documents/${DOC_2}`), (t) => t.client_library_events.some((e) => e.document_id === DOC_2 && e.action === "unmarked")],
];
const snapshot = () => JSON.stringify(h.state!.tables);

describe("second factor on the client library", () => {
    it.each(CHANGES)("%s: an enrolled account at aal1 is refused and nothing is written", async (_name, call) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const before = snapshot();
        const res = await call();
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("mfa_verification_required");
        expect(snapshot()).toBe(before);
    });

    it.each(CHANGES)("%s: an account with no second factor is not asked for one, and the change is made", async (_name, call, applied) => {
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBe(200);
        expect(applied(h.state!.tables)).toBe(true);
    });

    it.each(CHANGES)("%s: the same account at aal2 is not refused for the second factor, and the change is made", async (_name, call, applied) => {
        h.assurance = { currentLevel: "aal2", nextLevel: "aal2" };
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBe(200);
        expect(applied(h.state!.tables)).toBe(true);
    });

    it("reading the library is never asked for the second factor", async () => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const res = await send("get", library);
        expect(res.status).toBe(200);
        expect(res.body.pieces).toHaveLength(1);
    });
});
