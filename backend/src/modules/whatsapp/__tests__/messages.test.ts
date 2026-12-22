import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[] }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
}));
const reported = vi.hoisted(() => ({ errors: [] as unknown[] }));
vi.mock("../../../lib/observability/report", () => ({ reportError: (error: unknown) => void reported.errors.push(error) }));
vi.mock("../../../lib/aiCallUsage", () => ({ recordAiCallUsage: vi.fn(async () => {}), estimateCostUsd: () => null, meteredCompletion: vi.fn() }));

import { createIntakeRequest } from "../../requests/requests.service";
import { createBatchRunner } from "../whatsapp.batch";
import { createIngest } from "../whatsapp.ingest";
import { WhatsappManager } from "../whatsapp.manager";
import { createWhatsappSink } from "../whatsapp.sink";
import type { WaIncoming } from "../whatsapp.shared";
import { BATCH_MAX_MESSAGES, BATCH_QUIET_MS } from "../whatsapp.shared";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "../../../lib/documentTypes";
import { conversationFilename } from "../../documents/documents.whatsapp";
import { OWNER, ORG, clock, fakeTransport, seedProjects, world } from "./world";

const IGUALA = "120363111@g.us";
const ASUNTO = "120363222@g.us";
const LOOSE = "120363333@g.us";

let db: ReturnType<typeof world>;
let transport: ReturnType<typeof fakeTransport>;
let P: Awaited<ReturnType<typeof seedProjects>>["P"];
let M: Awaited<ReturnType<typeof seedProjects>>["M"];
let wallClock = 0;

/** The documents module, in memory: what the sink and the batch ask of it, with what it would answer. */
const documents = {
  files: [] as { filename: string; bytes: Buffer; projectId: string }[],
  days: new Map<string, string>(),
  versions: [] as { documentId: string; versionId: string; text: string }[],
  full: false,
  async store(_db: unknown, args: { filename: string; bytes: Buffer; projectId: string; fileType: string }) {
    if (documents.full) return { ok: false as const, kind: "unprocessable" as const, detail: "full", code: "storage_quota_exceeded" };
    documents.files.push({ filename: args.filename, bytes: args.bytes, projectId: args.projectId });
    const documentId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    db.tables.documents!.push({ id: documentId, project_id: args.projectId });
    db.tables.document_versions!.push({ id: versionId, document_id: documentId });
    return { ok: true as const, data: { document_id: documentId, version_id: versionId, filename: args.filename } };
  },
  async append(_db: unknown, args: { documentId: string | null; title: string; addition: string; projectId: string }) {
    const known = args.documentId && documents.versions.some((version) => version.documentId === args.documentId);
    const documentId = known ? args.documentId! : crypto.randomUUID();
    const before = known ? documents.versions.filter((version) => version.documentId === documentId).at(-1)!.text : "";
    const versionId = crypto.randomUUID();
    documents.versions.push({ documentId, versionId, text: before + args.addition });
    const document = db.tables.documents!.find((row) => row.id === documentId);
    if (document) document.current_version_id = versionId;
    else db.tables.documents!.push({ id: documentId, project_id: args.projectId, filename: args.title, current_version_id: versionId });
    db.tables.document_versions!.push({ id: versionId, document_id: documentId });
    return { ok: true as const, data: { document_id: documentId, version_id: versionId, filename: args.title, created: !known } };
  },
};

const storage = { on: true };
const triage = vi.fn();
const documentTriage = vi.fn();
const classify = vi.fn();
const channelGate = vi.fn();
const sinkOf = () => createWhatsappSink({ db: db.db, store: documents.store as never, now: () => wallClock, storage: () => storage.on });
const runner = () =>
  createBatchRunner({ db: db.db, now: () => wallClock, append: documents.append as never, classify, triage, documentTriage, channelGate, storage: () => storage.on });

