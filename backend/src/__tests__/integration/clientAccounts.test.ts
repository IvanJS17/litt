import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "../helpers/memoryDb";
import { memoryDb } from "../helpers/memoryDb";
import type { Db } from "../../lib/supabase";
import {
    addClientAuthorizedPerson,
    closeClientAccount,
    createClientAccount,
    isClientAccountUsable,
    normalizeClientEmail,
    reconfirmClientAuthorizedPerson,
    removeClientAuthorizedPerson,
} from "../../modules/client-library/client-library.service";

// The identity of a client's account (docs/client-accounts.md, C7-2), against an in-memory database and the REAL
// access checks: who creates and closes, that an account hangs from an authorized person of the SAME matter, that
// it is usable only while the person counts, the firm's switch is on and the matter is open, and that nothing
// here signs anybody in. Constraints, triggers and privileges run against PostgreSQL in clientAccounts.postgres.test.ts.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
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
const ADMIN_NOT_MEMBER = id(7);
const PASANTE = id(8);

let tables: Record<string, Row[]>;
let db: Db;
const as = (userId: string, projectId = PROJECT) => ({ userId, userEmail: `${userId}@test.local`, projectId });
const ANA = { name: "Ana Pérez", role_title: "Directora jurídica", whatsapp_number: "+52 1 55 1234 5678" };
const BETO = { name: "Beto", whatsapp_number: "55 9999 0000" };

async function authorize(person: Record<string, unknown> = ANA, who = EDITOR, project = PROJECT) {
    const added = await addClientAuthorizedPerson(db, { ...as(who, project), body: person });
    if (!added.ok) throw new Error(JSON.stringify(added));
    return added.data.person_id;
}
const switchTo = (enabled: boolean) => tables.org_client_accounts_events.push({ organization_id: ORG, enabled, actor_user_id: OWNER, seq: tables.org_client_accounts_events.length + 1 });
const create = (personId: string, email: unknown = "Ana@Cliente.Example ", who = EDITOR, project = PROJECT) =>
    createClientAccount(db, { projectId: project, personId, email, actor: { userId: who, userEmail: `${who}@test.local` } });
const close = (accountId: string, who = EDITOR, project = PROJECT) =>
    closeClientAccount(db, { projectId: project, accountId, actor: { userId: who, userEmail: `${who}@test.local` } });
const accountOf = async (personId: string) => {
    switchTo(true);
    const made = await create(personId);
    if (!made.ok) throw new Error(JSON.stringify(made));
    return made.data;
};

