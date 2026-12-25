# Organizing a matter's files

A person can ask LiTT's project chat, or Claude (or another connected application), to put a matter's files in
order: create folders and subfolders, move and rename documents, put a generated document in the right folder,
sort a messy uploaded case file and keep a README-like index. Both go through the same service
(`backend/src/modules/projects/projects.organize.ts`), the web's own folder and document services, and the same
permission, so the web, the chat and Claude cannot disagree.

## What can be done

| | In the project chat | Connected application |
| --- | --- | --- |
| See the tree | `list_matter_tree` | `list_matter_tree` |
| New folder | `create_folder` | `create_folder` |
| Move, rename | `move_documents`, `rename_document` | same names |
| Order a case file | `propose_organization` → `apply_organization` | same names |
| Put the last change back | `undo_last_organization` | same name |
| Put a generated document in a folder | `folder_id` of `generate_docx`, `generate_excel`, `generate_ppt` | `folder_id` of `create_note_document` |

There is no tool, operation or plan step that deletes a document or a folder. Deleting a folder deletes what is in
it (a web action); it is not offered here. Undo does not delete the folders a plan created.

## A plan, one confirmation, apply, undo

1. `propose_organization` writes nothing. Without `operations` LiTT proposes by file name
   (`projects.organizePlan.ts`: demanda, contrato, acuse, sentencia…) for the documents loose at the top level or in
   «Por clasificar», reusing a top-level folder of the same name or creating it; what no rule recognizes stays. With
   `operations` the caller's own plan is checked against the matter. It answers with numbered lines, the operations
   and a `confirm_token` (10 minutes).
2. The assistant shows the plan and asks. The confirmation is the person's answer in the same chat; they never
   leave it.
3. `apply_organization` brings the same operations and the token. The server checks the token (person,
   connection or conversation, matter, hash of the operations, hash of the tree it was shown on) and runs the
   plan again against the tree as it is. A plan that is not the one shown is `plan_changed`; a tree that changed is
   `plan_stale` (409); in both nothing is written. If a step fails the earlier ones are put back.
4. Every applied change (a plan, or a small move or rename) is one row of `matter_organization_ledger`
   (insert-only): who, from chat or MCP, the hash of the plan, the hash of the tree before and after, and each
   item by real id with where it was and where it went. It holds ids and names, never document text.
5. `undo_last_organization` reverts the last change that was not undone. An item is put back only if it is still
   where the ledger left it; the others are reported and not touched. An undo is a ledger row too.

Limits: 200 operations per plan, folders 8 levels deep, names 1 to 200 characters, no repeated sibling folder name.
The tree hash leaves out the index document, so rewriting it never makes a plan stale.

## «Por clasificar»

A file a connected application uploads to a matter with no folder named (`request_document_upload`) lands in the
matter's «Por clasificar» folder (created the first time, only for a person who may add files;
`project_subfolders.system_kind = 'unclassified'`, one per matter by a unique index). Documents that already exist
stay where they are, and a folder the client chose is respected. Uploads made in the web app keep their own
destination: a person who drops a file at a matter's top level still finds it there. Nothing moves out of
«Por clasificar» on its own: the assistant offers the plan in the next chat and the person confirms it.

## The matter's index

One Markdown document per matter, `00 - Índice del asunto.md`, at the top level (`projects.index_document_id`).
It is written by `renderMatterIndex` from folder names, file names, types and dates, with no model and no document
text, and says so at its top. It is rewritten (a new version, `source = 'generated'`), only when the tree changed
(`projects.index_tree_hash`), after a plan, a move, a rename, an undo, a created folder, a move into or out of the
Papelera, and:

* once when an upload session that created documents in the matter ends as `completed` (the web and connected
  applications, in the name of the uploader);
* after a connected application's `create_note_document`, `convert_document`, `compare_documents` or
  `create_split_documents` made a document in the matter, or `update_note_document` rewrote a note of it.

A rewrite that loses the race to another one is left to the other and not reported. Like any version it carries the
pasante seal of the person it is written for, and one made from a held index stays held (docs/training.md). It is out of
every plan: it cannot be moved or renamed through these tools, and a manual edit is overwritten by the next
rewrite (the earlier text stays in the versions). The index is stored bytes, so it asks the storage limit like any
note (`requireStorageRoom` in `storeDerivedDocument`); if it cannot be written the change that asked for it is not
undone, and the next change tries again.

## Permissions

`docs.organize`: editor and above. A viewer is refused (403 on the web, `forbidden` in tools), a person who cannot
open the matter gets `not_found`, a private matter is only its members'. A person in training (any stage) gets no writing tool in the
chat (`allowOrganizeWrites`, from the project's training stage; the tree is still offered) or by MCP (`training_stage_refused`). A subagent is never given the writing tools.
No second factor: moving a folder is outside AGENTS rule 1.

## Not done yet

* Uploads made in the web app do not go to «Por clasificar» (they would hide new files inside a folder for everyone
  who uses the matter); extending it there is an owner decision and one call.
* The index is not rewritten when a document arrives by e-mail or WhatsApp, or is made by LiTT's assistant or by a web
  action other than an upload (a note, a conversion, a comparison, a split); it follows the next of the events above
  (docs/followups.md).
* The assistant offers the plan when asked; a reminder when «Por clasificar» is not empty is a prompt change.
* The web chat shows the plan as the assistant's text; a card with an Apply button is a frontend slice.
