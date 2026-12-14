import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The client's portal asks Donna (docs/client-accounts.md, C7-5): `POST /client/questions`, the person's own history, the pieces and
// their text, over HTTP against an in-memory database, the REAL access checks, the REAL assistant core (door `portal`) and a scripted
// model. The invariants it watches: the history is ONLY the account's own (door `portal`, this account); the monthly cap is the one
// WhatsApp uses; one send makes ONE request; the person Donna acts for losing the matter is a recorded «unavailable» that creates no
// request and spends no cap; and the pieces are exactly the ones the core may cite. The constraints of the record run against
// PostgreSQL in clientPortal.postgres.test.ts.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000000";
    process.env.RATE_LIMIT_CLIENT_QUESTION_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_QUESTION_ADDRESS_MAX = "1000";
    process.env.RATE_LIMIT_GENERAL_MAX = "1000000";
    process.env.RATE_LIMIT_CLIENT_ASSISTANT_TRY_MAX = "100000";
    return {
        caller: { id: "" },
        state: null as null | { db: unknown; tables: Record<string, Row[]> },
        texts: {} as Record<string, string | null>,
        /** Runs right after the portal's check that the person Donna acts for can still write (the window of the W2 race). */
        afterWriteCheck: null as null | (() => void),
        llm: { calls: [] as Record<string, unknown>[], reply: (_params: Record<string, unknown>): string | Promise<string> => "" },
    };
});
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
vi.mock("../../lib/documentTextCache", () => ({
    loadVersionTextState: vi.fn(async (_db: unknown, _documentId: string, versionId: string) => {
        const version = h.state!.tables.document_versions.find((row) => row.id === versionId);
        if (!version || version.deleted_at) return null;
        return { revision: version.text_revision, text: h.texts[versionId] ?? null, textlessPageCount: 0 };
    }),
}));
vi.mock("../../lib/llm", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/llm")>()),
    completeText: vi.fn(async (params: Record<string, unknown>) => {
        h.llm.calls.push(params);
        return h.llm.reply(params);
    }),
}));
vi.mock("../../modules/requests/requests.service", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../modules/requests/requests.service")>();
    return {
        ...original,
        checkIntakeTarget: vi.fn(async (...args: Parameters<typeof original.checkIntakeTarget>) => {
            const checked = await original.checkIntakeTarget(...args);
            h.afterWriteCheck?.();
            return checked;
        }),
    };
});
vi.mock("../../modules/client-profile/client-profile.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/client-profile/client-profile.service")>()),
    resolveDonnaChannelRoute: vi.fn(async () => ({
        ok: true as const,
        data: {
            route: { provider: "claude", model: "firm-model" },
            resolved: { route: { provider: "claude", model: "firm-model", credentialRef: "org:o:k" }, apiKeys: {} },
        },
    })),
}));

import { app } from "../../app";
import { answerClientQuestion, escalationIntakeKey, ESCALATION_CLIENT_REPLIES, PORTAL_UNAVAILABLE_REPLIES } from "../../modules/client-library/client-library.service";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";
import { donnaRpcs } from "../helpers/donnaRpcs";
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
const DOC = id(200);
const DOC_2 = id(201);
const OTHER_DOC = id(203);
const UNMARKED_DOC = id(204);
const V1 = id(210);
const D2_V1 = id(213);
const OTHER_V1 = id(215);
const UNMARKED_V1 = id(216);
const TYPE_OTHER = id(400);
const ANA = id(500);
const BETO = id(501);
const OTRA = id(502);
const ANA_ACCOUNT = id(600);
const BETO_ACCOUNT = id(601);
const OTRA_ACCOUNT = id(602);
const ORIGIN = "https://app.litt.example";
const TERMS = "2026-12-20";
const MSG_1 = "11111111-1111-4111-8111-111111111111";
const MSG_2 = "22222222-2222-4222-8222-222222222222";
const HANDED = ESCALATION_CLIENT_REPLIES["es-MX"];
const UNAVAILABLE = PORTAL_UNAVAILABLE_REPLIES["es-MX"];
const Q = "¿Dónde se paga la renta?";
const CONTRACT = "CLÁUSULA PRIMERA. El arrendatario pagará la renta mensual en las oficinas del arrendador.";
const POWER = "PODER GENERAL. El apoderado puede recibir notificaciones del cliente.";
const OTHER_TEXT = "SECRETO DE OTRA IGUALA: la cláusula reservada de otro cliente.";
const UNMARKED_TEXT = "BORRADOR INTERNO sin marcar para el cliente.";
const rev = (versionId: string) => `r${versionId.slice(1)}`;
const token = (letter: string) => letter.repeat(43);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const ANA_SESSION = token("A");
const BETO_SESSION = token("B");
const OTRA_SESSION = token("C");

