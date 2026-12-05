// A document that came with an email, stored in the matter it was delivered to
// (docs/email-intake.md). It is always a NEW document at the matter's top level,
// version 1, `source` 'email_intake', stored exactly as received. The caller
// (the email intake) has already authorized the matter for the person it acts
// for; this file asks the storage limit before it writes, like every writer of
// stored bytes (`storeDerivedDocument`).

import { storageEnabled } from "../../lib/storage";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { namesInContainer, storeDerivedDocument } from "./documents.convert";
import type { Db } from "./documents.shared";

export type EmailIntakeDocument = { document_id: string; version_id: string; filename: string };

/** `name.pdf`, then `name (2).pdf`… until it differs from every name in the matter's top level. */
export function uniqueFilename(filename: string, taken: ReadonlySet<string>): string {
    const dot = filename.lastIndexOf(".");
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const extension = dot > 0 ? filename.slice(dot) : "";
    for (let counter = 1; ; counter++) {
        const candidate = `${stem}${counter > 1 ? ` (${counter})` : ""}${extension}`;
        if (!taken.has(candidate.toLowerCase())) return candidate;
    }
}

export async function storeEmailIntakeDocument(
    db: Db,
    args: {
        projectId: string;
        orgId: string | null;
        userId: string;
        filename: string;
        bytes: Buffer;
        fileType: string;
        /** Names already used in this delivery, which the matter does not list yet. */
        alsoTaken?: ReadonlySet<string>;
    },
): Promise<ServiceResult<EmailIntakeDocument>> {
    if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
    const doc = { id: "", user_id: args.userId, project_id: args.projectId, org_id: args.orgId, folder_id: null };
    let filename: string;
    try {
        const taken = new Set(await namesInContainer(db, doc, args.userId));
        for (const name of args.alsoTaken ?? []) taken.add(name.toLowerCase());
        filename = uniqueFilename(args.filename, taken);
    } catch (error) {
        return internalFailure(error);
    }
    const stored = await storeDerivedDocument(db, {
        doc,
        userId: args.userId,
        filename,
        bytes: args.bytes,
        fileType: args.fileType,
        source: "email_intake",
    });
    if (!stored.ok) return stored;
    return ok({ document_id: stored.data.document_id, version_id: stored.data.version_id, filename: stored.data.filename });
}
