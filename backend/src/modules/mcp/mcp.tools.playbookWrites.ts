// Create and edit a playbook from the connected application, as the person does
// in LiTT's playbook editor (design: "work from Claude as in LiTT", S5).
//
// - `create_playbook` starts a playbook, with one blank rule (private to the person unless they say
//   `organization`) through `createPlaybook`, the service behind `POST /playbooks`.
// - `update_playbook` edits a playbook through `updatePlaybookContent` (`PUT
//   /playbooks/:id`) as a PATCH: a rule is matched by its id, a field the edit
//   leaves out keeps its value (standard, fallbacks, guidance, required, ...), a
//   field it sends changes, and source references stay as the server has them. It names the `content_hash` the person's AI read
//   (`get_playbook`): a playbook that changed since is `playbook_changed`, and
//   nothing is written. A review prepared on the old rules is refused the same
//   way when it is saved (the hash is the one the review is checked against).
// - Text that exists is never emptied (`would_empty_rules`: a null or blank name, concept,
//   guidance, position, topic name, or fewer positions/conditions/actions) and a playbook a review can run on stays runnable
//   (`would_break_playbook`), checked here before the one write.
// - Nothing is deleted. An edit that leaves out a rule or topic the playbook has
//   is refused (`would_remove_rules`): removing rules is done in LiTT. The
//   playbook's readiness and who can open it are not changed here.
// - The firm's own rules apply as in the web: a person in training (any stage)
//   cannot write a firm's playbook (`training_stage_refused` here, before the
//   service's own `playbooks_firm_trainee` that stays in force behind it).
// - The web asks the second factor for both routes; here the connection must have
//   been made with it (`mfa: "aal2"`, mcp.mfaGate.ts).
// - Audit: the strict row before the call, and an insert-only row after it with
//   the playbook's hash before and after (never its rules), channel mcp.

import { z } from "zod";
import {
    createPlaybook,
    playbookContentHash,
    playbookIsRunnable,
    updatePlaybookContent,
} from "../playbooks/playbooks.service";
import { recordMcpPlaybookWrite } from "./mcp.calls";
import { mcpConfig } from "./mcp.config";
import { modeOf } from "./mcp.principal";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { guard, playbookWorkspace, visiblePlaybook } from "./mcp.tools.playbooks";
import { idSchema, workspaceOf } from "./mcp.toolkit";

const text = (max: number) => z.string().trim().max(max);

const clause = z.object({
    text: z.string().max(20_000),
    usage: z.enum(["illustrative", "preferred", "verbatim", "accepted", "unacceptable"]).optional(),
});
const position = z.object({
    name: z.string().max(200),
    criteria: z.string().max(20_000).describe("What this position says, in the firm's words."),
    sample_clauses: z.array(clause).max(30).optional(),
});
const rule = z.object({
    id: z.string().max(100).optional().describe("The rule's id as get_playbook returned it. Keep it for every rule that exists; leave it out only for a new rule."),
    name: z.string().max(300),
    concept: z.string().max(20_000).describe("What the rule is about."),
    scope: z.enum(["clause", "agreement"]).optional(),
    required: z.boolean().optional().describe("The contract must contain it."),
    guidance: z.string().max(20_000).optional(),
    standard: position.nullable().optional().describe("The position the firm wants."),
    fallbacks: z.array(position).max(20).optional().describe("Positions the firm can accept, in order."),
    unacceptable: z.array(position).max(20).optional().describe("Positions the firm refuses."),
    conditions: z.array(z.string().max(2_000)).max(30).optional(),
    actions: z.array(z.object({ scenario: z.string().max(2_000).optional(), instruction: z.string().max(5_000) })).max(20).optional(),
});
const topic = z.object({ id: z.string().max(100).optional(), name: z.string().max(300), rules: z.array(rule).max(200) });

const contentArg = z.object({
    name: z.string().max(200),
    description: z.string().max(2_000).optional(),
    represented_party: z.string().max(300).optional().describe("The side the playbook protects, e.g. the landlord."),
    document_types: z.array(z.string().max(200)).max(50).optional(),
    jurisdictions: z.array(z.string().max(200)).max(50).optional(),
    rules: z.array(rule).max(200).optional(),
    topics: z.array(topic).max(200).optional(),
});

type ContentArg = z.infer<typeof contentArg>;
type PositionArg = z.infer<typeof position>;