const tables = () => h.state!.tables;
const events = () => tables().client_assistant_events;
const requests = () => tables().matter_requests;
const reply = (answer: string, cited: string[], escalate: string | null = null) => JSON.stringify({ answer, cited, escalate });
const as = (userId: string) => {
    h.caller.id = userId;
};
const base = `/projects/${PROJECT}/client-library`;
const cookie = (session: string) => `litt_client_session=${session}`;
const ask = (session: string, question: unknown, messageId: unknown = MSG_1, extra: object = {}) =>
    request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", cookie(session)).send({ question, client_message_id: messageId, ...extra });
const history = (session: string, query = "") => request(app).get(`/client/questions${query}`).set("Cookie", cookie(session));
const pieces = (session: string) => request(app).get("/client/pieces").set("Cookie", cookie(session));
const piece = (session: string, pieceId: string) => request(app).get(`/client/pieces/${pieceId}`).set("Cookie", cookie(session));

const authorized = (matter: string, person: string, name: string) => ({
    seq: tables().client_authorized_events.length + 1,
    matter_id: matter,
    person_id: person,
    action: "added",
    person_name: name,
    role_title: "Gerente",
    phone_hashes: [],
    phone_last4: null,
    person_email: `${name.toLowerCase()}@cliente.example`,
    actor_user_id: EDITOR,
    created_at: new Date().toISOString(),
});

