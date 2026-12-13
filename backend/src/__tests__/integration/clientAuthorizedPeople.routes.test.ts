import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The client's people authorized to ask the assistant (docs/client-library.md), over HTTP, against an
// in-memory database and the REAL access checks: who adds, removes and reconfirms; that the number is kept as
// the W-3 hash and never in the clear; the 12 months; that a removal counts at once; and the one function the
// assistant asks (isAuthorizedClientSender). Constraints, privileges and the guard of the table run against
// PostgreSQL in clientAuthorizedPeople.postgres.test.ts; the second factor in clientLibraryStepUp.routes.test.ts.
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
import { isAuthorizedClientSender } from "../../modules/client-library/client-library.service";
import { parseMessage } from "../../modules/whatsapp/whatsapp.message";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const WORKSPACE = id(110);
const PROJECT = id(120);
const PLAIN_PROJECT = id(121);
const OTHER_PROJECT = id(123);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const OTHER_MATTER = id(133);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const STRANGER = id(5);
const ADMIN = id(6);
const PASANTE = id(8);

const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const base = (project = PROJECT) => `/projects/${project}/client-library/people`;
const add = (body: unknown, project = PROJECT) => request(app).post(base(project)).send(body as object);
const list = (project = PROJECT) => request(app).get(base(project));
const remove = (person: string, project = PROJECT) => request(app).delete(`${base(project)}/${person}`);
const reconfirm = (person: string, project = PROJECT) => request(app).post(`${base(project)}/${person}/reconfirm`);
const events = () => tables().client_authorized_events;
const ANA = { name: "Ana Pérez", role_title: "Directora jurídica", whatsapp_number: "+52 1 55 1234 5678" };

/** The hash W-3 keeps of a participant of an assigned group of the firm. */
const w3Hash = (participant: string, orgId = ORG) =>
    parseMessage(orgId, { key: { id: "M", remoteJid: "1@g.us", participant }, message: { conversation: "hola" } })!.senderHash;

