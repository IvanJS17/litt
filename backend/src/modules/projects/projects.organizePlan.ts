// Organizing a matter's files: the pure part. A plan is a list of operations
// (create a folder, move or rename a folder, move or rename a document) checked
// against a snapshot of the matter's tree, rendered as lines a person can read,
// hashed so that what was shown is what is applied, and a deterministic way to
// propose one from file names. Nothing here reads a table, calls a model or
// deletes anything: there is no delete operation.

import { createHash } from "node:crypto";
import { z } from "zod";

export type TreeFolder = { id: string; name: string; parent_folder_id: string | null; system_kind: string | null };
export type TreeDoc = { id: string; filename: string; file_type: string | null; folder_id: string | null; created_at: string | null };
export type Tree = { folders: TreeFolder[]; documents: TreeDoc[]; indexDocumentId: string | null };

/** A folder a plan creates is named by a `ref` ("new1"); later operations may point at it. */
export type Op =
    | { op: "create_folder"; ref: string; name: string; parent: string | null }
    | { op: "move_folder"; folder_id: string; to: string | null }
    | { op: "rename_folder"; folder_id: string; name: string }
    | { op: "move_document"; document_id: string; to: string | null }
    | { op: "rename_document"; document_id: string; filename: string };

export const MAX_PLAN_OPS = 200;

const itemId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "an id as returned by list_matter_tree");
/** A folder of the matter by id, a folder this plan creates by its ref (new1), or null for the top level. */
const placeId = z
    .string()
    .regex(/^(new\d{1,3}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, "a folder id, a ref like new1, or null")
    .nullable();
const nameText = z.string().min(1).max(400);

/** One operation as a caller may write it. There is no delete. */
export const operationSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("create_folder"), ref: z.string().regex(/^new\d{1,3}$/), name: nameText, parent: placeId.default(null) }),
    z.object({ op: z.literal("move_folder"), folder_id: itemId, to: placeId }),
    z.object({ op: z.literal("rename_folder"), folder_id: itemId, name: nameText }),
    z.object({ op: z.literal("move_document"), document_id: itemId, to: placeId }),
    z.object({ op: z.literal("rename_document"), document_id: itemId, filename: nameText }),
]);
export const operationsSchema = z.array(operationSchema).min(1).max(MAX_PLAN_OPS);
export const MAX_FOLDER_DEPTH = 8;
const MAX_NAME_CHARS = 200;
const REF = /^new\d{1,3}$/;

export const INDEX_FILENAME = "00 - Índice del asunto.md";
export const UNCLASSIFIED_FOLDER_NAME = "Por clasificar";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** What a plan is judged against: names and places, never content; the index document is not part of it. */
export function treeHash(tree: Tree): string {
    const folders = [...tree.folders].sort(byId).map((f) => [f.id, f.name, f.parent_folder_id]);
    const documents = tree.documents
        .filter((d) => d.id !== tree.indexDocumentId)
        .sort(byId)
        .map((d) => [d.id, d.filename, d.folder_id]);
    return sha(JSON.stringify({ folders, documents }));
}

export const planHash = (ops: readonly Op[]): string => sha(JSON.stringify(ops));

export type PlanItem =
    | { op: "create_folder"; ref: string; name: string; parent: string | null }
    | { op: "move_folder" | "move_document"; id: string; from: string | null; to: string | null }
    | { op: "rename_folder" | "rename_document"; id: string; from: string; to: string };

export type PlanCheck =
    | { ok: true; items: PlanItem[] }
    | { ok: false; code: string; detail: string };

const refuse = (code: string, detail: string): PlanCheck => ({ ok: false, code, detail });
const nameKey = (name: string) => name.trim().normalize("NFC").toLocaleLowerCase("es");
const codePoints = (text: string) => [...text.trim()].length;

/**
 * Walk the operations over a copy of the tree and say what each would do,
 * or why the plan cannot be applied. The same walk is run again when the plan
 * is applied, against the tree as it is then.
 */
