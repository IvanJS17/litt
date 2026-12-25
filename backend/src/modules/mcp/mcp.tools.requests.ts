// What a person changes in a retainer matter's requests from the connected
// application: create and change one, decide on a proposal of Donna's card, ask
// for a new analysis and add a person of the firm to the matter. The same
// services as the web (modules/requests), which decide who may do what; this
// file only words their refusals.
//
// ONLY tools that write live here: their web routes ask the second factor, so
// every tool of this file declares `mfa: "aal2"` (mcp.mfaGate.ts) and
// mcp.catalog.test.ts lets this file, and no other, call those services. The
// reads, and the scope and views shared with them, are in mcp.tools.donna.ts.
//
// Nothing here deletes anything or sends anything to the client.

import { randomBytes } from "node:crypto";
import type { MatterRequestDetail } from "@mike/contracts";
import { z } from "zod";
import { normalizeEmail } from "../../lib/access";
import { AppError } from "../../lib/appError";
import { reportError } from "../../lib/observability/report";
import { findOrgMemberByEmail } from "../../lib/orgAccessOverrides";
import { internalFailure, type ServiceFailure } from "../../lib/serviceResult";
import {
    addMatterMember,
    createMatterRequest,
    decideTriageItem,
    runTriageNow,
    TITLE_MAX,
    updateMatterRequest,
} from "../requests/requests.service";
import { recordMcpAccessChange } from "./mcp.calls";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import {
    actorOf,
    matterIdSchema,
    refusal,
    REQUEST_NOTICE,
    REQUEST_STATUS,
    requestAnswer,
    requestIdSchema,
    requestView,
    retainerScope,
    type Scope,
} from "./mcp.tools.donna";
import { idSchema, matterWorkspace, notFound, serviceFailure, waitFor } from "./mcp.toolkit";

/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;

const ASK_FIRST_EN = "Before calling, tell the person what will change and wait for their yes.";
const ASK_FIRST_ES = "Antes de llamar, di qué va a cambiar y espera su sí.";
const TWO_STEP =
    "If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once.";
const TWO_STEP_ES =
    "Si la persona tiene activada en LiTT la verificación en dos pasos, solo funciona en una conexión hecha con ella; si no, la respuesta le pide volver a conectar una vez.";

/** What to do about each refusal of the requests services; the code and the sentence are the service's. */
const NEXT_STEP: Record<string, string> = {
    matter_write_required: "Ask a matter owner or editor to do it in LiTT, or to make this person an editor of the matter.",
    assign_trainee: "People in training do not assign or add people. Ask a mentor or the matter owner; other changes can be sent without the assignee fields.",
    triage_trainee: "People in training read the card but do not run or decide it. Ask a mentor or a lawyer of the matter.",
    request_version_conflict: "Read it again with get_retainer_request, tell the person what it says now, and send the new version.",
    assignee_not_eligible: "Choose someone from the assignees of list_retainer_requests, or add the person first with add_matter_member.",
    request_type_not_available: "Use the id of one of the types list_retainer_requests returns.",
    invalid_request: "Correct that field and call again.",
    invalid_triage_decision: "Correct that field; the ids and the version come from get_retainer_request.",
    triage_item_decided: "Each proposal is decided once. Read the card with get_retainer_request.",
    triage_item_obsolete: "Read the card again with get_retainer_request and use the ids of the latest analysis.",
    triage_drafts_withheld: "Somebody who can open every document Donna read decides on her drafts, or she analyses the request again.",
    add_member_forbidden: "Ask the matter owner, or a firm owner or admin who is on the matter.",
    already_member: "They are already on the matter. An owner or editor can be assigned with update_retainer_request; a role is changed in LiTT.",
    cannot_add_self: "Name another person of the firm.",
    donna_disabled: "The project's owner or a firm admin turns Donna on in the project's details in LiTT.",
    donna_daily_cap: "It resumes tomorrow (Mexico City). Do not try again today.",
    donna_monthly_cap: "It resumes on the 1st of next month (Mexico City).",
    triage_in_progress: "Wait a moment and read it with get_retainer_request.",
    donna_model_missing: "A firm owner or admin chooses Donna's model in the firm's settings in LiTT.",
    donna_key_missing: "A firm owner or admin adds the firm's key for Donna's model in LiTT.",
};

function refused(failure: ServiceFailure, what: string): Error {
    if (failure.kind !== "error" && failure.kind !== "not_found") {
        const step = failure.code ? NEXT_STEP[failure.code] : undefined;
        if (step || failure.kind === "forbidden") return new McpToolError(failure.code ?? "forbidden", failure.detail, step);
    }
    return refusal(failure, what);
}

