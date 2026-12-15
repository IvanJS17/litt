// Start a playbook from the connected application, as the person does in LiTT, with LiTT's model on the firm's key
// (design: "work from Claude as in LiTT", S5, owner decision 2026-12-06).
//
// - `create_playbook_draft` is the web's draft by questions (`POST /playbooks/drafts`, `queuePlaybookDraft`): the
//   person's answers to the ten fixed questions (GET /playbooks/questionnaire) and LiTT's model writes the rules.
// - `import_playbook` is the web's import from a document already in LiTT (`POST /playbooks/import` with a
//   documentId, `queuePlaybookImport`): LiTT's model reads a Word or PDF file the person can open now and writes the
//   rules. It always makes a new playbook (replacing one stays in LiTT).
// Both SPEND A MODEL KEY, so they are writes (lane write, a slot of the heavy-job cap) and run only on a key the
// workspace allows: the one `defaultKeyFor` resolves from the web selector's own list (the firm's, then the person's
// own where the firm allows it, then the deployment's), or the `credential_ref` the app names, which the service
// checks as for the web. With no such key the call is refused (`no_allowed_key`) before the file is read or anything is recorded: there is
// no fallback to another key or model. The service pins the route when it records the attempt and checks it again
// when the job runs.
// - Both end as a DRAFT playbook, not ready: a draft cannot be used in a review until a person reads it in LiTT and
//   marks it ready (docs/playbooks.md). Nothing here marks it ready.
// - The firm's own rules apply as in the web: a person in training (any stage) cannot write a firm's playbook
//   (`training_stage_refused` here, before anything is recorded; the service's `playbooks_firm_trainee` stays behind).
//   An import needs a document the person can open now, in the workspaces the connection covers, and that is not in
//   its matter's Papelera (`not_found` otherwise, before any row is written: the service reads it with the download rule).
// - The document's text reaches the model only inside the service's fenced block (`playbook-source`, `fencedAsync` of
//   lib/promptFence, AGENTS rule 13), the same prompt the web's import uses; the requested name goes through `promptLine`.
// - The import is saved with `status: "draft"` (the service takes it as a parameter); the web's import keeps creating a
//   ready playbook, as docs/playbooks.md says.
// - The web asks the second factor for both routes; here the connection must have been made with it (mfa: "aal2").
// - Audit: the strict row before the call, and an insert-only `mcp.playbook_draft_started|import_started` row after
//   it with the attempt's id (and the document's id for an import), channel mcp, never an answer or the rules.

import { z } from "zod";
import {
    getPlaybookImport,
    playbookConfiguration,
    queuePlaybookDraft,
    queuePlaybookImport,
    type PlaybookImport,
} from "../playbooks/playbooks.service";
import { recordMcpPlaybookStart } from "./mcp.calls";
import { mcpConfig } from "./mcp.config";
import { defaultKeyFor, workspaceOrgId } from "./mcp.defaultKey";
import { modeOf } from "./mcp.principal";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { guard } from "./mcp.tools.playbooks";
import { documentWorkspace, idSchema, POLL_AFTER_SECONDS, waitFor } from "./mcp.toolkit";

const answer = z.string().max(4_000).optional();
const answersSchema = z
    .object({ q1: answer, q2: answer, q3: answer, q4: answer, q5: answer, q6: answer, q7: answer, q8: answer, q9: answer, q10: answer })
    .strict()
    .describe(
        "The answers, by question id (all optional). q1 who the firm represents and the usual counterparty; q2 the client's line of business, size and regulation; q3 the type of document; q4 jurisdiction, applicable law, arbitration; q5 risk appetite; q6 red lines (never accepted); q7 what can be conceded; q8 preferred clauses or wording; q9 background and past conflicts; q10 language, currency, signature format.",
    );

const model = z.string().trim().max(200).optional().describe("A model id the workspace's key can run. Defaults to the person's usual model for the workspace.");
const credentialRef = z.string().trim().min(1).max(200).optional().describe("Which saved key to use: the person's own or the firm's. Leave it out and LiTT uses the workspace's default key (the firm's first).");

/** A person in training does not write a playbook of the firm from a connected application. */
function refuseApprentice(call: McpCall, workspace: string): void {
    if (modeOf(call.principal, workspace) === "A")
        throw new McpToolError(
            "training_stage_refused",
            "In this workspace your training stage does not allow writing the firm's playbooks from a connected application.",
            "Ask a mentor to do it in LiTT.",
        );
}

