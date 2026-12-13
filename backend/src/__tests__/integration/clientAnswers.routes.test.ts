import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»), against an in-memory database and
// the REAL access checks: the draft reaches nobody; approving freezes the exact text and queues it ONCE for the client's group
// (through the door's outbox, under its hourly bound); who may write and approve; why an approved answer is not sent (the person
// who asked is no longer authorized, the switch is off, the matter is not open, the group is not the matter's, the question has no
// WhatsApp message); an answer saved as a piece is read and cited by the assistant until it is removed; the request is counted once;
// the monthly cap of the assistant is not used; and the one fixed phrase for every reason. The database's own guards (frozen rows,
// insert-only record, the outbox function) are clientAnswers.postgres.test.ts, which only runs where a disposable PostgreSQL is given.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_ASSISTANT_TRY_MAX = "100000";
    process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-answers-suite";
    return {
        caller: { id: "" },
        state: null as null | { db: unknown; tables: Record<string, Row[]> },
        llm: {
            calls: [] as Record<string, unknown>[],
            reply: (_params: Record<string, unknown>): string | Promise<string> => "",
            error: null as unknown,
        },
        route: { missing: null as null | "donna_model_required" | "donna_firm_key_required" },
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
vi.mock("../../lib/llm", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/llm")>()),
    completeText: vi.fn(async (params: Record<string, unknown>) => {
        h.llm.calls.push(params);
        if (h.llm.error) throw h.llm.error;
        return h.llm.reply(params);
    }),
}));
vi.mock("../../modules/client-profile/client-profile.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/client-profile/client-profile.service")>()),
    resolveDonnaChannelRoute: vi.fn(async () => {
        if (h.route.missing) return { ok: false as const, kind: "unprocessable" as const, detail: "x", code: h.route.missing };
        return {
            ok: true as const,
            data: {
                route: { provider: "claude", model: "firm-model" },
                resolved: { route: { provider: "claude", model: "firm-model", credentialRef: "org:o:k" }, apiKeys: {} },
            },
        };
    }),
}));

import { app } from "../../app";
import { hashWhatsappSender } from "../../lib/whatsappSender";
import { answerClientQuestion, doorAnswerReply, ESCALATION_CLIENT_REPLIES, setAnswerCap } from "../../modules/client-library/client-library.service";
import { donnaRpcs } from "../helpers/donnaRpcs";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const MATTER = id(130);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const STRANGER = id(5);
const PASANTE = id(8);
const TYPE_OTHER = id(400);
const REQ = id(500);
const REQ_NO_WHATSAPP = id(501);
const REQ_PLAIN = id(502);
const GROUP = "120363111@g.us";
const CLIENT_PN = "5215500000001@s.whatsapp.net";
const HASH = hashWhatsappSender(ORG, CLIENT_PN);
const QUESTION = "¿Me conviene renovar el contrato de arrendamiento este año?";
const PHRASE = "No tengo una respuesta aprobada para eso. Lo turno al abogado.";

const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const base = `/projects/${PROJECT}/client-library`;
const view = (requestId = REQ) => request(app).get(`${base}/requests/${requestId}/answer`);
const saveDraft = (body: unknown, requestId = REQ) => request(app).put(`${base}/requests/${requestId}/answer/draft`).send({ body });
const approve = (answerId: string, body: unknown, extra: Record<string, unknown> = {}, requestId = REQ) =>
    request(app).post(`${base}/requests/${requestId}/answer/${answerId}/approve`).send({ body, ...extra });
const resend = (answerId: string, requestId = REQ) => request(app).post(`${base}/requests/${requestId}/answer/${answerId}/send`);
const removePiece = (answerId: string) => request(app).delete(`${base}/answers/${answerId}`);
const ask = (question: string) => request(app).post(`${base}/try`).send({ question });
const library = () => request(app).get(base);
const answers = () => tables().client_answers;
const outbox = () => tables().whatsapp_donna_replies;
const events = (action?: string) => tables().client_answer_events.filter((row) => !action || row.action === action);
const prompt = () => String(h.llm.calls.at(-1)!.user);

