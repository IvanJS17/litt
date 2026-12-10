// The chat a hint on the first question starts (docs/training.md, "Hints without a turn"):
// empty, the pupil's own, and PINNED to the route a first turn would pin (rule 7).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";

const pin = vi.hoisted(() => vi.fn());
const select = vi.hoisted(() => vi.fn());
vi.mock("../user/user.service", () => ({
    chatRouteColumns: (route: { provider: string; model: string; credentialRef: string }) => ({
        model_provider: route.provider,
        model: route.model,
        credential_ref: route.credentialRef,
    }),
    parseCredentialRef: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : null }),
    pinChatRoute: pin,
    resolveUserChatSelection: select,
}));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    ensureReviewAccess: vi.fn(async (review: { user_id: string }, userId: string) =>
        review.user_id === userId ? { ok: true, projectRole: "owner", isCreator: true } : { ok: false },
    ),
    // As the real one: nothing is Personal, "org-1" is a firm the pupil belongs to, any other id is not.
    resolveStandaloneOrgId: vi.fn(async (_db: unknown, args: { orgId?: unknown }) =>
        args.orgId === undefined || args.orgId === null
            ? { ok: true, orgId: null }
            : args.orgId === "org-1"
              ? { ok: true, orgId: "org-1" }
              : { ok: false, detail: "You are not a member of that organization." },
    ),
}));
vi.mock("../chat/chat.service", () => ({
    createChat: vi.fn(async (db: { from: (t: string) => { insert: (r: unknown) => { select: (c: string) => { single: () => Promise<{ data: { id: string } }> } } } }, args: { userId: string }) => {
        const { data } = await db.from("chats").insert({ user_id: args.userId, org_id: "org-1" }).select("id").single();
        return { ok: true, id: data.id };
    }),
}));

import { startHintChat } from "./trainingHintStart";

const PUPIL = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const REVIEW = "00000000-0000-4000-8000-0000000000a1";
const DOC = "00000000-0000-4000-8000-0000000000d1";
const ROUTE = { provider: "claude", model: "m1", credentialRef: "user:k" };

beforeEach(() => {
    pin.mockReset().mockResolvedValue({ ok: true, route: ROUTE, apiKeys: {} });
    select.mockReset().mockResolvedValue({ ok: true, selectedModel: "m1" });
});

function world() {
    return memoryDb({
        chats: [],
        word_chats: [],
        word_documents: [],
        tabular_reviews: [{ id: REVIEW, user_id: PUPIL, project_id: null, org_id: null }],
        tabular_review_chats: [],
    });
}
const start = (db: ReturnType<typeof world>["db"], surface: string, body: Record<string, unknown> = {}) =>
    startHintChat(db, { userId: PUPIL, userEmail: null, surface, body });

describe("startHintChat", () => {
    it("a chat: made empty, the pupil's own, pinned to the route the first turn would pin", async () => {
        const state = world();
        const res = await start(state.db, "chat", { model: "m1", credential_ref: "user:k" });
        expect(res).toMatchObject({ ok: true, data: { surface: "chat", model: "m1" } });
        expect(state.tables.chats).toHaveLength(1);
        expect(state.tables.chats[0]).toMatchObject({ user_id: PUPIL, model: "m1", model_provider: "claude", credential_ref: "user:k" });
        // The same selection and pinning a first turn does, never another route (rule 7).
        expect(select).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: PUPIL, requestedModel: "m1" }));
        expect(pin).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ model: "m1", requestedCredentialRef: "user:k" }));
    });

    it("leaves no chat when the route cannot be pinned (no key): the same refusal a first turn gives", async () => {
        pin.mockResolvedValue({ ok: false, status: 422, code: "chat_route_credential_required", detail: "Falta una llave." });
        const state = world();
        expect(await start(state.db, "chat", { model: "m1" })).toMatchObject({ ok: false, code: "chat_route_credential_required" });
        expect(state.tables.chats).toEqual([]);
    });

    it("Word: a word_chats row on the open document, pinned; a document id is required", async () => {
        const state = world();
        expect(await start(state.db, "word", {})).toMatchObject({ ok: false, kind: "not_found" });
        const res = await start(state.db, "word", { document_id: DOC, model: "m1" });
        expect(res).toMatchObject({ ok: true, data: { surface: "word", model: "m1" } });
        expect(state.tables.word_chats).toHaveLength(1);
        expect(state.tables.word_chats[0]).toMatchObject({ user_id: PUPIL, model: "m1", credential_ref: "user:k" });
        expect(state.tables.word_documents).toHaveLength(1);
        // Started in the Personal workspace: no organization, the route is judged outside any.
        expect(state.tables.word_chats[0]).toMatchObject({ org_id: null });
        expect(pin).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: null }));
    });

    it("Word in a firm's workspace: the chat is the firm's and pinned on the firm's route (rule 7)", async () => {
        const state = world();
        const res = await start(state.db, "word", { document_id: DOC, model: "m1", org_id: "org-1" });
        expect(res).toMatchObject({ ok: true, data: { surface: "word" } });
        expect(state.tables.word_chats[0]).toMatchObject({ user_id: PUPIL, org_id: "org-1" });
        expect(select).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: "org-1" }));
        expect(pin).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: "org-1" }));
    });

    it("Word: a firm the pupil does not belong to starts nothing", async () => {
        const state = world();
        const res = await start(state.db, "word", { document_id: DOC, model: "m1", org_id: "org-2" });
        expect(res).toMatchObject({ ok: false, kind: "validation" });
        expect(state.tables.word_chats).toEqual([]);
        expect(pin).not.toHaveBeenCalled();
    });

    it("Word in a firm: the firm's key refusal leaves no chat and never falls back to another key", async () => {
        pin.mockResolvedValue({ ok: false, status: 422, code: "chat_route_credential_required", detail: "Falta una llave." });
        const state = world();
        expect(await start(state.db, "word", { document_id: DOC, model: "m1", org_id: "org-1" })).toMatchObject({
            ok: false,
            code: "chat_route_credential_required",
        });
        expect(state.tables.word_chats).toEqual([]);
        expect(pin).toHaveBeenCalledTimes(1);
    });

    it("a review's chat: only for a review the pupil can edit, pinned", async () => {
        const state = world();
        expect(await start(state.db, "tabular", { review_id: REVIEW, model: "m1" })).toMatchObject({ ok: true, data: { surface: "tabular" } });
        expect(state.tables.tabular_review_chats[0]).toMatchObject({ review_id: REVIEW, user_id: PUPIL, model: "m1" });
        const stranger = await startHintChat(state.db, { userId: OTHER, userEmail: null, surface: "tabular", body: { review_id: REVIEW, model: "m1" } });
        expect(stranger).toMatchObject({ ok: false, kind: "not_found" });
        expect(state.tables.tabular_review_chats).toHaveLength(1);
    });

    it("answers 404 for a surface it does not start chats for", async () => {
        expect(await start(world().db, "elsewhere")).toMatchObject({ ok: false, kind: "not_found" });
    });
});
