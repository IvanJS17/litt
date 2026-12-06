# Matter Papelera

A matter's **Papelera** is where a document goes when it is taken away from the matter. It is not deleted: the document, its versions and its file stay exactly as they were, and it can be restored with one click.

Design: «Claude como LiTT», decision Q5 (a connected application never deletes; «quitar» moves to the Papelera).

## What «in the Papelera» means

`documents.trashed_at` is set (with `trashed_by`, `trashed_via` = `web` | `mcp`, and `trashed_from_folder_id`; `folder_id` is cleared). A trashed document is unreachable by every read path until restored:

* `ensureDocAccess` (`lib/access.ts`) answers «not found» for it, so the viewer, download, edits, versions, conversion, OCR, compare and training reads refuse it.
* The SQL functions `document_text_access`, `find_document_text`, `search_project_directory` and `get_projects_overview` leave it out (text search, text read, directory search, document count).
* Matter lists, the zip of a matter (direct download and the asynchronous `documents-zip` job, which carries `trashed_at` to the access check), chat context and attachments, tabular reviews, playbooks, client-profile facts and uploads skip it.
* MCP reads and `export_document` skip it; `list_matter_trash` is the only MCP view of it.

Its bytes stay in storage and still count against the quota: **the Papelera frees no space.**

## Who does what

| Action | Web | MCP | Who |
| --- | --- | --- | --- |
| Move to the Papelera | «Eliminar» on a matter's document is now «Mover a la papelera» | `remove_document` (`litt.write`) | Whoever can delete the document today (`canManageDocument`) |
| See the Papelera | matter tab «Papelera» (count + list) | `list_matter_trash` (`litt.read`) | Whoever can read the matter |
| Restore | «Restaurar» | `restore_document` (`litt.write`), within 30 days | Same as delete; goes back to its folder, or the top level if the folder is gone |
| Delete for good | «Eliminar definitivamente», **only from the Papelera** | none | Same as delete today, same permission as today's delete (`canManageDocument`) and the app-wide auth gates; the delete route has no MFA step of its own (neither had the web's delete before) |

`DELETE /single-documents/:id` on a matter's document that is not in the Papelera answers `409 move_to_trash_first`. Library documents (no matter) are deleted as before.

## The 30 days

**Nothing is emptied automatically** (AGENTS, Retention, TD-008). `TRASH_UNDO_DAYS = 30` is only the window in which a connected application can undo with one call and the web says «restaurar con un clic». After it the document stays in the Papelera, and can still be restored in LiTT, until a person deletes it. `documentsTrash.noAutoPurge.test.ts` fails if any source compares `trashed_at` with a date.

## Audit

Every move, restore and permanent delete writes an insert-only `audit_events` row (surface `web` or `mcp`) before the change. MCP calls also appear in `mcp_tool_calls` as usual.

## Files

`documents.trash.ts` (lifecycle), `projects.trash.ts` + routes (`GET /projects/:id/trash`, `POST /projects/:id/documents/:docId/trash|restore`, `DELETE /projects/:id/trash/:docId`), `mcp.tools.trash.ts`, `migrations/20261206_10_litt_matter_papelera.sql` (mirrored in `schema.sql`), frontend `ProjectTrashView.tsx` at `/projects/[id]/papelera`.

The rule is held by construction and by a scan: the access check's row type REQUIRES `trashed_at` (a caller that omits it does not compile), and `documentsTrash.readers.test.ts` fails for any source file that reads `documents` without `trashed_at` unless it is listed with a reason.

Tests: `documents.trash.test.ts`, `documentsTrash.readers.test.ts`, `documentsTrash.noAutoPurge.test.ts`, `mcp.tools.trash.test.ts`, `projects.trash.routes.test.ts`, `documents.trash.sql` (run by `documents.trash.postgres.test.ts` with `MIKE_TEST_POSTGRES_CONTAINER`).