beforeEach(() => {
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "test-secret-for-the-sender-hash");
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team", deleted_at: null }, { id: OTHER_ORG, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" }))
                .concat([{ org_id: ORG, user_id: ADMIN, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, PLAIN_PROJECT, OTHER_PROJECT].map((projectId) => ({
                id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null,
            })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private", status: "open" },
                { id: OTHER_MATTER, project_id: OTHER_PROJECT, workspace_id: WORKSPACE, name: "Otra iguala", is_retainer: true, visibility: "private", status: "open" },
            ],
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"], [VIEWER, "viewer"], [ADMIN, "editor"], [PASANTE, "editor"]]),
                ...team(PLAIN_MATTER, PLAIN_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
                ...team(OTHER_MATTER, OTHER_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            ].map(({ matter_id, user_id, role, status }) => ({ matter_id, user_id, role, status })),
            user_profiles: [
                { user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" },
                { user_id: ADMIN, display_name: "Ada Admin", email: "ada@example.test" },
            ],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            client_authorized_events: [],
        },
        { private_matter_denied_project_ids: () => [] },
        { maxRows: 1000, identity: { client_authorized_events: "seq" }, defaults: { client_authorized_events: () => ({ created_at: new Date().toISOString() }) } },
    );
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

const db = () => h.state!.db as never;

describe("who authorizes", () => {
    it("a lawyer of the matter adds a person, sees them listed, and the list says who and when", async () => {
        as(EDITOR);
        const added = await add(ANA);
        expect(added.status).toBe(200);
        expect(added.body).toMatchObject({
            name: "Ana Pérez", role_title: "Directora jurídica", phone_last4: "5678", status: "active",
            added_by: EDITOR, added_by_name: "Elena Editora", confirmed_by: EDITOR,
        });
        const listed = await list();
        expect(listed.body).toMatchObject({ retainer: true, can_write: true });
        expect(listed.body.people).toHaveLength(1);
        const [person] = listed.body.people;
        expect(new Date(person.expires_at).getTime() - new Date(person.added_at).getTime()).toBeGreaterThan(364 * 86_400_000);
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({ matter_id: MATTER, action: "added", actor_user_id: EDITOR, person_name: "Ana Pérez", phone_last4: "5678" });
    });

    it("the owner of the matter and a firm administrator who is a lawyer of it authorize too", async () => {
        as(OWNER);
        expect((await add(ANA)).status).toBe(200);
        as(ADMIN);
        expect((await add({ name: "Beto", whatsapp_number: "55 9999 0000" })).status).toBe(200);
        expect(events().map((event) => event.actor_user_id)).toEqual([OWNER, ADMIN]);
    });

    it("a person in training is refused with the code the web acts on, for every route, and nothing is written", async () => {
        as(EDITOR);
        const { body: person } = await add(ANA);
        as(PASANTE);
        for (const res of [await add({ name: "X", whatsapp_number: "5511112222" }), await remove(person.person_id), await reconfirm(person.person_id), await list()]) {
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("client_library_trainee");
        }
        expect(events()).toHaveLength(1);
    });

    it("a viewer reads the list but cannot change it; a person outside the matter sees nothing of it", async () => {
        as(EDITOR);
        const { body: person } = await add(ANA);
        as(VIEWER);
        expect((await list()).body).toMatchObject({ retainer: true, can_write: false });
        for (const res of [await add({ name: "X", whatsapp_number: "5511112222" }), await remove(person.person_id), await reconfirm(person.person_id)]) {
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("matter_write_required");
        }
        as(STRANGER);
        for (const res of [await list(), await add(ANA), await remove(person.person_id), await reconfirm(person.person_id)]) expect(res.status).toBe(404);
        expect(events()).toHaveLength(1);
    });

    it("a matter that is not a retainer has no list: adding is refused and the list is empty", async () => {
        as(EDITOR);
        const refused = await add(ANA, PLAIN_PROJECT);
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe("client_library_not_retainer");
        expect((await list(PLAIN_PROJECT)).body).toEqual({ retainer: false, can_write: false, people: [], client_accounts: { enabled: false, mail_available: false } });
        expect(events()).toHaveLength(0);
    });

    it("an archived matter keeps its list to read, takes no change, and nobody on it counts", async () => {
        as(EDITOR);
        const { body: person } = await add(ANA);
        const hash = w3Hash("5215512345678@s.whatsapp.net");
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(true);
        tables().matters.find((matter) => matter.id === MATTER)!.status = "archived";
        for (const res of [await add({ name: "X", whatsapp_number: "5511112222" }), await remove(person.person_id), await reconfirm(person.person_id)]) {
            expect(res.status).toBe(409);
            expect(res.body.code).toBe("client_library_matter_archived");
        }
        expect((await list()).body).toMatchObject({ can_write: false });
        expect((await list()).body.people).toHaveLength(1);
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(false);
        expect(events()).toHaveLength(1);
    });

    it("refuses an id that is not a project the caller can open", async () => {
        as(EDITOR);
        expect((await add(ANA, "not-a-uuid")).status).toBe(404);
        expect((await add(ANA, id(999))).status).toBe(404);
        expect((await remove("not-a-uuid")).status).toBe(404);
        expect((await remove(id(998))).status).toBe(404);
        expect((await reconfirm(id(998))).status).toBe(404);
    });
});

describe("what is kept of the number", () => {
    it("only the W-3 hashes of the sender and the last four digits: the number is in no row and in no answer", async () => {
        as(EDITOR);
        const added = await add({ ...ANA, whatsapp_number: "+52 1 55 1234 5678" });
        expect(events()[0]!.phone_hashes).toEqual([w3Hash("525512345678@s.whatsapp.net"), w3Hash("5215512345678@s.whatsapp.net")]);
        for (const text of [JSON.stringify(events()), JSON.stringify(added.body), JSON.stringify((await list()).body)]) {
            expect(text).not.toContain("55 1234");
            expect(text).not.toContain("5512345678");
            expect(text).not.toContain("1234 5678");
        }
        expect(Object.keys(added.body).some((key) => /hash|number|phone_hashes/.test(key))).toBe(false);
    });

    it("a number typed with spaces, +52 or a leading 1 is the same person: the second is refused as a duplicate", async () => {
        as(EDITOR);
        expect((await add(ANA)).status).toBe(200);
        for (const typed of ["55 1234 5678", "+525512345678", "(55) 1234-5678", "5215512345678", "044 55 1234 5678"]) {
            const again = await add({ name: "Otra", whatsapp_number: typed });
            expect(again.status, typed).toBe(409);
            expect(again.body.code).toBe("client_person_duplicate");
        }
        expect(events()).toHaveLength(1);
    });

    it("refuses what is not a number, a missing or long name, and text that is not text, with nothing written", async () => {
        as(EDITOR);
        const bad = await add({ name: "Ana", whatsapp_number: "no es un número" });
        expect(bad.status).toBe(400);
        expect(bad.body.code).toBe("client_person_number_invalid");
        expect((await add({ name: "Ana" })).body.code).toBe("client_person_contact_required");
        for (const body of [
            {}, { whatsapp_number: "5511112222" }, { name: "  ", whatsapp_number: "5511112222" }, { name: "x".repeat(121), whatsapp_number: "5511112222" },
            { name: "Ana", role_title: "x".repeat(121), whatsapp_number: "5511112222" }, { name: "Ana", role_title: 7, whatsapp_number: "5511112222" },
            { name: ["Ana"], whatsapp_number: "5511112222" },
        ])
            expect((await add(body)).status, JSON.stringify(body)).toBe(400);
        expect((await request(app).post(base()).send([ANA])).status).toBe(400);
        expect(events()).toHaveLength(0);
    });

    it("cleans the name and the position, and keeps no position when none is given", async () => {
        as(EDITOR);
        const added = await add({ name: "  Ana\u0000   Pérez \n", role_title: "   ", whatsapp_number: "5511112222" });
        expect(added.body).toMatchObject({ name: "Ana Pérez", role_title: null });
    });

    it("the same number may be authorized in another matter, and never leaks between matters", async () => {
        as(EDITOR);
        expect((await add(ANA)).status).toBe(200);
        expect((await add(ANA, OTHER_PROJECT)).status).toBe(200);
        expect((await list(OTHER_PROJECT)).body.people).toHaveLength(1);
        const other = (await list(OTHER_PROJECT)).body.people[0].person_id;
        // A person of one matter cannot be removed or reconfirmed through another matter's project.
        expect((await remove(other, PROJECT)).status).toBe(404);
        expect((await reconfirm(other, PROJECT)).status).toBe(404);
        expect(events().filter((event) => event.action !== "added")).toHaveLength(0);
    });

    it("holds up to 50 people", async () => {
        as(EDITOR);
        for (let n = 0; n < 50; n += 1) tables().client_authorized_events.push({
            id: id(5000 + n), seq: 1000 + n, matter_id: MATTER, person_id: id(6000 + n), action: "added", person_name: `P${n}`, role_title: null,
            phone_hashes: [String(n).padStart(32, "0")], phone_last4: "0000", actor_user_id: EDITOR, created_at: new Date().toISOString(),
        });
        const full = await add(ANA);
        expect(full.status).toBe(409);
        expect(full.body.code).toBe("client_people_limit");
    });
});

describe("removing and reconfirming", () => {
    it("a removal takes effect at once: the sender no longer counts, the list drops them, the record keeps both", async () => {
        as(EDITOR);
        const { body: person } = await add(ANA);
        const hash = w3Hash("5215512345678@s.whatsapp.net");
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(true);
        const removed = await remove(person.person_id);
        expect(removed.body).toEqual({ person_id: person.person_id, removed: true, changed: true });
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(false);
        expect((await list()).body.people).toEqual([]);
        expect(events().map((event) => [event.action, event.actor_user_id])).toEqual([["added", EDITOR], ["removed", EDITOR]]);
        // Removing again records nothing; a removed person is not reconfirmed; the same number may be added again.
        expect((await remove(person.person_id)).body.changed).toBe(false);
        const again = await reconfirm(person.person_id);
        expect(again.status).toBe(409);
        expect(again.body.code).toBe("client_person_removed");
        expect((await add(ANA)).status).toBe(200);
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(true);
        expect(events()).toHaveLength(3);
    });

    it("reconfirming restarts the 12 months and records who did it", async () => {
        as(EDITOR);
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
        const { body: person } = await add(ANA);
        vi.setSystemTime(new Date("2027-06-01T12:00:00Z"));
        as(ADMIN);
        const done = await reconfirm(person.person_id);
        expect(done.status).toBe(200);
        expect(done.body).toMatchObject({ added_by: EDITOR, confirmed_by: ADMIN, confirmed_by_name: "Ada Admin", status: "active" });
        expect(done.body.expires_at.startsWith("2028-06-01")).toBe(true);
        expect(events().map((event) => event.action)).toEqual(["added", "reconfirmed"]);
        expect([events()[1]!.person_name ?? null, events()[1]!.phone_hashes ?? null]).toEqual([null, null]);
    });
});

describe("12 months", () => {
    const hash = () => w3Hash("5215512345678@s.whatsapp.net");

    it("an authorization counts for 12 months and not a day longer; the expired person is listed to reconfirm", async () => {
        as(EDITOR);
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T10:00:00Z") });
        const { body: person } = await add(ANA);
        expect(await isAuthorizedClientSender(db(), PROJECT, hash(), new Date("2027-12-12T09:59:59Z"))).toBe(true);
        expect(await isAuthorizedClientSender(db(), PROJECT, hash(), new Date("2027-12-12T10:00:00Z"))).toBe(false);

        vi.setSystemTime(new Date("2027-12-13T00:00:00Z"));
        const listed = (await list()).body.people;
        expect(listed).toHaveLength(1);
        expect(listed[0]).toMatchObject({ person_id: person.person_id, status: "expired" });
        expect(await isAuthorizedClientSender(db(), PROJECT, hash())).toBe(false);

        const done = await reconfirm(person.person_id);
        expect(done.body.status).toBe("active");
        expect(done.body.expires_at.startsWith("2028-12-13")).toBe(true);
        expect(await isAuthorizedClientSender(db(), PROJECT, hash())).toBe(true);
    });

    it("an expired person cannot be added a second time: they are reconfirmed", async () => {
        as(EDITOR);
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
        await add(ANA);
        vi.setSystemTime(new Date("2027-06-01T00:00:00Z"));
        expect((await add(ANA)).body.code).toBe("client_person_duplicate");
    });
});

describe("a number, an email, or both", () => {
    const hashOf = (number: string) => w3Hash(`${number}@s.whatsapp.net`);

    it("keeps an email only, normalized, with no number at all; the list says so", async () => {
        as(EDITOR);
        const added = await add({ name: "Beto", email: "  Beto@Cliente.Example " });
        expect(added.status).toBe(200);
        expect(added.body).toMatchObject({ name: "Beto", phone_last4: null, email: "beto@cliente.example", status: "active" });
        expect(events()[0]).toMatchObject({ action: "added", person_email: "beto@cliente.example" });
        expect(events()[0].phone_hashes).toBeUndefined();
        expect(events()[0].phone_last4).toBeUndefined();
        expect((await list()).body.people[0]).toMatchObject({ phone_last4: null, email: "beto@cliente.example" });
    });

    it("keeps a number and an email together, and a number only as before (no email in the answer)", async () => {
        as(EDITOR);
        expect((await add({ ...ANA, email: "ana@cliente.example" })).body).toMatchObject({ phone_last4: "5678", email: "ana@cliente.example" });
        expect((await add({ name: "Carlos", whatsapp_number: "55 9999 0000" })).body).toMatchObject({ phone_last4: "0000", email: null });
        expect(events()[1].person_email).toBeUndefined();
    });

    it("requires at least one of the two: neither, or only blanks, is refused with the code the web acts on and nothing is written", async () => {
        as(EDITOR);
        for (const body of [{ name: "Sin datos" }, { name: "X", whatsapp_number: "", email: "" }, { name: "X", whatsapp_number: "   ", email: null }, { name: "X", whatsapp_number: null }]) {
            const res = await add(body);
            expect([res.status, res.body.code]).toEqual([400, "client_person_contact_required"]);
        }
        expect(events()).toHaveLength(0);
    });

    it("refuses an email that is not one address, and a number that is not a number, whichever the other says", async () => {
        as(EDITOR);
        for (const email of ["ana", "ana@", "@x.example", "a b@x.example", "a@@x.example", "a@x", 5, ["a@x.example"]]) {
            const res = await add({ name: "X", email, whatsapp_number: ANA.whatsapp_number });
            expect([res.status, res.body.code], JSON.stringify(email)).toEqual([400, "client_person_email_invalid"]);
        }
        const number = await add({ name: "X", email: "x@cliente.example", whatsapp_number: "12" });
        expect([number.status, number.body.code]).toEqual([400, "client_person_number_invalid"]);
        expect(events()).toHaveLength(0);
    });

    it("an email is on the matter's list once: the same address in another case is refused, another matter and a removed person do not count", async () => {
        as(EDITOR);
        const first = await add({ name: "Ana", email: "ana@cliente.example" });
        const dup = await add({ name: "Otra Ana", email: "ANA@Cliente.example", whatsapp_number: "55 9999 0000" });
        expect([dup.status, dup.body.code]).toEqual([409, "client_person_email_duplicate"]);
        expect((await add({ name: "Ana en otra iguala", email: "ana@cliente.example" }, OTHER_PROJECT)).status).toBe(200);
        expect((await remove(first.body.person_id)).status).toBe(200);
        expect((await add({ name: "Ana otra vez", email: "ana@cliente.example" })).status).toBe(200);
        expect(events().filter((event) => event.action === "added")).toHaveLength(3);
    });

    it("the WhatsApp door still asks for a number match: a person with no number cannot ask by WhatsApp, one with a number can", async () => {
        as(EDITOR);
        await add({ name: "Solo correo", email: "solo@cliente.example" });
        await add({ name: "Ana", whatsapp_number: "+52 1 55 1234 5678", email: "ana@cliente.example" });
        expect(await isAuthorizedClientSender(db(), PROJECT, hashOf("5215512345678"))).toBe(true);
        expect(await isAuthorizedClientSender(db(), PROJECT, hashOf("5215599990000"))).toBe(false);
        // Nothing of the email-only person can match a sender hash: they have none.
        expect(await isAuthorizedClientSender(db(), PROJECT, "0".repeat(32))).toBe(false);
        expect(await isAuthorizedClientSender(db(), PROJECT, "")).toBe(false);
    });

    it("rows written before the email existed (a number, no email field) keep working", async () => {
        const hash = hashOf("5215512345678");
        events().push({ id: id(900), seq: 1, matter_id: MATTER, person_id: id(901), action: "added", person_name: "Antigua", role_title: null, phone_hashes: [hash], phone_last4: "5678", actor_user_id: EDITOR, created_at: new Date().toISOString() });
        as(EDITOR);
        expect((await list()).body.people[0]).toMatchObject({ name: "Antigua", phone_last4: "5678", email: null, status: "active" });
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(true);
    });
});

describe("isAuthorizedClientSender", () => {
    it("is true for the added person under either form WhatsApp delivers, and false for anyone else", async () => {
        as(EDITOR);
        await add(ANA);
        expect(await isAuthorizedClientSender(db(), PROJECT, w3Hash("5215512345678@s.whatsapp.net"))).toBe(true);
        expect(await isAuthorizedClientSender(db(), PROJECT, w3Hash("525512345678@s.whatsapp.net"))).toBe(true);
        expect(await isAuthorizedClientSender(db(), PROJECT, w3Hash("5215512345679@s.whatsapp.net"))).toBe(false);
        // The same number in another firm hashes differently.
        expect(await isAuthorizedClientSender(db(), PROJECT, w3Hash("5215512345678@s.whatsapp.net", OTHER_ORG))).toBe(false);
    });

    it("answers for the project it is asked about: a person of one matter is nobody in another", async () => {
        as(EDITOR);
        await add(ANA);
        const hash = w3Hash("5215512345678@s.whatsapp.net");
        expect(await isAuthorizedClientSender(db(), OTHER_PROJECT, hash)).toBe(false);
        expect(await isAuthorizedClientSender(db(), PLAIN_PROJECT, hash)).toBe(false);
        expect(await isAuthorizedClientSender(db(), id(999), hash)).toBe(false);
    });

    it("is false for a matter that is not a private retainer, and for anything that is not a project id or a hash", async () => {
        as(EDITOR);
        await add(ANA);
        const hash = w3Hash("5215512345678@s.whatsapp.net");
        tables().matters.find((matter) => matter.id === MATTER)!.visibility = "public";
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(false);
        tables().matters.find((matter) => matter.id === MATTER)!.visibility = "private";
        tables().matters.find((matter) => matter.id === MATTER)!.is_retainer = false;
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(false);
        tables().matters.find((matter) => matter.id === MATTER)!.is_retainer = true;
        expect(await isAuthorizedClientSender(db(), PROJECT, hash)).toBe(true);
        for (const bad of ["", "xyz", hash.toUpperCase(), `${hash}0`, undefined as unknown as string])
            expect(await isAuthorizedClientSender(db(), PROJECT, bad), String(bad)).toBe(false);
        expect(await isAuthorizedClientSender(db(), "not-a-uuid", hash)).toBe(false);
    });

    it("throws when it cannot read, so a caller that treats an exception as «not authorized» fails closed", async () => {
        as(EDITOR);
        await add(ANA);
        const failing = { from: () => { throw new Error("db down"); } } as never;
        await expect(isAuthorizedClientSender(failing, PROJECT, w3Hash("5215512345678@s.whatsapp.net"))).rejects.toThrow();
    });
});

describe("the record", () => {
    it("answers a failed write as a plain server error that names nothing of the database", async () => {
        as(EDITOR);
        const original = (h.state!.db as { from: (table: string) => unknown }).from.bind(h.state!.db);
        (h.state!.db as { from: unknown }).from = (table: string) => {
            if (table === "client_authorized_events") {
                const real = original(table) as Record<string, unknown>;
                return { ...real, insert: async () => ({ data: null, error: { message: "relation client_authorized_events secret detail", code: "XX000" } }) };
            }
            return original(table);
        };
        const res = await add(ANA);
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("client_authorized_events");
        expect(events()).toHaveLength(0);
    });
});
