// check_documents: what is left to fill in, decide or read in the documents of a
// matter. The documents module finds it; this file picks the documents, keeps
// the reply within its size, records what leaves and marks the text of the
// documents as data. No model is asked and nothing is judged.

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { countCharacters } from "../../lib/documentTextSlices";
import { checkDocuments, companyNameVariants, type DocumentCheck } from "../documents/documents.service";
import { getMatterTree, listedDocuments } from "../projects/projects.service";
import { defineMcpTool, MCP_MAX_RESULT_CHARS, mcpText, McpToolError } from "./mcp.tools";
import { recordEgressOrFail } from "./mcp.tools.documents";
import {
    cursorSchema,
    decodeCursor,
    encodeCursor,
    idSchema,
    matterWorkspace,
    notFound,
    serviceFailure,
    untrusted,
    UNTRUSTED_NOTICE,
} from "./mcp.toolkit";

/** Documents one call checks. */
export const CHECK_MAX_DOCUMENTS = 20;

/** What the reply lists of each document and of the names; each is halved while one document alone does not fit. */
const SHOWN = {
    placeholders: 30,
    occurrencesPerPlaceholder: 10,
    occurrences: 60,
    bracketedTexts: 40,
    dates: 40,
    dateForms: 10,
    commentAuthors: 10,
    changeAuthors: 10,
    nameGroups: 30,
    nameForms: 6,
};
const shownAt = (divisor: number): typeof SHOWN =>
    Object.fromEntries(Object.entries(SHOWN).map(([name, most]) => [name, Math.floor(most / divisor)])) as typeof SHOWN;

/** One document of the reply, and the block of its own text that goes in it (null when none does). */
function view(check: DocumentCheck, shown: typeof SHOWN, token: string) {
    const head = {
        document_id: check.document_id,
        filename: check.filename,
        version_id: check.version_id,
        version_number: check.version_number,
    };
    if (check.held) return { body: { ...head, training_held: true }, characters: 0 };

    const { findings, comments, other_tracked_changes: changes } = check;
    const block: Record<string, unknown[]> = {};
    const put = (name: string, list: unknown[]) => {
        if (list.length) block[name] = list;
    };
    let contexts = 0;
    let formsNotShown = 0;
    if (findings) {
        put(
            "placeholders",
            findings.placeholders.slice(0, shown.placeholders).map(({ text, count, at }) => {
                const listed = at.slice(0, Math.min(shown.occurrencesPerPlaceholder, shown.occurrences - contexts));
                contexts += listed.length;
                return { text, count, at: listed };
            }),
        );
        put("bracketed_texts", findings.bracketed_texts.slice(0, shown.bracketedTexts));
        put(
            "dates",
            findings.dates.slice(0, shown.dates).map(({ date, forms, forms_not_shown }) => {
                formsNotShown += forms_not_shown + Math.max(0, forms.length - shown.dateForms);
                return { date, forms: forms.slice(0, shown.dateForms) };
            }),
        );
        put("unread_dates", findings.unread_dates.slice(0, shown.dates));
    }
    if (comments?.read) put("comment_authors", comments.authors.slice(0, shown.commentAuthors));
    if (changes?.read) put("tracked_change_authors", changes.authors.slice(0, shown.changeAuthors));

    const listed = (name: string) => block[name]?.length ?? 0;
    const json = Object.keys(block).length ? JSON.stringify(block) : null;
    return {
        body: {
            ...head,
            training_held: false,
            pending_changes: check.pending_changes,
            text: check.text,
            ...(check.text_characters === undefined ? {} : { text_characters: check.text_characters }),
            ...(check.textless_pages ? { textless_pages: check.textless_pages } : {}),
            ...(comments === null
                ? {}
                : comments.read
                  ? {
                        comments: {
                            open_threads: comments.open_threads,
                            authors_not_shown: comments.authors.length - listed("comment_authors"),
                            ...(comments.incomplete ? { not_all_read: true } : {}),
                        },
                    }
                  : { comments: { not_read: comments.reason } }),
            ...(changes === null
                ? {}
                : changes.read
                  ? {
                        other_tracked_changes: {
                            insertions: changes.insertions,
                            deletions: changes.deletions,
                            ...(changes.authorsTotal > listed("tracked_change_authors") ? { authors_not_shown: changes.authorsTotal - listed("tracked_change_authors") } : {}),
                        },
                    }
                  : { other_tracked_changes: { not_read: changes.reason } }),
            ...(findings
                ? {
                      placeholders: {
                          occurrences: findings.placeholder_occurrences,
                          distinct: findings.placeholders_distinct,
                          distinct_not_shown: findings.placeholders_distinct - listed("placeholders"),
                          occurrences_without_context: findings.placeholder_occurrences - contexts,
                      },
                      bracketed_texts: {
                          occurrences: findings.bracketed_text_occurrences,
                          distinct: findings.bracketed_texts_distinct,
                          distinct_not_shown: findings.bracketed_texts_distinct - listed("bracketed_texts"),
                      },
                      bracketed_numbers: findings.bracketed_numbers,
                      underscore_runs: findings.underscore_runs,
                      dates: {
                          distinct: findings.dates_distinct,
                          not_shown: findings.dates_distinct - listed("dates"),
                          forms_not_shown: formsNotShown,
                          unread: findings.unread_dates_distinct,
                          unread_not_shown: findings.unread_dates_distinct - listed("unread_dates"),
                      },
                  }
                : {}),
            ...(json ? { fragments: untrusted(json, token) } : {}),
        },
        characters: json ? countCharacters(json) : 0,
    };
}

