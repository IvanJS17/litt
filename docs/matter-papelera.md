# Matter Papelera

A matter's **Papelera** is where a document goes when it is taken away from the matter. It is not deleted: the document, its versions and its file stay exactly as they were, and it can be restored with one click.

Design: «Claude como LiTT», decision Q5 (a connected application never deletes; «quitar» moves to the Papelera).

## What «in the Papelera» means

`documents.trashed_at` is set (with `trashed_by`, `trashed_via` = `web` | `mcp`, and `trashed_from_folder_id`; `folder_id` is cleared). A trashed document is unreachable by every read path until restored:

* `ensureDocAccess` (`lib/access.ts`) answers «not found» for it, so the viewer, download, edits, versions, conversion, OCR, compare and training reads refuse it.
* The SQL functions `document_text_access`, `find_document_text`, `search_project_directory` and `get_projects_overview` leave it out (text search, text read, directory search, document count).
* Matter lists, the zip of a matter (direct download and the asynchronous `documents-zip` job, which carries `trashed_at` to the access check), chat context and attachments, tabular reviews, playbooks, client-profile facts and uploads skip it.
* MCP reads and `export_documents` skip it; `list_matter_trash` is the only MCP view of it (`get_matter_brief` only counts how many went there; `get_matter_timeline` lists the moves to it, restores and permanent deletions of a window, saying of the person only whether it was the asker).

Its bytes stay in storage and still count against the quota: **the Papelera frees no space**; deleting for good does.

## Who does what

| Action | Web | MCP | Who |
| --- | --- | --- | --- |
| Move to the Papelera | «Eliminar» on a matter's document is now «Mover a la papelera» | `remove_document` (`litt.write`) | Whoever can delete the document today (`canManageDocument`) |
| See the Papelera | matter tab «Papelera» (count + list) | `list_matter_trash` (`litt.read`) | Whoever can read the matter |
| Restore | «Restaurar» | `restore_document` (`litt.write`), within 30 days | Same as delete; goes back to its folder, or the top level if the folder is gone |
| Delete for good | «Eliminar definitivamente», **only from the Papelera** | none | Same as delete today (`canManageDocument`) and the app-wide auth gates, **plus the second factor when the person has one** (`requireMfaIfEnrolled`, see below) |

`DELETE /single-documents/:id` on a matter's document that is not in the Papelera answers `409 move_to_trash_first`. Library documents (no matter) are deleted as before.

## Second factor on permanent deletion (a class rule)

Owner decision 2026-12-06: **permanent destruction of document bytes** asks the second factor when the person has one (`requireMfaIfEnrolled`: an account that is enrolled and has not verified in this session gets `403 mfa_verification_required`; an account with no factor is not asked). Moving to the Papelera and restoring destroy nothing and never ask. This is security rule 1 in practice (AGENTS.md is not edited; the rule lives here and in `membershipStepUp.test.ts`).

Routes guarded (each carries `requireMfaIfEnrolled` ahead of its handler):

| Route | What it destroys |
| --- | --- |
| `DELETE /projects/:projectId/trash/:documentId` | «Eliminar definitivamente» from the Papelera |
| `DELETE /single-documents/:documentId` | a document and its files: one outside a matter (no Papelera), or one in a matter's Papelera (the web's delete) |
| `DELETE /single-documents/:documentId/versions/:versionId` | one version and its file |
| `DELETE /projects/:projectId/folders/:folderId` | a matter's folder with every document below it |
| `DELETE /projects/:projectId` | a whole matter with its documents |
| `DELETE /library/:kind/folders/:folderId` | a library folder with every document below it |
| `POST /library/:kind/documents/bulk-delete` | several library documents at once (a POST: the scan goes by what the handler reaches, not by verb or path) |
| `DELETE /skills/:skillId` | a skill with the documents attached to it |
| `DELETE /skills/:skillId/assets/:assetId` | a document attached to a skill |