beforeEach(async () => {
    vi.stubEnv("FRONTEND_URL", ORIGIN);
    setClientTermsVersionForTests(TERMS);
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    h.texts = { [V1]: CONTRACT, [D2_V1]: POWER, [OTHER_V1]: OTHER_TEXT, [UNMARKED_V1]: UNMARKED_TEXT };
    h.afterWriteCheck = null;
    h.llm = { calls: [], reply: () => reply("El apoderado recibe las notificaciones.", ["P1"]) };
    const person = (account: string, matter: string, personId: string, email: string, createdBy: string) => ({
        id: account, matter_id: matter, person_id: personId, email, created_by: createdBy, created_at: "2026-12-13T10:00:00Z",
    });
    const session = (n: number, account: string, secret: string) => ({
        id: id(700 + n), account_id: account, token_hash: sha256(secret), created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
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
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
                ...team(OTHER_MATTER, OTHER_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            ],
            documents: [
                { id: DOC, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: V1 },
                { id: DOC_2, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: D2_V1 },
                { id: UNMARKED_DOC, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: UNMARKED_V1 },
                { id: OTHER_DOC, project_id: OTHER_PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: OTHER_V1 },
            ],
            document_versions: [
                { id: V1, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null, text_revision: rev(V1) },
                { id: D2_V1, document_id: DOC_2, version_number: 1, filename: "poder.docx", deleted_at: null, text_revision: rev(D2_V1) },
                { id: UNMARKED_V1, document_id: UNMARKED_DOC, version_number: 1, filename: "borrador.docx", deleted_at: null, text_revision: rev(UNMARKED_V1) },
                { id: OTHER_V1, document_id: OTHER_DOC, version_number: 1, filename: "otra.docx", deleted_at: null, text_revision: rev(OTHER_V1) },
            ],
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [],
            matter_request_types: [{ id: TYPE_OTHER, organization_id: ORG, seed_key: "other", name: null, sort_order: 10, archived_at: null }],
            matter_requests: [],
            matter_request_events: [],
            matter_request_rounds: [],
            client_library_events: [],
            client_assistant_events: [],
            client_assistant_cap_events: [],
            client_assistant_reservations: [],
            client_answers: [],
            client_answer_events: [],
            audit_events: [],
            ai_call_usage: [],
            org_client_accounts_events: [{ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 1 }],
            client_authorized_events: [],
            client_accounts: [
                person(ANA_ACCOUNT, MATTER, ANA, "ana@cliente.example", EDITOR),
                person(BETO_ACCOUNT, MATTER, BETO, "beto@cliente.example", EDITOR),
                person(OTRA_ACCOUNT, OTHER_MATTER, OTRA, "otra@cliente.example", EDITOR),
            ],
            client_account_events: [],
            client_sessions: [session(1, ANA_ACCOUNT, ANA_SESSION), session(2, BETO_ACCOUNT, BETO_SESSION), session(3, OTRA_ACCOUNT, OTRA_SESSION)],
            client_session_revocations: [],
            client_terms_acceptances: [ANA_ACCOUNT, BETO_ACCOUNT, OTRA_ACCOUNT].map((account_id) => ({ account_id, version: TERMS })),
        },
        {
            ...donnaRpcs,
            private_matter_denied_project_ids: (args, rows) => {
                const user = args.p_user_id as string;
                return (args.p_project_ids as string[]).filter((projectId) => {
                    const matter = rows.matters.find((m) => m.project_id === projectId);
                    return !!matter && matter.visibility === "private" &&
                        !rows.matter_memberships.some((m) => m.matter_id === matter.id && m.user_id === user && m.status === "active");
                });
            },
        },
        {
            maxRows: 1000,
            identity: { client_library_events: "seq", client_assistant_events: "seq", client_assistant_cap_events: "seq" },
            defaults: {
                client_assistant_cap_events: () => ({ created_at: new Date().toISOString() }),
                client_library_events: () => ({ created_at: new Date().toISOString() }),
            },
            uniqueWhenSet: { matter_requests: ["matter_id", "intake_key"], client_assistant_events: ["client_account_id", "client_message_id"] },
        },
    );
    tables().client_authorized_events.push(authorized(MATTER, ANA, "Ana"), authorized(MATTER, BETO, "Beto"), authorized(OTHER_MATTER, OTRA, "Otra"));
    // The library: the contract and the power are for the client; the draft is not; another matter has its own piece.
    as(EDITOR);
    const mark = (versionId: string, doc: string, project = PROJECT) =>
        request(app).put(`/projects/${project}/client-library/documents/${doc}`).send({ version_id: versionId });
    expect((await mark(V1, DOC)).status).toBe(200);
    expect((await mark(D2_V1, DOC_2)).status).toBe(200);
    expect((await mark(OTHER_V1, OTHER_DOC, OTHER_PROJECT)).status).toBe(200);
});
afterEach(() => {
    setClientTermsVersionForTests(null);
    vi.unstubAllEnvs();
});

