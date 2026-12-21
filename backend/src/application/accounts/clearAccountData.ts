import { deleteUserPrivateMemories } from "../../lib/memory/bulk";
import {
    deleteAllUserChats,
    deleteAllUserLibrary,
    deleteAllUserPlaybooks,
    deleteAllUserSkills,
    deleteAllUserTabularReviews,
    deleteUserProjects,
    type BulkDeleteOutcome,
} from "./dataCleanup";
import type { Db } from "../../lib/supabase";
import { withKind, type ErrorKind } from "../../lib/appError";

/**
 * The failure as the route's sendInternalError should report it: its kind
 * names the flow that broke, the thrown value (an Error or a PostgREST
 * object) stays the cause so its code still extracts. Nothing is logged
 * here — the route logs the same object once, with the request id.
 */
function deletionFailure(kind: ErrorKind, message: string, cause: unknown): Error {
    return withKind(cause, kind, message);
}

export async function deleteUserChats(
    db: Db,
    userId: string,
    orgId: string | null,
    userEmail?: string | null,
): Promise<{ ok: true; kept: number } | { ok: false; error: unknown }> {
    try {
        const { kept } = await deleteAllUserChats(db, userId, orgId, userEmail);
        return { ok: true, kept };
    } catch (err) {
        return {
            ok: false,
            error: deletionFailure("db.query_failed", "chat deletion failed", err),
        };
    }
}

export async function deleteUserProjectsData(
    db: Db,
    userId: string,
    orgId: string | null,
    userEmail?: string | null,
): Promise<{ ok: true; kept: number } | { ok: false; error: unknown }> {
    try {
        const { kept } = await deleteUserProjects(db, userId, orgId, userEmail);
        return { ok: true, kept };
    } catch (err) {
        return {
            ok: false,
            error: deletionFailure("db.query_failed", "project deletion failed", err),
        };
    }
}

async function bulkDelete(
    run: () => Promise<BulkDeleteOutcome>,
    message: string,
): Promise<{ ok: true; kept: number } | { ok: false; error: unknown }> {
    try {
        const { kept } = await run();
        return { ok: true, kept };
    } catch (err) {
        return { ok: false, error: deletionFailure("db.query_failed", message, err) };
    }
}

/** The library the person filed in one workspace; never a firm's other members' or the firm's own. */
export function deleteUserLibrary(db: Db, userId: string, orgId: string | null) {
    return bulkDelete(() => deleteAllUserLibrary(db, userId, orgId), "library deletion failed");
}

export function deleteUserPlaybooksData(
    db: Db,
    userId: string,
    orgId: string | null,
    userEmail?: string | null,
) {
    return bulkDelete(() => deleteAllUserPlaybooks(db, userId, orgId, userEmail), "playbook deletion failed");
}

export function deleteUserSkillsData(
    db: Db,
    userId: string,
    orgId: string | null,
    userEmail?: string | null,
) {
    return bulkDelete(() => deleteAllUserSkills(db, userId, orgId, userEmail), "skill deletion failed");
}

export async function deleteUserTabularReviews(
    db: Db,
    userId: string,
    orgId: string | null,
    userEmail?: string | null,
): Promise<{ ok: true; kept: number } | { ok: false; error: unknown }> {
    try {
        const { kept } = await deleteAllUserTabularReviews(db, userId, orgId, userEmail);
        return { ok: true, kept };
    } catch (err) {
        return {
            ok: false,
            error: deletionFailure("db.query_failed", "tabular review deletion failed", err),
        };
    }
}

/**
 * Wipe the user's own memory for one workspace (`orgId` null is Personal)
 * and, in Personal, the memories of private projects they created.
 * Organization and merely shared projects are intentionally outside this
 * destructive action.
 */
export async function deletePrivateMemories(
    db: Db,
    userId: string,
    orgId: string | null,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
    try {
        await deleteUserPrivateMemories(db, userId, orgId);
        return { ok: true };
    } catch (err) {
        return {
            ok: false,
            error: deletionFailure("db.query_failed", "private memory deletion failed", err),
        };
    }
}
