import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The client's portal shows the STATE of the requests of its retainer (docs/client-accounts.md, C7-5b): `GET /client/requests`, over
// HTTP against an in-memory database and the REAL session, account and terms checks. The invariants it watches: only the requests that
// came in through a door of the client (an assistant escalation, a request of the assigned WhatsApp group) and of THIS account's matter
// appear (never one made by email or by hand, never another matter's); the six states reach the client as four; and a request's JSON is
// exactly {id, type_name, type_seed_key, received_on, status, closed_on}: no title, question, reason, urgency, person, note or document.
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => h.state!.db) }));
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000000";
    process.env.RATE_LIMIT_GENERAL_MAX = "1000000";
    return { state: null as null | { db: unknown; tables: Record<string, Row[]> } };
});

import { app } from "../../app";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const OTHER_PROJECT = id(123);
const MATTER = id(130);
const OTHER_MATTER = id(133);
const OWNER = id(1);
const EDITOR = id(2);
const TYPE_QUERY = id(400);
const TYPE_OTHER = id(401);
const TYPE_RENAMED = id(402);
const ANA = id(500);
const OTRA = id(502);
const ANA_ACCOUNT = id(600);
const OTRA_ACCOUNT = id(602);
const ORIGIN = "https://app.litt.example";
const TERMS = "2026-12-20";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const ANA_SESSION = "A".repeat(43);
const OTRA_SESSION = "C".repeat(43);
const cookie = (session: string) => `litt_client_session=${session}`;
const requests = (session: string, query = "") => request(app).get(`/client/requests${query}`).set("Cookie", cookie(session));
const tables = () => h.state!.tables;

const KEYS = ["closed_on", "id", "received_on", "status", "type_name", "type_seed_key"];
const SECRET = "SECRETO-INTERNO";

/** A request row with every internal column filled, so a leak of any of them is seen. */
const row = (n: number, extra: Row = {}): Row => ({
    id: id(1000 + n),
    matter_id: MATTER,
    type_id: TYPE_QUERY,
    title: `${SECRET} título ${n}`,
    complexity: "complex",
    status: "received",
    assignee_user_id: EDITOR,
    assignee_level: "partner",
    received_on: "2026-12-10",
    closed_on: null,
    created_by: EDITOR,
    client_question: `${SECRET} pregunta ${n}`,
    escalation_reason: `${SECRET}_reason`,
    urgent: true,
    origin: "client_donna",
    intake_key: `client_donna:portal:${n}`,
    ...extra,
});

beforeEach(() => {
    vi.stubEnv("FRONTEND_URL", ORIGIN);
    setClientTermsVersionForTests(TERMS);
    const account = (accountId: string, matter: string, personId: string, email: string) => ({
        id: accountId, matter_id: matter, person_id: personId, email, created_by: EDITOR, created_at: "2026-12-13T10:00:00Z",
    });
    const session = (n: number, accountId: string, secret: string) => ({
        id: id(700 + n), account_id: accountId, token_hash: sha256(secret), created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const authorized = (matter: string, person: string, name: string) => ({
        seq: tables().client_authorized_events.length + 1, matter_id: matter, person_id: person, action: "added", person_name: name, role_title: "Gerente",
        phone_hashes: [], phone_last4: null, person_email: `${name.toLowerCase()}@cliente.example`, actor_user_id: EDITOR, created_at: new Date().toISOString(),
    });
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, name: "Despacho Aurora", kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR].map((user_id) => ({ org_id: ORG, user_id, role: "member" })),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, OTHER_PROJECT].map((projectId) => ({ id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: OTHER_MATTER, project_id: OTHER_PROJECT, workspace_id: WORKSPACE, name: "Otra iguala", is_retainer: true, visibility: "private", status: "open" },
            ],
            matter_memberships: [PROJECT, OTHER_PROJECT].flatMap((projectId) =>
                [[OWNER, "matter_owner"], [EDITOR, "editor"]].map(([user_id, role]) => ({
                    matter_id: projectId === PROJECT ? MATTER : OTHER_MATTER, project_id: projectId, user_id, role, status: "active",
                })),
            ),
            matter_request_types: [
                { id: TYPE_QUERY, organization_id: ORG, seed_key: "client_query", name: null, sort_order: 1, archived_at: null },
                { id: TYPE_OTHER, organization_id: ORG, seed_key: "other", name: null, sort_order: 2, archived_at: null },
                { id: TYPE_RENAMED, organization_id: ORG, seed_key: "contracts_clients", name: "Contratos de la casa", sort_order: 3, archived_at: null },
            ],
            matter_requests: [],
            org_client_accounts_events: [{ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 1 }],
            client_authorized_events: [],
            client_accounts: [account(ANA_ACCOUNT, MATTER, ANA, "ana@cliente.example"), account(OTRA_ACCOUNT, OTHER_MATTER, OTRA, "otra@cliente.example")],
            client_account_events: [],
            client_sessions: [session(1, ANA_ACCOUNT, ANA_SESSION), session(3, OTRA_ACCOUNT, OTRA_SESSION)],
            client_session_revocations: [],
            client_terms_acceptances: [ANA_ACCOUNT, OTRA_ACCOUNT].map((account_id) => ({ account_id, version: TERMS })),
        },
        {},
        { maxRows: 1000 },
    );
    tables().client_authorized_events.push(authorized(MATTER, ANA, "Ana"), authorized(OTHER_MATTER, OTRA, "Otra"));
});
afterEach(() => {
    setClientTermsVersionForTests(null);
    vi.unstubAllEnvs();
});