beforeEach(() => {
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "test-secret-for-the-sender-hash");
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    const state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" }))
                .concat([{ org_id: ORG, user_id: ADMIN, role: "admin" }, { org_id: ORG, user_id: ADMIN_NOT_MEMBER, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, PLAIN_PROJECT, OTHER_PROJECT].map((projectId) => ({
                id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null,
            })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private", status: "open" },
                { id: OTHER_MATTER, project_id: OTHER_PROJECT, workspace_id: WORKSPACE, name: "Otra iguala", is_retainer: true, visibility: "private", status: "open" },
            ],
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"], [VIEWER, "viewer"], [ADMIN, "editor"], [PASANTE, "editor"]]),
                ...team(PLAIN_MATTER, PLAIN_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
                ...team(OTHER_MATTER, OTHER_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            ].map(({ matter_id, user_id, role, status }) => ({ matter_id, user_id, role, status })),
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            client_authorized_events: [],
            client_accounts: [],
            client_account_events: [],
            org_client_accounts_events: [],
        },
        { private_matter_denied_project_ids: () => [] },
        {
            maxRows: 1000,
            unique: { client_accounts: ["person_id"], client_account_events: ["account_id", "action"] },
            identity: { client_authorized_events: "seq", client_account_events: "seq" },
            defaults: {
                client_authorized_events: () => ({ created_at: new Date().toISOString() }),
                client_accounts: () => ({ created_at: new Date().toISOString() }),
                client_account_events: () => ({ created_at: new Date().toISOString() }),
            },
        },
    );
    tables = state.tables;
    db = state.db as unknown as Db;
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe("the email", () => {
    it("is stored normalized: trimmed and lower case", () => {
        expect(normalizeClientEmail("  Ana.Perez@Cliente.EXAMPLE ")).toBe("ana.perez@cliente.example");
    });
    it.each(["", "ana", "ana@", "@x.mx", "a b@x.mx", "ana@x", `${"a".repeat(250)}@x.mx`, "ana@x.mx\u0000", 42, null, undefined])("refuses %j", (value) => {
        expect(normalizeClientEmail(value)).toBeNull();
    });
});

describe("who creates and closes an account", () => {
    it.each([["an editor of the matter", EDITOR], ["the owner of the matter", OWNER], ["an administrator who is a member with the seat", ADMIN]])("%s creates one", async (_label, who) => {
        switchTo(true);
        const person = await authorize(ANA, OWNER);
        const made = await create(person, "ana@cliente.example", who);
        expect(made).toMatchObject({ ok: true, data: { person_id: person, matter_id: MATTER, email: "ana@cliente.example" } });
        expect(tables.client_accounts).toHaveLength(1);
        expect(tables.client_accounts[0]).toMatchObject({ matter_id: MATTER, person_id: person, created_by: who });
    });

    it.each([
        ["a person in training", PASANTE, "forbidden"],
        ["a viewer of the matter", VIEWER, "forbidden"],
        ["a member with no seat in the matter", STRANGER, "not_found"],
        ["an administrator of the firm who is not a member of the matter", ADMIN_NOT_MEMBER, "not_found"],
    ])("%s cannot create or close one", async (_label, who, kind) => {
        switchTo(true);
        const person = await authorize();
        expect(await create(person, "ana@cliente.example", who)).toMatchObject({ ok: false, kind });
        const account = await accountOf(person);
        expect(await close(account.account_id, who)).toMatchObject({ ok: false, kind });
        expect(tables.client_account_events.filter((event) => event.action === "closed")).toHaveLength(0);
        expect(tables.client_accounts).toHaveLength(1);
    });

    it("a matter that is not a retainer has no accounts", async () => {
        switchTo(true);
        const person = id(900);
        expect(await create(person, "ana@cliente.example", EDITOR, PLAIN_PROJECT)).toMatchObject({ ok: false, kind: "conflict" });
        expect(tables.client_accounts).toHaveLength(0);
    });

    it("an archived matter takes no new account", async () => {
        switchTo(true);
        const person = await authorize();
        tables.matters.find((matter) => matter.id === MATTER)!.status = "archived";
        expect(await create(person)).toMatchObject({ ok: false, kind: "conflict", code: "client_library_matter_archived" });
    });

    it("records the creation and the close with who did them", async () => {
        const person = await authorize();
        const account = await accountOf(person);
        expect(tables.client_accounts[0]).toMatchObject({ created_by: EDITOR, email: "ana@cliente.example" });
        expect(await close(account.account_id, OWNER)).toMatchObject({ ok: true, data: { closed: true, changed: true } });
        expect(tables.client_account_events).toEqual([expect.objectContaining({ account_id: account.account_id, action: "closed", reason: "lawyer", actor_user_id: OWNER, matter_id: MATTER })]);
        expect(await close(account.account_id, OWNER)).toMatchObject({ ok: true, data: { closed: true, changed: false } });
        expect(tables.client_account_events).toHaveLength(1);
    });
});

describe("what an account hangs from", () => {
    it("is off until the firm turns the switch on", async () => {
        const person = await authorize();
        expect(await create(person)).toMatchObject({ ok: false, kind: "conflict", code: "client_accounts_off" });
        switchTo(true);
        switchTo(false);
        expect(await create(person)).toMatchObject({ ok: false, code: "client_accounts_off" });
        expect(tables.client_accounts).toHaveLength(0);
    });

    it("needs a person who is authorized in THIS matter", async () => {
        switchTo(true);
        const elsewhere = await authorize(ANA, OWNER, OTHER_PROJECT);
        expect(await create(elsewhere)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await create(id(901))).toMatchObject({ ok: false, kind: "not_found" });
        expect(await create("not-a-uuid")).toMatchObject({ ok: false, kind: "not_found" });
        expect(tables.client_accounts).toHaveLength(0);
    });

    it("refuses a person who was removed or whose 12 months are over", async () => {
        switchTo(true);
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
        const removed = await authorize(ANA);
        const expired = await authorize(BETO);
        expect((await removeClientAuthorizedPerson(db, { ...as(EDITOR), personId: removed })).ok).toBe(true);
        vi.setSystemTime(new Date("2027-12-01T12:00:00Z"));
        expect(await create(removed)).toMatchObject({ ok: false, code: "client_account_person_removed" });
        expect(await create(expired)).toMatchObject({ ok: false, code: "client_account_person_expired" });
        expect(tables.client_accounts).toHaveLength(0);
    });

    it("is one per person: a second try, or one after a close, is refused", async () => {
        const person = await authorize();
        const account = await accountOf(person);
        expect(await create(person, "otra@cliente.example")).toMatchObject({ ok: false, kind: "conflict", code: "client_account_exists" });
        expect(await close(account.account_id)).toMatchObject({ ok: true });
        expect(await create(person)).toMatchObject({ ok: false, code: "client_account_exists" });
        expect(tables.client_accounts).toHaveLength(1);
    });

    it("refuses an email that cannot be written to", async () => {
        switchTo(true);
        const person = await authorize();
        expect(await create(person, "not an email")).toMatchObject({ ok: false, kind: "validation", code: "client_account_email_invalid" });
        expect(await create(person, 5)).toMatchObject({ ok: false, kind: "validation" });
    });

    it("an account of another matter is not found, nor closed, by this matter's people", async () => {
        switchTo(true);
        const person = await authorize(ANA, OWNER, OTHER_PROJECT);
        const other = await createClientAccount(db, { projectId: OTHER_PROJECT, personId: person, email: "ana@cliente.example", actor: { userId: OWNER } });
        expect(other.ok).toBe(true);
        const accountId = other.ok ? other.data.account_id : "";
        expect(await close(accountId, EDITOR, PROJECT)).toMatchObject({ ok: false, kind: "not_found" });
        expect(tables.client_account_events).toHaveLength(0);
    });
});

describe("when an account is usable", () => {
    it("is usable while the person counts, the switch is on and the matter is open", async () => {
        const person = await authorize();
        const account = await accountOf(person);
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({
            usable: true, accountId: account.account_id, matterId: MATTER, projectId: PROJECT, organizationId: ORG, personId: person,
        });
    });

    it("stops at the very next read when the authorized person is removed", async () => {
        const person = await authorize();
        const account = await accountOf(person);
        expect((await isClientAccountUsable(db, account.account_id)).usable).toBe(true);
        expect((await removeClientAuthorizedPerson(db, { ...as(EDITOR), personId: person })).ok).toBe(true);
        // The removal closes the account explicitly (an insert-only record naming who removed), not only by derivation.
        expect(tables.client_account_events).toEqual([expect.objectContaining({ account_id: account.account_id, matter_id: MATTER, action: "closed", reason: "lawyer", actor_user_id: EDITOR })]);
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "closed" });
    });

    it("is unusable by derivation alone when the person's removal is recorded but the close is not (the explicit close is the record, not the guard)", async () => {
        const person = await authorize();
        const account = await accountOf(person);
        tables.client_authorized_events.push({ seq: 99, matter_id: MATTER, person_id: person, action: "removed", actor_user_id: EDITOR, created_at: new Date().toISOString() });
        expect(tables.client_account_events).toHaveLength(0);
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "person_removed" });
    });

    it("stops when the 12 months of the person are over, and a reconfirmation brings it back", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
        const person = await authorize();
        const account = await accountOf(person);
        expect((await isClientAccountUsable(db, account.account_id, new Date("2027-11-30T12:00:00Z"))).usable).toBe(true);
        expect(await isClientAccountUsable(db, account.account_id, new Date("2027-12-01T12:00:00Z"))).toEqual({ usable: false, reason: "person_expired" });
        vi.setSystemTime(new Date("2027-12-01T12:00:00Z"));
        expect((await reconfirmClientAuthorizedPerson(db, { ...as(EDITOR), personId: person })).ok).toBe(true);
        expect((await isClientAccountUsable(db, account.account_id, new Date("2027-12-02T12:00:00Z"))).usable).toBe(true);
    });

    it("stops when the firm turns the switch off, and comes back only when it is on again", async () => {
        const account = await accountOf(await authorize());
        switchTo(false);
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "switch_off" });
        switchTo(true);
        expect((await isClientAccountUsable(db, account.account_id)).usable).toBe(true);
    });

    it("stops when the matter is archived or is no longer a private retainer", async () => {
        const account = await accountOf(await authorize());
        const matter = tables.matters.find((row) => row.id === MATTER)!;
        matter.status = "archived";
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "matter_archived" });
        matter.status = "open";
        matter.is_retainer = false;
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "matter_not_retainer" });
    });

    it("stops when the account is closed", async () => {
        const account = await accountOf(await authorize());
        expect((await close(account.account_id)).ok).toBe(true);
        expect(await isClientAccountUsable(db, account.account_id)).toEqual({ usable: false, reason: "closed" });
    });

    it("an account that does not exist, or a malformed id, is not usable", async () => {
        expect(await isClientAccountUsable(db, id(950))).toEqual({ usable: false, reason: "not_found" });
        expect(await isClientAccountUsable(db, "nope")).toEqual({ usable: false, reason: "not_found" });
    });

    it("a failed read throws, so a caller that fails closed refuses", async () => {
        const failing = { from: () => { throw new Error("db down"); } } as unknown as Db;
        await expect(isClientAccountUsable(failing, id(950))).rejects.toThrow("db down");
    });
});

describe("an account is not a firm user", () => {
    it("writes nothing but the account and its events: no member, no matter seat, no credential", async () => {
        const before = JSON.stringify({ org_members: tables.org_members, matter_memberships: tables.matter_memberships, user_profiles: tables.user_profiles });
        const account = await accountOf(await authorize());
        expect((await close(account.account_id)).ok).toBe(true);
        expect(JSON.stringify({ org_members: tables.org_members, matter_memberships: tables.matter_memberships, user_profiles: tables.user_profiles })).toBe(before);
        expect(Object.keys(tables.client_accounts[0]).sort()).toEqual(["created_at", "created_by", "email", "id", "matter_id", "person_id"]);
    });
});
