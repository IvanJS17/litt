// Business logic + data-access for the project-chat module.
//
// Preparation behind projectChat.turn.ts (the module's facade is
// projectChat.service.ts). Takes an explicit Supabase client (`db`) plus
// request-derived primitives, does the pre-stream DB orchestration, and RETURNS
// the prepared data (or a typed error). It never touches req/res.
//
// IMPORTANT: the streaming loop (runLLMStream, abort handling,
// assistant-message persistence) is projectChat.turn.ts — its ordering is
// delicate. Only the pre-stream preparation lives here.

import { getActiveAssistantTurn } from "../../lib/assistantTurnRuns";
import { reserveIfFirmKey } from "../../lib/firmKeyJobs";
import type { Db } from "../../lib/supabase";
import {
    webSearchAccountFor,
    type WebSearchAccount,
    webSearchPlanFor,
    type WebSearchPlan,
} from "../../lib/webSearch";
import { resolveRequestTimeZone } from "../../lib/userTime";
import { loadFirmProfileFor } from "../../lib/firmProfileStore";
import type { McpToolEvent } from "@mike/contracts";
import {
    buildProjectDocContext,
    buildMessages,
    buildUserPersonalisationPrompt,
    buildFirmProfilePrompt,
    buildSkillStore,
    attachPriorReasoning,
    enrichWithPriorEvents,
    loadUserMessageSentTimes,
    loadAppWrittenUserMessages,
    appendAskInputsResponseToAssistantMessage,
    checkAskInputsResponse,
    runApprovedConnectorActions,
    generateSpotlightNonce,
    spotlightFilename,
    type AskInputsResponseRequest,
    type AssistantEvent,
    type ChatDocumentReference,
    type ChatMessage,
    type SubagentRoutePlan,
} from "../chat/chat.service";
import {
    chatRouteColumns,
    chatRouteOf,
    getUserModelSettings,
    governChatRoute,
    recordChatEgress,
    recordChatEgressOrThrow,
    resolveUserChatSelection,
    subagentRoutePlan,
    titleModelForRoute,
    type ChatRoute,
} from "../user/user.service";
import {
    checkProjectAccess,
    ensureChatAccess,
    projectHasSharedAudience,
    resolveContentOrgId,
} from "../../lib/access";
import { hasDirectContentGrants } from "../../lib/contentAccess";
import {
    beginTrainingTurn,
    isInTraining,
    resolveCriteriaDelegation,
    unreadableSubagentRoutes,
    recordTrainingNote,
    continuationMessages,
    storedFilesOnly,
    type TrainingTurnPlan,
} from "../../lib/trainingTurn";
import type { CreatedTurnNote } from "../../lib/trainingNotes";
import {
    DOCUMENT_WORKSPACE_MISMATCH_CODE,
    CHAT_ATTACHMENT_WORKSPACE_MISMATCH_DETAIL,
    findNewAttachmentsOutsideWorkspace,
} from "../../lib/documentWorkspace";
import { can, type ProjectRole } from "../../lib/permissions";
import {
    resolveEffectiveReasoningLevel,
} from "../../lib/modelSelection";
import { replaysReasoning } from "../../lib/llm/registry";
import { disownsReplayedToolRecord } from "../../lib/llm/models";
import {
    beginMemoryConversationTurn,
    releaseMemoryConversationTurn,
    type MemoryConversationTurn,
} from "../../lib/memory/schedule";
// A project chat IS a `chats` row, so its title is persisted by the chat
// module. Crossing module boundaries is only allowed through the facade, so
// this reaches chat via `chat.service` and re-exports the function by name —
// the route imports everything it needs from its own service.
import {
    chatOriginColumns,
    loadChatHistory,
    updateChatTitle,
    type ChatOrigin,
    type ChatWriteResult,
} from "../chat/chat.service";

export { updateChatTitle };
export type { ChatWriteResult };