describe("asking Donna from the portal", () => {
    it("answers from the pieces with the piece it rests on, as the portal door and the asking account, and tells exactly what the record kept", async () => {
        const res = await ask(ANA_SESSION, "¿Quién recibe las notificaciones?");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            result: "answered",
            text: "El apoderado recibe las notificaciones.",
            citations: [{ kind: "document", piece_id: DOC_2, title: "poder.docx", version_number: 1 }],
        });
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({
            matter_id: MATTER, door: "portal", client_account_id: ANA_ACCOUNT, asked_by_user_id: EDITOR, result: "answered", reason: null,
            question_text: "¿Quién recibe las notificaciones?", answer_text: res.body.text, recorded_texts: true,
        });
        // Nothing of the model, the reason or a person of the firm leaves; and the record never keeps an email.
        expect(JSON.stringify(res.body)).not.toMatch(/firm-model|request|elena|@/i);
        expect(JSON.stringify(events())).not.toContain("ana@cliente.example");
        // One model call, on the firm's model, with the pieces of THIS matter only.
        expect(h.llm.calls).toHaveLength(1);
        expect(String(h.llm.calls[0].user)).not.toContain("SECRETO DE OTRA IGUALA");
        expect(String(h.llm.calls[0].user)).not.toContain("BORRADOR INTERNO");
    });

    it("a question no piece supports is handed to the lawyers with the fixed phrase and ONE request, however many times the same send arrives", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        const first = await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1);
        expect(first.body).toEqual({ result: "escalated", text: HANDED, citations: [] });
        const again = await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1.toUpperCase());
        expect(again.body).toEqual({ result: "escalated", text: HANDED, citations: [] });
        expect(requests()).toHaveLength(1);
        expect(requests()[0]).toMatchObject({ origin: "client_donna", intake_key: escalationIntakeKey("portal", `${ANA_ACCOUNT}:${MSG_1}`), escalation_reason: "no_piece" });
        // A different send is a different request.
        await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_2);
        expect(requests()).toHaveLength(2);
        expect(events().at(-1)).toMatchObject({ door: "portal", client_account_id: ANA_ACCOUNT, result: "escalated", reason: "no_piece", request_id: requests()[1]!.id, answer_text: HANDED });
    });

    it("the same browser message id of two different people is two different sends", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1);
        await ask(BETO_SESSION, "¿Hay algo sobre el seguro?", MSG_1);
        expect(requests()).toHaveLength(2);
    });

    it("refuses a client_message_id that is not a UUID v4, an empty question and a question that is too long (400), asking nothing", async () => {
        for (const bad of [null, "", "abc", "11111111-1111-1111-8111-111111111111", 7]) {
            const res = await ask(ANA_SESSION, Q, bad);
            expect([res.status, res.body.code]).toEqual([400, "client_message_id_invalid"]);
        }
        expect((await ask(ANA_SESSION, "   ")).body.code).toBe("client_question_required");
        expect((await ask(ANA_SESSION, 12)).status).toBe(400);
        const long = await ask(ANA_SESSION, "a".repeat(1_501));
        expect([long.status, long.body.code]).toEqual([400, "client_question_too_long"]);
        expect(events()).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
    });

    it("the fixed phrases speak the language the page sends, and Spanish for anything else", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        expect((await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1, { locale: "en-US" })).body.text).toBe(ESCALATION_CLIENT_REPLIES["en-US"]);
        expect((await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_2, { locale: "fr-FR" })).body.text).toBe(HANDED);
    });

    it("needs a session of the client (401), the client's Origin, the current terms (403) and the firm's switch (404)", async () => {
        expect((await request(app).post("/client/questions").set("Origin", ORIGIN).send({ question: Q, client_message_id: MSG_1 })).status).toBe(401);
        expect((await request(app).post("/client/questions").set("Cookie", cookie(ANA_SESSION)).send({ question: Q, client_message_id: MSG_1 })).status).toBe(403);
        tables().client_terms_acceptances.length = 0;
        const pending = await ask(ANA_SESSION, Q);
        expect([pending.status, pending.body.code]).toEqual([403, "client_terms_acceptance_required"]);
        tables().client_terms_acceptances.push({ account_id: ANA_ACCOUNT, version: TERMS });
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: false, actor_user_id: OWNER, seq: 2 });
        expect((await ask(ANA_SESSION, Q)).status).toBe(401);
        expect(events()).toHaveLength(0);
    });

    it("a person the lawyers removed no longer has a session: 401 on every portal route", async () => {
        tables().client_authorized_events.push({ ...authorized(MATTER, ANA, "Ana"), action: "removed", person_name: null, phone_hashes: null, person_email: null });
        for (const res of [await ask(ANA_SESSION, Q), await history(ANA_SESSION), await pieces(ANA_SESSION), await piece(ANA_SESSION, DOC)]) expect(res.status).toBe(401);
        expect(events()).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
    });
});