describe("which requests the client sees", () => {
    it("only those that came in through a door of the client: an escalation (WhatsApp or portal) and a request of the assigned WhatsApp group; never email, never by hand", async () => {
        tables().matter_requests.push(
            row(1, { intake_key: "client_donna:whatsapp:aaa" }),
            row(2, { intake_key: "client_donna:portal:bbb" }),
            row(3, { origin: null, intake_key: "whatsapp:batch-1", client_question: null, escalation_reason: null, urgent: false }),
            // By email (no key) and by hand (no key): the sender / author is not tied to an authorized person.
            row(4, { origin: null, intake_key: null, title: `${SECRET} correo` }),
            row(5, { origin: null, intake_key: null, title: `${SECRET} a mano` }),
            row(6, { origin: null, intake_key: "other:whatsapp:looks-like", title: `${SECRET} parecida` }),
        );
        const res = await requests(ANA_SESSION);
        expect(res.status).toBe(200);
        expect(res.body.requests.map((one: { id: string }) => one.id).sort()).toEqual([id(1001), id(1002), id(1003)]);
        expect(JSON.stringify(res.body)).not.toContain(SECRET);
    });

    it("is the retainer's: another matter's requests never appear, and the other matter's account sees only its own", async () => {
        tables().matter_requests.push(row(1), row(2, { matter_id: OTHER_MATTER, intake_key: "client_donna:portal:zzz" }));
        expect((await requests(ANA_SESSION)).body.requests.map((one: { id: string }) => one.id)).toEqual([id(1001)]);
        expect((await requests(OTRA_SESSION)).body.requests.map((one: { id: string }) => one.id)).toEqual([id(1002)]);
    });

    it("is all of the retainer's client-door requests, not only the ones this person's questions made", async () => {
        tables().matter_requests.push(row(1, { created_by: EDITOR }), row(2, { created_by: OWNER, intake_key: "client_donna:whatsapp:x" }));
        expect((await requests(ANA_SESSION)).body.requests).toHaveLength(2);
    });
});