const PROJECT_SYSTEM_PROMPT_EXTRA = `PROJECT CONTEXT:
You are operating within a project folder that contains a collection of legal documents the user has organised for a single matter. The user's questions will usually refer to one or more documents in this project — your job is to find the relevant files to work on. Use list_documents to see what is available and fetch_documents / read_document to pull in any documents you need before answering.

A document may currently be displayed in the user's side panel; when provided, treat it as context for the user's likely focus, but do NOT assume it is the only or definitive document the user is asking about. If the request could apply to other files in the project, identify and read those as well. Prefer coverage across the relevant project documents over an over-narrow reading of only the displayed one.

REPLICATING A DOCUMENT:
Copies created with replicate_document are saved as project documents in this project. After replication, use the returned doc_id for any requested edits.`;

// Persist the assistant's turn for a project chat.
//
// The streaming route reaches this from three places — the completed turn,
// the partial saved after a client abort, and the error turn — which all
// wrote the same row with the same "empty array means NULL" normalisation.
// That normalisation lives here so every caller stores an identical shape.
//
// Unlike the global /chat stream, this route does not pre-reserve an
// assistant message id, so the turn is a plain insert rather than an update.
// The id is still generated up front so the client can associate the streamed
// UI with the durable row, and `memory_input_message_id` links the turn back
// to the user message that opened it for the memory curator.
export async function insertAssistantMessage(
    db: Db,
    args: {
        chatId: string;
        assistantMessageId: string | null;
        events: AssistantEvent[];
        citations: unknown[];
        authorUserId: string;
        inputMessageId: string | null;
    },
): Promise<ChatWriteResult> {
    const { error } = await db.from("chat_messages").insert({
        id: args.assistantMessageId,
        chat_id: args.chatId,
        role: "assistant",
        content: args.events.length ? args.events : null,
        citations: args.citations.length ? args.citations : null,
        author_user_id: args.authorUserId,
        memory_input_message_id: args.inputMessageId,
    });

    if (error) return { ok: false, error };
    return { ok: true };
}

export type PreparedProjectChatStream = {
    chatId: string;
    chatTitle: string | null;
    lastUser: ChatMessage | undefined;
    // Whether the turn that is about to stream has a durable row behind it.
    // An ask_inputs continuation that could not be appended is not durable,
    // and must not trigger memory consolidation.
    completedTurnPersisted: boolean;
    // Connector actions the user approved in this continuation, already run
    // and appended; the route streams them before the model continues.
    approvalEvents: McpToolEvent[];
    // Whether the document-WRITING tools are offered this turn. This is a
    // question about the caller's standing on the PROJECT, never about their
    // standing in the thread — see the long note in prepareProjectChatStream.
    allowDocumentMutation: boolean;
    // False for a person in training in this project (any stage): the organize
    // tools that write are not offered, as in the connected-apps tools.
    allowOrganizeWrites: boolean;
    memorySharedAudience: boolean;
    memoryTurn: MemoryConversationTurn | null;
    docIndex: Awaited<ReturnType<typeof buildProjectDocContext>>["docIndex"];
    docStore: Awaited<ReturnType<typeof buildProjectDocContext>>["docStore"];
    apiMessages: ReturnType<typeof buildMessages>;
    skillStore: Awaited<ReturnType<typeof buildSkillStore>>;
    webSearch: WebSearchPlan | null;
    /** The search service's own key, from the user's saved keys; never part of `apiKeys`. */
    webSearchAccount: WebSearchAccount | null;
    /** Only the conversation's pinned credential (see user.chatRoute). */
    apiKeys: Awaited<ReturnType<typeof getUserModelSettings>>["api_keys"];
    /** The provider + model + credential this conversation is fixed to. */
    route: ChatRoute;
    /** The organization the chat belongs to, whose keys and model lists apply. */
    orgId: string | null;
    titleModel: Awaited<ReturnType<typeof getUserModelSettings>>["title_model"];
    /** LiTT: the user's routes for subagents; null runs them on the chat's model. */
    subagentRoutes: SubagentRoutePlan | null;
    selectedModel: string;
    selectedReasoningLevel: ReturnType<
        typeof resolveEffectiveReasoningLevel
    >;
    nonce: ReturnType<typeof generateSpotlightNonce>;
    /** LiTT training: a pasante's private note for this turn, pending its contrast. */
    trainingNote: CreatedTurnNote | null;
    /** The turn's training plan; null when the turn has no new user message. */
    trainingPlan: TrainingTurnPlan | null;
    /** The llm.egress of the second call a training hook makes with the turn's own route. */
    trainingEgress: (surface?: "training_backing" | "training_contrast") => Promise<void>;
};

