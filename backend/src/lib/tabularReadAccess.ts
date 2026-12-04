// Read access to tabular review content that leaves the tabular module:
// which review rows a caller may read, and which review-chat messages
// (TD-023 source provenance). The account export and the review routes share
// this one copy, so it lives in lib rather than behind the tabular facade
// (whose import of the user facade would close a load-time cycle).
//
// Source provenance for tabular review chat transcripts (TD-023).
//
// A review chat answers over the cells and row labels its author could read
// when the turn ran — text extracted from documents that may live in another
// project. Review access is not document access (see filterReadableReviewRows),
// so a transcript cannot be shared on review access alone: a member who cannot
// read project X, or whose access to X was revoked, must not read X's text
// through a colleague's transcript, an export, or a queued export job.
//
// Every message therefore records `source_document_ids`: the documents whose
// derived text could have reached it. The set is cumulative per chat, because
// each turn replays the earlier transcript to the model, so a later answer can
// repeat anything an earlier turn saw. A reader sees a message only while they
// can read every document in its set. Free text is never inspected or
// rewritten; a message is shown whole or withheld whole.
//
// `null` means unknown provenance (messages written before provenance was
// recorded). Unknown is withheld from every reader and taints the rest of the
// chat, because there is no evidence of what it was derived from.

import {
    documentIdsInProject,
    filterAccessibleDocumentIds,
    keepReadableDerived,
} from "./access";
import { AppError } from "./appError";
import { selectAllByKey, selectAllPages, selectInBatches } from "./batchedQuery";
import { withoutConnectionId } from "./connectionId";
import { reportError } from "./observability/report";
import { ACCESS_RECHECK_MS, answeredInTime } from "./streamRuns";
import type { Db } from "./supabase";

export type ReviewRow = {
    id: string;
    review_id: string;
    label: string;
    row_type: "document" | "folder";
    folder_id: string | null;
    library_folder_id: string | null;
    document_id: string | null;
    sort_index: number;
    source_document_ids?: string[];
};

/**
 * Narrow a review's rows to those the CALLER may read. Review access is not
 * document access: a review in project Y can be built from project X's
 * documents, and a Y member without X access must not read X's filenames
 * (row labels) or the text extracted from them (cells). A row is visible only
 * when the caller can read every source document feeding it — the same rule
 * generation applies before extracting. Also returns the readable document
 * ids so callers can filter document metadata with the same verdict.
 */
export async function filterReadableReviewRows(
    db: Db,
    rows: ReviewRow[],
    extraDocumentIds: string[],
    userId: string,
    userEmail: string | null | undefined,
): Promise<{ rows: ReviewRow[]; readableDocumentIds: Set<string> }> {
    const ids = [
        ...new Set([
            ...rows.flatMap((row) => row.source_document_ids ?? []),
            ...extraDocumentIds,
        ]),
    ];
    const readableDocumentIds = new Set(
        await filterAccessibleDocumentIds(ids, userId, userEmail, db),
    );
    return {
        rows: rows.filter((row) =>
            (row.source_document_ids ?? []).every((id) =>
                readableDocumentIds.has(id),
            ),
        ),
        readableDocumentIds,
    };
}

/** A row's answer to "can this person open every source document now" is reused for no longer than this. */
export const ROW_READ_ANSWER_MAX_AGE_MS = ACCESS_RECHECK_MS;

/** Asks whether the person a run works for can open every source document of a row now. */
export type RowReadCheck = (
    row: Pick<ReviewRow, "id" | "source_document_ids">,
) => Promise<boolean>;

/**
 * The one question a running table generation asks about each row, for the
 * person it works for: can they open EVERY source document of the row now?
 * It is answered by `filterAccessibleDocumentIds`, the code every other read
 * of a document uses. A row without sources has nothing to open and is not
 * readable. The answer for a row is reused for at most
 * ROW_READ_ANSWER_MAX_AGE_MS; a question that cannot be answered, or is
 * still unanswered after ACCESS_QUESTION_MAX_MS (a late answer is ignored),
 * counts as "no" (and is asked again next time), and is reported once per check, as a
 * warning that names no document.
 *
 * `userEmail` may be a function, for a job that has to ask the account for its
 * address: it is asked when the question is, and a failure there is a failure
 * to answer.
 */
export function createRowReadCheck(args: {
    db: Db;
    userId: string;
    userEmail:
        | string
        | null
        | undefined
        | (() => Promise<string | null | undefined>);
    now?: () => number;
}): RowReadCheck {
    const now = args.now ?? Date.now;
    const answers = new Map<string, { askedAt: number; answer: Promise<boolean> }>();
    let reported = false;
    const ask = async (row: Pick<ReviewRow, "source_document_ids">) => {
        const ids = [...new Set(row.source_document_ids ?? [])];
        if (ids.length === 0) return false;
        const email =
            typeof args.userEmail === "function"
                ? await args.userEmail()
                : args.userEmail;
        const readable = new Set(
            await filterAccessibleDocumentIds(ids, args.userId, email, args.db),
        );
        return ids.every((id) => readable.has(id));
    };
    return (row) => {
        const known = answers.get(row.id);
        if (known && now() - known.askedAt < ROW_READ_ANSWER_MAX_AGE_MS)
            return known.answer;
        const entry = {
            askedAt: now(),
            answer: answeredInTime(ask(row)).catch((cause: unknown) => {
                // Not remembered: the next question is asked afresh.
                if (answers.get(row.id) === entry) answers.delete(row.id);
                if (!reported) {
                    reported = true;
                    reportError(
                        new AppError(
                            "tabular.row_access_unanswered",
                            "A table row's source documents could not be checked; the row was left out",
                            { cause },
                        ),
                        { level: "warning", tags: { operation: "tabular.row", stage: "row-access" } },
                    );
                }
                return false;
            }),
        };
        answers.set(row.id, entry);
        return entry.answer;
    };
}

