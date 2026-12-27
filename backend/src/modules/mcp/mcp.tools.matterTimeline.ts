// The matter's timeline for a connected application: what happened to its
// documents between two instants and what the person took out of LiTT in that
// time (projects/projects.timeline.ts assembles it). It reads only; its audit
// row is strict.

import { z } from "zod";
import { getMatterTimeline, timelineWindow, type OwnOutputs, type TimelineKind, type TimelineWindow } from "../projects/projects.service";
import { registeredClientNames } from "./mcp.clients";
import { defineMcpTool, MCP_MAX_RESULT_CHARS, mcpText, McpToolError } from "./mcp.tools";
import { cursorSchema, idSchema, matterWorkspace, notFound, serviceFailure, UNTRUSTED_NOTICE } from "./mcp.toolkit";

const EVENTS_PAGE = 100;

/** The window a call asks for, or the refusal that says what is expected. */
function askedWindow(args: { since?: string; until?: string }): TimelineWindow {
    const window = timelineWindow(args);
    if (window.ok) return window.data;
    throw new McpToolError("invalid_arguments", window.kind === "validation" ? window.detail : "The request is not valid.");
}

/** The cursor keeps the window the first page decided and where the next page starts. */
const encodeTimelineCursor = (offset: number, { since, until }: TimelineWindow): string =>
    Buffer.from(JSON.stringify({ o: offset, s: since, u: until }), "utf8").toString("base64url");

function decodeTimelineCursor(cursor: string): { offset: number; window: TimelineWindow } {
    try {
        const { o, s, u } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown; s?: unknown; u?: unknown };
        if (typeof o === "number" && Number.isInteger(o) && o > 0 && o <= 100_000 && typeof s === "string" && typeof u === "string") {
            // The instants go into filters: only a window the arguments could ask for gets there.
            const window = timelineWindow({ since: s, until: u });
            if (window.ok) return { offset: o, window: window.data };
        }
    } catch {
        // falls through to the refusal below
    }
    throw new McpToolError("invalid_arguments", "cursor must be the next_cursor of the previous page of this tool. Omit it to start over.");
}

/** What serves what comes next: a tool, when to name it and why. */
export const MATTER_TIMELINE_NEXT_STEPS: readonly { tool: string; why: string; when: (kinds: ReadonlySet<TimelineKind>) => boolean }[] = [
    { tool: "get_matter_brief", why: "See how each document of the matter stands now.", when: () => true },
    {
        tool: "list_document_versions",
        why: "See the versions of one document.",
        when: (kinds) => kinds.has("document_added") || kinds.has("version_added") || kinds.has("version_deleted"),
    },
    {
        tool: "list_document_changes",
        why: "Read the tracked changes of one document.",
        when: (kinds) => kinds.has("changes_proposed") || kinds.has("changes_decided"),
    },
    { tool: "list_matter_trash", why: "See what is in the Papelera now.", when: (kinds) => kinds.has("trashed") },
];

const NOT_RECORDED = "LiTT keeps no record of renames or moves made by hand on the web, of changes to a version's label, or of Word comments.";

/**
 * Cuts the longest list of the outputs until the reply fits, so that a long
 * window never loses the whole answer. True when something was left out.
 */
function fitOutputs(outputs: OwnOutputs, fits: () => boolean): boolean {
    let cut = false;
    const lists: unknown[][] = [outputs.text_to_connected_apps, outputs.exported_files, outputs.web_downloads];
    while (!fits()) {
        const longest = lists.reduce((a, b) => (b.length > a.length ? b : a));
        if (longest.length === 0) break;
        longest.splice(Math.floor(longest.length / 2));
        cut = true;
    }
    return cut;
}

