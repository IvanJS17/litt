// The label of a document version: a person's own one-line name for it. The
// same rights and workspace fence as edit_document; no file changes.

import { z } from "zod";
import { MAX_VERSION_LABEL_CHARS, setVersionLabel } from "../documents/documents.service";
import { defineMcpTool, mcpText } from "./mcp.tools";
import { editorWorkspace } from "./mcp.tools.documentChanges";
import { emailOf, refuse } from "./mcp.tools.documentOps";
import { idSchema } from "./mcp.toolkit";

export const setDocumentVersionLabelTool = defineMcpTool({
    name: "set_document_version_label",
    title: "Label a document version",
    description:
        "Puts a label on one version of a document, current or earlier, replacing the one it had, or removes it with label: null. A label is one line of up to 120 characters, for example «Enviada a la Parte A». It makes no new version and does not touch the file. list_document_versions shows the labels. Needs the permission to edit the document.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        version_id: idSchema("version_id").describe("A version of that document (see list_document_versions)."),
        label: z.string().min(1).max(MAX_VERSION_LABEL_CHARS).nullable().describe("One line without spaces at either end; null removes the label."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It changes a label only: no document, version or file is lost.
    destructive: false,
    idempotent: true,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id }),
    resolveWorkspace: (args, call) => editorWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const result = await setVersionLabel(
            {
                documentId: args.document_id,
                versionId: args.version_id,
                label: args.label,
                userId: call.principal.userId,
                userEmail: await emailOf(call),
            },
            call.db,
        );
        if (!result.ok) refuse(result, "set version label");
        return mcpText({ document_id: args.document_id, version_id: result.data.id, label: result.data.label });
    },
});