export function validatePlan(tree: Tree, ops: readonly Op[]): PlanCheck {
    if (ops.length === 0) return refuse("plan_empty", "The plan has no operations.");
    if (ops.length > MAX_PLAN_OPS)
        return refuse("plan_too_large", `A plan holds at most ${MAX_PLAN_OPS} operations; split it in parts.`);

    const folders = new Map(tree.folders.map((f) => [f.id, { name: f.name, parent: f.parent_folder_id }]));
    const docs = new Map(tree.documents.map((d) => [d.id, { filename: d.filename, folder: d.folder_id }]));
    const items: PlanItem[] = [];

    const known = (folderId: string | null) => folderId === null || folders.has(folderId);
    const depthOf = (folderId: string | null): number => {
        let depth = 0;
        for (let cursor = folderId; cursor !== null && depth <= MAX_FOLDER_DEPTH + 1; depth++) cursor = folders.get(cursor)?.parent ?? null;
        return depth;
    };
    const subtreeDepth = (rootId: string): number => {
        const children = new Map<string, string[]>();
        for (const [fid, f] of folders) if (f.parent) children.set(f.parent, [...(children.get(f.parent) ?? []), fid]);
        const down = (fid: string, seen: Set<string>): number =>
            1 + Math.max(0, ...(children.get(fid) ?? []).filter((c) => !seen.has(c)).map((c) => down(c, new Set(seen).add(c))));
        return down(rootId, new Set([rootId]));
    };
    const siblingTaken = (parent: string | null, name: string, except?: string) =>
        [...folders].some(([fid, f]) => fid !== except && f.parent === parent && nameKey(f.name) === nameKey(name));
    const validName = (name: unknown): name is string => typeof name === "string" && codePoints(name) >= 1 && codePoints(name) <= MAX_NAME_CHARS;

    for (const op of ops) {
        switch (op.op) {
            case "create_folder": {
                if (!REF.test(op.ref ?? "") || folders.has(op.ref)) return refuse("invalid_operation", "A new folder needs its own ref, like new1.");
                if (!validName(op.name)) return refuse("invalid_name", `A folder name has 1 to ${MAX_NAME_CHARS} characters.`);
                if (!known(op.parent ?? null)) return refuse("not_found", "A folder of the plan was not found in this matter.");
                if (siblingTaken(op.parent ?? null, op.name))
                    return refuse("duplicate_name", `There is already a folder named «${op.name.trim()}» there: use it instead of creating another.`);
                if (depthOf(op.parent ?? null) + 1 > MAX_FOLDER_DEPTH) return refuse("too_deep", `Folders go ${MAX_FOLDER_DEPTH} levels deep at most.`);
                folders.set(op.ref, { name: op.name.trim(), parent: op.parent ?? null });
                items.push({ op: "create_folder", ref: op.ref, name: op.name.trim(), parent: op.parent ?? null });
                break;
            }
            case "move_folder": {
                const current = folders.get(op.folder_id);
                if (!current || !known(op.to ?? null)) return refuse("not_found", "A folder of the plan was not found in this matter.");
                for (let cursor = op.to ?? null, steps = 0; cursor !== null; cursor = folders.get(cursor)?.parent ?? null, steps++)
                    if (cursor === op.folder_id || steps > 100) return refuse("folder_cycle", "A folder cannot be moved into itself or into one of its own subfolders.");
                if (depthOf(op.to ?? null) + subtreeDepth(op.folder_id) > MAX_FOLDER_DEPTH) return refuse("too_deep", `Folders go ${MAX_FOLDER_DEPTH} levels deep at most.`);
                if (siblingTaken(op.to ?? null, current.name, op.folder_id))
                    return refuse("duplicate_name", `There is already a folder named «${current.name}» there.`);
                items.push({ op: "move_folder", id: op.folder_id, from: current.parent, to: op.to ?? null });
                current.parent = op.to ?? null;
                break;
            }
            case "rename_folder": {
                const current = folders.get(op.folder_id);
                if (!current) return refuse("not_found", "A folder of the plan was not found in this matter.");
                if (!validName(op.name)) return refuse("invalid_name", `A folder name has 1 to ${MAX_NAME_CHARS} characters.`);
                if (siblingTaken(current.parent, op.name, op.folder_id)) return refuse("duplicate_name", `There is already a folder named «${op.name.trim()}» there.`);
                items.push({ op: "rename_folder", id: op.folder_id, from: current.name, to: op.name.trim() });
                current.name = op.name.trim();
                break;
            }
            case "move_document": {
                if (op.document_id === tree.indexDocumentId) return refuse("index_protected", "The matter's index document is generated by LiTT and stays where it is.");
                const current = docs.get(op.document_id);
                if (!current || !known(op.to ?? null)) return refuse("not_found", "A document or folder of the plan was not found in this matter.");
                items.push({ op: "move_document", id: op.document_id, from: current.folder, to: op.to ?? null });
                current.folder = op.to ?? null;
                break;
            }
            case "rename_document": {
                if (op.document_id === tree.indexDocumentId) return refuse("index_protected", "The matter's index document is generated by LiTT and keeps its name.");
                const current = docs.get(op.document_id);
                if (!current) return refuse("not_found", "A document of the plan was not found in this matter.");
                if (!validName(op.filename)) return refuse("invalid_name", `A file name has 1 to ${MAX_NAME_CHARS} characters.`);
                items.push({ op: "rename_document", id: op.document_id, from: current.filename, to: op.filename.trim() });
                current.filename = op.filename.trim();
                break;
            }
            default:
                return refuse("invalid_operation", "That operation does not exist: a plan can only create folders and move or rename items.");
        }
    }
    return { ok: true, items };
}