/** A draft and its approval in two calls, the way the card does them. */
async function approved(text: string, extra: Record<string, unknown> = {}, requestId = REQ) {
    const saved = await saveDraft(text, requestId);
    expect(saved.status).toBe(200);
    const res = await approve(saved.body.draft.id, text, extra, requestId);
    expect(res.status).toBe(200);
    return { id: saved.body.draft.id as string, res };
}

beforeEach(() => {
    h.llm = { calls: [], reply: () => JSON.stringify({ answer: "Sí, la renovación es automática.", cited: ["A1"], escalate: null }), error: null };
    h.route = { missing: null };
    const seat = (user_id: string, role: string) => ({ matter_id: MATTER, project_id: PROJECT, user_id, role, status: "active" });
    const question = (over: Row): Row => ({
        matter_id: MATTER,
        type_id: TYPE_OTHER,
        title: "Pregunta del cliente · …",
        complexity: "standard",
        status: "received",
        version: 1,
        origin: "client_donna",
        client_question: QUESTION,
        escalation_reason: "no_piece",
        urgent: false,
        client_sender_hash: HASH,
        client_wa_group_jid: GROUP,
        client_wa_message_id: "WAMSG1",
        created_by: OWNER,
        ...over,
    });
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" })),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [{ id: PROJECT, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null }],
            matters: [{ id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" }],
            matter_memberships: [seat(OWNER, "matter_owner"), seat(EDITOR, "editor"), seat(VIEWER, "viewer"), seat(PASANTE, "editor")],
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            matter_request_types: [{ id: TYPE_OTHER, organization_id: ORG, seed_key: "other", name: null, sort_order: 10, archived_at: null }],
            matter_requests: [
                question({ id: REQ }),
                question({ id: REQ_NO_WHATSAPP, client_wa_group_jid: null, client_wa_message_id: null, client_sender_hash: null }),
                {
                    id: REQ_PLAIN, matter_id: MATTER, type_id: TYPE_OTHER, title: "Contrato", complexity: "standard", status: "received", version: 1,
                    origin: null, client_question: null, escalation_reason: null, urgent: false, client_sender_hash: null,
                },
            ],
            matter_request_events: [],
            whatsapp_groups: [{ org_id: ORG, group_jid: GROUP, project_id: PROJECT, matter_id: MATTER, assigned_by: OWNER, subject: "Patito" }],
            whatsapp_donna_replies: [],
            client_whatsapp_door_events: [{ id: id(700), seq: 1, matter_id: MATTER, enabled: true, actor_user_id: OWNER, created_at: "2026-12-01T00:00:00Z" }],
            client_authorized_events: [
                {
                    id: id(701), seq: 1, matter_id: MATTER, person_id: id(702), action: "added", person_name: "Ana Cliente", role_title: null,
                    phone_hashes: [HASH], phone_last4: "0001", actor_user_id: OWNER, created_at: new Date(Date.now() - 86_400_000).toISOString(),
                },
            ],
            client_library_events: [],
            client_answers: [],
            client_answer_events: [],
            client_assistant_events: [],
            audit_events: [],
            ai_call_usage: [],
        },
        {
            ...donnaRpcs,
            private_matter_denied_project_ids: (args, rows) => {
                const user = args.p_user_id as string;
                return (args.p_project_ids as string[]).filter((projectId) => {
                    const matter = rows.matters.find((m) => m.project_id === projectId);
                    return !!matter && matter.visibility === "private" && !rows.matter_memberships.some((m) => m.matter_id === matter.id && m.user_id === user && m.status === "active");
                });
            },
        },
        {
            maxRows: 1000,
            identity: { client_library_events: "seq", client_assistant_events: "seq", client_assistant_cap_events: "seq", client_answer_events: "seq" },
            defaults: { client_assistant_cap_events: () => ({ created_at: new Date().toISOString() }) },
            uniqueWhenSet: { matter_requests: ["matter_id", "intake_key"] },
        },
    );
    as(EDITOR);
});

