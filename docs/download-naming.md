# File name convention

**Status:** built; no flag. Deployment state is in [PROJECT_STATUS.md](PROJECT_STATUS.md).

Each workspace says how the files that leave LiTT are named. A firm's space uses the firm's convention, set in
«Ajustes del despacho → Nombres de archivo» (owners and administrators; asks for the second factor when the account
has one). The personal space uses the convention of the person acting, set in «Ajustes → Nombres de archivo». A
personal convention never applies in a firm's space, nor the firm's in the personal one.

## The convention

```json
{ "elements": ["document", "version"], "separator": "_", "date": "DDMMYYYY" }
```

- `elements`: in order, each at most once, `document` always among them: `matter_number`, `matter_name`, `document`,
  `version`, `date`, `label`, `initials`.
- `separator`: `_`, `-` or a space.
- `date`: `DDMMYYYY`, `YYYY-MM-DD`, `YYYYMMDD` or `DD-MM-YYYY`.

Nothing saved means the included convention, the one shown above. The screen offers ready-made options and a custom
one; what is stored is always the convention, never an option's id.

| Option | Example |
| --- | --- |
| Name | `Contrato de servicios.docx` |
| Name and version (included) | `Contrato de servicios_V3.docx` |
| Name, version and date | `Contrato de servicios_V3_26122026.docx` |
| Date, name and version | `2026-12-26_Contrato de servicios_V3.docx` |
| Matter, name, version and date | `Alfa_Contrato de servicios_V3_26122026.docx` |

## How a name is built

| Element | From | Rule |
| --- | --- | --- |
| `document` | the version's stored file name, without its extension | Kept as it is; with no name, `Untitled document` |
| `version` | the version number | `V<n>` from 2 on; version 1 has none |
| `date` | when the version was made | The day in Mexico City. It is the version's date, so a file always leaves with the same name |
| `label` | the version's label | Cleaned (below) |
| `matter_number`, `matter_name` | the matter | Cleaned; nothing outside a matter |
| `initials` | the visible name of who wrote the version | First letter of each word, up to 4; never from the email address |

- The extension is the stored name's.
- Cleaned text loses the characters a file name cannot contain, has single spaces, no spaces or dots at its ends, and
  adds at most 60 characters.
- An element with nothing to say is left out, with its separator.
- A name is at most 200 characters: the document's own name is shortened, not what LiTT adds. Only when the added
  elements alone pass the limit is the end cut.

The server builds it in `backend/src/lib/downloadNaming.ts`, the settings example in
`frontend/src/app/lib/downloadNaming.ts`; [`packages/download-naming`](../packages/download-naming/README.md) holds
the two to the same output.

## Where it applies

The inline view and raw file of a document, its signed download link, ZIP downloads (direct, queued and «Descargar
todo»), the download links answered when a tracked change is accepted or rejected, and `export_documents` (a name
asked for wins). A saved document copied into a playbook, as a source or to import it, takes that same name too. Each
request reads a workspace's convention once, and matter and authorship data only when the convention uses them.

It does **not** reach these, which keep the stored name: the download cards of the assistant's chat, the download
button of a Word or PowerPoint document open in the web (both name the file in the browser), and the links the
assistant and a playbook review write for the files they make.

## API

`GET` / `PUT /user/download-naming` and `GET` / `PUT /orgs/:orgId/download-naming`. `PUT` takes `{ "naming": {…} }`;
`{ "naming": null }` restores the included one. Any member reads the firm's. Saving or restoring the firm's writes
`org.download_naming.updated` / `.reset` in the audit log, with the saved convention.

Stored in `user_profiles.download_naming` and `organizations.download_naming` (migration
`20261226_01_litt_download_naming.sql`).
