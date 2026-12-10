// «Pistas sin turno», the first question: a hint asked before the chat exists.
// The ladder is counted on a chat's own notes, so the hint starts the chat the
// question will be sent into: empty (no message, no turn), the pupil's own and
// PINNED here, with the route of the first turn (rule 7: provider, model and
// key are fixed with the conversation, by the same selection and the same
// pinChatRoute a first turn uses). The chat is the one place a hint is counted:
// there is no second path, no draft apart from it.

import { can } from "../../lib/permissions";
import { ensureReviewAccess, resolveStandaloneOrgId } from "../../lib/access";
import { createChat } from "../chat/chat.service";
import { ensureWordDocumentRow } from "../word-chat/wordChat.service";
import { chatRouteColumns, parseCredentialRef, pinChatRoute, resolveUserChatSelection } from "../user/user.service";
import { failure, internalFailure, ok, type ServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import type { TurnNoteSurface } from "../../lib/trainingNotes";
import { isUuid } from "../../lib/uuid";

export type StartedHintChat = { surface: TurnNoteSurface; chatId: string; model: string };

const NOT_FOUND = "Not found";
/** The surfaces whose first question can start a chat here: the web's chat (standalone or in a matter), a review's chat and Word. */
export const HINT_START_SURFACES = ["chat", "word", "tabular"] as const;

const notFound = () => failure("not_found", NOT_FOUND);

function refused(result: { status: number; code?: string; detail: string }): ServiceFailure {
    const kind = result.status === 403 ? "forbidden" : result.status === 404 ? "not_found" : result.status === 400 ? "validation" : "conflict";
    return failure(kind, result.detail, result.code);
}

export async function startHintChat(
    db: Db,
    args: { userId: string; userEmail: string | null; surface: string; body: Record<string, unknown> },
): Promise<ServiceResult<StartedHintChat>> {
    const { userId, body } = args;
    const credential = parseCredentialRef(body.credential_ref);
    if (!credential.ok) return failure("validation", credential.detail);
    const requestedModel = typeof body.model === "string" && body.model.trim() ? body.model.trim() : null;

    try {
        if (args.surface === "word") {
            if (typeof body.document_id !== "string" || !isUuid(body.document_id)) return notFound();
            // The workspace the pane works in, as for a standalone web chat: a firm only
            // for an active member, and its chat runs on the firm's key (rule 7).
            const standalone = await resolveStandaloneOrgId(db, { userId, orgId: body.org_id });
            if (!standalone.ok) return failure("validation", standalone.detail);
            const orgId = standalone.orgId;
            const route = await routeFor(db, { userId, orgId, requestedModel, credentialRef: credential.value });
            if (!route.ok) return route;
            const documentRow = await ensureWordDocumentRow(body.document_id, userId, db);
            if (!documentRow.ok) return internalFailure(documentRow.error);
            const { data, error } = await db
                .from("word_chats")
                .insert({ user_id: userId, word_document_id: documentRow.id, org_id: orgId, ...chatRouteColumns(route.data) })
                .select("id")
                .single();
            if (error || !data) return internalFailure(error ?? new Error("word chat not created"));
            return ok({ surface: "word", chatId: (data as { id: string }).id, model: route.data.model });
        }
        if (args.surface === "tabular") {
            if (typeof body.review_id !== "string" || !isUuid(body.review_id)) return notFound();
            const { data: review } = await db.from("tabular_reviews").select("*").eq("id", body.review_id).maybeSingle();
            if (!review) return notFound();
            const access = await ensureReviewAccess(review, userId, args.userEmail, db);
            if (!access.ok) return notFound();
            // The same capability a turn in the review's chat needs.
            if (!can(access.projectRole, "content.edit")) return failure("forbidden", "You cannot start a chat in this review.");
            const route = await routeFor(db, { userId, orgId: (review as { org_id?: string | null }).org_id ?? null, requestedModel, credentialRef: credential.value });
            if (!route.ok) return route;
            const { data, error } = await db
                .from("tabular_review_chats")
                .insert({ review_id: body.review_id, user_id: userId, ...chatRouteColumns(route.data) })
                .select("id")
                .single();
            if (error || !data) return internalFailure(error ?? new Error("review chat not created"));
            return ok({ surface: "tabular", chatId: (data as { id: string }).id, model: route.data.model });
        }
        if (args.surface !== "chat") return notFound();

        if (body.project_id !== undefined && body.project_id !== null && (typeof body.project_id !== "string" || !isUuid(body.project_id)))
            return failure("validation", "project_id must be a project id");
        const projectId = typeof body.project_id === "string" ? body.project_id : null;
        const made = await createChat(db, { userId, userEmail: args.userEmail ?? undefined, projectId, orgId: body.org_id });
        if (!made.ok) return made.kind === "error" ? internalFailure(made.error) : refused(made);
        const drop = () => Promise.resolve(db.from("chats").delete().eq("id", made.id).eq("user_id", userId)).catch(() => {});
        const { data: row, error: rowError } = await db.from("chats").select("org_id").eq("id", made.id).maybeSingle();
        if (rowError) {
            await drop();
            return internalFailure(rowError);
        }
        const orgId = ((row as { org_id?: string | null } | null)?.org_id as string | null | undefined) ?? null;
        const route = await routeFor(db, { userId, orgId, requestedModel, credentialRef: credential.value });
        if (!route.ok) {
            await drop();
            return route;
        }
        const { error } = await db.from("chats").update(chatRouteColumns(route.data)).eq("id", made.id).eq("user_id", userId);
        if (error) {
            await drop();
            return internalFailure(error);
        }
        return ok({ surface: "chat", chatId: made.id, model: route.data.model });
    } catch (error) {
        return internalFailure(error);
    }
}

/** The route a first turn would pin: the same selection and the same pinning, or the reason it cannot. */
async function routeFor(
    db: Db,
    args: { userId: string; orgId: string | null; requestedModel: string | null; credentialRef: string | null },
): Promise<ServiceResult<Parameters<typeof chatRouteColumns>[0]>> {
    const selection = await resolveUserChatSelection(db, {
        userId: args.userId,
        chatModel: null,
        chatReasoningLevel: null,
        requestedModel: args.requestedModel,
        orgId: args.orgId,
    });
    if (!selection.ok) return refused(selection as { status: number; code?: string; detail: string });
    const pinned = await pinChatRoute(db, {
        userId: args.userId,
        orgId: args.orgId,
        model: selection.selectedModel,
        requestedCredentialRef: args.credentialRef,
    });
    if (!pinned.ok) return refused(pinned);
    return ok(pinned.route);
}