describe("when the person Donna acts for can no longer reach the matter", () => {
    const losesTheMatter = () => {
        for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.status = "removed";
    };

    it("asks no model, makes no request, takes no place of the cap, records the question as an unavailable portal escalation, and tells the client to contact the firm", async () => {
        losesTheMatter();
        const res = await ask(ANA_SESSION, Q);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ result: "unavailable", text: UNAVAILABLE, citations: [] });
        // It does not say it was passed on.
        expect(res.body.text).not.toMatch(/turno|handing/i);
        expect(h.llm.calls).toHaveLength(0);
        expect(requests()).toHaveLength(0);
        expect(tables().client_assistant_reservations).toHaveLength(0);
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({
            matter_id: MATTER, door: "portal", client_account_id: ANA_ACCOUNT, result: "escalated", reason: "unavailable", request_id: null, urgent: false,
            cited: [], question_text: Q, answer_text: UNAVAILABLE, recorded_texts: true,
        });
        expect(events()[0]).not.toHaveProperty("reservation_id");
        // It is in the person's own history as the same «unavailable».
        const own = await history(ANA_SESSION);
        expect(own.body.questions).toHaveLength(1);
        expect(own.body.questions[0]).toMatchObject({ question: Q, answer: { result: "unavailable", text: UNAVAILABLE, citations: [] } });
    });

    it("counts nowhere in the monthly cap, and the team sees it under «Conversaciones con Donna» as a Portal question of that person", async () => {
        as(OWNER);
        expect((await request(app).put(`${base}/answer-cap`).send({ monthly_cap: 1 })).status).toBe(200);
        losesTheMatter();
        await ask(ANA_SESSION, Q, MSG_1);
        await ask(ANA_SESSION, Q, MSG_2);
        expect((await request(app).get(`${base}/answer-cap`)).body).toMatchObject({ monthly_cap: 1, used: 0 });
        const seen = await request(app).get(`${base}/conversations`);
        expect(seen.status).toBe(200);
        expect(seen.body.conversations).toHaveLength(2);
        expect(seen.body.conversations[0]).toMatchObject({
            door: "portal", asker: { kind: "client_person", name: "Ana", role_title: "Gerente" }, question: Q, answer: UNAVAILABLE, result: "escalated",
            reason: "unavailable", request_id: null, delivery: { state: "not_applicable" },
        });
        expect(JSON.stringify(seen.body)).not.toContain("@cliente.example");
    });
});

describe("the lawyer Donna acts for loses the write between the check and the request (C7-5 W2)", () => {
    it("is the same recorded «unavailable» as a person who could not reach the matter at the check: 200, no 500, no request, one record, the fixed phrase", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        // The seat is still there to read the pieces, but no longer to write: the request for the lawyers is refused after the check passed.
        h.afterWriteCheck = () => {
            for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.role = "viewer";
        };
        const res = await ask(ANA_SESSION, Q);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ result: "unavailable", text: UNAVAILABLE, citations: [] });
        expect(requests()).toHaveLength(0);
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({
            door: "portal", client_account_id: ANA_ACCOUNT, client_message_id: MSG_1, result: "escalated", reason: "unavailable", request_id: null,
            question_text: Q, answer_text: UNAVAILABLE,
        });
        expect((await history(ANA_SESSION)).body.questions[0].answer).toMatchObject({ result: "unavailable", text: UNAVAILABLE });
    });
});