export const getMatterTimelineTool = defineMcpTool({
    name: "get_matter_timeline",
    title: "Get a matter's timeline",
    description:
        "Use it to answer «what happened in this matter between these two dates?»: documents added, versions added or deleted, tracked changes proposed and decided, organization by the assistant or a connected application, documents moved to the Papelera, restored or deleted for good there, newest first, 100 events per page. Apart from that, «your_outputs» says what the person themself took out of LiTT in the window (document text sent to connected applications, files exported, files downloaded on the web): never what other people took out. It carries no document text: names, counts, dates and states only. «since» and «until» are dates and times in ISO 8601 with their zone, like 2026-12-20T00:00:00-06:00; until is now by default, since is 30 days before until, and the window is 366 days at most. LiTT keeps no record of renames or moves made by hand on the web, of changes to a version's label, or of Word comments. / Úsala para contestar «¿qué pasó en este asunto entre estas dos fechas?»: documentos agregados, versiones agregadas o borradas, cambios propuestos y decididos, organización hecha por el asistente o una aplicación conectada, documentos enviados a la Papelera, restaurados o borrados para siempre desde ahí, del más nuevo al más viejo, 100 sucesos por página. Aparte, «your_outputs» dice qué sacó de LiTT la propia persona en ese periodo (texto de documentos enviado a aplicaciones conectadas, archivos exportados, archivos descargados en la web): nunca lo que sacaron otras personas. No trae texto de documentos: solo nombres, cuentas, fechas y estados. «since» y «until» son fecha y hora en ISO 8601 con zona, como 2026-12-20T00:00:00-06:00; until es ahora si no se indica, since es 30 días antes de until, y el periodo es de 366 días como máximo. LiTT no guarda registro de renombrados ni movimientos hechos a mano en la web, de cambios de etiqueta de una versión, ni de comentarios de Word.",
    inputSchema: z.strictObject({
        matter_id: idSchema("matter_id"),
        since: z.string().max(40).optional().describe("Start of the window (ISO 8601 with its zone, like 2026-12-01T00:00:00-06:00). Omit for 30 days before until."),
        until: z.string().max(40).optional().describe("End of the window (ISO 8601 with its zone, not in the future). Omit for now."),
        cursor: cursorSchema,
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "strict",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => {
        // Refused before the audit row: a call that answers nothing leaves none.
        askedWindow(args);
        if (args.cursor) decodeTimelineCursor(args.cursor);
        return matterWorkspace(call, args.matter_id);
    },
    handler: async (args, call) => {
        const cursor = args.cursor ? decodeTimelineCursor(args.cursor) : null;
        const window = cursor?.window ?? askedWindow(args);
        const offset = cursor?.offset ?? 0;
        const first = offset === 0;
        const result = await getMatterTimeline(call.db, {
            projectId: args.matter_id,
            userId: call.principal.userId,
            userEmail: await call.userEmail(),
            window,
            withOutputs: first,
        });
        if (!result.ok) {
            if (result.kind === "error") throw serviceFailure("get matter timeline", result.error);
            throw notFound("The matter");
        }
        const { matter, events, your_outputs, held_documents_left_out, incomplete_sources } = result.data;
        const page = events.slice(offset, offset + EVENTS_PAGE);
        const apps = await registeredClientNames(call.db, [...new Set(page.flatMap((event) => event.via_client_id ?? []))]);
        const next = offset + page.length;
        const kinds = new Set(events.map((event) => event.kind));
        const incomplete = [...incomplete_sources];
        const reply = () =>
            mcpText({
                matter: { ...matter, workspace: call.workspace },
                window,
                // `by` and `via_app` as list_document_versions gives them: a removed registration keeps the fact, not the name.
                events: page.map(({ via_client_id, ...event }) =>
                    via_client_id === undefined
                        ? event
                        : { ...event, via_app: via_client_id === null ? null : (apps.get(via_client_id) ?? "a connected application") },
                ),
                total_events: events.length,
                next_cursor: next < events.length ? encodeTimelineCursor(next, window) : null,
                ...(first
                    ? {
                          your_outputs,
                          held_documents_left_out,
                          ...(incomplete.length
                              ? { incomplete: { sources: incomplete, note: "These sources hold more than one reply carries, so older entries may be missing. Ask for a shorter window." } }
                              : {}),
                          not_recorded: NOT_RECORDED,
                          next_steps: MATTER_TIMELINE_NEXT_STEPS.filter((step) => step.when(kinds)).map(({ tool, why }) => ({ tool, why })),
                      }
                    : {}),
                notice: UNTRUSTED_NOTICE,
            });
        if (your_outputs && fitOutputs(your_outputs, () => reply().content[0]!.text.length <= MCP_MAX_RESULT_CHARS) && !incomplete.includes("your_outputs")) {
            incomplete.push("your_outputs");
            // The note added here takes room of its own.
            fitOutputs(your_outputs, () => reply().content[0]!.text.length <= MCP_MAX_RESULT_CHARS);
        }
        return reply();
    },
});