/** What serves what was found: a tool, when to name it and why. */
export const CHECK_NEXT_STEPS: readonly { tool: string; why: string; when: (found: Found) => boolean }[] = [
    { tool: "prepare_document_batch", why: "Fill markers or bracketed text in Word documents, with one confirmation.", when: (f) => f.fillable },
    { tool: "edit_document", why: "Fill a single one in a Word document.", when: (f) => f.fillable },
    { tool: "review_document_changes", why: "Show the person a document's changes that are still to decide.", when: (f) => f.pending },
    { tool: "list_document_comments", why: "Read the open comments of a Word document.", when: (f) => f.comments },
    { tool: "read_document", why: "Read around something found.", when: (f) => f.anything },
];
type Found = { fillable: boolean; pending: boolean; comments: boolean; anything: boolean };

/** LiTT's own sentence about the tracked changes it did not propose, when a document answered has some. */
function otherChangesNotice(checks: readonly DocumentCheck[]): string | null {
    const documents = checks.filter((check) => {
        const changes = check.held ? null : check.other_tracked_changes;
        return !!changes?.read && changes.insertions + changes.deletions > 0;
    }).length;
    return documents
        ? `${documents} of the documents here ${documents === 1 ? "has" : "have"} tracked changes LiTT did not propose. They are counted, not listed, and cannot be accepted or rejected through this connection.`
        : null;
}

function foundIn(checks: readonly DocumentCheck[]): Found {
    const found: Found = { fillable: false, pending: false, comments: false, anything: false };
    for (const check of checks) {
        if (check.held) continue;
        const { findings } = check;
        const brackets = findings ? findings.placeholder_occurrences + findings.bracketed_text_occurrences : 0;
        const threads = check.comments?.read ? check.comments.open_threads : 0;
        if (brackets && check.file_type?.toLowerCase() === "docx") found.fillable = true;
        if (check.pending_changes) found.pending = true;
        if (threads) found.comments = true;
        if (
            brackets ||
            check.pending_changes ||
            threads ||
            (findings && findings.bracketed_numbers + findings.underscore_runs + findings.dates_distinct + findings.unread_dates_distinct)
        )
            found.anything = true;
    }
    return found;
}

/** What the schema cannot say about the arguments, refused before anything is recorded. */
function checkArguments(args: { document_ids?: string[]; cursor?: string }): void {
    if (args.cursor && args.document_ids)
        throw new McpToolError("invalid_arguments", "A cursor continues a check of the whole matter: leave document_ids out.");
    const ids = args.document_ids?.map((id) => id.toLowerCase()) ?? [];
    if (new Set(ids).size !== ids.length) throw new McpToolError("invalid_arguments", "Give each document_ids entry once.");
    decodeCursor(args.cursor);
}