describe("two identical sends racing in the «unavailable» path (C7-5b W1)", () => {
    it("the second one finds the record the first wrote and is told the same thing: 200, never a 500, one record", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        // The seat loses its write between the check and the request (the path above); at that very moment the OTHER identical send
        // finishes first and writes the record, so this send's own insert is refused as a second one (23505).
        h.afterWriteCheck = () => {
            for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.role = "viewer";
            h.afterWriteCheck = null;
            events().push({
                id: "00000000-0000-4000-8000-0000000fff01", matter_id: MATTER, door: "portal", client_account_id: ANA_ACCOUNT, client_message_id: MSG_1,
                asked_by_user_id: EDITOR, result: "escalated", reason: "unavailable", request_id: null, cited: [], question_text: Q, answer_text: UNAVAILABLE,
                created_at: "2026-12-14T10:00:00Z", seq: 1,
            });
        };
        const res = await ask(ANA_SESSION, Q);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ result: "unavailable", text: UNAVAILABLE, citations: [] });
        expect(events()).toHaveLength(1);
    });
});

describe("a send that was already answered (C7-5 reservation)", () => {
    it("returns the SAME text and pieces from the record: the model is called ONCE, one record, one place of the cap", async () => {
        const first = await ask(ANA_SESSION, "¿Quién recibe las notificaciones?", MSG_1);
        expect(first.body.result).toBe("answered");
        // The model would now say something else: a repeated send must not ask it again.
        h.llm.reply = () => reply("OTRA RESPUESTA", ["P1"]);
        const again = await ask(ANA_SESSION, "¿Quién recibe las notificaciones?", MSG_1.toUpperCase());
        expect(again.status).toBe(200);
        expect(again.body).toEqual(first.body);
        expect(h.llm.calls).toHaveLength(1);
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({ client_message_id: MSG_1 });
        expect(tables().client_assistant_reservations).toHaveLength(1);
    });

    it("an escalated send and an unavailable send are also returned as recorded, without a second request or record; another person's same id is another send", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        const handed = await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1);
        expect((await ask(ANA_SESSION, "¿Hay algo sobre el seguro?", MSG_1)).body).toEqual(handed.body);
        expect(requests()).toHaveLength(1);
        expect(events()).toHaveLength(1);
        for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.status = "removed";
        const unavailable = await ask(ANA_SESSION, Q, MSG_2);
        expect(unavailable.body.result).toBe("unavailable");
        expect((await ask(ANA_SESSION, Q, MSG_2)).body).toEqual(unavailable.body);
        expect(events()).toHaveLength(2);
        const beto = await ask(BETO_SESSION, Q, MSG_2);
        expect(beto.body.result).toBe("unavailable");
        expect(events()).toHaveLength(3);
    });
});

