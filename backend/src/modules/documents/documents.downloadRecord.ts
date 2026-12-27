// `document.downloaded`: the record of a person asking the web for a document's
// file to keep it outside LiTT. The one writer of the event, for every way out
// (docs/document-export.md).
//
// It THROWS when the row cannot be written: a caller records first and delivers
// only after, so nothing leaves unrecorded. Viewing a document is not recorded.

import { insertAuditEvent } from "../../lib/audit";
import type { Db } from "../../lib/supabase";

/** One document's version that leaves. */
export type DownloadedVersion = {
    documentId: string;
    versionId: string;
    projectId: string | null | undefined;
    orgId: string | null | undefined;
};

export type DocumentDownload = { userId: string; userEmail: string | null | undefined } & (
    | (DownloadedVersion & {
          /**
           * `link`: a signed URL; `file`: the file route; `viewer`: a Word or PowerPoint view saving what it has on
           * screen; `conversation_link`: a conversation's `/download/<token>` link.
           */
          how: "link" | "file" | "viewer" | "conversation_link";
          /** The name the file leaves with. */
          title: string;
          /** Of the stored version, and its size when the server already knows it. */
          sha256: string | null;
          bytes: number | null;
      })
    // One row for a whole ZIP, direct or prepared by a job: the documents that went into it.
    | { how: "zip" | "zip_export"; documents: DownloadedVersion[] }
);

/** The value every document has, or null when they differ. */
const common = (values: (string | null | undefined)[]): string | null =>
    values.every((value) => value === values[0]) ? (values[0] ?? null) : null;

export async function recordDocumentDownload(db: Db, download: DocumentDownload): Promise<void> {
    const event = {
        userId: download.userId,
        userEmail: download.userEmail ?? null,
        action: "document.downloaded",
        surface: "web",
    };
    if ("documents" in download) {
        const { documents, how } = download;
        await insertAuditEvent(db, {
            ...event,
            orgId: common(documents.map((document) => document.orgId)),
            projectId: common(documents.map((document) => document.projectId)),
            detail: {
                how,
                count: documents.length,
                documents: documents.map(({ documentId, versionId }) => ({ document_id: documentId, version_id: versionId })),
            },
        });
        return;
    }
    const { how, versionId, sha256, bytes } = download;
    // A viewer saves the bytes it holds, which may carry edits not saved: the
    // server knows which version, not which bytes.
    const stored = how !== "viewer";
    await insertAuditEvent(db, {
        ...event,
        orgId: download.orgId,
        projectId: download.projectId,
        documentId: download.documentId,
        title: download.title,
        detail: {
            how,
            version_id: versionId,
            ...(stored && sha256 ? { sha256 } : {}),
            ...(stored && bytes !== null ? { bytes } : {}),
        },
    });
}