describe("the draft", () => {
    it("is saved as one open draft per request, reaches nobody, and leaves a record", async () => {
        const first = await saveDraft("Primer texto");
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({ request_id: REQ, can_write: true, will_send: true, draft: { body: "Primer texto" }, answers: [] });
        const second = await saveDraft("Texto mejorado");
        expect(second.body.draft).toMatchObject({ id: first.body.draft.id, body: "Texto mejorado" });
        expect(answers()).toHaveLength(1);
        expect(events().map((row) => row.action)).toEqual(["draft_saved", "draft_saved"]);
        // Nothing goes to the group or the assistant.
        expect(outbox()).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
        expect((await library()).body.answers).toEqual([]);
    });

    it("is kept exactly as written, bounded, and never empty", async () => {
        const text = "  Línea uno\n\nLínea dos con 😀 y espacios al final   ";
        expect((await saveDraft(text)).body.draft.body).toBe(text);
        expect(answers()[0]!.body).toBe(text);
        expect((await saveDraft("   \n ")).body).toMatchObject({ code: "client_answer_text_required" });
        expect((await saveDraft(null)).status).toBe(400);
        expect((await saveDraft("a".repeat(1_801))).body).toMatchObject({ code: "client_answer_text_too_long" });
        expect((await saveDraft("😀".repeat(1_800))).status).toBe(200);
        expect((await saveDraft("😀".repeat(1_801))).status).toBe(400);
    });

    it("only for a question of the client handed over by the assistant", async () => {
        expect((await saveDraft("Hola", REQ_PLAIN)).body).toMatchObject({ code: "client_answer_not_client_request" });
        expect((await view(REQ_PLAIN)).body).toMatchObject({ code: "client_answer_not_client_request" });
        expect((await saveDraft("Hola", id(999))).status).toBe(404);
        expect((await saveDraft("Hola", "not-a-uuid")).status).toBe(404);
        expect(answers()).toHaveLength(0);
    });
});

describe("who may write and approve", () => {
    it("a person in training cannot read the card, save a draft, approve or send again", async () => {
        as(EDITOR);
        const made = await approved("Respuesta del abogado");
        as(PASANTE);
        for (const res of [
            await view(),
            await saveDraft("Mi borrador"),
            await approve(made.id, "Otra cosa"),
            await resend(made.id),
            await removePiece(made.id),
        ])
            expect(res.status).toBe(403);
        expect((await view()).body).toMatchObject({ code: "client_library_trainee" });
        expect(answers()).toHaveLength(1);
        expect(answers()[0]!.body).toBe("Respuesta del abogado");
    });

    it("a viewer of the matter and a stranger cannot write or approve; a viewer does not even see the draft", async () => {
        as(EDITOR);
        const saved = await saveDraft("Borrador del editor");
        as(VIEWER);
        expect((await saveDraft("x")).status).toBeGreaterThanOrEqual(403);
        expect((await approve(saved.body.draft.id, "x")).status).toBeGreaterThanOrEqual(403);
        const seen = await view();
        expect(seen.status).toBe(200);
        expect(seen.body).toMatchObject({ can_write: false, draft: null });
        as(STRANGER);
        expect((await view()).status).toBeGreaterThanOrEqual(403);
        expect((await approve(saved.body.draft.id, "x")).status).toBeGreaterThanOrEqual(403);
        expect(answers()[0]!.approved_at ?? null).toBeNull();
        expect(outbox()).toHaveLength(0);
    });

    it("the owner of the matter may; an archived matter takes no approval", async () => {
        as(OWNER);
        expect((await saveDraft("Del dueño")).status).toBe(200);
        tables().matters[0]!.status = "archived";
        const res = await approve(answers()[0]!.id as string, "Del dueño");
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ code: "client_library_matter_archived" });
        expect(answers()[0]!.approved_at ?? null).toBeNull();
        expect(outbox()).toHaveLength(0);
    });
});