/** The answer of a change to a request: the request as it is now, with its new version. */
function written(scope: Scope, request: MatterRequestDetail) {
    const token = randomBytes(9).toString("base64url");
    return mcpText({
        matter_id: scope.projectId,
        request_id: request.id,
        request: requestView(request, token, true),
        url: `${scope.webBase}/requests`,
        notice: REQUEST_NOTICE,
    });
}

/** The answer of a decision or of an analysis, both already saved: a read that fails says that, not that the call failed. */
async function savedAnswer(call: McpCall, scope: Scope, requestId: string, result: Awaited<ReturnType<typeof runTriageNow>>, what: string) {
    let cause: unknown;
    if (result.ok) {
        try {
            return mcpText(await requestAnswer(call, scope, requestId, result.data));
        } catch (error) {
            cause = error;
        }
    } else if (!result.saved) throw refused(result, what);
    else if (result.kind === "error") cause = result.error;
    if (cause)
        reportError(new AppError("mcp.reread_failed", "[mcp] a saved change could not be read back", { cause }), {
            tags: { component: "mcp", operation: "mcp.reread" },
        });
    return mcpText({
        matter_id: scope.projectId,
        request_id: requestId,
        saved: true,
        next: "It was saved, but the request could not be read back. Read it with get_retainer_request; do not repeat this call.",
    });
}

const complexitySchema = z.enum(["routine", "standard", "complex"]);
const levelSchema = z.enum(["apprentice", "junior", "senior", "partner"]);
const titleSchema = z.string().max(TITLE_MAX).describe("The request's title, 1 to 160 characters.");
const typeIdSchema = idSchema("type_id").describe("A request type, from the types of list_retainer_requests.");
const dateSchema = z.string().max(10).describe("YYYY-MM-DD.");
const assigneeSchema = idSchema("assignee_user_id")
    .nullable()
    .optional()
    .describe("Who takes it: a user_id from the assignees of list_retainer_requests (or from suggested_owner). Send assignee_level with it; null on both takes the assignment off.");
const assigneeLevelSchema = levelSchema.nullable().optional().describe("The cost level of the assignee; required with assignee_user_id.");
const versionSchema = z.number().int().min(1).describe("The version of the request as last read.");