const textMessage = (chat: string, id: string, text: string, extra: Record<string, unknown> = {}) => ({
  chatJid: chat,
  fromMe: false,
  raw: { key: { remoteJid: chat, id, fromMe: false, participant: "5215500000001@s.whatsapp.net" }, pushName: "Cliente Prueba", messageTimestamp: Math.floor(wallClock / 1000), message: { conversation: text }, ...extra },
});
const fileMessage = (chat: string, id: string, fileName: string, length: number, bytes: Buffer | null) => ({
  chatJid: chat,
  fromMe: false,
  raw: { key: { remoteJid: chat, id, fromMe: false, participant: "5215500000001@s.whatsapp.net" }, pushName: "Cliente Prueba", messageTimestamp: Math.floor(wallClock / 1000), message: { documentMessage: { fileName, fileLength: length, mimetype: "application/pdf" } } },
  download: async () => bytes,
});
const imageMessage = (chat: string, id: string) => ({
  chatJid: chat,
  fromMe: false,
  raw: { key: { remoteJid: chat, id, fromMe: false, participant: "5215500000001@s.whatsapp.net" }, pushName: "Cliente Prueba", messageTimestamp: Math.floor(wallClock / 1000), message: { imageMessage: { caption: "" } } },
});
const voiceMessage = (chat: string, id: string) => ({
  chatJid: chat,
  fromMe: false,
  raw: { key: { remoteJid: chat, id, fromMe: false, participant: "5215500000001@s.whatsapp.net" }, pushName: "Cliente Prueba", messageTimestamp: Math.floor(wallClock / 1000), message: { audioMessage: { ptt: true } } },
});
const PDF = Buffer.from("%PDF-1.4 sintetico");

/** The firm's number delivers a message through the fake transport, as the library would. */
async function deliver(message: WaIncoming) {
  const socket = transport.sockets[0]!;
  socket.handlers.onMessage(message);
  await new Promise((resolve) => setTimeout(resolve, 5));
}
const quiet = () => (wallClock += BATCH_QUIET_MS + 1_000);
const messages = () => db.tables.whatsapp_messages ?? [];
const text = () => documents.versions.map((version) => version.text).join("\n");

beforeEach(async () => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-whatsapp-suite";
  wallClock = Date.parse("2026-12-08T18:00:00Z");
  clock.now = wallClock;
  h.audits = [];
  reported.errors = [];
  Object.assign(documents, { files: [], days: new Map(), versions: [], full: false });
  storage.on = true;
  triage.mockReset();
  documentTriage.mockReset();
  classify.mockReset();
  channelGate.mockReset().mockResolvedValue({ ok: true });
  db = world({
    whatsapp_sessions: [{ org_id: ORG, status: "starting", wanted: true, linked_by: OWNER, lease_holder: null, lease_expires_at: null }],
    whatsapp_groups: [],
    whatsapp_messages: [],
    whatsapp_days: [],
    documents: [],
    document_versions: [],
    matter_requests: [],
    matter_request_rounds: [],
    matter_request_events: [],
    matter_request_types: [],
  });
  ({ P, M } = await seedProjects(db));
  db.tables.projects!.forEach((row) => (row.donna_enabled = true));
  db.tables.whatsapp_groups!.push(
    { id: "g1", org_id: ORG, group_jid: IGUALA, subject: "Iguala Acme: asuntos", participant_count: 4, project_id: P.team, matter_id: M.team, assigned_by: OWNER },
    { id: "g2", org_id: ORG, group_jid: ASUNTO, subject: "Asunto abierto", participant_count: 4, project_id: P.ownerOpen, matter_id: null, assigned_by: OWNER },
    { id: "g3", org_id: ORG, group_jid: LOOSE, subject: "Sin asignar", participant_count: 4, project_id: null, assigned_by: null },
  );
  transport = fakeTransport();
  const manager = new WhatsappManager({
    db: db.db,
    transport,
    ingest: createIngest({ db: db.db, sink: sinkOf(), now: () => 0 }),
    holder: "w1",
    now: () => clock.now,
    random: () => 1,
  });
  await manager.tick();
  transport.sockets[0]!.groups = db.tables.whatsapp_groups!.map((group) => ({ jid: String(group.group_jid), subject: String(group.subject), participantCount: 4 }));
  transport.sockets[0]!.handlers.onConnection({ kind: "open", accountJid: "5215512345678:1@s.whatsapp.net" });
  await vi.waitFor(() => expect(db.tables.whatsapp_sessions![0]!.status).toBe("connected"));
});
afterEach(() => vi.restoreAllMocks());