describe("approving", () => {
    it("freezes the exact text, records who and the hash, and queues it for the group ONCE, however many times it is asked", async () => {
        const text = "Sí. La renovación es automática, salvo aviso por escrito.";
        const { id: answerId, res } = await approved(text);
        const row = answers()[0]!;
        expect(row).toMatchObject({ id: answerId, body: text, approved_by: EDITOR, as_piece: false });
        expect(row.text_sha256).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
        expect(String(row.title)).toContain("¿Me conviene renovar");
        expect(res.body.answers[0]).toMatchObject({ id: answerId, body: text, approved_by_name: "Elena Editora", as_piece: false, delivery: { state: "queued" } });
        expect(outbox()).toMatchObject([{ org_id: ORG, group_jid: GROUP, project_id: PROJECT, wa_message_id: `answer:${answerId}`, answer_id: answerId, status: "reserved", reply_text: null }]);
        expect(events().map((event) => event.action)).toEqual(["draft_saved", "approved"]);
        expect(events("approved")[0]).toMatchObject({ actor_user_id: EDITOR, text_sha256: row.text_sha256, as_piece: false });
        // The same click again, and a retry from the page: still one row in the outbox.
        expect((await approve(answerId, text)).status).toBe(200);
        expect((await resend(answerId)).status).toBe(200);
        expect(outbox()).toHaveLength(1);
        expect(events("approved")).toHaveLength(1);
    });

    it("cannot change after it is approved: other text is refused, and a new answer is a new row", async () => {
        const first = await approved("Texto aprobado");
        const changed = await approve(first.id, "Texto distinto");
        expect(changed.status).toBe(409);
        expect(changed.body).toMatchObject({ code: "client_answer_already_approved" });
        expect(answers()[0]!.body).toBe("Texto aprobado");
        const next = await saveDraft("Segunda respuesta");
        expect(next.body.draft.id).not.toBe(first.id);
        expect(answers()).toHaveLength(2);
        expect(answers()[0]!.body).toBe("Texto aprobado");
        expect((await approve(next.body.draft.id, "Segunda respuesta")).status).toBe(200);
        expect(outbox().map((row) => row.wa_message_id)).toEqual([`answer:${first.id}`, `answer:${next.body.draft.id}`]);
    });

    it("asks nothing of a model, does not use the assistant's monthly cap, and the request is counted once", async () => {
        const before = {
            requests: tables().matter_requests.length,
            used: (await request(app).get(`${base}/answer-cap`)).body.used,
        };
        await approved("Respuesta sin modelo", { save_as_piece: true });
        expect(h.llm.calls).toHaveLength(0);
        expect(tables().client_assistant_events).toHaveLength(0);
        expect(tables().ai_call_usage).toHaveLength(0);
        expect((await request(app).get(`${base}/answer-cap`)).body.used).toBe(before.used);
        // The request is the one the question made: approving and sending add no other.
        expect(tables().matter_requests).toHaveLength(before.requests);
        expect(tables().matter_request_events).toHaveLength(0);
    });

    it("a draft written for a question that has no WhatsApp message is approved and sends nothing, and the page says so", async () => {
        const first = await view(REQ_NO_WHATSAPP);
        expect(first.body.will_send).toBe(false);
        const { res } = await approved("Se lo comentamos en la reunión", {}, REQ_NO_WHATSAPP);
        expect(outbox()).toHaveLength(0);
        expect(res.body.answers[0].delivery).toEqual({ state: "no_whatsapp" });
        expect(events("not_sent")).toMatchObject([{ reason: "no_message" }]);
    });
});