/** The model and the key this work runs on; with no key the workspace allows, a refusal that spends nothing. */
async function routeFor(call: McpCall, workspace: string, args: { model?: string; credential_ref?: string }): Promise<{ model: string; credentialRef: string }> {
    const chosen =
        args.model || (await guard(() => playbookConfiguration(call.principal.userId, call.db, workspace))).defaultModel;
    if (!chosen)
        throw new McpToolError(
            "byok_not_configured",
            "No AI model is set up for this workspace, so LiTT cannot write the playbook.",
            "Add a provider key in LiTT's settings, or name a model the workspace's key can run.",
        );
    const reference = args.credential_ref ?? (await defaultKeyFor(call, { model: chosen, orgId: workspaceOrgId(workspace) }));
    if (!reference)
        throw new McpToolError(
            "no_allowed_key",
            "There is no key this workspace allows for that model, so LiTT did not start: nothing was recorded or spent, and no other key or model is tried.",
            "Ask a firm owner to add the firm's key in LiTT's settings (or allow personal keys), or name a model you have a key for.",
        );
    return { model: chosen, credentialRef: reference };
}

const url = (id: string) => `${mcpConfig().webUrl}/playbooks/${id}`;

/** Where an attempt stands, in the words both the start tools and the task of a connected app read. */
function attemptView(current: PlaybookImport) {
    const running = current.status === "running";
    return {
        import_id: current.id,
        status: current.status,
        stage: current.stage,
        ...(current.playbookId ? { playbook_id: current.playbookId, url: url(current.playbookId), playbook_status: "draft" } : {}),
        ...(current.status === "failed" ? { error: current.error } : {}),
        ...(running ? { poll_after_s: POLL_AFTER_SECONDS } : {}),
        next: running
            ? "LiTT is still writing it. Look for it with find_playbooks (drafts are listed in LiTT's playbook page) in a minute; it is a draft until a person reviews it in LiTT."
            : current.status === "completed"
              ? "It is a draft: it cannot be used in a review until a person reads it in LiTT and marks it ready. Read it with get_playbook."
              : "Nothing was created. The person can try again.",
    };
}

const readAttempt = (call: McpCall, importId: string) =>
    guard(() => getPlaybookImport(call.principal.userId, importId, call.db)) as Promise<PlaybookImport>;

/** Holds the heavy-job slot while the attempt runs, waits a little for a quick one, and answers where it stands. */
async function followAttempt(call: McpCall, attempt: PlaybookImport) {
    const state = () => readAttempt(call, attempt.id);
    call.heavy?.hold(async () => (await state()).status === "running");
    const done = await waitFor(async () => {
        const current = await state();
        return current.status === "running" ? null : current;
    });
    return attemptView(done ?? (await state()));
}

/**
 * Not offered in tools/list: how a task of a connected app (mcp.tasks.ts) reads
 * the state of a draft or an import it started. These attempts have no get_*
 * tool of their own. It goes through the same toolkit as every tool (permission
 * of the tool that started it, the live workspace fence, the call record), and
 * reads only the caller's own attempt.
 */