/**
 * Every row of a review, sources resolved. Paged and batched: a review can
 * hold more rows (and far more row sources) than PostgREST's max_rows, and a
 * truncated read here would silently drop rows from the grid, the generation
 * snapshot and the review chat.
 */
export async function loadReviewRows(
    db: Db,
    reviewId: string,
    selectedIds?: string[],
): Promise<ReviewRow[]> {
    const query = () => db.from("tabular_review_rows").select("*").eq("review_id", reviewId);
    const rows = selectedIds
        ? await selectInBatches<ReviewRow>("selected review rows", selectedIds, batch => query().in("id", batch))
        : await selectAllByKey<ReviewRow>("review rows", query);
    if (!rows.length) return rows;
    rows.sort((a, b) => a.sort_index - b.sort_index || a.id.localeCompare(b.id));
    type Source = { row_id: string; document_id: string; sort_index: number };
    // (row_id, document_id) is the primary key: a unique order to page by.
    const sources = await selectInBatches<Source>(
        "review row sources",
        rows.map((row) => row.id),
        (batch) =>
            selectAllPages<Source>("review row sources", (_after, limit, offset) =>
                db
                    .from("tabular_review_row_sources")
                    .select("row_id, document_id, sort_index")
                    .in("row_id", batch)
                    .order("row_id", { ascending: true })
                    .order("document_id", { ascending: true })
                    .range(offset, offset + limit - 1),
            ),
    );
    sources.sort((a, b) => a.sort_index - b.sort_index);
    const byRow = new Map<string, string[]>();
    // Offset pages can overlap when a source is inserted between two page
    // reads (every later row shifts by one), so a (row, document) pair —
    // the primary key — is taken once.
    const seen = new Set<string>();
    for (const source of sources) {
        const key = `${source.row_id}:${source.document_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ids = byRow.get(source.row_id) ?? [];
        ids.push(source.document_id);
        byRow.set(source.row_id, ids);
    }
    return rows.map((row) => ({
        ...row,
        source_document_ids:
            byRow.get(row.id) ?? (row.document_id ? [row.document_id] : []),
    }));
}


export type ProvenancedMessage = {
    chat_id?: unknown;
    source_document_ids?: unknown;
};

function provenanceOf(message: ProvenancedMessage): string[] | null {
    const ids = message.source_document_ids;
    if (!Array.isArray(ids)) return null;
    return ids.filter((id): id is string => typeof id === "string");
}

/**
 * For each message (every message of ONE chat, oldest first), the documents
 * behind it and everything before it: what the message can repeat. null once
 * a message of unknown provenance is reached, and for every one after it.
 */
export function cumulativeSourceDocumentIds(
    messages: ProvenancedMessage[],
): (string[] | null)[] {
    const seen = new Set<string>();
    let unknown = false;
    return messages.map((message) => {
        const own = provenanceOf(message);
        if (own === null) unknown = true;
        else for (const id of own) seen.add(id);
        return unknown ? null : [...seen].sort();
    });
}

const CHAT_MESSAGES_PAGE_SIZE = 1000;

/**
 * Every message of the given chats, oldest first. Provenance decisions are
 * only sound over the complete set — PostgREST silently caps each response
 * (`max_rows`), and a dropped page can hide the one message that carried a
 * document's taint. Pages follow a stable order (created_at, id), and the
 * collected rows are checked against the exact count; a short read throws so
 * callers fail closed instead of deciding on a subset.
 */
export async function selectCompleteChatMessages(
    db: Db,
    chatIds: string[],
    columns: string,
): Promise<Record<string, unknown>[]> {
    if (!chatIds.length) return [];
    const rows: Record<string, unknown>[] = [];
    let expected: number | null = null;
    for (let from = 0; ; from += CHAT_MESSAGES_PAGE_SIZE) {
        const { data, error, count } = await db
            .from("tabular_review_chat_messages")
            .select(columns, { count: "exact" })
            .in("chat_id", chatIds)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, from + CHAT_MESSAGES_PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        if (typeof count !== "number")
            throw new Error("Chat message count unavailable");
        expected ??= count;
        const batch = (data ?? []) as unknown as Record<string, unknown>[];
        rows.push(...batch);
        if (batch.length < CHAT_MESSAGES_PAGE_SIZE) break;
    }
    // Rows inserted while paging only add to the set; fewer than counted
    // means a page was capped or lost.
    if (rows.length < expected)
        throw new Error("Incomplete chat message read");
    // Whatever columns were asked for, the connection a message came from stays out.
    return rows.map((row) => withoutConnectionId(row));
}

/**
 * Provenance for the next turn of a chat: the documents behind every earlier
 * message plus the documents this turn hands the model. Returns null when an
 * earlier message has unknown provenance, so the taint is never laundered.
 */
export async function nextTurnSourceDocumentIds(
    db: Db,
    chatId: string,
    turnDocumentIds: string[],
): Promise<string[] | null> {
    const data = await selectCompleteChatMessages(
        db,
        [chatId],
        "id, source_document_ids",
    );
    const ids = new Set(turnDocumentIds);
    for (const message of data as ProvenancedMessage[]) {
        const prior = provenanceOf(message);
        if (prior === null) return null;
        for (const id of prior) ids.add(id);
    }
    return [...ids].sort();
}

/**
 * Keep the messages whose every source document the reader can read now.
 * One access query covers the whole batch; an access read error throws, so a
 * caller fails closed rather than returning an unfiltered transcript.
 */
export async function filterReadableChatMessages<T extends ProvenancedMessage>(
    db: Db,
    messages: T[],
    userId: string,
    userEmail: string | null | undefined,
): Promise<T[]> {
    return keepReadableDerived(db, { userId, userEmail }, messages, provenanceOf);
}

/**
 * May this reader watch this run? A run is generated for the person who
 * started it, over documents that person could read; what it streams is
 * derived from them. It records those documents in `meta.sourceDocumentIds`,
 * and the reader sees the run only while they can read every one of them
 * (the rule `filterReadableChatMessages` applies to a stored message). A run
 * that records none is of unknown provenance and is shown to nobody. A run
 * whose list is empty has no sources and is shown to everyone who may see it.
 * Chat turns (web, project, Word) are watched under the same rule.
 */
export async function mayWatchRun(
    db: Db,
    run: { meta: unknown; documentIds?: ReadonlySet<string> },
    reader: { userId: string; userEmail: string | null | undefined },
): Promise<boolean> {
    const recorded = (run.meta as { sourceDocumentIds?: unknown } | null)
        ?.sourceDocumentIds;
    // The documents the run was started on, and any its frames have named
    // since (a chat turn reads documents as it goes).
    const sources = Array.isArray(recorded)
        ? [
              ...new Set([
                  ...recorded.filter((id): id is string => typeof id === "string"),
                  ...(run.documentIds ?? []),
              ]),
          ]
        : null;
    return (await keepReadableDerived(db, reader, [run], () => sources)).length === 1;
}

/**
 * A chat's title comes from its own turns (generated from the first message
 * or typed by its author), so it carries the chat's provenance: shown only
 * when the reader can read every message of the chat. `allMessages` must be
 * the chat's complete, unfiltered message list.
 */
export function withReadableTitles<
    C extends { id?: unknown; title?: unknown },
>(
    chats: C[],
    allMessages: ProvenancedMessage[],
    readableMessages: ProvenancedMessage[],
): C[] {
    const total = new Map<unknown, number>();
    const readable = new Map<unknown, number>();
    for (const m of allMessages)
        total.set(m.chat_id, (total.get(m.chat_id) ?? 0) + 1);
    for (const m of readableMessages)
        readable.set(m.chat_id, (readable.get(m.chat_id) ?? 0) + 1);
    return chats.map((chat) =>
        (total.get(chat.id) ?? 0) === (readable.get(chat.id) ?? 0)
            ? chat
            : { ...chat, title: null },
    );
}

/**
 * Tabular transcript messages the memory curator may learn from. Their
 * provenance is read here by id, so the caller's row shape is untouched. The
 * actor must still read every source document, and project memory — read by
 * the whole project — learns only from messages derived entirely from
 * documents of that project; text from another project's documents stays out.
 */
export async function filterMemoryEvidenceMessages<T extends { id: string }>(
    db: Db,
    messages: T[],
    actorUserId: string,
    actorEmail: string | null | undefined,
    projectId: string | null,
): Promise<T[]> {
    if (!messages.length) return messages;
    const rows = await selectInBatches<{ id: string; source_document_ids: unknown }>(
        "memory evidence provenance",
        messages.map((message) => message.id),
        (batch) => db.from("tabular_review_chat_messages").select("id, source_document_ids").in("id", batch),
    );
    const inProject = projectId
        ? await documentIdsInProject(
              db,
              rows.flatMap((row) => provenanceOf(row) ?? []),
              projectId,
          )
        : null;
    const allowed = await keepReadableDerived(
        db,
        { userId: actorUserId, userEmail: actorEmail },
        rows,
        (row) => {
            const sources = provenanceOf(row);
            return sources && inProject && !sources.every((id) => inProject.has(id))
                ? null
                : sources;
        },
    );
    const allowedIds = new Set(allowed.map((row) => row.id));
    return messages.filter((message) => allowedIds.has(message.id));
}