describe("what is checked before an approved answer goes to the group", () => {
    const notSent = async (reason: string) => {
        const { res } = await approved("Respuesta que no debe salir");
        expect(outbox()).toHaveLength(0);
        expect(res.body.answers[0].delivery).toMatchObject({ state: "not_sent", reason });
        expect(events("not_sent").at(-1)).toMatchObject({ reason });
        // The lawyer is told why, and the answer stays approved.
        expect(answers()[0]!.approved_at).toBeTruthy();
    };

    it("the person who asked is no longer authorized: nothing is queued and the lawyer is told why", async () => {
        tables().client_authorized_events.push({ id: id(703), seq: 2, matter_id: MATTER, person_id: id(702), action: "removed", actor_user_id: OWNER, created_at: new Date().toISOString() });
        await notSent("sender_not_authorized");
    });

    it("the person's authorization expired", async () => {
        tables().client_authorized_events[0]!.created_at = new Date(Date.now() - 400 * 86_400_000).toISOString();
        await notSent("sender_not_authorized");
    });

    it("the question does not say who asked", async () => {
        tables().matter_requests.find((row) => row.id === REQ)!.client_sender_hash = null;
        await notSent("sender_unknown");
    });

    it("Donna's replies in the group are turned off", async () => {
        tables().client_whatsapp_door_events.push({ id: id(704), seq: 2, matter_id: MATTER, enabled: false, actor_user_id: OWNER, created_at: new Date().toISOString() });
        await notSent("switch_off");
    });

    it("the matter is no longer open", async () => {
        tables().matters[0]!.status = "closed";
        await notSent("matter_not_open");
    });

    it("the group is no longer assigned to the matter", async () => {
        tables().whatsapp_groups[0]!.project_id = null;
        await notSent("group_unassigned");
    });

    it("the group's hourly bound is used: not queued, and sent again later it is queued once", async () => {
        for (let n = 0; n < 20; n++)
            tables().whatsapp_donna_replies.push({ id: id(800 + n), org_id: ORG, group_jid: GROUP, project_id: PROJECT, wa_message_id: `m${n}`, status: "sent", created_at: new Date().toISOString() });
        const { id: answerId, res } = await approved("Respuesta que espera");
        expect(res.body.answers[0].delivery).toMatchObject({ state: "not_sent", reason: "hourly_bound" });
        expect(outbox()).toHaveLength(20);
        tables().whatsapp_donna_replies.splice(0, 5);
        const again = await resend(answerId);
        expect(again.body.answers[0].delivery).toEqual({ state: "queued" });
        expect(await resend(answerId)).toMatchObject({ status: 200 });
        expect(outbox().filter((row) => row.answer_id === answerId)).toHaveLength(1);
        expect(outbox()).toHaveLength(16);
    });

    it("a reply that failed or was given back can be queued again, and the lawyer sees it as waiting", async () => {
        const { id: answerId } = await approved("Reintento");
        outbox()[0]!.status = "failed";
        const res = await resend(answerId);
        expect(res.body.answers[0].delivery).toEqual({ state: "queued" });
        expect(outbox()).toHaveLength(1);
        expect(outbox()[0]).toMatchObject({ status: "reserved", reply_text: null, attempts: 0 });
    });
});