describe("the person's own history", () => {
    it("shows only the questions of the signed-in account: another person of the same client, WhatsApp and the lawyer's test never appear", async () => {
        await ask(ANA_SESSION, "Pregunta de Ana", MSG_1);
        await ask(BETO_SESSION, "Pregunta de Beto", MSG_2);
        // The lawyer's test and the WhatsApp door write to the same record, in the same matter.
        await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: "Pregunta de la prueba", door: "prueba", askedBy: { userId: EDITOR } });
        await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: "Pregunta de WhatsApp", door: "whatsapp", messageId: "wamid.1", askedBy: { userId: EDITOR } });
        expect(events()).toHaveLength(4);

        const ana = await history(ANA_SESSION);
        expect(ana.status).toBe(200);
        expect(ana.body.questions.map((q: { question: string }) => q.question)).toEqual(["Pregunta de Ana"]);
        const beto = await history(BETO_SESSION);
        expect(beto.body.questions.map((q: { question: string }) => q.question)).toEqual(["Pregunta de Beto"]);
        expect(JSON.stringify(ana.body)).not.toMatch(/Beto|prueba|WhatsApp/);
        // The account of another matter sees nothing of this one.
        expect((await history(OTRA_SESSION)).body).toEqual({ questions: [], next_before: null });
    });

    it("lists newest first, 20 a page, with a cursor that reaches every question once", async () => {
        h.llm.reply = () => reply("", [], "no_piece");
        for (let n = 1; n <= 23; n += 1) await ask(ANA_SESSION, `pregunta ${n}`, `00000000-0000-4000-8000-${String(1000 + n).padStart(12, "0")}`);
        const first = await history(ANA_SESSION);
        expect(first.body.questions).toHaveLength(20);
        expect(first.body.questions[0].question).toBe("pregunta 23");
        expect(first.body.next_before).toBe(first.body.questions[19].seq);
        const second = await history(ANA_SESSION, `?before=${first.body.next_before}`);
        expect(second.body.questions.map((q: { question: string }) => q.question)).toEqual(["pregunta 3", "pregunta 2", "pregunta 1"]);
        expect(second.body.next_before).toBeNull();
        for (const bad of ["abc", "0", "-3", "1.5", "99999999999999999999"]) {
            const res = await history(ANA_SESSION, `?before=${bad}`);
            expect([res.status, res.body.code]).toEqual([400, "client_questions_bad_page"]);
        }
    });

    it("shows the pieces an answer cited only while the lawyer Donna acts for can still open them", async () => {
        await ask(ANA_SESSION, "¿Quién recibe las notificaciones?");
        expect((await history(ANA_SESSION)).body.questions[0].answer.citations).toEqual([{ kind: "document", piece_id: DOC_2, title: "poder.docx", version_number: 1 }]);
        // The lawyer Donna acts for loses the document (the project becomes private to someone else): its title is not shown any more.
        for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.status = "removed";
        const later = await history(ANA_SESSION);
        expect(later.body.questions[0].answer).toMatchObject({ result: "answered", text: "El apoderado recibe las notificaciones.", citations: [] });
    });
});