describe("what is shown of each request", () => {
    it("is exactly {id, type_name, type_seed_key, received_on, status, closed_on}: nothing internal in any request, whatever the columns hold", async () => {
        tables().matter_requests.push(row(1), row(2, { type_id: TYPE_RENAMED, status: "closed", closed_on: "2026-12-12", intake_key: "client_donna:portal:q" }));
        const res = await requests(ANA_SESSION);
        expect(res.status).toBe(200);
        expect(Object.keys(res.body).sort()).toEqual(["next_before", "requests"]);
        for (const one of res.body.requests) expect(Object.keys(one).sort()).toEqual(KEYS);
        expect(res.body.requests).toEqual([
            { id: id(1002), type_name: "Contratos de la casa", type_seed_key: "contracts_clients", received_on: "2026-12-10", status: "answered", closed_on: "2026-12-12" },
            { id: id(1001), type_name: null, type_seed_key: "client_query", received_on: "2026-12-10", status: "received", closed_on: null },
        ]);
        const text = JSON.stringify(res.body);
        for (const never of [SECRET, "partner", "complex", "urgent", "title", "assignee", EDITOR, "created_by", "client_question", "escalation_reason", "origin", "intake_key", "@"])
            expect(text, never).not.toContain(never);
    });

    it("tells the six states of the firm as four", async () => {
        const all: [string, string, string | null][] = [
            ["received", "received", null],
            ["in_review", "in_progress", null],
            ["with_client", "in_progress", null],
            ["with_counterparty", "in_progress", null],
            ["closed", "answered", "2026-12-11"],
            ["cancelled", "cancelled", "2026-12-11"],
        ];
        all.forEach(([status, , closed], index) => tables().matter_requests.push(row(index + 1, { status, closed_on: closed })));
        const res = await requests(ANA_SESSION);
        const byId = new Map(res.body.requests.map((one: { id: string; status: string; closed_on: string | null }) => [one.id, one]));
        all.forEach(([, expected, closed], index) => expect(byId.get(id(1001 + index)), `row ${index + 1}`).toMatchObject({ status: expected, closed_on: closed }));
    });
});

describe("the list", () => {
    it("is empty when there is nothing, newest received first, 20 a page, with a cursor that reaches every request once", async () => {
        expect((await requests(ANA_SESSION)).body).toEqual({ requests: [], next_before: null });
        for (let n = 1; n <= 45; n += 1) tables().matter_requests.push(row(n, { received_on: `2026-11-${String(1 + (n % 3)).padStart(2, "0")}`, intake_key: `client_donna:portal:${n}` }));
        const seen: string[] = [];
        let before = "";
        for (let page = 1; page <= 3; page += 1) {
            const res = await requests(ANA_SESSION, before);
            expect(res.status).toBe(200);
            expect(res.body.requests).toHaveLength(page < 3 ? 20 : 5);
            expect(res.body.next_before === null).toBe(page === 3);
            seen.push(...res.body.requests.map((one: { id: string }) => one.id));
            before = `?before=${res.body.next_before}`;
        }
        expect(new Set(seen).size).toBe(45);
        const dates = (await requests(ANA_SESSION)).body.requests.map((one: { received_on: string }) => one.received_on);
        expect([...dates].sort().reverse()).toEqual(dates);
    });

    it("refuses a cursor that is not exactly a date and an id (400), never putting it in a filter", async () => {
        for (const bad of ["abc", "2026-12-10", "2026-12-10.x", "2026-12-10,id.lt.1", "2026-99-99.00000000-0000-4000-8000-000000000001", "2026-02-30.00000000-0000-4000-8000-000000000001", encodeURIComponent("2026-12-10.00000000-0000-4000-8000-000000000001),or(a.eq.b")]) {
            const res = await requests(ANA_SESSION, `?before=${bad}`);
            expect([res.status, res.body.code], bad).toEqual([400, "client_requests_bad_page"]);
        }
    });
});

describe("who may ask", () => {
    it("needs a session (401), the current terms (403) and the firm's switch (the switch off is a 401 as everywhere); a removed person has no session", async () => {
        tables().matter_requests.push(row(1));
        expect((await request(app).get("/client/requests")).status).toBe(401);
        tables().client_terms_acceptances.length = 0;
        const pending = await requests(ANA_SESSION);
        expect([pending.status, pending.body.code]).toEqual([403, "client_terms_acceptance_required"]);
        tables().client_terms_acceptances.push({ account_id: ANA_ACCOUNT, version: TERMS });
        tables().client_authorized_events.push({
            seq: 99, matter_id: MATTER, person_id: ANA, action: "removed", person_name: null, role_title: null, phone_hashes: null, phone_last4: null, person_email: null,
            actor_user_id: EDITOR, created_at: new Date().toISOString(),
        });
        expect((await requests(ANA_SESSION)).status).toBe(401);
        tables().client_authorized_events.pop();
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: false, actor_user_id: OWNER, seq: 2 });
        expect((await requests(ANA_SESSION)).status).toBe(401);
    });
});
