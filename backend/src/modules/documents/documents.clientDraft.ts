// A draft the client sent to the lawyer through their own AI (docs/mcp-server.md, `send_draft_to_lawyer`, C7-6). It is always a NEW
// document at the top level of the retainer matter, version 1, source `mcp_client`, stored exactly as received: the bytes are DATA, never
// read here and never run. The caller has already checked that the person the work is done for (the lawyer who created the client's account)
// can still write in the matter; this file asks the storage limit before it writes, like every writer of stored bytes
// (`storeDerivedDocument`, AGENTS rule 15), and the stored version is read later by the same isolated extraction as any upload (rule 5).

import { storageEnabled } from "../../lib/storage";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { uniqueFilename } from "./documents.emailIntake";
import { namesInContainer, storeDerivedDocument } from "./documents.convert";
import type { Db } from "./documents.shared";

export type ClientDraftDocument = { document_id: string; version_id: string; filename: string };

export async function storeClientDraftDocument(
    db: Db,
    args: { projectId: string; orgId: string | null; userId: string; filename: string; bytes: Buffer; fileType: string },
): Promise<ServiceResult<ClientDraftDocument>> {
    if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
    const doc = { id: "", user_id: args.userId, project_id: args.projectId, org_id: args.orgId, folder_id: null };
    let filename: string;
    try {
        filename = uniqueFilename(args.filename, new Set(await namesInContainer(db, doc, args.userId)));
    } catch (error) {
        return internalFailure(error);
    }
    const stored = await storeDerivedDocument(db, { doc, userId: args.userId, filename, bytes: args.bytes, fileType: args.fileType, source: "mcp_client" });
    if (!stored.ok) return stored;
    return ok({ document_id: stored.data.document_id, version_id: stored.data.version_id, filename: stored.data.filename });
}