describe("what is stored from a group", () => {
  it("stores nothing from an unassigned group, a person's own chat or the status", async () => {
    const before = JSON.stringify([db.tables.whatsapp_messages, db.tables.whatsapp_days, documents.versions, documents.files]);
    await deliver(textMessage(LOOSE, "A1", "mensaje que nadie aceptó"));
    await deliver(textMessage("5215512345678@s.whatsapp.net", "A2", "chat uno a uno"));
    await deliver(textMessage("status@broadcast", "A3", "estado"));
    quiet();
    await runner().tick();
    expect(JSON.stringify([db.tables.whatsapp_messages, db.tables.whatsapp_days, documents.versions, documents.files])).toBe(before);
    expect(JSON.stringify(db.tables)).not.toContain("mensaje que nadie aceptó");
    expect(db.tables.matter_requests).toHaveLength(0);
  });

  it("keeps only a minimal record of an assigned group's message until its batch closes, then no content at all", async () => {
    await deliver(textMessage(ASUNTO, "B1", "Buenas tardes, les paso el contrato"));
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toMatchObject({ org_id: ORG, group_jid: ASUNTO, project_id: P.ownerOpen, status: "pending", sender_name: "Cliente Prueba", kind: "text" });
    // The sender is a hash, never the number.
    expect(messages()[0]!.sender_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(messages())).not.toContain("5215500000001");
    expect(db.tables.whatsapp_groups![1]!.last_message_at).toEqual(expect.any(String));

    quiet();
    await runner().tick();
    expect(messages()[0]).toMatchObject({ status: "done", body: null, sender_name: null });
    expect(text()).toContain("Buenas tardes, les paso el contrato");
    expect(text()).toContain("Cliente Prueba");
  });

  it("a message the library delivers twice is stored once", async () => {
    await deliver(textMessage(ASUNTO, "C1", "uno"));
    await deliver(textMessage(ASUNTO, "C1", "uno"));
    expect(messages()).toHaveLength(1);
  });

  it("ignores what is not a message of the conversation (a reaction, an empty text)", async () => {
    await deliver({ chatJid: ASUNTO, fromMe: false, raw: { key: { remoteJid: ASUNTO, id: "D1" }, message: { reactionMessage: { text: "👍" } } } });
    await deliver(textMessage(ASUNTO, "D2", "   "));
    expect(messages()).toHaveLength(0);
  });

  it("says a picture or a voice note could not be stored when the library cannot give its bytes, and keeps none", async () => {
    await deliver(imageMessage(ASUNTO, "E1"));
    await deliver(voiceMessage(ASUNTO, "E2"));
    quiet();
    await runner().tick();
    expect(text()).toContain("[imagen no guardada: imagen-e1.jpg (no se pudo descargar)]");
    expect(text()).toContain("[nota de voz no guardada: nota-de-voz-e2.ogg (no se pudo descargar)]");
    expect(documents.files).toHaveLength(0);
  });
});