/** Authorize a project chat turn and assemble its caller-scoped document context. */
export async function prepareProjectChatStream(
    db: Db,
    args: {
        userId: string;
        userEmail: string | undefined;
        projectId: string;
        messages: ChatMessage[];
        chatId: string | null;
        // Pre-generated id for the user message this turn persists, so the
        // route can link the assistant row to it via memory_input_message_id.
        inputMessageId: string | null;
        /** The turn's own reference for the member's monthly limit on the firm's key (see prepareChatStream). */
        jobRef: string;
        displayed_doc: ChatDocumentReference | undefined;
        attached_documents: ChatDocumentReference[] | undefined;
        // Parsed `ask_inputs_response` payload (answers to an ask_inputs
        // event emitted by the assistant in a prior turn). When present, the
        // user's answers are appended onto the previous assistant message
        // instead of being stored as a new user message.
        askInputsResponse: AskInputsResponseRequest | null;
        requestedModel: string | null | undefined;
        /** The credential chosen for a NEW chat; refused on a pinned one. */
        requestedCredentialRef?: string | null;
        requestedReasoning:
            | ReturnType<typeof resolveEffectiveReasoningLevel>
            | undefined;
        /** The browser's IANA time zone; unvalidated request input. */
        requestedTimeZone?: unknown;
        /** The connected app a NEW chat is started from; the web passes none. */
        origin?: ChatOrigin;
        /** LiTT training: the author's own approach; required of a pasante. */
        attempt?: unknown;
        /** LiTT training: how sure the author is of their approach (1 to 4). */
        confidence?: unknown;
        /** LiTT training: a hint or a counterpart turn the author asks for (the server decides the step). */
        trainingMode?: unknown;
        attemptLater?: unknown;
        /** LiTT training: the pasante's own choice of "criterion" or "verification" for this message (the server decides what is allowed). */
        messageKind?: unknown;
        /** LiTT training: the routes and the explanation of a criteria contrast. */
        trainingCriteria?: { routes?: unknown; explanation?: unknown };
    },
): Promise<
    | { ok: true; prepared: PreparedProjectChatStream }
    | { ok: false; status: number; code?: string; detail: string }
    // "internal" carries the raw error so the route can hand it to
    // sendInternalError, preserving the request_id in the body and the
    // [http/internal-error] correlation log.
    | { ok: false; internal: true; error: unknown }