// ---------------------------------------------------------------------------
// Reading a plan
// ---------------------------------------------------------------------------

/** One numbered line per operation, naming items as the person knows them. */
export function renderPlan(tree: Tree, ops: readonly Op[]): string {
    const folderNames = new Map(tree.folders.map((f) => [f.id, f.name]));
    const docNames = new Map(tree.documents.map((d) => [d.id, d.filename]));
    for (const op of ops) if (op.op === "create_folder") folderNames.set(op.ref, op.name.trim());
    const where = (id: string | null) => (id === null ? "the top level" : `«${folderNames.get(id) ?? "?"}»`);
    return ops
        .map((op, i) => {
            const n = i + 1;
            switch (op.op) {
                case "create_folder":
                    return `${n}. Create folder «${op.name.trim()}» ${op.parent === null ? "at the top level" : `inside ${where(op.parent)}`}`;
                case "move_folder":
                    return `${n}. Move folder «${folderNames.get(op.folder_id) ?? "?"}» to ${where(op.to)}`;
                case "rename_folder":
                    return `${n}. Rename folder «${folderNames.get(op.folder_id) ?? "?"}» to «${op.name.trim()}»`;
                case "move_document":
                    return `${n}. Move «${docNames.get(op.document_id) ?? "?"}» to ${where(op.to)}`;
                case "rename_document": {
                    const was = docNames.get(op.document_id) ?? "?";
                    docNames.set(op.document_id, op.filename.trim());
                    return `${n}. Rename «${was}» to «${op.filename.trim()}»`;
                }
                default:
                    return `${n}. (unknown operation)`;
            }
        })
        .join("\n");
}

// ---------------------------------------------------------------------------
// The rules: a proposal from file names, with no model
// ---------------------------------------------------------------------------

const fold = (text: string) =>
    text
        .normalize("NFD")
        .replace(/\p{M}+/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();

/** In order: the first category with a word that starts with one of its stems wins. */
const CATEGORIES: readonly { folder: string; stems: readonly string[]; types?: readonly string[] }[] = [
    { folder: "Poderes y representación", stems: ["poder", "poderes", "mandato", "representacion"] },
    { folder: "Notificaciones y acuses", stems: ["notificacion", "acuse", "emplazamiento", "citatorio", "cedula"] },
    { folder: "Demanda y contestación", stems: ["demanda", "contestacion", "reconvencion", "promocion", "apelacion", "amparo"] },
    { folder: "Resoluciones y acuerdos", stems: ["sentencia", "autos", "resolucion", "laudo", "proveido", "acuerdo", "oficio"] },
    { folder: "Contratos", stems: ["contrato", "convenio", "adenda", "addendum", "confidencialidad"] },
    { folder: "Pruebas", stems: ["prueba", "pruebas", "pericial", "testimonial", "evidencia"] },
    { folder: "Facturas y pagos", stems: ["factura", "cfdi", "recibo", "pago", "comprobante"] },
    { folder: "Correspondencia", stems: ["correo", "email", "carta"], types: ["eml", "msg"] },
];

function categoryOf(filename: string, fileType: string | null): string | null {
    const words = fold(filename).split(" ");
    for (const c of CATEGORIES) {
        if (c.types && fileType && c.types.includes(fileType.toLowerCase())) return c.folder;
        if (words.some((w) => c.stems.some((s) => w.startsWith(s)))) return c.folder;
    }
    return null;
}

/**
 * Where a messy matter's loose files would go, by their names: documents at the
 * top level or in «Por clasificar» whose name says what they are. A folder with
 * the category's name at the top level is reused; otherwise one is created.
 * What no rule recognizes stays where it is. Deterministic: same tree, same plan.
 */
export function rulePlan(tree: Tree): Op[] {
    const unclassified = new Set(tree.folders.filter((f) => f.system_kind === "unclassified").map((f) => f.id));
    const top = new Map(tree.folders.filter((f) => f.parent_folder_id === null).map((f) => [nameKey(f.name), f.id]));
    const candidates = tree.documents
        .filter((d) => d.id !== tree.indexDocumentId && (d.folder_id === null || unclassified.has(d.folder_id)))
        .sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : byId(a, b)));
    const creates: Op[] = [];
    const moves: Op[] = [];
    const target = new Map<string, string>();
    for (const d of candidates) {
        const folder = categoryOf(d.filename, d.file_type);
        if (!folder) continue;
        let to = top.get(nameKey(folder)) ?? target.get(folder);
        if (!to) {
            to = `new${creates.length + 1}`;
            target.set(folder, to);
            creates.push({ op: "create_folder", ref: to, name: folder, parent: null });
        }
        if (d.folder_id !== to) moves.push({ op: "move_document", document_id: d.id, to });
    }
    return [...creates, ...moves];
}

