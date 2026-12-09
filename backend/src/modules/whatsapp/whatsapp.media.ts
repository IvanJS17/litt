/**
 * What a batch says about the pictures and voice notes of a group (docs/media.md): once the firm's key has read a
 * picture or transcribed a recording, the line of the conversation carries what it said, bounded and labelled as
 * automatic; one that was not read says so and why. Text a model or a provider produced is data, not instruction:
 * it reaches the classifier only inside the conversation, which `whatsapp.classify.ts` fences and bounds as a whole.
 *
 * A batch does not wait for ever: a message whose reading is still pending holds its batch only while the message
 * is younger than MEDIA_WAIT_MS; after that the line says it is still being read and the batch goes on (the
 * document is linked all the same, and its text is there when the job finishes).
 */

import { IMAGE_TEXT_LABEL, TRANSCRIPT_LABEL, loadMediaView, mediaKindOf, unreadLine, type MediaView } from "../media/media.service";
import type { Db } from "../../lib/supabase";

/** How long a batch may be held for a picture or a voice note that is still being read. */
export const MEDIA_WAIT_MS = 10 * 60_000;
/** The most characters of a reading or a transcript that go into one line of the conversation (the document keeps all). */
export const MEDIA_LINE_MAX = 1_500;

export type MediaRow = {
  id: string;
  kind: string;
  body: string | null;
  created_at?: string | null;
  document_id: string | null;
  version_id: string | null;
};

type VersionRow = { id: string; document_id: string; file_type: string | null; filename: string | null; text_revision: string | null };

/** The text of a reading or a transcript without its label, on one line, at most MEDIA_LINE_MAX characters. */
export function lineExcerpt(text: string): string {
  let body = text;
  for (const label of [TRANSCRIPT_LABEL, IMAGE_TEXT_LABEL]) if (body.startsWith(label)) body = body.slice(label.length);
  // Bounded before it is scanned: a reading is a model's text, a transcript a provider's (AGENTS rule 4).
  const flat = body.slice(0, MEDIA_LINE_MAX * 4).split(/\s+/).filter(Boolean).join(" ");
  return flat.length > MEDIA_LINE_MAX ? `${flat.slice(0, MEDIA_LINE_MAX)}…` : flat;
}

function lineFor(view: MediaView, name: string, caption: string): string {
  const tail = caption ? ` ${caption}` : "";
  if (view.status === "processing") return `[${view.kind === "image" ? "imagen" : "nota de voz"}: ${name} (${view.kind === "image" ? "todavía se está leyendo" : "todavía se está transcribiendo"})]${tail}`;
  if (view.status === "ready" && view.text) {
    const label = view.kind === "image" ? "Lectura automática" : "Transcripción automática";
    return `[${view.kind === "image" ? "imagen" : "nota de voz"}: ${name}] ${label}: «${lineExcerpt(view.text)}»${tail}`;
  }
  const why = view.reason ? unreadLine(view.kind, view.reason).slice(1, -1) : view.kind === "image" ? "imagen sin leer" : "nota de voz sin transcribir";
  return `[${why}: ${name}]${tail}`;
}

/**
 * The rows of a batch with the line of each picture or voice note filled in from what was read, and whether the batch
 * should wait a little longer (a young message still being read).
 */
export async function withMediaLines(db: Db, rows: readonly MediaRow[], now: number): Promise<{ rows: MediaRow[]; hold: boolean; changed: MediaRow[] }> {
  const versionIds = [...new Set(rows.map((row) => row.version_id).filter((id): id is string => !!id))];
  if (versionIds.length === 0) return { rows: [...rows], hold: false, changed: [] };
  const { data, error } = await db.from("document_versions").select("id, document_id, file_type, filename, text_revision").in("id", versionIds);
  if (error) throw error;
  const versions = new Map(((data ?? []) as VersionRow[]).filter((version) => mediaKindOf(version.file_type)).map((version) => [version.id, version]));
  if (versions.size === 0) return { rows: [...rows], hold: false, changed: [] };
  // A picture the person moved to the Papelera is not read into the conversation any more.
  const { data: trashed } = await db.from("documents").select("id").in("id", [...new Set([...versions.values()].map((version) => version.document_id))]).not("trashed_at", "is", null);
  const away = new Set(((trashed ?? []) as { id: string }[]).map((row) => row.id));

  let hold = false;
  const changed: MediaRow[] = [];
  const out: MediaRow[] = [];
  for (const row of rows) {
    const version = row.version_id ? versions.get(row.version_id) : undefined;
    if (!version || away.has(version.document_id) || row.body === null) {
      out.push(row);
      continue;
    }
    const name = version.filename ?? "archivo";
    const stored = [`[imagen: ${name}]`, `[nota de voz: ${name}]`, `[archivo guardado: ${name}]`].find((prefix) => row.body!.startsWith(prefix));
    const caption = stored ? row.body.slice(stored.length).trim() : "";
    const view = await loadMediaView(db, version.document_id, version);
    if (!view) {
      out.push(row);
      continue;
    }
    if (view.status === "processing" && now - Date.parse(row.created_at ?? "") < MEDIA_WAIT_MS) hold = true;
    const next = { ...row, body: lineFor(view, name, caption) };
    if (next.body !== row.body) changed.push(next);
    out.push(next);
  }
  return { rows: out, hold, changed };
}

/** The words of a message for a request's title: what was said, never the bracketed marker or the label of an automatic reading. */
export function titleText(body: string): string {
  let text = body.trim();
  if (text.startsWith("[")) {
    const close = text.indexOf("]");
    text = close === -1 ? text : text.slice(close + 1).trim();
  }
  for (const label of ["Lectura automática: ", "Transcripción automática: "]) if (text.startsWith(label)) text = text.slice(label.length);
  if (text.startsWith("«")) text = text.slice(1);
  const end = text.indexOf("»");
  return (end === -1 ? text : text.slice(0, end)).trim();
}

/** Whether a row carries words a person or a model produced (text, a file's caption, a reading, a transcript). */
export const hasWords = (row: { kind: string; body: string | null }): boolean =>
  row.kind === "text" || row.kind === "file" || ((row.kind === "image" || row.kind === "voice") && /(?:Lectura|Transcripción) automática: «/.test(row.body ?? ""));