Already guarded before: `DELETE /orgs/:orgId/archives/:archiveId` and `POST /orgs/:orgId/archives/delete` (departed members' archives, through `requireOrgMutation`), and the playbook source and playbook deletes.

Checked: there is **no «empty the Papelera» route**. There are two bulk deletes of documents: the library's `POST …/documents/bulk-delete` (guarded above) and the matter's multi-select, which moves to the Papelera or sends one request per document to the delete above. `DELETE /user/projects` («delete all my projects», privacy settings) was already guarded.

Left out, with reason: **account erasure** (`application/accounts/dataCleanup.ts`) has its own flow (the person types their email and, if enrolled, the second factor; a recorded request and a delay), and it is not a per-document action. The organization purge has no HTTP route that deletes (`DELETE /orgs/:orgId` and `/data/:kind` answer 405). Rollbacks that remove a document the same request just created (split, conversion, copies) are not a person deleting. `POST /single-documents/:id/versions/from-document` removes the source document after copying its content into a new version of the target, so the bytes survive; it is listed in `NOT_GUARDED` with that reason.

A connected application never deletes (no MCP tool calls these services; `mcp.catalog.test.ts` fails if one does).

**How a new route is caught.** (`DELETE /user/account` and `POST /playbooks/import` carry the guard and are watched like the rest; only `versions/from-document` is exempt.) `helpers/destroysBytes.ts` reads the backend source and finds every function that reaches a primitive deleting documents and their files (`deleteCollectionDocuments`, `deleteDocumentAndVersionFiles`, `captureInlineDocumentCleanup`, `deleteProjectsByIds`, `removePlaybookObjects`, or a direct delete of a `documents` row), then every registered route of any verb whose handler calls one of them. `membershipStepUp.test.ts` fails for each of those routes that lacks `requireMfaIfEnrolled` in the live router, unless it is in `NOT_GUARDED` with a reason; functions that only discard what their own operation just made are `ROLLBACK_ONLY` (not followed). The test also checks that the scan still finds the known routes, and that removing the guard of the bulk delete is reported. The scan follows `import { x as y }` and `export { x as y } from` aliases and the helpers declared inside a `.routes.ts`. Its known limit: a bare storage `deleteFile` is not a primitive (edits, conversions, staged uploads and cleanup jobs use it for their own scratch objects), so a route that deletes a document's bytes only that way is not found; review it by hand. Over HTTP, `integration/permanentDeleteStepUp.routes.test.ts` checks each route: refused at aal1 when enrolled, passes at aal2, not asked when not enrolled, and move and restore never asked.

**Web.** The API functions that call these routes go through `withStepUp` (`lib/stepUpRunner.ts`), and `MfaStepUpHost` (mounted once in `Providers`) shows the same code prompt as sharing (`useMfaStepUp`); after the code the delete is repeated and completes. No red error appears for a delete that only needs the code. The confirmation says that deleting frees the space and that LiTT asks for the code if two-step verification is on. Cancelling the prompt is the person's choice, not a failure: it ends the action as an AbortError (`stepUpCancelled`), which the notifier passes over in silence (it is the only failure the web notifier silences, by `isStepUpCancelled`, not by the name `AbortError`), so a real abort still reports as a failure. For a cancellation no toast and no error appear and the confirmation comes back. Test: `ProjectTrashView.stepUp.test.tsx`.

## The 30 days

**Nothing is emptied automatically** (AGENTS, Retention, TD-008). `TRASH_UNDO_DAYS = 30` is only the window in which a connected application can undo with one call and the web says «restaurar con un clic». After it the document stays in the Papelera, and can still be restored in LiTT, until a person deletes it. `documentsTrash.noAutoPurge.test.ts` fails if any source compares `trashed_at` with a date.

## Audit

Every move, restore and permanent delete writes an insert-only `audit_events` row (surface `web` or `mcp`) before the change. MCP calls also appear in `mcp_tool_calls` as usual.

## Files

`documents.trash.ts` (lifecycle), `projects.trash.ts` + routes (`GET /projects/:id/trash`, `POST /projects/:id/documents/:docId/trash|restore`, `DELETE /projects/:id/trash/:docId`), `mcp.tools.trash.ts`, `migrations/20261206_10_litt_matter_papelera.sql` (mirrored in `schema.sql`), frontend `ProjectTrashView.tsx` at `/projects/[id]/papelera`.

The rule is held by construction and by a scan: the access check's row type REQUIRES `trashed_at` (a caller that omits it does not compile), and `documentsTrash.readers.test.ts` fails for any source file that reads `documents` without `trashed_at` unless it is listed with a reason.

Tests: `documents.trash.test.ts`, `documentsTrash.readers.test.ts`, `documentsTrash.noAutoPurge.test.ts`, `mcp.tools.trash.test.ts`, `projects.trash.routes.test.ts`, `documents.trash.sql` (run by `documents.trash.postgres.test.ts` with `MIKE_TEST_POSTGRES_CONTAINER`).