// ---------------------------------------------------------------------------
// The index document
// ---------------------------------------------------------------------------

const escapeMd = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/([\\`*_[\]<>|#])/g, "\\$1");
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");
const nameOrder = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);

/**
 * The matter's index, as Markdown, from names, types and dates only: no text
 * of any document, and no model. The same tree and the same day give the same text.
 */
export function renderMatterIndex(
    tree: Tree,
    meta: { matterName: string; matterNumber: string | null; now: Date },
): string {
    const documents = tree.documents.filter((d) => d.id !== tree.indexDocumentId);
    const children = new Map<string | null, TreeFolder[]>();
    for (const f of tree.folders) children.set(f.parent_folder_id, [...(children.get(f.parent_folder_id) ?? []), f]);
    const docsIn = new Map<string | null, TreeDoc[]>();
    for (const d of documents) docsIn.set(d.folder_id, [...(docsIn.get(d.folder_id) ?? []), d]);

    const lines: string[] = [];
    const docLine = (d: TreeDoc, pad: string) =>
        `${pad}- ${escapeMd(d.filename)}${d.file_type ? ` (${escapeMd(d.file_type.toUpperCase())})` : ""}, agregado ${day(d.created_at)}`;
    const walk = (parent: string | null, depth: number, seen: Set<string>) => {
        const pad = "  ".repeat(depth);
        for (const f of (children.get(parent) ?? []).sort((a, b) => nameOrder(a.name, b.name))) {
            if (seen.has(f.id)) continue;
            const count = (docsIn.get(f.id) ?? []).length;
            lines.push(`${pad}- **${escapeMd(f.name)}**${count ? ` (${count})` : ""}`);
            for (const d of (docsIn.get(f.id) ?? []).sort((a, b) => nameOrder(a.filename, b.filename))) lines.push(docLine(d, `${pad}  `));
            walk(f.id, depth + 1, new Set(seen).add(f.id));
        }
    };
    walk(null, 0, new Set());
    for (const d of (docsIn.get(null) ?? []).sort((a, b) => nameOrder(a.filename, b.filename))) lines.push(docLine(d, ""));

    return [
        `# Índice del asunto: ${escapeMd(meta.matterName)}`,
        "",
        "> Generado por LiTT sin inteligencia artificial, solo con los nombres, tipos y fechas de las carpetas y los documentos. No lo edites: se vuelve a generar cada vez que cambia el orden del asunto, y la versión anterior se conserva en el historial.",
        "",
        ...(meta.matterNumber ? [`Número de asunto: ${escapeMd(meta.matterNumber)}`] : []),
        `Actualizado: ${meta.now.toISOString().slice(0, 10)}`,
        `Carpetas: ${tree.folders.length}. Documentos: ${documents.length}.`,
        "",
        "## Contenido",
        "",
        ...(lines.length ? lines : ["_El asunto aún no tiene documentos._"]),
        "",
    ].join("\n");
}