describe("a matter that is not an iguala", () => {
  it("makes documents and one conversation document per group per day, and no request", async () => {
    await deliver(fileMessage(ASUNTO, "F1", "Contrato.pdf", PDF.length, PDF));
    await deliver(textMessage(ASUNTO, "F2", "Ahí va el contrato para revisión"));
    quiet();
    await runner().tick();
    expect(documents.files.map((file) => [file.filename, file.projectId])).toEqual([["Contrato.pdf", P.ownerOpen]]);
    expect(documents.versions).toHaveLength(1);
    expect(text()).toContain("[archivo guardado: Contrato.pdf]");
    expect(db.tables.whatsapp_days).toEqual([expect.objectContaining({ org_id: ORG, group_jid: ASUNTO, day: "2026-12-08", project_id: P.ownerOpen })]);
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(classify).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
  });

  it("adds a later batch of the same day to the same document as its next version, and a new day starts another", async () => {
    await deliver(textMessage(ASUNTO, "G1", "primero"));
    quiet();
    await runner().tick();
    await deliver(textMessage(ASUNTO, "G2", "segundo"));
    quiet();
    await runner().tick();
    expect(db.tables.whatsapp_days).toHaveLength(1);
    expect(new Set(documents.versions.map((version) => version.documentId)).size).toBe(1);
    expect(documents.versions).toHaveLength(2);
    expect(documents.versions[1]!.text).toContain("primero");
    expect(documents.versions[1]!.text).toContain("segundo");

    wallClock += 24 * 3_600_000;
    await deliver(textMessage(ASUNTO, "G3", "al día siguiente"));
    quiet();
    await runner().tick();
    expect(db.tables.whatsapp_days).toHaveLength(2);
    expect(new Set(documents.versions.map((version) => version.documentId)).size).toBe(2);
  });

  it("a private matter with a team that is not a retainer (a succession) is not an iguala: material only", async () => {
    db.tables.matters!.find((row) => row.id === M.team)!.is_retainer = false;
    classify.mockResolvedValue({ kind: "new" });
    await deliver(textMessage(IGUALA, "F9", "Necesitamos revisar algo"));
    quiet();
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(text()).toContain("Necesitamos revisar algo");
  });

  it("names the document «WhatsApp – grupo – fecha»", () => {
    expect(conversationFilename("Asunto: abierto / 1", "2026-12-08")).toBe("WhatsApp \u2013 Asunto abierto 1 \u2013 2026-12-08.md");
  });

  it("does not write a version per message: a batch waits for a quiet moment or enough messages", async () => {
    await deliver(textMessage(ASUNTO, "H1", "uno"));
    await runner().tick();
    expect(documents.versions).toHaveLength(0);
    for (let i = 0; i < BATCH_MAX_MESSAGES; i += 1) await deliver(textMessage(ASUNTO, `H-${i}`, `mensaje ${i}`));
    await runner().tick();
    expect(documents.versions).toHaveLength(1);
  });
});