export const readPlaybookImportForTask = defineMcpTool({
    name: "task_read_playbook_import",
    title: "Read a playbook draft or import started from this connection",
    description: "Internal: the state of a draft or an import a task follows. Not part of the tools a client lists.",
    inputSchema: z.object({
        import_id: idSchema("import_id"),
        /** A draft: the workspace it was written in. */
        workspace: z.string().max(100).optional(),
        /** An import: the document it read, which decides the workspace. */
        document_id: idSchema("document_id").optional(),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    resolveWorkspace: async (args, call) => {
        if (args.document_id) return documentWorkspace(call, args.document_id);
        const workspace = args.workspace || call.principal.defaultWorkspace;
        if (!call.principal.workspaces.some((w) => w.id === workspace)) throw new McpToolError("not_found", "That item was not found.");
        return workspace;
    },
    handler: async (args, call) => mcpText(attemptView(await readAttempt(call, args.import_id))),
});

export const createPlaybookDraftTool = defineMcpTool({
    name: "create_playbook_draft",
    title: "Draft a playbook from questions",
    description:
        "Has LiTT write a DRAFT playbook from the person's answers to the ten questions LiTT asks (see the answers field): LiTT's own model drafts the rules. THIS SPENDS THE WORKSPACE'S MODEL KEY (the firm's first, then the person's own where the firm allows it): if no key is allowed it refuses and nothing is spent. It creates a draft, not a ready playbook: it cannot be used in a review until a person reads it in LiTT and marks it ready. Tell the person which workspace, that it uses the firm's key, and wait for their yes before calling. Waits up to about 45 seconds; otherwise status is running and the draft appears in LiTT's playbooks when done. If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once. A person in training cannot do this in a firm.",
    inputSchema: z.object({
        answers: answersSchema,
        name: z.string().trim().max(200).optional().describe("The playbook's name; LiTT proposes one when left out."),
        visibility: z.enum(["private", "organization"]).optional().describe("`private` (default) or `organization`, in a firm only."),
        model,
        credential_ref: credentialRef,
        workspace: z.string().max(100).optional().describe("The workspace (default: the connection's default; see whoami)."),
    }),
    scope: "litt.write",
    lane: "write",
    heavy: "background",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    usesWorkspace: true,
    handler: async (args, call) => {
        const workspace = call.workspace!;
        refuseApprentice(call, workspace);
        const route = await routeFor(call, workspace, args);
        const email = (await call.userEmail()) || null;
        const attempt = await guard(() =>
            queuePlaybookDraft({
                userId: call.principal.userId,
                userEmail: email,
                model: route.model,
                name: args.name,
                workspace,
                visibility: args.visibility,
                answers: args.answers,
                credentialRef: route.credentialRef,
                db: call.db,
            }),
        );
        await recordMcpPlaybookStart(call.db, { principal: call.principal, workspace, action: "draft_started", importId: attempt.id, documentId: null });
        return mcpText(await followAttempt(call, attempt));
    },
});

export const importPlaybookTool = defineMcpTool({
    name: "import_playbook",
    title: "Import a playbook from a document",
    description:
        "Has LiTT read one Word or PDF document that is already in LiTT and write a DRAFT playbook from it (always a new playbook, in the document's workspace). The person must be able to open the document now; one in a matter's Papelera or outside this connection is not found. THIS SPENDS THE WORKSPACE'S MODEL KEY (the firm's first, then the person's own where the firm allows it): if no key is allowed it refuses and nothing is spent. It creates a draft, not a ready playbook: it cannot be used in a review until a person reads it in LiTT and marks it ready. Tell the person which document and that it uses the firm's key, and wait for their yes before calling. Waits up to about 45 seconds; otherwise status is running and the draft appears in LiTT's playbooks when done. If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once. A person in training cannot do this in a firm.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        name: z.string().trim().max(200).optional().describe("The playbook's name; LiTT uses the document's content when left out."),
        model,
        credential_ref: credentialRef,
    }),
    scope: "litt.write",
    lane: "write",
    heavy: "background",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ documentId: args.document_id }),
    // The document decides the workspace (and the fence): one the person cannot open, that is in the Papelera or
    // that lies outside the connection is not_found here, before any row.
    resolveWorkspace: async (args, call) => {
        const workspace = await documentWorkspace(call, args.document_id);
        refuseApprentice(call, workspace);
        return workspace;
    },
    handler: async (args, call) => {
        const workspace = call.workspace!;
        const email = (await call.userEmail()) || null;
        // The service reads the document with the download rule and refuses before it records anything; the key
        // is asked for first only so that no key means nothing is read or recorded.
        const route = await routeFor(call, workspace, args);
        const attempt = await guard(() =>
            queuePlaybookImport({
                userId: call.principal.userId,
                userEmail: email,
                source: { documentId: args.document_id },
                // What Claude creates is a draft a person marks ready in LiTT (the web's import creates a ready playbook).
                status: "draft",
                name: args.name,
                model: route.model,
                workspace,
                credentialRef: route.credentialRef,
                db: call.db,
            }),
        );
        await recordMcpPlaybookStart(call.db, { principal: call.principal, workspace, action: "import_started", importId: attempt.id, documentId: args.document_id });
        return mcpText(await followAttempt(call, attempt));
    },
});
