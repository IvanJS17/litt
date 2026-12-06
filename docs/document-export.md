# Export one document from a connected application

A person working in Claude or ChatGPT can take ONE document's file (Word, PDF…) into the conversation with the
connected-apps tool `export_document`. It is never the whole matter and never a zip. Status: built on
`feat/mcp-export-document`; not deployed.

## Rules

- **One document at a time.** The tool takes one `document_id` (and optionally one `version_id`). There is no
  matter, folder or list argument.
- **Confirmed inside the chat.** The first call sends nothing and says which file would leave; the second carries
  a token (10 minutes, bound to the person, the connection, the document and its version) and returns the file.
  The token is for one operation, not single-use: repeating the same call inside the 10 minutes returns the same
  file and writes another export record (it grants nothing new: same person, connection and version). Known
  limit; if single-use is wanted it needs a nonce stored server-side.
  If the stored content hash is empty, the content-change check is empty and the version id alone pins the file.
  Details and error codes: [mcp-server.md](mcp-server.md#exporting-one-document-mcptoolsexportdocumentts).
- **Same rule as the web's download.** Whoever may open the document may export it, except a pasante's draft a mentor
  has not approved: `describeDocumentExport` and `readDocumentExport` in `documents.download.ts` share one check
  with the signed download link (`getDownloadUrl`).
- **Bounded.** At most 5 MB per file (`DOCUMENT_EXPORT_MAX_BYTES`); a larger one is downloaded in LiTT.
- **Recorded.** An insert-only `audit_events` row `mcp.document_exported` (`surface = 'mcp'`): grant, client, document,
  version, byte count, SHA-256, extension. Never the name or the content. It is written before the file is returned.
- **Nothing stored.** The bytes are read and returned; no storage is written, so the storage limit is not asked for.
  Nothing is changed or deleted in LiTT.

## Not verified

How Claude and ChatGPT present an embedded file in a tool result, and the largest file each accepts, are not
verified with the real clients.
