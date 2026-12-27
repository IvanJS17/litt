# Export documents' files from a connected application

A person working in Claude or ChatGPT can take the files (Word, PDF…) of up to 25 documents they chose into the
conversation with the connected-apps tool `export_documents`. The files leave loose: never a zip and never a whole
matter.

## Rules

- **Chosen documents.** The tool takes a list of 1 to 25 documents (`document_id`, optionally `version_id`), each
  once, all of one workspace. There is no matter or folder argument.
- **One confirmation that lists them.** The first call sends nothing and lists every file that would leave with its
  final name; the second carries a token (10 minutes, bound to the person, the connection, the workspace, the list and
  each document's version and content) and returns the files. If one document of the list cannot leave, the call is
  refused and names it. The token is not single-use: repeating a call inside the 10 minutes sends the same files again
  and records them again. Known limit; single use would need a nonce stored server-side. If a stored content hash is
  empty, the version id alone pins that file.
  Details and error codes: [mcp-server.md](mcp-server.md#exporting-chosen-documents-mcptoolsexportdocumentsts).
- **Names.** The person may name each file: LiTT checks the name, adds the extension and numbers repeated names; it
  never changes an asked-for name silently. A file with no asked-for name is proposed under the workspace's
  [file name convention](download-naming.md); a clean copy or a file with reasons adds its mark to that name.
- **Same rule as the web's download.** Whoever may open a document may export it, except a pasante's draft a mentor
  has not approved: the export shares one check with the signed download link (`getDownloadUrl`).
- **Bounded.** At most 5 MB per file and per reply (`DOCUMENT_EXPORT_MAX_BYTES`); a larger file is downloaded in LiTT.
  Files that do not fit in one reply are named in `not_sent` and asked for with `only`, under the same confirmation.
- **Recorded, file by file.** An insert-only `audit_events` row `mcp.document_exported` (`surface = 'mcp'`) per file:
  grant, client, document, version, byte count, SHA-256, extension. Never the name or the content. All are written
  before the files are returned.
- **Nothing stored.** The bytes are read and returned; no storage is written, so the storage limit is not asked for.
  Nothing is changed or deleted in LiTT.

## Downloads from the web are recorded

A person asking the web for a document's file to keep it outside LiTT leaves an insert-only `audit_events` row
`document.downloaded` (`surface = 'web'`), written by one function of the documents module
(`documents.downloadRecord.ts`). **No record, no download:** the row is written before the file or the link is handed
out, and when it cannot be written the request fails and the server gives nothing. What is served, and to whom, is
as before, with one case added: the file route asked for a pasante's unapproved version to keep it answers `409`, as
the signed link does ([training.md](training.md), «Not locked»). A download from an open Word or PowerPoint view does
not yet wait for this record ([followups.md](followups.md)).

| Way out | When the row is written | `detail.how` |
| --- | --- | --- |
| Signed link, `GET /single-documents/:id/url` | As the link is issued | `link` |
| `GET /single-documents/:id/file?download=file` | Before the file is sent | `file` |
| `GET /single-documents/:id/file?download=viewer` (a Word or PowerPoint view saving what it has on screen) | Before the answer it takes the name from | `viewer` |
| `POST /single-documents/download-zip` | Before the ZIP is sent | `zip` |
| Queued documents ZIP (`documents-zip` export) | When the archive is stored, before the job is done | `zip_export` |
| A conversation's link, `GET /download/:token` | On the GET that sends the body, not on a `HEAD` or a 304 | `conversation_link` |

- **The row.** The person, the document and its version, the workspace (`org_id`), the matter (none for a library
  document) and, as the title, the name the file leaves with. `detail` is `{ how, version_id, sha256?, bytes? }`:
  `sha256` is the stored version's content hash and `bytes` its size. A `viewer` row has neither: the view saves the
  bytes it holds, which may carry edits not saved.
- **A ZIP** writes one row, with no document and no title: `detail` is
  `{ how, count, documents: [{ document_id, version_id }] }`, listing what went into the archive and nothing that was
  left out. `project_id` and `org_id` are set only when every document listed has the same one. An archive with no
  document in it writes no row.
- **Not recorded here:** viewing a document (`/file` without the parameter, `/display`). "Export everything" writes
  `export.everything` and a connected application's export writes `mcp.document_exported`.
- **Who sees it.** The row follows the visibility rule of the activity log, like every other event.

## Not verified

- How Claude and ChatGPT present an embedded file in a tool result, and the largest file each accepts, are not
  verified with the real clients.
- Several files attached to one reply are not verified with the real clients either; `only` asks again for one that
  did not arrive.
- The time of a call that makes 25 Word files (clean copies or with reasons) is not measured.