describe("files", () => {
  it.each([
    ["a type that is not allowed", "virus.exe", 100, Buffer.from("MZ")],
    ["a file larger than the limit", "Enorme.pdf", MAX_DOCUMENT_UPLOAD_BYTES + 1, PDF],
    ["a file whose bytes are not its type", "Falso.pdf", 20, Buffer.from("no soy un pdf")],
    ["a file that cannot be downloaded", "Perdido.pdf", 20, null],
  ])("does not store %s and says so in the conversation", async (_label, name, length, bytes) => {
    await deliver(fileMessage(ASUNTO, "I1", name, length, bytes));
    quiet();
    await runner().tick();
    expect(documents.files).toHaveLength(0);
    expect(text()).toContain(`[archivo no guardado: ${name}`);
  });

  it("stores a 150 MiB PDF from the worker's disk and refuses a 201 MiB one and a 60 MiB Word file with the size notice", async () => {
    // Only the sizes are large: the first bytes on disk are what the signature check reads.
    const path = join(tmpdir(), `litt-wa-test-${crypto.randomUUID()}`);
    writeFileSync(path, PDF);
    const discard = vi.fn(async () => {});
    const large = { path, size: 150 * 1024 * 1024, sha256: "0".repeat(64), discard };
    try {
      await deliver({ ...fileMessage(ASUNTO, "I2", "Escritura.pdf", large.size, null), download: async () => large } as never);
      await vi.waitFor(() => expect(discard).toHaveBeenCalled());
      await deliver(fileMessage(ASUNTO, "I3", "Demasiado.pdf", 201 * 1024 * 1024, PDF));
      await deliver(fileMessage(ASUNTO, "I4", "Grande.docx", 60 * 1024 * 1024, Buffer.from("PK\u0003\u0004 un docx")));
      quiet();
      await runner().tick();
      expect(documents.files.map((file) => [file.filename, file.bytes])).toEqual([["Escritura.pdf", large]]);
      expect(text()).toContain("[archivo no guardado: Demasiado.pdf (pesa demasiado)]");
      expect(text()).toContain("[archivo no guardado: Grande.docx (pesa demasiado)]");
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("says when the storage is full", async () => {
    documents.full = true;
    await deliver(fileMessage(ASUNTO, "J1", "Contrato.pdf", PDF.length, PDF));
    quiet();
    await runner().tick();
    expect(text()).toContain("[archivo no guardado: Contrato.pdf (no hay espacio de almacenamiento)]");
  });
});

describe("an iguala", () => {
  const sayNew = () => classify.mockResolvedValue({ kind: "new" });

  it("makes a request from a new petition through the email intake, linked to the day's text and the files, and Donna reads it", async () => {
    sayNew();
    await deliver(textMessage(IGUALA, "K1", "Necesitamos revisar el contrato de arrendamiento antes del viernes"));
    await deliver(fileMessage(IGUALA, "K2", "Arrendamiento.pdf", PDF.length, PDF));
    quiet();
    await runner().tick();
    expect(classify).toHaveBeenCalledTimes(1);
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(db.tables.matter_requests![0]).toMatchObject({ matter_id: M.team, status: "received", created_by: OWNER });
    expect(String(db.tables.matter_requests![0]!.title)).toContain("Necesitamos revisar el contrato");
    expect(db.tables.matter_request_rounds).toHaveLength(2);
    const channels = db.tables.matter_request_events!.map((event) => [event.action, (event.detail as { channel?: string }).channel]);
    expect(channels).toEqual([["created", "whatsapp"], ["round_linked", "whatsapp"], ["round_linked", "whatsapp"]]);
    // Marked as made by the group before Donna starts: her route is the firm's model alone.
    const requestId = db.tables.matter_requests![0]!.id;
    expect(messages().every((row) => row.request_id === requestId && row.starts_request === true)).toBe(true);
    expect(triage).toHaveBeenCalledTimes(1);
    expect(triage.mock.calls[0]![1]).toMatchObject({ requestId, matterId: M.team, projectId: P.team, userId: OWNER });
    expect(h.audits.find((event) => event.action === "whatsapp.batch_written")).toMatchObject({ detail: expect.objectContaining({ donna: "request_created", request_id: requestId }) });
  });

  it("links a clear follow-up to its request as new material and makes no request of its own", async () => {
    sayNew();
    await deliver(textMessage(IGUALA, "L1", "Necesitamos un poder notarial"));
    quiet();
    await runner().tick();
    const requestId = db.tables.matter_requests![0]!.id as string;
    triage.mockClear();
    classify.mockResolvedValue({ kind: "follow_up", requestId });
    await deliver(fileMessage(IGUALA, "L2", "Identificacion.pdf", PDF.length, PDF));
    quiet();
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(1);
    const rounds = db.tables.matter_request_rounds!;
    expect(rounds).toHaveLength(3);
    expect(rounds.at(-1)).toMatchObject({ request_id: requestId, round_number: 2 });
    expect(triage).not.toHaveBeenCalled();
    // A request the group made is read again with the new material.
    expect(documentTriage).toHaveBeenCalledTimes(1);
    expect(messages().filter((row) => row.request_id === requestId && row.starts_request === true)).toHaveLength(1);
  });

  it("does not make Donna read again a request a person made: only material", async () => {
    const made = await createIntakeRequest(db.db, { matterId: M.team, projectId: P.team, userId: OWNER, title: "Solicitud hecha por una persona" });
    expect(made.ok).toBe(true);
    const requestId = made.ok ? made.data.requestId : "";
    classify.mockResolvedValue({ kind: "follow_up", requestId });
    await deliver(textMessage(IGUALA, "M1", "Adjunto lo que faltaba"));
    quiet();
    await runner().tick();
    expect(db.tables.matter_request_rounds).toHaveLength(1);
    expect(documentTriage).not.toHaveBeenCalled();
    expect(messages()[0]).toMatchObject({ request_id: requestId });
    expect(messages()[0]!.starts_request).not.toBe(true);
  });

  it("only conversation: the text is material and nothing else is made", async () => {
    classify.mockResolvedValue({ kind: "conversation" });
    await deliver(textMessage(IGUALA, "N1", "Gracias, buen día"));
    quiet();
    await runner().tick();
    expect(text()).toContain("Gracias, buen día");
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(triage).not.toHaveBeenCalled();
  });

  it("with no Donna model or key: material only, nothing asked, nothing created, and the reason is recorded", async () => {
    channelGate.mockResolvedValue({ ok: false, code: "donna_model_missing" });
    await deliver(textMessage(IGUALA, "O1", "Necesitamos un contrato nuevo"));
    quiet();
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(text()).toContain("Necesitamos un contrato nuevo");
    expect(h.audits.find((event) => event.action === "whatsapp.batch_written")).toMatchObject({ detail: expect.objectContaining({ donna: "not_run", donna_not_run: "donna_model_missing" }) });
  });

  it("when the classifier is unavailable the text stays as material and nothing is created", async () => {
    classify.mockResolvedValue({ kind: "unavailable", code: "no_key" });
    await deliver(textMessage(IGUALA, "P1", "Necesitamos algo"));
    quiet();
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(text()).toContain("Necesitamos algo");
  });

  it("with Donna switched off in the matter nothing is classified", async () => {
    db.tables.projects!.find((row) => row.id === P.team)!.donna_enabled = false;
    await deliver(textMessage(IGUALA, "Q1", "Necesitamos algo"));
    quiet();
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
    expect(db.tables.matter_requests).toHaveLength(0);
  });

  it("a batch of only an image or a voice note is not classified", async () => {
    await deliver(imageMessage(IGUALA, "R1"));
    quiet();
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
  });

  it("when the person who assigned the group can no longer write there, no request is made", async () => {
    db.tables.matter_memberships = db.tables.matter_memberships!.filter((seat) => seat.matter_id !== M.team);
    sayNew();
    await deliver(textMessage(IGUALA, "S1", "Necesitamos algo"));
    quiet();
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(0);
  });
});

describe("a batch", () => {
  it("is written only once when two processes close at the same time", async () => {
    await deliver(textMessage(ASUNTO, "T1", "uno"));
    quiet();
    await Promise.all([runner().tick(), runner().tick()]);
    expect(documents.versions).toHaveLength(1);
  });

  it("waits for the next pass when the matter cannot be written to, and loses nothing", async () => {
    await deliver(textMessage(ASUNTO, "U1", "uno"));
    quiet();
    const failing = createBatchRunner({ db: db.db, storage: () => true, now: () => wallClock, append: (async () => ({ ok: false, kind: "forbidden", detail: "x" })) as never, classify, triage, documentTriage, channelGate });
    await failing.tick();
    expect(messages()[0]).toMatchObject({ status: "pending", body: "uno" });
    await runner().tick();
    expect(text()).toContain("uno");
    expect(messages()[0]).toMatchObject({ status: "done", body: null });
  });

  it("deletes what waited when the group was unassigned meanwhile", async () => {
    await deliver(textMessage(ASUNTO, "V1", "secreto"));
    db.tables.whatsapp_groups![1]!.project_id = null;
    quiet();
    await runner().tick();
    expect(messages()).toHaveLength(0);
    expect(documents.versions).toHaveLength(0);
    expect(JSON.stringify(db.tables)).not.toContain("secreto");
  });

  it("records the batch in the audit with ids only", async () => {
    await deliver(textMessage(ASUNTO, "W1", "contenido privado del cliente"));
    quiet();
    await runner().tick();
    const audit = h.audits.find((event) => event.action === "whatsapp.batch_written")!;
    expect(audit).toMatchObject({ userId: OWNER, orgId: ORG, projectId: P.ownerOpen });
    expect(JSON.stringify(audit)).not.toContain("contenido privado");
    expect(JSON.stringify(audit)).not.toContain("Cliente Prueba");
  });
});

describe("a process that dies, and a server that cannot keep what arrives", () => {
  const sayNew = () => classify.mockResolvedValue({ kind: "new" });
  const messageText = () => JSON.stringify(messages().map((row) => [row.body, row.sender_name]));

  it("keeps the text until Donna was given the batch, and a pass after the crash makes the request once", async () => {
    sayNew();
    await deliver(textMessage(IGUALA, "X1", "Necesitamos revisar el poder notarial urgente"));
    quiet();
    // The process dies while the classifier is working: nothing comes back.
    classify.mockImplementationOnce(() => Promise.reject(new Error("process killed")));
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(0);
    expect(messages()[0]).toMatchObject({ status: "written", body: expect.stringContaining("poder notarial") });
    expect(text()).toContain("poder notarial");
    // Another process takes over after the stale period and finishes it.
    wallClock += 6 * 60_000;
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(triage).toHaveBeenCalledTimes(1);
    expect(messages()[0]).toMatchObject({ status: "done", body: null, sender_name: null });
    // And a further pass makes nothing more.
    wallClock += 6 * 60_000;
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(documents.versions).toHaveLength(1);
  });

  it("a batch that crosses midnight and dies between its two days keeps the text of the day it never wrote", async () => {
    const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const dated = (id: string, body: string, when: string) => {
      const message = textMessage(ASUNTO, id, body);
      (message.raw as { messageTimestamp: number }).messageTimestamp = at(when);
      return message;
    };
    await deliver(dated("M1", "mensaje del primer día", "2026-12-07T18:00:00Z"));
    await deliver(dated("M2", "mensaje del segundo día", "2026-12-08T18:00:00Z"));
    quiet();
    // The first day is written; the process dies hard while the second is being written (the call never returns).
    let calls = 0;
    const dying = createBatchRunner({
      db: db.db,
      storage: () => true,
      now: () => wallClock,
      append: ((dbArg: unknown, args: unknown) => (++calls === 1 ? documents.append(dbArg, args as never) : new Promise(() => {}))) as never,
      classify,
      triage,
      documentTriage,
      channelGate,
    });
    void dying.tick();
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(messages().map((row) => row.status).sort()).toEqual(["batching", "written"]);
    // Another process takes over after the recovery period and concludes what was written.
    wallClock += 6 * 60_000;
    await runner().tick();
    const second = messages().find((row) => row.status !== "done")!;
    expect(second).toMatchObject({ status: "batching", body: expect.stringContaining("segundo día"), sender_name: "Cliente Prueba" });
    expect(messages().filter((row) => row.status === "done").every((row) => row.body === null)).toBe(true);
    // The text of the day that was not written is released and written by a later batch, nothing lost.
    wallClock += 11 * 60_000;
    await runner().tick();
    quiet();
    await runner().tick();
    expect(text()).toContain("mensaje del primer día");
    expect(text()).toContain("mensaje del segundo día");
    expect(messages().every((row) => row.status === "done" && row.body === null)).toBe(true);
  });

  it("does not make the request twice when the process died right after inserting it and before marking the messages", async () => {
    // The classifier answers, then the process dies at the very next write to the messages (the mark that follows the insert).
    classify.mockImplementationOnce(async () => {
      db.failNext("whatsapp_messages", "update", { code: "57P01", message: "terminating connection" });
      return { kind: "new" };
    });
    await deliver(textMessage(IGUALA, "X2", "Necesitamos un contrato de servicios"));
    quiet();
    await runner().tick();
    // The request exists, the messages do not know it, and Donna was not started.
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(db.tables.matter_requests![0]!.intake_key).toMatch(/^whatsapp:/);
    expect(messages()[0]).toMatchObject({ status: "written" });
    expect(messages()[0]!.request_id ?? null).toBeNull();
    expect(triage).not.toHaveBeenCalled();
    // Another pass after the stale period finds that request by the batch's key: no second card, no new question to the classifier.
    wallClock += 6 * 60_000;
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(classify).toHaveBeenCalledTimes(1);
    expect(messages()[0]).toMatchObject({ status: "done", body: null, sender_name: null, starts_request: true, request_id: db.tables.matter_requests![0]!.id });
    expect(db.tables.matter_request_rounds!.length).toBeGreaterThan(0);
    expect(documentTriage).toHaveBeenCalledTimes(1);
    expect(triage).not.toHaveBeenCalled();
    // And a third pass changes nothing.
    wallClock += 6 * 60_000;
    await runner().tick();
    expect(db.tables.matter_requests).toHaveLength(1);
    expect(h.audits.filter((event) => event.action === "whatsapp.batch_written")).toHaveLength(1);
  });

  it("a batch that cannot be written does not keep the client's text past the retention limit, and says so", async () => {
    await deliver(textMessage(ASUNTO, "Y1", "texto del cliente que no se puede escribir"));
    quiet();
    const failing = createBatchRunner({ db: db.db, storage: () => true, now: () => wallClock, append: (async () => ({ ok: false, kind: "forbidden", detail: "x" })) as never, classify, triage, documentTriage, channelGate });
    await failing.tick();
    expect(messageText()).toContain("texto del cliente");
    wallClock += 23 * 3_600_000;
    await failing.tick();
    expect(messageText()).toContain("texto del cliente");
    wallClock += 2 * 3_600_000;
    const result = await failing.tick();
    expect(result.expired).toBe(1);
    expect(messageText()).not.toContain("texto del cliente");
    expect(messages()[0]).toMatchObject({ status: "expired", body: null, sender_name: null });
    expect(JSON.stringify(db.tables)).not.toContain("texto del cliente");
    expect(reported.errors.some((error) => String((error as Error).message).includes("retention limit"))).toBe(true);
  });

  it("a failing group is reported once in a while, not on every pass", async () => {
    await deliver(textMessage(ASUNTO, "Y2", "algo"));
    quiet();
    const failing = createBatchRunner({ db: db.db, storage: () => true, now: () => wallClock, append: (async () => ({ ok: false, kind: "forbidden", detail: "x" })) as never, classify, triage, documentTriage, channelGate });
    for (let i = 0; i < 5; i += 1) {
      await failing.tick();
      wallClock += 30_000;
    }
    expect(reported.errors.filter((error) => String((error as Error).message).includes("could not be closed"))).toHaveLength(1);
  });

  it("with no file storage the worker says so at start, marks the channel for the firm's page, keeps nothing and does not retry in silence", async () => {
    storage.on = false;
    const stopped = runner();
    await stopped.startup();
    expect(reported.errors.some((error) => String((error as Error).message).includes("no file storage"))).toBe(true);
    expect(db.tables.whatsapp_sessions![0]!.intake_problem).toBe("storage");
    await deliver(textMessage(ASUNTO, "Z1", "no se puede guardar"));
    expect(messages()).toHaveLength(0);
    quiet();
    expect(await stopped.tick()).toMatchObject({ closed: 0 });
    // Reported once, not at each pass.
    expect(reported.errors.filter((error) => String((error as Error).message).includes("no file storage"))).toHaveLength(1);
    // When storage comes back the mark goes.
    storage.on = true;
    await stopped.tick();
    expect(db.tables.whatsapp_sessions![0]!.intake_problem).toBeNull();
  });
});