describe("the pieces", () => {
    it("lists the pieces Donna may cite now, newest mark first, and their text is the text Donna reads", async () => {
        const list = await pieces(ANA_SESSION);
        expect(list.status).toBe(200);
        expect(list.body.pieces.map((p: { piece_id: string; title: string; version_number: number; kind: string }) => [p.piece_id, p.title, p.version_number, p.kind])).toEqual([
            [DOC_2, "poder.docx", 1, "document"],
            [DOC, "contrato.docx", 1, "document"],
        ]);
        expect(list.body.pieces[0].marked_at).toEqual(expect.any(String));
        const text = await piece(ANA_SESSION, DOC);
        expect(text.status).toBe(200);
        expect(text.body).toMatchObject({ piece_id: DOC, kind: "document", title: "contrato.docx", version_number: 1, text: CONTRACT });
        // The very text the model is given for it.
        await ask(ANA_SESSION, Q);
        expect(String(h.llm.calls[0].user)).toContain(text.body.text);
        expect(JSON.stringify(list.body)).not.toMatch(/storage|path|download|url/i);
    });

    it("never shows an unmarked document, a draft, another matter's piece, or a piece that does not count any more: 404 like one that does not exist", async () => {
        expect((await piece(ANA_SESSION, UNMARKED_DOC)).status).toBe(404);
        expect((await piece(ANA_SESSION, OTHER_DOC)).status).toBe(404);
        expect((await piece(ANA_SESSION, "not-a-uuid")).status).toBe(404);
        expect((await piece(ANA_SESSION, id(999))).status).toBe(404);
        // The account of the other matter: its own piece yes, this matter's no, and only its own in the list.
        expect((await piece(OTRA_SESSION, OTHER_DOC)).body.text).toBe(OTHER_TEXT);
        expect((await piece(OTRA_SESSION, DOC)).status).toBe(404);
        expect((await pieces(OTRA_SESSION)).body.pieces.map((p: { piece_id: string }) => p.piece_id)).toEqual([OTHER_DOC]);
        // Unmarked, replaced in place, or in the Papelera.
        as(EDITOR);
        await request(app).delete(`${base}/documents/${DOC}`);
        tables().document_versions.find((row) => row.id === D2_V1)!.text_revision = "r-edited";
        expect((await piece(ANA_SESSION, DOC)).status).toBe(404);
        expect((await piece(ANA_SESSION, DOC_2)).status).toBe(404);
        expect((await pieces(ANA_SESSION)).body.pieces).toEqual([]);
        // A piece whose text is not ready has no text to show.
        tables().document_versions.find((row) => row.id === D2_V1)!.text_revision = rev(D2_V1);
        h.texts[D2_V1] = null;
        expect((await pieces(ANA_SESSION)).body.pieces).toHaveLength(1);
        expect((await piece(ANA_SESSION, DOC_2)).status).toBe(404);
    });

    it("an answer the lawyer saved as a piece is listed and readable like a document", async () => {
        const approvedAt = new Date(Date.now() + 60_000).toISOString();
        tables().client_answers.push({
            id: id(800), matter_id: MATTER, request_id: id(801), body: "Las visitas se coordinan con el administrador.", created_at: approvedAt, updated_at: approvedAt,
            approved_by: EDITOR, approved_at: approvedAt, text_sha256: "x", title: "Visitas", as_piece: true,
        });
        const list = await pieces(ANA_SESSION);
        expect(list.body.pieces[0]).toEqual({ piece_id: id(800), kind: "answer", title: "Visitas", version_number: null, marked_at: approvedAt });
        expect((await piece(ANA_SESSION, id(800))).body).toMatchObject({ kind: "answer", text: "Las visitas se coordinan con el administrador." });
        expect((await piece(OTRA_SESSION, id(800))).status).toBe(404);
    });
});

describe("the monthly cap, shared with WhatsApp", () => {
    it("with a cap of 2, one answer by WhatsApp and one by the portal use it up, and the next portal question is handed over as cap_reached with no model call", async () => {
        as(OWNER);
        expect((await request(app).put(`${base}/answer-cap`).send({ monthly_cap: 2 })).status).toBe(200);
        const whatsapp = await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: Q, door: "whatsapp", messageId: "wamid.1", askedBy: { userId: EDITOR } });
        expect(whatsapp.kind).toBe("answered");
        expect((await ask(ANA_SESSION, Q, MSG_1)).body.result).toBe("answered");
        const callsBefore = h.llm.calls.length;
        const over = await ask(BETO_SESSION, Q, MSG_2);
        expect(over.body).toEqual({ result: "escalated", text: HANDED, citations: [] });
        expect(h.llm.calls).toHaveLength(callsBefore);
        expect(events().at(-1)).toMatchObject({ door: "portal", client_account_id: BETO_ACCOUNT, result: "escalated", reason: "cap_reached" });
        expect(requests().at(-1)).toMatchObject({ escalation_reason: "cap_reached" });
        // The portal's reservation is a place of the same count the WhatsApp door uses.
        expect(tables().client_assistant_reservations.map((r) => r.door)).toEqual(["whatsapp", "portal"]);
    });
});

describe("what the door's record needs", () => {
    it("the portal door without an account, and any other door with one, is refused before anything is read", async () => {
        const call = (extra: object) =>
            answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: Q, door: "portal", askedBy: { userId: EDITOR }, ...extra });
        await expect(call({})).rejects.toThrow(/portal door needs the client account/);
        await expect(call({ door: "whatsapp", messageId: "wamid.1", clientAccountId: ANA_ACCOUNT })).rejects.toThrow(/portal door needs the client account/);
        expect(events()).toHaveLength(0);
    });
});