export const createRetainerRequest = defineMcpTool({
    name: "create_retainer_request",
    title: "Create a retainer request",
    description:
        `Creates a request (solicitud) in a retainer matter. If the project has Donna on, she then analyses it in the background (the web does the same): that spends a model key (the person's own if they saved one and the firm allows it, otherwise the firm's) and counts against the firm's monthly and the person's daily limit; read her card later with get_retainer_request. Calling it twice creates two requests. Nothing is sent to the client. ${ASK_FIRST_EN} ${TWO_STEP} | ` +
        `Crea una solicitud en un asunto de iguala. Si el proyecto tiene a Donna encendida, la analiza en segundo plano con la llave propia de la persona, si la guardó y el despacho lo permite, o con la del despacho, y cuenta contra los topes. Llamarla dos veces crea dos solicitudes. ${ASK_FIRST_ES} ${TWO_STEP_ES}`,
    inputSchema: z.object({
        matter_id: matterIdSchema,
        title: titleSchema,
        type_id: typeIdSchema,
        complexity: complexitySchema,
        received_on: dateSchema.optional().describe("YYYY-MM-DD; today when left out."),
        assignee_user_id: assigneeSchema,
        assignee_level: assigneeLevelSchema,
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    idempotent: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async ({ matter_id, ...body }, call) => {
        const scope = await retainerScope(call, matter_id);
        const made = await createMatterRequest(call.db, { ...(await actorOf(call, scope)), body });
        if (!made.ok) throw refused(made, "The matter");
        return written(scope, made.data);
    },
});

export const updateRetainerRequest = defineMcpTool({
    name: "update_retainer_request",
    title: "Change a retainer request",
    description:
        `Changes a request of a retainer matter: title, type, complexity, state, dates or who has it. Send the version last read; a stale one is refused and nothing is written. Closing or cancelling sets its closing date; nothing is deleted. A request that came from the client (their portal or WhatsApp) shows its new state in the client's portal; no message is sent. ${ASK_FIRST_EN} ${TWO_STEP} | ` +
        `Cambia una solicitud: título, tipo, complejidad, estado, fechas o quién la lleva, con la versión leída. No borra nada; si la solicitud vino del cliente, su portal muestra el estado nuevo. ${ASK_FIRST_ES} ${TWO_STEP_ES}`,
    inputSchema: z.object({
        matter_id: matterIdSchema,
        request_id: requestIdSchema,
        version: versionSchema,
        title: titleSchema.optional(),
        type_id: typeIdSchema.optional(),
        complexity: complexitySchema.optional(),
        status: z.enum(REQUEST_STATUS).optional(),
        received_on: dateSchema.optional(),
        closed_on: dateSchema.optional().describe("YYYY-MM-DD; only for a closed or cancelled request."),
        assignee_user_id: assigneeSchema,
        assignee_level: assigneeLevelSchema,
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async ({ matter_id, request_id, ...body }, call) => {
        const scope = await retainerScope(call, matter_id);
        const changed = await updateMatterRequest(call.db, { ...(await actorOf(call, scope)), requestId: request_id, body });
        if (!changed.ok) throw refused(changed, "The request");
        return written(scope, changed.data);
    },
});

export const decideTriageItemTool = defineMcpTool({
    name: "decide_triage_item",
    title: "Decide one of Donna's proposals",
    description:
        `Accepts, edits or discards ONE proposal of Donna's card (an item of get_retainer_request); each is decided once. Accepting or editing a type or a complexity changes the request and needs its version: the answer carries the request with its new version, for the next one. Accepting the suggested person does NOT assign them: assign with update_retainer_request. A draft marked text_withheld should be read in LiTT before deciding. Sends nothing to the client. ${ASK_FIRST_EN} ${TWO_STEP} | ` +
        `Acepta, edita o descarta UNA propuesta de la tarjeta de Donna. Aceptar el tipo o la complejidad cambia la solicitud y pide su versión. Aceptar a la persona sugerida NO la asigna: usa update_retainer_request. ${ASK_FIRST_ES} ${TWO_STEP_ES}`,
    inputSchema: z.object({
        matter_id: matterIdSchema,
        request_id: requestIdSchema,
        item_id: idSchema("item_id").describe("The id of the item on the card."),
        action: z.enum(["accepted", "edited", "discarded"]),
        version: versionSchema.optional().describe("Needed to accept or edit a type or a complexity."),
        type_id: typeIdSchema.optional().describe("To edit a type item."),
        complexity: complexitySchema.optional().describe("To edit a complexity item."),
        urgency: z.enum(["low", "normal", "urgent"]).optional().describe("To edit an urgency item."),
        user_id: idSchema("user_id").optional().describe("To edit a candidate item: someone on the matter's team."),
        text: z.string().max(2000).optional().describe("To edit a draft (strategy, question or document name): the lawyer's own words."),
        purpose: z.string().max(2000).optional().describe("To edit a document item, with text."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async ({ matter_id, request_id, item_id, ...body }, call) => {
        const scope = await retainerScope(call, matter_id);
        const decided = await decideTriageItem(call.db, { ...(await actorOf(call, scope)), requestId: request_id, itemId: item_id, body });
        return savedAnswer(call, scope, request_id, decided, "The request or that proposal");
    },
});

export const runRequestTriage = defineMcpTool({
    name: "run_request_triage",
    title: "Ask Donna to analyze a request",
    description:
        `Has Donna analyse a request again, as the web's «Analizar ahora»: the request's title and the text of its linked documents go to LiTT's classifier and to the workspace's AI route. THIS SPENDS A MODEL KEY (the person's own if they saved one and the firm allows it, otherwise the firm's) and counts against the firm's monthly and the person's daily limit. Tell the person so, and wait for their yes before calling. Waits up to about 45 seconds; otherwise pending is true: read the card with get_retainer_request. Assigns nobody and sends nothing to the client. ${TWO_STEP} | ` +
        `Pide a Donna analizar de nuevo una solicitud. Gasta la llave propia de la persona, si la guardó y el despacho lo permite, o la del despacho, y cuenta contra los topes: dilo y espera su sí. Si tarda, responde pending y se consulta con get_retainer_request. ${TWO_STEP_ES}`,
    inputSchema: z.object({ matter_id: matterIdSchema, request_id: requestIdSchema }),
    scope: "litt.write",
    lane: "write",
    heavy: "background",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async (args, call) => {
        const scope = await retainerScope(call, args.matter_id);
        let outcome: Awaited<ReturnType<typeof runTriageNow>> | null = null;
        let answeredPending = false;
        // The run goes on if this call answers first: it always settles into `outcome`.
        void runTriageNow(call.db, { ...(await actorOf(call, scope)), requestId: args.request_id })
            .catch((error: unknown) => internalFailure(error))
            .then((result) => {
                outcome = result;
                // Nobody is left to tell, so a failure is reported.
                if (answeredPending && !result.ok && result.kind === "error")
                    reportError(new AppError("mcp.triage_run_failed", "[mcp] a triage run failed after the call answered", { cause: result.error }), {
                        tags: { component: "mcp", operation: "mcp.run_request_triage" },
                    });
            });
        call.heavy?.hold(() => outcome === null);
        let done = await waitFor(async () => outcome);
        if (!done) {
            answeredPending = true;
            // A run that settled just as the wait ran out is answered, its failure included.
            done = outcome as typeof done;
        }
        if (!done) {
            return mcpText({
                matter_id: args.matter_id,
                request_id: args.request_id,
                pending: true,
                next: "Donna is still analyzing it. Read the card with get_retainer_request in a moment.",
            });
        }
        return savedAnswer(call, scope, args.request_id, done, "The request");
    },
});

export const addMatterMemberTool = defineMcpTool({
    name: "add_matter_member",
    title: "Add a person of the firm to a retainer matter",
    description:
        `Adds ONE member of the firm, by work email, to a retainer matter, from one of its requests, always as editor: they will be able to open EVERYTHING in the matter. Only the matter owner or a firm owner or admin on the matter, never a person in training. TWO STEPS. Step 1: call it WITHOUT confirm: nothing is written; it returns who would be added and a confirm token valid for 10 minutes. TELL the person, and only if they say yes, Step 2: call it again with the same arguments plus that confirm token. Never pass confirm without asking. Sends no message to anybody. ${TWO_STEP} | ` +
        `Agrega a UNA persona del despacho, por su correo, a un asunto de iguala, siempre como editora: verá TODO el asunto. En dos pasos: sin confirm no escribe y devuelve a quién se agregaría; di qué va a cambiar, espera el sí y vuelve a llamar con el token. ${TWO_STEP_ES}`,
    inputSchema: z.object({
        matter_id: matterIdSchema,
        request_id: requestIdSchema,
        email: z.string().trim().email().max(320).describe("The work email of a member of this firm, as the person gave it."),
        confirm: z.string().max(2000).optional().describe("The confirm token of step 1. Pass it only after the person said yes."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: true,
    idempotent: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async (args, call) => {
        const scope = await retainerScope(call, args.matter_id);
        const actor = { ...(await actorOf(call, scope)), requestId: args.request_id };
        // The service's verdict on the caller and the request, before the address is looked up and
        // writing nothing: it refuses a body with no person in it only after it has allowed the caller.
        const allowed = await addMatterMember(call.db, { ...actor, body: {} });
        if (allowed.ok) throw serviceFailure("add matter member check");
        if (allowed.kind !== "validation") throw refused(allowed, "The request");

        // The firm's members only: somebody of another firm and nobody at all answer the same.
        const found = await findOrgMemberByEmail(call.db, call.workspace!, args.email);
        if (!found.ok) {
            if (found.kind === "not_found") throw notFound("That person");
            throw serviceFailure("firm member lookup", found.detail);
        }
        const userId = found.member.userId;
        const email = normalizeEmail(args.email);
        const shown = { matter: args.matter_id, request: args.request_id, person: userId };

        if (args.confirm === undefined) {
            const { ticket, expiresAt } = signTicket(
                { kind: "matter_member", u: call.principal.userId, g: call.principal.grantId, w: call.workspace ?? "", d: shown },
                Date.now(),
                CONFIRM_TTL_SECONDS,
            );
            return mcpText({
                confirmation_required: true,
                nothing_written: true,
                matter_id: args.matter_id,
                request_id: args.request_id,
                would_add: { email, role: "editor" },
                consequence:
                    "This person will be able to open EVERYTHING in the matter (its documents, conversations, requests and client profile), not only this request. Check conflicts of interest and the client's contract first.",
                confirm_token: ticket,
                confirm_token_expires_at: expiresAt,
                next_step: "Tell the person who would be added, as editor, and what they will see. If they agree, call add_matter_member again with the same arguments and confirm set to confirm_token.",
            });
        }

        const checked = verifyTicket(args.confirm, "matter_member");
        const bound =
            checked.ok &&
            checked.claims.u === call.principal.userId &&
            checked.claims.g === call.principal.grantId &&
            checked.claims.w === (call.workspace ?? "") &&
            checked.claims.d.matter === shown.matter &&
            checked.claims.d.request === shown.request &&
            checked.claims.d.person === shown.person;
        if (!bound)
            throw new McpToolError(
                !checked.ok && checked.reason === "expired" ? "confirmation_expired" : "confirmation_invalid",
                "That confirmation is not valid for adding this person, or it expired. Nothing was written.",
                "Call add_matter_member again without confirm, tell the person who would be added and ask again.",
            );

        const added = await addMatterMember(call.db, { ...actor, body: { user_id: userId, confirm: true } });
        if (!added.ok) throw refused(added, "The request");
        await recordMcpAccessChange(call.db, {
            principal: call.principal,
            workspace: call.workspace,
            kind: "matter",
            id: args.matter_id,
            action: "add",
            granteeUserId: userId,
            role: added.data.role,
        });
        return mcpText({ matter_id: args.matter_id, request_id: args.request_id, action: "add", email, role: added.data.role });
    },
});