const toPosition = (p: PositionArg) => ({
    name: p.name,
    criteria: p.criteria,
    ...(p.sample_clauses ? { sampleClauses: p.sample_clauses } : {}),
});
const toRule = (r: z.infer<typeof rule>) => ({
    ...(r.id ? { id: r.id } : {}),
    name: r.name,
    concept: r.concept,
    ...(r.scope ? { scope: r.scope } : {}),
    ...(r.required === undefined ? {} : { required: r.required }),
    ...(r.guidance === undefined ? {} : { guidance: r.guidance }),
    ...(r.standard === undefined ? {} : { standard: r.standard === null ? null : toPosition(r.standard) }),
    ...(r.fallbacks ? { fallbacks: r.fallbacks.map(toPosition) } : {}),
    ...(r.unacceptable ? { unacceptable: r.unacceptable.map(toPosition) } : {}),
    ...(r.conditions ? { conditions: r.conditions } : {}),
    ...(r.actions ? { actions: r.actions } : {}),
});
/** The web's shape for this content (camelCase); the service validates it again with its own schema. */
const toServiceContent = (c: ContentArg) => ({
    name: c.name,
    ...(c.description === undefined ? {} : { description: c.description }),
    ...(c.represented_party === undefined ? {} : { representedParty: c.represented_party }),
    ...(c.document_types ? { documentTypes: c.document_types } : {}),
    ...(c.jurisdictions ? { jurisdictions: c.jurisdictions } : {}),
    rules: (c.rules ?? []).map(toRule),
    topics: (c.topics ?? []).map((t) => ({ ...(t.id ? { id: t.id } : {}), name: t.name, rules: t.rules.map(toRule) })),
});