describe("an answer saved as a «para el cliente» piece", () => {
    it("is not a piece unless the lawyer chooses it (default: no)", async () => {
        await approved("Solo para este cliente, no como pieza");
        expect((await library()).body.answers).toEqual([]);
        h.llm.reply = () => JSON.stringify({ answer: "x", cited: ["A1"], escalate: null });
        const res = await ask("¿La renovación es automática?");
        expect(res.body).toMatchObject({ kind: "escalated", reason: "no_piece" });
        expect(h.llm.calls).toHaveLength(0);
    });

    it("is listed in the library and cited by the assistant «Probar como cliente», fenced as data, with the lawyer's own text", async () => {
        const text = "La renovación es automática por un año, salvo aviso con anticipación.";
        const { id: answerId } = await approved(text, { save_as_piece: true });
        const listed = (await library()).body;
        expect(listed.answers).toMatchObject([{ answer_id: answerId, request_id: REQ, title: expect.stringContaining("¿Me conviene renovar"), approved_by: EDITOR, approved_by_name: "Elena Editora" }]);
        h.llm.reply = () => JSON.stringify({ answer: "Se renueva automáticamente.", cited: ["A1"], escalate: null });
        const res = await ask("¿La renovación del contrato es automática?");
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            kind: "answered",
            text: "Se renueva automáticamente.",
            citations: [{ kind: "answer", answer_id: answerId, approved_at: expect.any(String) }],
        });
        const sent = prompt();
        expect(sent).toContain("Reference: A1");
        expect(sent).toContain(text);
        expect(sent).toContain('client-piece');
        // The record of the result names the cited answer by id (never the lawyer's piece text) and keeps the question and what Donna answered.
        expect(tables().client_assistant_events[0]).toMatchObject({
            result: "answered",
            cited: [{ answer_id: answerId }],
            question_text: "¿La renovación del contrato es automática?",
            answer_text: "Se renueva automáticamente.",
        });
        expect(JSON.stringify(tables().client_assistant_events[0])).not.toContain("salvo aviso con anticipación");
    });

    it("the group's reply cites it as «Respuesta del abogado del <fecha>»", () => {
        const at = "2026-12-13T18:00:00.000Z";
        const citation = { kind: "answer" as const, answerId: "a1", title: "x", approvedAt: at };
        expect(doorAnswerReply("Se renueva.", [citation, citation])).toBe("Se renueva.\n\nFuente: Respuesta del abogado del 13 de diciembre de 2026");
        expect(doorAnswerReply("It renews.", [citation], "en-US")).toBe("It renews.\n\nSource: Lawyer's answer of December 13, 2026");
    });

    it("a reference the model invents, or one of an answer that is not a piece, is not a citation: it goes to the lawyer", async () => {
        await approved("Pieza", { save_as_piece: true });
        h.llm.reply = () => JSON.stringify({ answer: "x", cited: ["A2"], escalate: null });
        expect((await ask("¿Es automática la renovación?")).body).toMatchObject({ kind: "escalated", reason: "no_piece" });
        h.llm.reply = () => JSON.stringify({ answer: "x", cited: ["P1"], escalate: null });
        expect((await ask("¿Es automática la renovación?")).body).toMatchObject({ kind: "escalated", reason: "no_piece" });
    });

    it("removing it takes it out of the library and the assistant stops citing it; the removal is one row and the answer stays", async () => {
        const { id: answerId } = await approved("Pieza que se quita", { save_as_piece: true });
        const gone = await removePiece(answerId);
        expect(gone.body).toEqual({ answer_id: answerId, removed: true, changed: true });
        expect((await library()).body.answers).toEqual([]);
        const res = await ask("¿La renovación del contrato es automática?");
        expect(res.body).toMatchObject({ kind: "escalated", reason: "no_piece" });
        expect(h.llm.calls).toHaveLength(0);
        expect(events("piece_removed")).toMatchObject([{ answer_id: answerId, actor_user_id: EDITOR }]);
        expect(answers()).toHaveLength(1);
        expect(answers()[0]).toMatchObject({ body: "Pieza que se quita", as_piece: true });
        // Again: nothing new is recorded. The approved answer's own state says the piece was removed.
        expect((await removePiece(answerId)).body.changed).toBe(false);
        expect(events("piece_removed")).toHaveLength(1);
        expect((await view()).body.answers[0]).toMatchObject({ as_piece: true, piece_removed: true });
    });

    it("rule 2 for answers (they are not derived from documents): only a member of the matter can have them read for them", async () => {
        await approved("Pieza solo para quien está en el asunto", { save_as_piece: true });
        h.llm.reply = () => JSON.stringify({ answer: "x", cited: ["A1"], escalate: null });
        const direct = (userId: string) =>
            answerClientQuestion({
                db: h.state!.db as never,
                projectId: PROJECT,
                question: "¿Es automática la renovación?",
                door: "prueba",
                askedBy: { userId, userEmail: `${userId}@test.local` },
            });
        expect(await direct(STRANGER)).toMatchObject({ kind: "escalated", reason: "no_piece" });
        expect(h.llm.calls).toHaveLength(0);
        expect(await direct(EDITOR)).toMatchObject({ kind: "answered" });
        expect(h.llm.calls).toHaveLength(1);
    });

    it("an archived matter reads none; and one taken out while the model worked is not cited", async () => {
        const { id: answerId } = await approved("Pieza que se quita mientras", { save_as_piece: true });
        h.llm.reply = async () => {
            await removePiece(answerId);
            return JSON.stringify({ answer: "Se renueva.", cited: ["A1"], escalate: null });
        };
        expect((await ask("¿Es automática la renovación del contrato?")).body).toMatchObject({ kind: "escalated", reason: "no_piece" });
    });
});

