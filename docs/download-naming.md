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

- The extension is the stored name's: a final dot and one to six letters or digits, one letter at least. Any other
  ending is part of the name (`Acuerdo v1.2` leaves as `Acuerdo v1.2_V2`).
- Cleaned text loses the characters a file name cannot contain, has single spaces, no spaces or dots at its ends, and
  adds at most 60 characters.
- An element with nothing to say is left out, with its separator.
- A name is at most 200 characters: the document's own name is shortened, not what LiTT adds. Only when the added
  elements alone pass the limit is the end cut.

The server builds it in `backend/src/lib/downloadNaming.ts`, the settings example in
`frontend/src/app/lib/downloadNaming.ts`; [`packages/download-naming`](../packages/download-naming/README.md) holds
the two to the same output.

## Where it applies

Three rules:

- **The server names what leaves, as it leaves.** The web uses the served name; it never builds one or reuses an older
  one. One exception: «Descargar» on an open Word or PowerPoint document uses the stored name the view was opened with
  when the served one cannot be read (an error, or no answer in 10 seconds), so that a download never fails for want of
  a name.
- **Inside LiTT nothing takes that name.** A playbook that copies a saved document, as a source or to import it, keeps
  the stored name.
- **A file that comes into an existing document does not rename it.** A new version (an edit, an upload, or a copy of
  another document) keeps the name the document shows, its current version's, and a replaced file keeps that version's
  name; in both the extension is that of the file that came. «Renombrar» changes a name: an ending a person writes
  counts as its extension only when it is a file type LiTT stores or the one the document has, and the name is then
  stored as written (`Renamed.docx` on a PDF stays `Renamed.docx`); with any other ending the document keeps its own
  extension (`Acuerdo v1.2` on a Word document is stored as `Acuerdo v1.2.docx`). The upload of a new version
  still accepts a name in its destination and does not read it: a page or a Word pane opened before this rule sends
  one.

The outputs are the inline view and raw file of a document, its signed download link, every `/download/<token>` link
(chat cards, tracked changes, generated files, playbook reviews, including links written before), ZIP downloads
(direct, queued and «Descargar todo»), «Descargar» on a Word or PowerPoint document open in the web, and
`export_documents` (a name asked for wins). A request reads a workspace's convention once, and matter and authorship
data only when the convention uses them.

## Limits

- Unsaved changes downloaded from an open Word document leave under the name of the version they started from.
- A viewer that was opened on the current version, with no version chosen, names a download after the version that is
  current at the click, even if it has not loaded it yet.
- A standalone preview (a playbook source, a catalog story) is no version of a document: it keeps its own name.
- A stored name that ends in a dot and up to six letters or digits that are no file type (`Informe.final`, with no
  `.docx` after it) is read as having that extension, and leaves as `Informe_V2.final`. The next version that comes in
  as a file (an upload or a copy) adds the extension (`Informe.final.docx`).

## What it does not name

Files LiTT makes on request that are not a version of a document carry their own name, for example:

- the retainer report (`reporte-iguala-<date>.docx`);
- the PDF of a document summary;
- the spreadsheet exported from a tabular review (`<review title>.xlsx`);
- a zip itself (`documents.zip`); the documents inside it do follow the convention.

The approved review report is also stored as a document version, but fetched from its own route
(`GET …/review/approved-report`) it keeps its fixed name, `Informe de revision humana.docx`.

## API

`GET` / `PUT /user/download-naming` and `GET` / `PUT /orgs/:orgId/download-naming`. `PUT` takes `{ "naming": {…} }`;
`{ "naming": null }` restores the included one. Any member reads the firm's. Saving or restoring the firm's writes
`org.download_naming.updated` / `.reset` in the audit log, with the saved convention.

Stored in `user_profiles.download_naming` and `organizations.download_naming` (migration
`20261226_01_litt_download_naming.sql`).