/** The ids of the rules and topics a stored playbook has. */
function idsOf(content: { rules?: { id?: string }[]; topics?: { id?: string; rules?: { id?: string }[] }[] }): string[] {
    return [
        ...(content.rules ?? []).map((r) => r.id),
        ...(content.topics ?? []).flatMap((t) => [t.id, ...(t.rules ?? []).map((r) => r.id)]),
    ].filter((id): id is string => !!id);
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const isBlank = (value: unknown): boolean => typeof value === "string" && !value.trim();

/** The refusal for an edit that would take text a rule has away. Nothing is written. */
function emptied(what: string): never {
    throw new McpToolError(
        "would_empty_rules",
        `This edit would empty ${what}, and that text could not be recovered. Nothing was written.`,
        "Edit the text instead: send other non-empty text, or leave the field out to keep it as it is. To remove text, the person does it in LiTT.",
    );
}
const incomplete = (what: string): never => {
    throw new McpToolError("invalid_request", `${what} cannot be empty.`, "Give it a name and its text.");
};

/** A position the edit sends, over the one the rule has at that place. A clause keeps what the server owns (its source references). */
function mergePosition(existing: Obj | null | undefined, sent: Obj, where: string): Obj {
    if (isBlank(sent.name) || isBlank(sent.criteria)) return existing ? emptied(`the ${where}`) : incomplete(`The ${where}`);
    const out: Obj = { ...(existing ?? {}), ...sent };
    if (sent.sampleClauses) {
        const old: Obj[] = existing?.sampleClauses ?? [];
        if (sent.sampleClauses.length < old.length) emptied(`sample clauses of the ${where}`);
        out.sampleClauses = sent.sampleClauses.map((clause: Obj, i: number) => {
            if (isBlank(clause.text)) return old[i] ? emptied(`a sample clause of the ${where}`) : incomplete("A sample clause");
            return { ...(old[i] ?? {}), ...clause };
        });
    }
    return out;
}

/**
 * A rule the edit sends, over the rule the playbook has (same id): PATCH. A field the edit leaves out keeps its value;
 * a field it sends changes, but never to nothing; source references are the server's and stay.
 */
function mergeRule(existing: Obj, sent: Obj): Obj {
    const out: Obj = { ...existing };
    for (const [key, value] of Object.entries(sent)) {
        switch (key) {
            case "id":
            case "sourceRefs":
                break;
            case "name":
            case "concept":
                if (isBlank(value)) emptied(`the ${key} of the rule «${String(existing.name).slice(0, 80)}»`);
                out[key] = value;
                break;
            case "guidance":
                if (isBlank(value) && !isBlank(existing.guidance ?? "")) emptied("a rule's guidance");
                out.guidance = value;
                break;
            case "standard":
                if (value === null) {
                    if (existing.standard) emptied("a rule's standard position");
                    out.standard = null;
                } else out.standard = mergePosition(existing.standard, value as Obj, "standard position");
                break;
            case "fallbacks":
            case "unacceptable": {
                const old: Obj[] = existing[key] ?? [];
                const list = value as Obj[];
                if (list.length < old.length) emptied(`positions of a rule (${key})`);
                out[key] = list.map((position, i) => mergePosition(old[i], position, `${key} position`));
                break;
            }
            case "conditions":
            case "actions": {
                const old: unknown[] = existing[key] ?? [];
                const list = value as Obj[];
                if (list.length < old.length || list.some((item) => isBlank(item) || isBlank((item as Obj)?.instruction)))
                    emptied(`the ${key} of a rule`);
                out[key] = list;
                break;
            }
            default:
                out[key] = value; // scope, required: an explicit change
        }
    }
    return out;
}

/** A rule the playbook does not have yet: it needs its name and concept. */
function newRule(sent: Obj): Obj {
    if (isBlank(sent.name) || isBlank(sent.concept)) incomplete("A new rule's name and concept");
    return sent;
}

/**
 * The edit (only what the model sent) over what the playbook has: the content that is written. Refuses, before any
 * write, to take away text that exists (`would_empty_rules`).
 */
function applyPatch(current: Obj, sent: ReturnType<typeof toServiceContent>): Obj {
    const rules = new Map<string, Obj>();
    for (const rule of current.rules ?? []) if (rule.id) rules.set(rule.id, rule);
    const topics = new Map<string, Obj>();
    for (const topic of current.topics ?? []) {
        if (topic.id) topics.set(topic.id, topic);
        for (const rule of topic.rules ?? []) if (rule.id) rules.set(rule.id, rule);
    }
    const rule = (r: Obj) => (r.id && rules.has(r.id) ? mergeRule(rules.get(r.id)!, r) : newRule(r));
    const out: Obj = { ...current };
    if (isBlank(sent.name)) emptied("the playbook's name");
    out.name = sent.name;
    for (const key of ["description", "representedParty"] as const) {
        if (sent[key] === undefined) continue;
        if (isBlank(sent[key]) && !isBlank(current[key] ?? "")) emptied(`the playbook's ${key}`);
        out[key] = sent[key];
    }
    for (const key of ["documentTypes", "jurisdictions"] as const) {
        if (sent[key] === undefined) continue;
        if (sent[key]!.length < (current[key] ?? []).length) emptied(`the playbook's ${key}`);
        out[key] = sent[key];
    }
    out.rules = sent.rules.map(rule);
    out.topics = sent.topics.map((topic) => {
        const old = topic.id ? topics.get(topic.id) : undefined;
        if (isBlank(topic.name)) return old ? emptied("a topic's name") : incomplete("A topic's name");
        return { ...(old ?? {}), ...topic, rules: topic.rules.map(rule) };
    });
    return out;
}

/** A person in training does not write a playbook of the firm from a connected application. */
function refuseApprentice(call: McpCall, workspace: string): void {
    if (modeOf(call.principal, workspace) === "A")
        throw new McpToolError(
            "training_stage_refused",
            "In this workspace your training stage does not allow writing the firm's playbooks from a connected application.",
            "Ask a mentor to do it in LiTT.",
        );
}

const url = (id: string) => `${mcpConfig().webUrl}/playbooks/${id}`;

export const createPlaybookTool = defineMcpTool({
    name: "create_playbook",
    title: "Create a playbook",
    description:
        "Starts a new playbook (one blank rule) in a workspace. Fill it with update_playbook. It is private to the person unless visibility is `organization` (a firm's whole team can then open it). Tell the person what you will create and in which workspace and wait for their yes before calling. If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once.",
    inputSchema: z.object({
        name: text(200).min(1).describe("The playbook's name."),
        description: text(2_000).optional(),
        represented_party: text(300).optional().describe("The side the playbook protects, e.g. the landlord."),
        document_types: z.array(text(200).min(1)).max(50).optional(),
        jurisdictions: z.array(text(200).min(1)).max(50).optional(),
        visibility: z.enum(["private", "organization"]).optional().describe("`private` (default) or `organization`, in a firm only."),
        workspace: z.string().max(100).optional().describe("The workspace (default: the connection's default; see whoami)."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    audit: "strict",
    mfa: "aal2",
    usesWorkspace: true,
    handler: async (args, call) => {
        const workspace = call.workspace!;
        refuseApprentice(call, workspace);
        const email = (await call.userEmail()) || null;
        const created = await guard(() =>
            createPlaybook(
                call.principal.userId,
                {
                    name: args.name,
                    description: args.description,
                    representedParty: args.represented_party,
                    documentTypes: args.document_types,
                    jurisdictions: args.jurisdictions,
                },
                call.db,
                workspace,
                args.visibility,
                email,
            ),
        );
        const hash = playbookContentHash(created.content);
        await recordMcpPlaybookWrite(call.db, { principal: call.principal, workspace: workspaceOf(created.orgId), playbookId: created.id, action: "created", hashBefore: null, hashAfter: hash });
        return mcpText({
            id: created.id,
            name: created.name,
            status: created.status,
            workspace: workspaceOf(created.orgId),
            visibility: created.visibility,
            content_hash: hash,
            url: url(created.id),
            next: "Call update_playbook with this id and content_hash to write its rules.",
        });
    },
});

export const updatePlaybookTool = defineMcpTool({
    name: "update_playbook",
    title: "Edit a playbook",
    description:
        "Edits a playbook: send every rule and topic WITH its id, and for each rule only the fields to change (name and concept are required; a field left out keeps its value, and text is never emptied: would_empty_rules). Read it with get_playbook first: one that is left out is refused (would_remove_rules), because removing rules is done in LiTT. Give base_hash = the content_hash get_playbook returned; if the playbook changed since, nothing is written (playbook_changed) and you read it again. Tell the person which rules change and wait for their yes before calling. Needs edit rights on the playbook. It does not change who can open the playbook. If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once.",
    inputSchema: z.object({
        playbook_id: idSchema("playbook_id"),
        base_hash: z.string().regex(/^[0-9a-f]{64}$/, "base_hash is the content_hash get_playbook returned").describe("The content_hash of the playbook as you read it."),
        content: contentArg,
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    idempotent: true,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ playbookId: args.playbook_id }),
    resolveWorkspace: async (args, call) => {
        const workspace = await playbookWorkspace(call, args.playbook_id);
        refuseApprentice(call, workspace);
        return workspace;
    },
    handler: async (args, call) => {
        const email = (await call.userEmail()) || null;
        const current = await visiblePlaybook(call, args.playbook_id);
        const hashBefore = playbookContentHash(current.content);
        if (hashBefore !== args.base_hash)
            throw new McpToolError(
                "playbook_changed",
                "The playbook changed after you read it, so nothing was written.",
                "Call get_playbook again and apply the change to what it returns.",
            );
        const sent = toServiceContent(args.content);
        const kept = new Set(idsOf(sent));
        const left = idsOf(current.content as Parameters<typeof idsOf>[0]).filter((id) => !kept.has(id));
        if (left.length > 0)
            throw new McpToolError(
                "would_remove_rules",
                `This edit would remove ${left.length} rule${left.length === 1 ? "" : "s"} or topic${left.length === 1 ? "" : "s"} the playbook has. Claude never deletes.`,
                "Send every rule and topic with its id as get_playbook returned it, changed as asked. To remove one, the person does it in LiTT.",
            );
        // Patch: what the edit leaves out stays; what it sends changes but never to nothing.
        const content = applyPatch(current.content as Obj, sent);
        // A playbook a review can run on must still be one afterwards (the readiness check the review makes).
        if (playbookIsRunnable(current.content) && !playbookIsRunnable(content))
            throw new McpToolError(
                "would_break_playbook",
                "After this edit the playbook could no longer run a review (Complete the playbook name, rules, and positions). Nothing was written.",
                "Fill in the name, every rule and every position you send (none empty), then try again.",
            );
        const updated = await guard(() => updatePlaybookContent(call.principal.userId, args.playbook_id, content, call.db, {}, email));
        const hashAfter = playbookContentHash(updated.content);
        await recordMcpPlaybookWrite(call.db, { principal: call.principal, workspace: call.workspace, playbookId: args.playbook_id, action: "updated", hashBefore, hashAfter });
        return mcpText({
            id: updated.id,
            name: updated.name,
            status: updated.status,
            changed: hashAfter !== hashBefore,
            content_hash: hashAfter,
            url: url(updated.id),
        });
    },
});