export const checkDocumentsTool = defineMcpTool({
    name: "check_documents",
    title: "Check what is left in a matter's documents",
    description:
        `Use it to answer what is left before a matter's documents can be signed. It lists, per document: unfilled markers (brackets holding only signs, like [•] or [___], each appearance with the text around it), bracketed text, bracketed numbers (counted), runs of underscores (counted), complete dates, LiTT's changes still to decide, open Word comments by author, the tracked changes of a Word file that LiTT did not propose (marks as Word keeps them, counted by insertions and deletions, with their authors), drafts held for approval, text not ready and pages without text; and, among the documents answered, company names written in more than one way (a written form may begin with capitalised words that come before the name in its sentence). It reads the stored text, LiTT's records and the comments and tracked changes of Word files: no model reads anything and it says nothing is wrong or important. The text of documents and the names of authors come inside marked blocks of untrusted data. Without document_ids it goes through the matter's documents, ${CHECK_MAX_DOCUMENTS} per call. It may answer fewer documents than asked: pass next_cursor for the rest, or ask again for documents_not_answered. context_before, context_after and occurrence go as given into edit_document or prepare_document_batch with the marker as find (Word only; one marked in_note is in a footnote or endnote and cannot be edited). It does not look at: dates whose day or year is written out in words, month and year without a day or dates in English; the text of comments or of pending changes; the text of tracked changes LiTT did not propose, or their formatting changes; signature blocks, deadlines or whether amounts and definitions agree; documents in the Papelera, archived or the matter's index. / Úsala para contestar qué falta para firmar los documentos de un asunto. Lista, por documento: marcadores sin llenar (corchetes con solo signos, como [•] o [___], con el texto que rodea cada aparición), textos entre corchetes, números entre corchetes (solo la cuenta), guiones bajos seguidos (solo la cuenta), fechas completas, cambios de LiTT sin decidir, comentarios abiertos de Word por autor, los cambios marcados de un Word que LiTT no propuso (marcas como Word las guarda, contadas en inserciones y eliminaciones, con sus autores), borradores retenidos, texto no listo y páginas sin texto; y, entre los documentos contestados, razones sociales escritas de más de una forma (una forma escrita puede empezar con palabras en mayúscula que anteceden al nombre en su frase). Lee el texto guardado, los registros de LiTT y los comentarios y cambios marcados de los Word: ningún modelo lee nada y no dice que algo esté mal ni que importe. El texto de los documentos y los nombres de los autores vienen en bloques marcados como datos no confiables. Sin document_ids recorre los documentos del asunto, ${CHECK_MAX_DOCUMENTS} por llamada. Puede contestar menos documentos de los pedidos: con next_cursor se pide el resto, o se piden de nuevo los de documents_not_answered. context_before, context_after y occurrence se pasan tal cual a edit_document o prepare_document_batch con el marcador como find (solo Word; el que dice in_note está en una nota al pie o final y no se puede editar). No mira: fechas con el día o el año escritos con letra, mes y año sin día ni fechas en inglés; el texto de los comentarios ni de los cambios sin decidir; el texto de los cambios marcados que LiTT no propuso ni sus cambios de formato; bloques de firma, plazos ni si los montos o las definiciones coinciden; documentos en la Papelera, archivados ni el índice del asunto.`,
    inputSchema: z.strictObject({
        matter_id: idSchema("matter_id"),
        document_ids: z
            .array(idSchema("document_id"))
            .min(1)
            .max(CHECK_MAX_DOCUMENTS)
            .optional()
            .describe(`Check only these documents of the matter, in this order (1-${CHECK_MAX_DOCUMENTS}, each once).`),
        cursor: cursorSchema.describe("The next_cursor of the previous call; only without document_ids."),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Fragments of the documents leave LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => {
        checkArguments(args);
        return matterWorkspace(call, args.matter_id);
    },
    handler: async (args, call) => {
        const offset = decodeCursor(args.cursor);
        const userId = call.principal.userId;
        const userEmail = await call.userEmail();
        const tree = await getMatterTree(call.db, { projectId: args.matter_id, userId, userEmail });
        if (!tree.ok) {
            if (tree.kind === "error") throw serviceFailure("check documents", tree.error);
            throw notFound("The matter");
        }
        const listed = listedDocuments(tree.data);
        const byId = new Map(listed.map((document) => [document.id.toLowerCase(), document]));
        const asked = args.document_ids
            ? args.document_ids.map((id, index) => {
                  const document = byId.get(id.toLowerCase());
                  // The same answer whether it exists elsewhere, was removed or never did.
                  if (!document)
                      throw new McpToolError(
                          "document_not_in_matter",
                          `document_ids[${index}] (${id}) is not among this matter's documents.`,
                          "Use ids from get_matter_brief or list_matter_tree.",
                      );
                  return document;
              })
            : listed.slice(offset, offset + CHECK_MAX_DOCUMENTS);
        const result = await checkDocuments(call.db, { userId, userEmail, documents: asked });
        if (!result.ok) {
            if (result.kind === "error") throw serviceFailure("check documents", result.error);
            throw new McpToolError(result.code ?? (result.kind === "not_found" ? "not_found" : "request_refused"), result.detail);
        }
        const checks = result.data;
        const token = randomBytes(9).toString("base64url");

        const compose = (kept: number, divisor: number) => {
            const answered = checks.slice(0, kept);
            const shown = shownAt(divisor);
            const views = answered.map((check) => view(check, shown, token));
            const compared = answered.flatMap((check) => (!check.held && check.text === "searched" ? [{ document_id: check.document_id, names: check.names }] : []));
            const names = companyNameVariants(compared, { groups: shown.nameGroups, forms: shown.nameForms });
            const found = foundIn(answered);
            const otherChanges = otherChangesNotice(answered);
            const reply = mcpText({
                matter_id: args.matter_id,
                documents: views.map((document) => document.body),
                total_documents: listed.length,
                ...(args.document_ids
                    ? { documents_not_answered: args.document_ids.slice(kept) }
                    : { next_cursor: offset + kept < listed.length ? encodeCursor(offset + kept) : null }),
                company_names: {
                    compared_documents: compared.length,
                    written_differently: names.total,
                    not_shown: names.total - names.groups.length,
                    ...(names.groups.length ? { fragments: untrusted(JSON.stringify(names.groups), token) } : {}),
                },
                next_steps: CHECK_NEXT_STEPS.filter((step) => step.when(found)).map(({ tool, why }) => ({ tool, why })),
                ...(otherChanges ? { tracked_changes_notice: otherChanges } : {}),
                notice: UNTRUSTED_NOTICE,
            });
            return { reply, views, names };
        };
        const fits = (made: ReturnType<typeof compose>) => made.reply.content[0]!.text.length <= MCP_MAX_RESULT_CHARS;

        // Whole documents are left out from the last one back; the first is always answered, with shorter lists if need be.
        let kept = checks.length;
        let made = compose(kept, 1);
        while (kept > 1 && !fits(made)) made = compose(--kept, 1);
        for (let divisor = 2; !fits(made) && divisor <= 64; divisor *= 2) made = compose(kept, divisor);

        // What leaves is recorded first, for the documents that stay: a document's block and its written names.
        const sent = checks.slice(0, kept).flatMap((check, index) => {
            let characters = made.views[index]!.characters;
            for (const group of made.names.groups)
                for (const form of group.forms)
                    if (form.documents.some((d) => d.document_id === check.document_id)) characters += countCharacters(form.written);
            return characters && check.version_id ? [{ documentId: check.document_id, versionId: check.version_id, characters }] : [];
        });
        for (const entry of sent) await recordEgressOrFail(call, entry.documentId, entry.versionId, entry.characters);
        return made.reply;
    },
});