describe("the phrase the client gets when a question goes to the lawyer", () => {
    it("is exactly the approved one, in both languages, with no time and nothing of the firm's setup", () => {
        expect(ESCALATION_CLIENT_REPLIES["es-MX"]).toBe(PHRASE);
        expect(ESCALATION_CLIENT_REPLIES["en-US"]).toBe("I don't have an approved answer for that. I'm handing it to the lawyer.");
    });

    it.each([
        ["no_piece", async () => ask("¿Dónde se paga la renta?")],
        ["excluded_topic", async () => ask("¿Cuánto cobran de honorarios?")],
        ["action", async () => ask("Agenda una reunión con el licenciado")],
        ["urgent", async () => ask("Es urgente, ¿dónde se paga la renta?")],
        ["urgent+excluded", async () => ask("Urgente: ¿cuándo vence el plazo?")],
    ])("%s", async (_reason, go) => {
        const res = await go();
        expect(res.body).toMatchObject({ kind: "escalated", client_reply: PHRASE });
    });

    it.each([
        ["no_key", () => void (h.route.missing = "donna_model_required")],
        ["unavailable", () => void (h.llm.error = new Error("provider down"))],
    ])("%s (with material to read)", async (reason, setup) => {
        await approved("Pieza de respaldo", { save_as_piece: true });
        setup();
        const res = await ask("¿La renovación del contrato es automática?");
        expect(res.body).toMatchObject({ kind: "escalated", reason, client_reply: PHRASE });
    });

    it("cap_reached (with material to read)", async () => {
        await approved("Pieza de respaldo", { save_as_piece: true });
        await setAnswerCap(h.state!.db as never, { userId: OWNER, userEmail: null, projectId: PROJECT, body: { monthly_cap: 0 } });
        const res = await ask("¿La renovación del contrato es automática?");
        expect(res.body).toMatchObject({ kind: "escalated", reason: "cap_reached", client_reply: PHRASE });
    });
});

describe("the client's own door keeps the WhatsApp message a question came from", () => {
    it("an escalation from the group stores the group and the message (ids only) so the answer can quote it", async () => {
        const made = await answerClientQuestion({
            db: h.state!.db as never,
            projectId: PROJECT,
            question: "¿Cuándo vence el plazo para contestar?",
            door: "whatsapp",
            messageId: "WAMSG-NEW",
            groupJid: GROUP,
            senderHash: HASH,
            askedBy: { userId: OWNER, userEmail: null },
        });
        expect(made).toMatchObject({ kind: "escalated" });
        const row = tables().matter_requests.find((request) => request.client_wa_message_id === "WAMSG-NEW")!;
        expect(row).toMatchObject({ origin: "client_donna", client_wa_group_jid: GROUP, client_wa_message_id: "WAMSG-NEW", client_sender_hash: HASH });
        // Never a phone number.
        expect(JSON.stringify(row)).not.toContain("5215500000001");
    });

    it("«Probar como cliente» creates no request, so there is nothing to answer there", async () => {
        const before = tables().matter_requests.length;
        await ask("¿Cuánto cobran?");
        expect(tables().matter_requests).toHaveLength(before);
    });
});