> {
    const {
        userId,
        userEmail,
        projectId,
        displayed_doc,
        attached_documents,
    } = args;
    let messages = args.messages;
    // A person in training answering a paused turn: document names come from stored documents.
    let trainingContinuation = false;

    // Verify the caller can reach the project at all. Whether they may WRITE
    // is decided below, once we know whether this is their own chat.
    const projectAccess = await checkProjectAccess(
        projectId,
        userId,
        userEmail,
        db,
    );
    if (!projectAccess.ok)
        return { ok: false, status: 404, detail: "Project not found" };
    // Memory bookkeeping never decides whether the user gets an answer: a
    // database error in the audience check is reported as a normal internal
    // failure instead of escaping as a rejected promise.
    let memorySharedAudience = false;
    try {
        memorySharedAudience = await projectHasSharedAudience(
            db,
            projectId,
            projectAccess.project.org_id,
        );
    } catch (error) {
        return { ok: false, internal: true, error };
    }

    // Two different questions, deliberately answered by two different
    // derivations:
    //
    //   (1) May this caller CONTINUE THIS CONVERSATION? That is standing on
    //       the chat — `writeRole` below, from ensureChatAccess.
    //   (2) May this caller MODIFY THIS PROJECT'S DOCUMENTS? That is standing
    //       on the PROJECT, and nothing about a chat can grant it.
    //
    // They come apart exactly where chats gained grants of their own. A
    // project VIEWER holding a member grant on one chat may talk in that
    // thread, but the tool
    // loop runs against `buildProjectDocContext`, which loads EVERY document
    // in the project with no per-caller filter. Judging the tools on the
    // chat-derived role would hand that viewer edit_document, replicate_document
    // and the generate_* family over the whole project through a thread
    // someone shared with them.
    const allowDocumentMutation = can(projectAccess.projectRole, "content.edit");
    // A person in training does not decide or assign: no organize writers.
    // A failed read fails the turn closed.
    let allowOrganizeWrites: boolean;
    try {
        allowOrganizeWrites = !(await isInTraining(db, userId, {
            orgId: projectAccess.project.org_id ?? null,
            projectId,
        }));
    } catch (error) {
        return { ok: false, internal: true, error };
    }

    let chatId = args.chatId;
    let chatTitle: string | null = null;
    let chatModel: string | null = null;
    let chatRouteRow: {
        model?: string | null;
        model_provider?: string | null;
        credential_ref?: string | null;
    } | null = null;
    let chatReasoningLevel: string | null = null;

    // The role this write is judged against. Starting a NEW chat is judged
    // against the project — the caller is adding content to it. Continuing
    // an EXISTING one is judged against that chat, because a chat carries
    // standing of its own.
    let writeRole: ProjectRole | null = projectAccess.projectRole;

    if (chatId) {
        const { data: existing } = await db
            .from("chats")
            .select(
                "id, title, model, model_provider, credential_ref, reasoning_level, project_id, user_id, org_id",
            )
            .eq("id", chatId)
            .maybeSingle();
        const canUse = !!existing && existing.project_id === projectId;
        if (!canUse) chatId = null;
        else {
            chatTitle = existing!.title;
            chatModel = (existing!.model as string | null) ?? null;
            chatRouteRow = existing;
            chatReasoningLevel =
                (existing!.reasoning_level as string | null) ?? null;
            // Exactly the derivation GET /chat uses, so the two routes can
            // no longer disagree about who may write. It folds in the
            // branches the project role alone cannot see: the chat's own
            // creator, direct grants, and the chat's org — strongest-wins.
            //
            // A project VIEWER holding a member grant on the chat derives
            // `member` from ensureChatAccess and can open and read
            // the thread through GET /chat, while this route still saw only
            // their viewer role on the project and returned 403. The client
            // gates on the served role, so it rendered the message and then
            // lost it — nothing had been persisted.
            const chatAccess = await ensureChatAccess(
                existing as {
                    id: string;
                    user_id: string | null;
                    project_id: string | null;
                    org_id?: string | null;
                },
                userId,
                userEmail,
                db,
            );
            // No verdict at all means no write. `can(null, …)` is false, so
            // an unreadable chat cannot be written through this door either.
            writeRole = chatAccess.ok ? chatAccess.projectRole : null;
            try {
                memorySharedAudience =
                    memorySharedAudience ||
                    (await hasDirectContentGrants(db, "chat", existing!.id));
            } catch (error) {
                return { ok: false, internal: true, error };
            }
        }
    }

    // This verdict must precede model resolution: the model/reasoning
    // persistence below is a real UPDATE on the chats row, and running it
    // ahead of the gate would let a refused caller permanently change the
    // model on a thread they may not write to.
    if (!can(writeRole, "content.edit"))
        return {
            ok: false,
            status: 403,
            detail: "You do not have permission to write in this project.",
        };

    // A project chat draws on its project, and on attachments from the
    // project's own workspace. Checked before anything is written.
    try {
        const outside = await findNewAttachmentsOutsideWorkspace(db, {
            messages,
            chatId,
            orgId: projectAccess.project.org_id ?? null,
        });
        if (outside.length > 0)
            return {
                ok: false,
                status: 400,
                code: DOCUMENT_WORKSPACE_MISMATCH_CODE,
                detail: CHAT_ATTACHMENT_WORKSPACE_MISMATCH_DETAIL,
            };
    } catch (error) {
        return { ok: false, internal: true, error };
    }

    // LiTT training ("Tu turno primero"): a pasante's new message carries
    // their own approach. Checked before anything is written.
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    let trainingPlan: TrainingTurnPlan | null = null;
    let trainingNote: CreatedTurnNote | null = null;
    if (lastUser && !args.askInputsResponse) {
        // An urgency pass on this matter lifts the requirement, not the
        // stage: the output lock still seals the turn's documents.
        let begun;
        try {
            begun = await beginTrainingTurn(db, {
                surface: "project_chat",
                userId,
                scope: { orgId: projectAccess.project.org_id ?? null, projectId },
                body: { attempt: args.attempt, confidence: args.confidence, attempt_later: args.attemptLater, training_mode: args.trainingMode, message_kind: args.messageKind, criteria_routes: args.trainingCriteria?.routes, criteria_explanation: args.trainingCriteria?.explanation },
                message: { text: lastUser.content ?? "", fileCount: lastUser.files?.length ?? 0 },
                chatId,
            });
        } catch (error) {
            return { ok: false, internal: true, error };
        }
        if (!begun.ok) return begun;
        trainingPlan = begun.plan;
    } else if (args.askInputsResponse) {
        try {
            ({ messages, inTraining: trainingContinuation } = await continuationMessages(
                db,
                userId,
                { orgId: projectAccess.project.org_id ?? null, projectId },
                messages,
                async () => (chatId ? loadChatHistory(db, chatId, { userId, userEmail }, { exactlyAsTheWebSends: true }) : []),
            ));
        } catch (error) {
            return { ok: false, internal: true, error };
        }
    }

    const selection = await resolveUserChatSelection(db, {
        userId,
        chatModel,
        chatReasoningLevel,
        // A pinned chat resolves its own model; a different one is refused
        // by governChatRoute below with chat_route_pinned.
        requestedModel:
            chatId && chatRouteRow && chatRouteOf(chatRouteRow)
                ? undefined
                : args.requestedModel,
        requestedReasoning: args.requestedReasoning,
        // The project's organization pays for its chats.
        orgId: projectAccess.project.org_id ?? null,
    });
    if (!selection.ok) return selection;
    const { modelSettings, selectedReasoningLevel } = selection;
    // A criteria contrast runs on the routes the person configured: decided now, before anything is written.
    if (trainingPlan?.toolPolicy.delegation) {
        // Unreadable routes are not "no routes" (the conversation's model): stop.
        if (modelSettings.subagent_routes === null) return unreadableSubagentRoutes();
        const criteria = resolveCriteriaDelegation(trainingPlan, modelSettings.subagent_routes);
        if (!criteria.ok) return criteria;
        trainingPlan = criteria.plan;
    }

    // Governed BYOK: the conversation's provider + model + credential are
    // fixed when it is created; later turns use exactly that route.
    const governed = await governChatRoute(db, {
        userId,
        orgId: projectAccess.project.org_id ?? null,
        chat: chatId ? chatRouteRow : null,
        requestedModel: args.requestedModel,
        selectedModel: selection.selectedModel,
        requestedCredentialRef: args.requestedCredentialRef,
    });
    if (!governed.ok) return governed;
    const { route } = governed;
    const selectedModel = route.model;

    // The turn will run when it is not refused here: a conversation that is
    // already being generated and a paused turn's invalid answer come first;
    // then the turn takes its place in the member's month when it runs on the
    // firm's key. This is before the conversation is created or its model and
    // key are pinned, so a refused turn leaves nothing stored. A new
    // conversation has no turn in progress and no paused question.
    if (chatId && getActiveAssistantTurn(chatId)) {
        return {
            ok: false, status: 409, code: "turn_in_progress",
            detail: "A response is already being generated for this chat.",
        };
    }
    if (args.askInputsResponse) {
        const checked = chatId ? await checkAskInputsResponse(db, chatId, args.askInputsResponse, userId) : "stale";
        if (checked === "forbidden") {
            return { ok: false, status: 403, detail: "Only the user who started this turn can answer these questions" };
        }
        if (checked === "invalid") {
            return { ok: false, status: 400, detail: "The answers do not match the pending questions" };
        }
        if (checked === "stale") {
            return {
                ok: false,
                status: 409,
                code: "ask_inputs_stale",
                detail: "These questions have already been answered or are no longer active",
            };
        }
    }
    const reserved = await reserveIfFirmKey(db, {
        userId,
        credentialRef: route.credentialRef,
        kind: [...messages].reverse().find((m) => m.role === "user")?.skill ? "workflow" : "chat",
        jobRef: args.jobRef,
    });
    if (!reserved.ok) return { ok: false, status: reserved.status, ...(reserved.code ? { code: reserved.code } : {}), detail: reserved.detail };

    if (
        chatId &&
        (governed.pinNow || chatReasoningLevel !== selectedReasoningLevel)
    ) {
        const { error } = await db
            .from("chats")
            .update({
                ...(governed.pinNow ? chatRouteColumns(route) : {}),
                reasoning_level: selectedReasoningLevel,
            })
            .eq("id", chatId);
        if (error) {
            return {
                ok: false,
                status: 500,
                detail: "Failed to save chat model",
            };
        }
    }

    if (!chatId) {
        const resolvedOrg = await resolveContentOrgId(db, { projectId });
        if (!resolvedOrg.ok) {
            return { ok: false, status: 500, detail: "Failed to create chat" };
        }
        const { data: newChat, error } = await db
            .from("chats")
            .insert({
                user_id: userId,
                project_id: projectId,
                ...chatRouteColumns(route),
                reasoning_level: selectedReasoningLevel,
                org_id: resolvedOrg.orgId,
                ...chatOriginColumns(args.origin),
            })
            .select("id, title")
            .single();
        if (error || !newChat)
            return { ok: false, status: 500, detail: "Failed to create chat" };
        chatId = newChat.id as string;
        chatTitle = newChat.title;
    }

    await recordChatEgress(db, {
        userId,
        orgId: projectAccess.project.org_id ?? null,
        chatId,
        projectId,
        surface: "project",
        resolved: governed,
    });
    const trainingEgress = (surface: "training_backing" | "training_contrast" = "training_backing") =>
        recordChatEgressOrThrow(db, {
            userId,
            orgId: projectAccess.project.org_id ?? null,
            chatId,
            projectId,
            surface,
            resolved: governed,
        });

    let completedTurnPersisted = true;
    let memoryTurn: MemoryConversationTurn | null = null;
    let approvalEvents: McpToolEvent[] = [];
    if (args.askInputsResponse) {
        const appendResult = await appendAskInputsResponseToAssistantMessage(
            db,
            chatId,
            args.askInputsResponse,
            userId,
            lastUser?.files,
        );
        if (appendResult === "forbidden") {
            return {
                ok: false,
                status: 403,
                detail:
                    "Only the user who started this turn can answer these questions",
            };
        }
        if (appendResult === "invalid") {
            return {
                ok: false,
                status: 400,
                detail: "The answers do not match the pending questions",
            };
        }
        if (appendResult === "stale") {
            return {
                ok: false,
                status: 409,
                code: "ask_inputs_stale",
                detail:
                    "These questions have already been answered or are no longer active",
            };
        }
        completedTurnPersisted = appendResult === "appended";
        if (!completedTurnPersisted) {
            return { ok: false, status: 500, detail: "Failed to save message" };
        }
        // The append above is the single-use claim; only now may an approved
        // connector action run.
        approvalEvents = await runApprovedConnectorActions({
            db,
            chatId,
            messageId: args.askInputsResponse.assistant_message_id,
            askEventId: args.askInputsResponse.ask_event_id,
            userId,
            orgId: projectAccess.project.org_id ?? null,
        });
    } else if (lastUser) {
        const { error: userMessageError } = await db
            .from("chat_messages")
            .insert({
                id: args.inputMessageId,
                chat_id: chatId,
                role: "user",
                content: lastUser.content,
                files: lastUser.files ?? null,
                skill: lastUser.skill ?? null,
                author_user_id: userId,
                ...chatOriginColumns(args.origin),
            });
        if (userMessageError) {
            return { ok: false, internal: true, error: userMessageError };
        }
        if (trainingPlan) {
            const recorded = await recordTrainingNote(db, {
                plan: trainingPlan,
                userId,
                chatId,
                messageId: args.inputMessageId,
            });
            if (!recorded.ok) return { ok: false, internal: true, error: recorded.error };
            trainingNote = recorded.note;
        }
    }

    if (args.askInputsResponse || lastUser) {
        // Fail open: the lease is only a checkpoint marker, and
        // beginMemoryConversationTurn now returns null instead of throwing
        // when the RPC fails, so this turn simply is not a checkpoint.
        memoryTurn = await beginMemoryConversationTurn({
            db,
            surface: "chat",
            conversationId: chatId,
            actorUserId: userId,
        });
    }

    // From here on a throw (document context, skill store) would strand
    // the conversation turn opened above: the route's finally block only runs
    // once this function has returned it. Release on the way out instead.
    try {
        const { docIndex, docStore, folderPaths } = await buildProjectDocContext(
            projectId,
            userId,
            db,
            messages,
            userEmail,
        );
        const docAvailability = Object.entries(docIndex).map(([doc_id, info]) => ({
            doc_id,
            filename: info.filename,
            folder_path: folderPaths.get(doc_id),
        }));
        const documentsById = new Map(
            Object.entries(docIndex).map(([slug, document]) => [
                document.document_id,
                { slug, filename: document.filename },
            ] as const),
        );
        // Generate the nonce before adding request metadata or prior events so
        // every document filename is fenced wherever it enters the prompt.
        const nonce = generateSpotlightNonce(chatId);
        const documentPromptRef = (
            documentId: string,
            requestFilename: string,
        ) => {
            const document = documentsById.get(documentId);
            return {
                slug: document?.slug,
                filename: spotlightFilename(
                    document?.filename ?? requestFilename,
                    nonce,
                ),
            };
        };

        const historyWithFiles = replaysReasoning(selectedModel)
            ? await attachPriorReasoning(messages, chatId, db, "chat_messages", undefined, { userId, userEmail })
            : messages;
        const historyMessages = trainingContinuation ? storedFilesOnly(historyWithFiles, docIndex) : historyWithFiles;
        // Names the turn cannot resolve to a project document are not passed on.
        const shownDocument = trainingContinuation && displayed_doc && !documentsById.has(displayed_doc.document_id) ? undefined : displayed_doc;
        const attachedDocuments = trainingContinuation ? attached_documents?.filter((d) => documentsById.has(d.document_id)) : attached_documents;
        const timeZone = resolveRequestTimeZone(args.requestedTimeZone);
        const recordForUser = disownsReplayedToolRecord(selectedModel);
        const enrichedMessages = await enrichWithPriorEvents(
            historyMessages,
            chatId,
            db,
            docIndex,
            nonce,
            "chat_messages",
            timeZone,
            { userId, userEmail },
            recordForUser,
        );
        const messagesForLLM: ChatMessage[] = shownDocument
            ? enrichedMessages.map((m, i) => {
                  if (i !== enrichedMessages.length - 1 || m.role !== "user")
                      return m;
                  const displayedDocument = documentPromptRef(
                      shownDocument.document_id,
                      shownDocument.filename,
                  );
                  return {
                      ...m,
                      content: `${m.content}\n\ndisplayed_doc: ${displayedDocument.filename}, displayed_doc_id: ${shownDocument.document_id}`,
                  };
              })
            : enrichedMessages;

        // The user-attached docs for this turn (dragged into / picked from
        // the chat input) come in as a request-level field. Surface them in
        // the system prompt with the current-turn doc_id slugs so the model
        // knows which docs the user is highlighting *now*, distinct from
        // the broader project doc list.
        let systemPromptExtra = PROJECT_SYSTEM_PROMPT_EXTRA;
        if (attachedDocuments?.length) {
            const lines = attachedDocuments.map((d) => {
                const document = documentPromptRef(d.document_id, d.filename);
                return document.slug
                    ? `- ${document.slug}: ${document.filename}`
                    : `- ${document.filename}`;
            });
            systemPromptExtra += `\n\nUSER-ATTACHED DOCUMENTS FOR THIS TURN:\nThe user has attached the following document(s) directly to their latest message. Treat these as the primary focus of the request unless their message clearly says otherwise.\n${lines.join("\n")}`;
        }

        // Only the pinned credential leaves this function.
        const apiKeys = governed.apiKeys;
        // A search key is not a model credential: it comes from the user's saved
        // keys and goes only to the search service, never into `apiKeys`.
        const webSearch = webSearchPlanFor(
            modelSettings.web_search,
            selectedModel,
            modelSettings.api_keys,
        );
        const titleModel = titleModelForRoute(route, modelSettings.title_model);
        const { personalisation } = modelSettings;
        // The firm's profile: only for a project of a firm's workspace.
        const personalisationPrompt = [
            buildFirmProfilePrompt(await loadFirmProfileFor(db, projectAccess.project.org_id ?? null), nonce),
            buildUserPersonalisationPrompt(personalisation, nonce),
        ]
            .filter(Boolean)
            .join("\n\n");
        if (personalisationPrompt) {
            systemPromptExtra += `\n\n${personalisationPrompt}`;
        }
        const userSentAt = await loadUserMessageSentTimes(
            db,
            "chat_messages",
            chatId,
            messagesForLLM,
            !!args.askInputsResponse,
        );
        const appWritten = await loadAppWrittenUserMessages(
            db,
            "chat_messages",
            chatId,
            // The history as stored: the displayed-document note is added to the last message only after this.
            enrichedMessages,
        );
        if (!appWritten.ok) {
            return { ok: false, internal: true, error: appWritten.error };
        }
        const apiMessages = buildMessages(
            messagesForLLM,
            docAvailability,
            systemPromptExtra,
            undefined,
            nonce,
            "append",
            { timeZone, now: new Date(), userSentAt },
            appWritten.marks,
            recordForUser,
        );

        const skillStore = await buildSkillStore(
            userId,
            userEmail,
            db,
            projectAccess.project.org_id ?? null,
            lastUser?.skill?.id,
            args.askInputsResponse && chatId
                ? { chatId, messageId: args.askInputsResponse.assistant_message_id }
                : undefined,
        );

        return {
            ok: true,
            prepared: {
                chatId,
                chatTitle,
                lastUser,
                completedTurnPersisted,
                approvalEvents,
                allowDocumentMutation,
                allowOrganizeWrites,
                memorySharedAudience,
                memoryTurn,
                docIndex,
                docStore,
                apiMessages,
                skillStore,
                webSearch,
                webSearchAccount: webSearchAccountFor(webSearch, modelSettings.api_keys),
                apiKeys,
                route,
                orgId: projectAccess.project.org_id ?? null,
                titleModel,
                subagentRoutes: subagentRoutePlan(db, modelSettings.subagent_routes, {
                    userId,
                    orgId: projectAccess.project.org_id ?? null,
                    chatId,
                    projectId,
                    surface: "project",
                    conversation: route,
                }),
                selectedModel,
                selectedReasoningLevel,
                nonce,
                trainingNote,
                trainingPlan,
                trainingEgress,
            },
        };
    } catch (error) {
        if (memoryTurn) {
            try {
                await releaseMemoryConversationTurn({
                    db,
                    surface: "chat",
                    conversationId: chatId,
                    turn: memoryTurn,
                });
            } catch {
                console.warn("[memory] project chat activity release failed", {
                    chatId,
                });
            }
        }
        throw error;
    }
}
