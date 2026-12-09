// The firm's own key reads a stored picture and transcribes a stored voice note (docs/media.md): which model and
// key, in which order, what is said when there is none, and that no platform key or other model is ever used.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  egress: [] as Record<string, unknown>[],
  usage: [] as Record<string, unknown>[],
  files: new Map<string, ArrayBuffer>(),
  order: [] as string[],
}));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async () => {}),
  insertAuditEvent: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void (h.audits.push(event), h.order.push("audit"))),
}));
vi.mock("../../../lib/aiCallUsage", () => ({ recordAiCallUsage: vi.fn(async (_db: unknown, scope: Record<string, unknown>) => void h.usage.push(scope)) }));
vi.mock("../../../lib/storage", () => ({ downloadFile: vi.fn(async (path: string) => h.files.get(path) ?? null) }));
vi.mock("../../user/user.service", async (original) => ({
  ...(await original<typeof import("../../user/user.service")>()),
  recordChatEgressOrThrow: vi.fn(async (_db: unknown, args: Record<string, unknown>) => void (h.egress.push(args), h.order.push("egress"))),
}));
vi.mock("../../../lib/access", async (original) => ({
  ...(await original<typeof import("../../../lib/access")>()),
  ensureDocAccess: vi.fn(async (doc: { trashed_at?: string | null; user_id: string | null }, userId: string) => (doc.trashed_at || doc.user_id !== userId ? { ok: false } : { ok: true })),
}));
vi.mock("../../../lib/documentTextCache", () => ({
  loadVersionTextState: vi.fn(async (_db: unknown, _document: string, version: string) => {
    const text = (state.texts.get(version) ?? null) as string | null;
    return text === null ? null : { revision: "r", text, textlessPageCount: 0 };
  }),
}));

import { createHash } from "node:crypto";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { failure, ok } from "../../../lib/serviceResult";
import { modelReadsImages } from "../../../lib/llm";
import type { DbJob } from "../../../lib/dbq/types";
import { handleMediaRead, markMediaFailed } from "../media.read";
import { getDocumentMedia, loadMediaView } from "../media.state";
import { DbJobDeferredError } from "../../../lib/dbq/types";
import { IMAGE_READ_SYSTEM_PROMPT, IMAGE_READ_USER, MAX_VISION_BYTES, MEDIA_READS_PER_FIRM_DAY } from "../media.shared";

const state = { texts: new Map<string, string>() };
const ORG = "00000000-0000-4000-8000-000000000100";
const USER = "00000000-0000-4000-8000-000000000001";
const PROJECT = "00000000-0000-4000-8000-000000000140";
const REVISION = "00000000-0000-4000-8000-0000000000aa";
const IMAGE_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("imagen sintética")]);
const AUDIO_BYTES = Buffer.concat([Buffer.from("OggS\0"), Buffer.from("audio sintético")]);

let tables: Record<string, Row[]>;
let db: ReturnType<typeof memoryDb>;
let n = 0;

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
/** A stored version of the given type, as the app would have left it, with its pending text row. */
function seed(fileType: string, bytes: Buffer, extra: Partial<{ size: number; org: string | null; stage: "pasante" | null }> = {}) {
  n += 1;
  const versionId = `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
  const documentId = `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;
  const path = `files/${versionId}`;
  h.files.set(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  tables.documents!.push({ id: documentId, org_id: extra.org === undefined ? ORG : extra.org, user_id: USER, project_id: PROJECT });
  tables.document_versions!.push({
    id: versionId, document_id: documentId, storage_path: path, file_type: fileType, filename: `x.${fileType}`, content_sha256: sha(bytes),
    text_revision: REVISION, size_bytes: extra.size ?? bytes.length, training_stage: extra.stage ?? null, deleted_at: null,
  });
  tables.document_version_texts!.push({ version_id: versionId, source_revision: REVISION, status: "pending", text_content: null });
  const job = { id: "j", kind: "document.extract_text", payload: { versionId, revision: REVISION }, status: "running", attempts: 1, max_attempts: 3 } as unknown as DbJob;
  return { versionId, documentId, job };
}

const route = (model: string, provider = "claude") => ({
  resolveRoute: vi.fn(async () =>
    ok({ route: { provider, model }, resolved: { route: { provider, model, credentialRef: `org:${ORG}:${provider}` }, apiKeys: { keySources: { [provider]: "org" } } } } as never),
  ),
});
const published = (versionId: string) => tables.document_version_texts!.find((row) => row.version_id === versionId)!;
const mediaRow = (versionId: string) => tables.document_version_media!.find((row) => row.version_id === versionId)!;

beforeEach(() => {
  h.audits = [];
  h.egress = [];
  h.usage = [];
  h.order = [];
  h.files.clear();
  state.texts.clear();
  tables = { documents: [], document_versions: [], document_version_texts: [], document_version_media: [], ai_call_usage: [] };
  db = memoryDb(tables, {
    publish_document_text: (args, all) => {
      const row = all.document_version_texts!.find((entry) => entry.version_id === args.p_version_id)!;
      Object.assign(row, { status: "ready", text_content: args.p_text });
      return true;
    },
  });
});

describe("a picture is read by the firm's Donna model on the firm's key", () => {
  it("sends the picture to the chosen model with a fixed question, records the egress first, and publishes what it read", async () => {
    const { versionId, job } = seed("jpg", IMAGE_BYTES);
    const resolved = route("claude-sonnet-5-5");
    const completeText = vi.fn(async (_params: unknown) => (h.order.push("call"), "Recibo de renta por $12,500.00, folio 0042"));
    await handleMediaRead(db.db, job, { ...resolved, completeText: completeText as never });
    expect(h.order).toEqual(["egress", "call"]);
    expect(h.egress[0]).toMatchObject({ surface: "media_image_read", orgId: ORG, extra: { version_id: versionId } });
    const params = completeText.mock.calls[0]![0] as { model: string; user: string; systemPrompt: string; images: { data: Uint8Array; mediaType: string }[]; apiKeys: unknown };
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params.user).toBe(IMAGE_READ_USER);
    expect(params.systemPrompt).toBe(IMAGE_READ_SYSTEM_PROMPT);
    expect(params.images).toHaveLength(1);
    expect(params.images[0]!.mediaType).toBe("image/jpeg");
    expect(Buffer.from(params.images[0]!.data).equals(IMAGE_BYTES)).toBe(true);
    expect(published(versionId)).toMatchObject({ status: "ready" });
    expect(String(published(versionId).text_content)).toContain("Lectura automática de la imagen");
    expect(String(published(versionId).text_content)).toContain("Recibo de renta por $12,500.00");
    expect(mediaRow(versionId)).toMatchObject({ status: "ready", kind: "image", reason: null, provider: "claude", model: "claude-sonnet-5-5" });
    expect(h.usage[0]).toMatchObject({ surface: "media_image_read", orgId: ORG, provider: "claude" });
  });

  it("a model that does not read pictures leaves it unread with the reason, and no model is called at all", async () => {
    const { versionId, job } = seed("png", IMAGE_BYTES);
    const completeText = vi.fn();
    await handleMediaRead(db.db, job, { ...route("ollama/llama3"), completeText: completeText as never });
    expect(completeText).not.toHaveBeenCalled();
    expect(h.egress).toHaveLength(0);
    expect(mediaRow(versionId)).toMatchObject({ status: "unread", reason: "no_vision" });
    expect(String(published(versionId).text_content)).toBe("[Imagen sin leer: el modelo de Donna no lee imágenes]");
  });

  it.each([
    ["the firm chose no Donna model", "donna_model_required", "no_donna_model"],
    ["the firm has no key of its own for it", "donna_firm_key_required", "no_firm_key"],
  ])("when %s it stays unread and nothing is sent", async (_label, code, reason) => {
    const { versionId, job } = seed("jpg", IMAGE_BYTES);
    const completeText = vi.fn();
    const resolveRoute = vi.fn(async () => failure("unprocessable", "x", code));
    await handleMediaRead(db.db, job, { resolveRoute: resolveRoute as never, completeText: completeText as never });
    expect(completeText).not.toHaveBeenCalled();
    expect(mediaRow(versionId)).toMatchObject({ status: "unread", reason });
  });

  it("is the work of the document's firm only: a document of no firm is not sent anywhere", async () => {
    const { versionId, job } = seed("jpg", IMAGE_BYTES, { org: null });
    const resolved = route("claude-sonnet-5-5");
    await handleMediaRead(db.db, job, { ...resolved, completeText: vi.fn() as never });
    expect(resolved.resolveRoute).not.toHaveBeenCalled();
    expect(mediaRow(versionId)).toMatchObject({ status: "unread", reason: "no_firm" });
  });

  it("does not send a picture over 5 MB, or past the firm's daily reads, or one still held for a mentor's approval", async () => {
    const big = seed("jpg", IMAGE_BYTES, { size: MAX_VISION_BYTES + 1 });
    const capped = seed("jpg", IMAGE_BYTES);
    const held = seed("jpg", IMAGE_BYTES, { stage: "pasante" });
    for (let i = 0; i < MEDIA_READS_PER_FIRM_DAY; i += 1) tables.ai_call_usage!.push({ id: `u${i}`, org_id: ORG, surface: "media_image_read", created_at: new Date().toISOString() });
    const completeText = vi.fn();
    for (const entry of [big, capped, held]) await handleMediaRead(db.db, entry.job, { ...route("claude-sonnet-5-5"), completeText: completeText as never });
    expect(completeText).not.toHaveBeenCalled();
    expect(mediaRow(big.versionId).reason).toBe("too_large");
    expect(mediaRow(capped.versionId).reason).toBe("daily_cap");
    expect(mediaRow(held.versionId).reason).toBe("held");
  });

  it("a provider failure throws so the job tries again, the state stays «processing» and the final failure says so", async () => {
    const { versionId, job } = seed("jpg", IMAGE_BYTES);
    const completeText = vi.fn(async () => {
      throw new Error("provider down");
    });
    await expect(handleMediaRead(db.db, job, { ...route("claude-sonnet-5-5"), completeText: completeText as never })).rejects.toThrow("provider down");
    expect(mediaRow(versionId).status).toBe("processing");
    await markMediaFailed(db.db, job);
    expect(mediaRow(versionId)).toMatchObject({ status: "failed", reason: "provider_error" });
  });

  it("an answer no model should give is refused before it is kept, and an empty one is a failure", async () => {
    const huge = seed("jpg", IMAGE_BYTES);
    await expect(handleMediaRead(db.db, huge.job, { ...route("claude-sonnet-5-5"), completeText: (async () => "a".repeat(100_000)) as never })).rejects.toMatchObject({ code: "text_too_long" });
    const empty = seed("jpg", IMAGE_BYTES);
    await handleMediaRead(db.db, empty.job, { ...route("claude-sonnet-5-5"), completeText: (async () => "   ") as never });
    expect(mediaRow(empty.versionId)).toMatchObject({ status: "failed", reason: "provider_error" });
  });

  it("does nothing for a version already read, replaced, or that is not media", async () => {
    const { versionId, job } = seed("jpg", IMAGE_BYTES);
    const completeText = vi.fn(async () => "texto");
    const deps = { ...route("claude-sonnet-5-5"), completeText: completeText as never };
    await handleMediaRead(db.db, job, deps);
    await handleMediaRead(db.db, job, deps);
    expect(completeText).toHaveBeenCalledTimes(1);
    await handleMediaRead(db.db, { ...job, payload: { versionId, revision: "00000000-0000-4000-8000-0000000000bb" } }, deps);
    expect(completeText).toHaveBeenCalledTimes(1);
    const pdf = seed("pdf", Buffer.from("%PDF-1.4"));
    await handleMediaRead(db.db, pdf.job, deps);
    expect(completeText).toHaveBeenCalledTimes(1);
  });

  it("sends nothing of a document in the Papelera: the job looks again later", async () => {
    const { documentId, versionId, job } = seed("jpg", IMAGE_BYTES);
    tables.documents!.find((row) => row.id === documentId)!.trashed_at = "2026-12-08T00:00:00Z";
    const completeText = vi.fn();
    await expect(handleMediaRead(db.db, job, { ...route("claude-sonnet-5-5"), completeText: completeText as never })).rejects.toBeInstanceOf(DbJobDeferredError);
    expect(completeText).not.toHaveBeenCalled();
    expect(h.egress).toHaveLength(0);
    expect(published(versionId).status).toBe("pending");
  });

  it("knows which models read pictures: the catalog's own, nothing else", () => {
    for (const model of ["claude-sonnet-5-5", "gpt-6-luna", "gemini-3.8-flash", "mistral-large-4"]) expect(modelReadsImages(model)).toBe(true);
    for (const model of ["ollama/llava", "openrouter/some-model", "custom/endpoint", "bedrock/anthropic.claude", "deepseek-chat"]) expect(modelReadsImages(model)).toBe(false);
  });
});

describe("a voice note is transcribed with a key the firm saved", () => {
  const choiceOf = (transcribe: ReturnType<typeof vi.fn>) => (transcribe.mock.calls[0]![0] as { provider: string; model: string; apiKey: string });

  it.each([
    [{ openai: "k-o", mistral: "k-m", groq: "k-g" }, "openai", "gpt-4o-transcribe"],
    [{ mistral: "k-m", groq: "k-g" }, "mistral", "voxtral-mini-transcribe-3-0"],
    [{ groq: "k-g" }, "groq", "whisper-large-v3"],
  ])("with %j it uses %s", async (keys, provider, model) => {
    const { versionId, job } = seed("ogg", AUDIO_BYTES);
    const transcribe = vi.fn(async () => "Hola, soy el cliente. Necesito un contrato.");
    await handleMediaRead(db.db, job, { firmKeys: (async () => keys) as never, transcribe: transcribe as never });
    expect(choiceOf(transcribe)).toMatchObject({ provider, model, apiKey: (keys as Record<string, string>)[provider] });
    expect(h.audits[0]).toMatchObject({ action: "llm.egress", surface: "media_audio_transcribe", orgId: ORG, model, detail: { provider, version_id: versionId } });
    expect(JSON.stringify(h.audits)).not.toContain("k-");
    expect(String(published(versionId).text_content)).toBe("Transcripción automática\n\nHola, soy el cliente. Necesito un contrato.");
    expect(mediaRow(versionId)).toMatchObject({ status: "ready", kind: "audio", provider, model });
    expect(h.usage[0]).toMatchObject({ surface: "media_audio_transcribe", provider });
  });

  it("with no key of the firm for OpenAI, Mistral or Groq it is kept «sin transcribir» and nothing is sent", async () => {
    const { versionId, job } = seed("ogg", AUDIO_BYTES);
    const transcribe = vi.fn();
    await handleMediaRead(db.db, job, { firmKeys: (async () => ({ claude: "k-c", gemini: "k-g" })) as never, transcribe: transcribe as never });
    expect(transcribe).not.toHaveBeenCalled();
    expect(h.audits).toHaveLength(0);
    expect(mediaRow(versionId)).toMatchObject({ status: "untranscribed", reason: "no_transcription_key" });
    expect(String(published(versionId).text_content)).toBe("[Nota de voz sin transcribir: el despacho no tiene una llave de OpenAI, Mistral o Groq]");
  });

  it("never uses a platform key or a member's: with the deployment's keys in the environment and none saved by the firm, nothing is sent", async () => {
    vi.stubEnv("OPENAI_API_KEY", "platform-openai");
    vi.stubEnv("MISTRAL_API_KEY", "platform-mistral");
    vi.stubEnv("GROQ_API_KEY", "platform-groq");
    tables.user_api_keys = [{ user_id: USER, provider: "openai", enabled: true, key_encrypted: "x", key_iv: "y", key_tag: "z" }];
    tables.org_api_keys = [];
    const { versionId, job } = seed("ogg", AUDIO_BYTES);
    const transcribe = vi.fn();
    await handleMediaRead(db.db, job, { transcribe: transcribe as never });
    vi.unstubAllEnvs();
    expect(transcribe).not.toHaveBeenCalled();
    expect(mediaRow(versionId)).toMatchObject({ status: "untranscribed", reason: "no_transcription_key" });
  });

  it("a firm that turned the provider off is not sent to", async () => {
    const { job } = seed("ogg", AUDIO_BYTES);
    const transcribe = vi.fn(async () => "texto");
    await handleMediaRead(db.db, job, { firmKeys: (async () => ({ openai: "k-o", groq: "k-g", disabledProviders: ["openai"] })) as never, transcribe: transcribe as never });
    expect(choiceOf(transcribe).provider).toBe("groq");
  });

  it("a provider failure throws so the job retries; the daily limit leaves it «sin transcribir»", async () => {
    const failing = seed("ogg", AUDIO_BYTES);
    await expect(handleMediaRead(db.db, failing.job, { firmKeys: (async () => ({ groq: "k" })) as never, transcribe: (async () => { throw new Error("429"); }) as never })).rejects.toThrow("429");
    for (let i = 0; i < MEDIA_READS_PER_FIRM_DAY; i += 1) tables.ai_call_usage!.push({ id: `u${i}`, org_id: ORG, surface: "media_audio_transcribe", created_at: new Date().toISOString() });
    const capped = seed("ogg", AUDIO_BYTES);
    await handleMediaRead(db.db, capped.job, { firmKeys: (async () => ({ groq: "k" })) as never, transcribe: vi.fn() as never });
    expect(mediaRow(capped.versionId)).toMatchObject({ status: "untranscribed", reason: "daily_cap" });
  });

  it("refuses to send bytes that changed since they were stored", async () => {
    const { versionId, job } = seed("ogg", AUDIO_BYTES);
    h.files.set(`files/${versionId}`, Buffer.from("OggS other bytes").buffer as ArrayBuffer);
    const transcribe = vi.fn();
    await expect(handleMediaRead(db.db, job, { firmKeys: (async () => ({ groq: "k" })) as never, transcribe: transcribe as never })).rejects.toThrow("media_source_changed");
    expect(transcribe).not.toHaveBeenCalled();
  });
});

describe("what the page asks", () => {
  it("is served only to someone who can open the document now, never from the Papelera", async () => {
    const { versionId, documentId } = seed("jpg", IMAGE_BYTES);
    tables.document_version_media!.push({ version_id: versionId, source_revision: REVISION, kind: "image", status: "unread", reason: "no_vision", provider: null });
    tables.document_versions!.find((row) => row.id === versionId)!.version_number = 1;
    tables.documents!.find((row) => row.id === documentId)!.current_version_id = versionId;
    const ask = (userId: string) => getDocumentMedia(db.db, { documentId, userId, userEmail: undefined, versionId });
    expect(await ask(USER)).toMatchObject({ ok: true, data: { status: "unread", reason: "no_vision" } });
    expect(await ask("00000000-0000-4000-8000-0000000000ff")).toMatchObject({ ok: false, kind: "not_found" });
    tables.documents!.find((row) => row.id === documentId)!.trashed_at = "2026-12-08T00:00:00Z";
    expect(await ask(USER)).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("is «processing» until a state exists, then reads the text or says why there is none", async () => {
    const { versionId, documentId } = seed("jpg", IMAGE_BYTES);
    const version = { id: versionId, file_type: "jpg", text_revision: REVISION };
    expect(await loadMediaView(db.db, documentId, version)).toEqual({ kind: "image", status: "processing", reason: null, provider: null, text: null });
    tables.document_version_media!.push({ version_id: versionId, source_revision: REVISION, kind: "image", status: "ready", reason: null, provider: "claude" });
    state.texts.set(versionId, "Lectura automática de la imagen\n\nUn recibo");
    expect(await loadMediaView(db.db, documentId, version)).toMatchObject({ status: "ready", text: "Lectura automática de la imagen\n\nUn recibo" });
    Object.assign(mediaRow(versionId), { status: "unread", reason: "no_vision" });
    state.texts.clear();
    expect(await loadMediaView(db.db, documentId, version)).toMatchObject({ status: "unread", reason: "no_vision", text: "[Imagen sin leer: el modelo de Donna no lee imágenes]" });
  });

  it("a state of older bytes is not this version's state, and a document that is not media has none", async () => {
    const { versionId, documentId } = seed("jpg", IMAGE_BYTES);
    tables.document_version_media!.push({ version_id: versionId, source_revision: "00000000-0000-4000-8000-0000000000cc", kind: "image", status: "ready", reason: null, provider: "x" });
    expect((await loadMediaView(db.db, documentId, { id: versionId, file_type: "jpg", text_revision: REVISION }))!.status).toBe("processing");
    expect(await loadMediaView(db.db, documentId, { id: versionId, file_type: "pdf", text_revision: REVISION })).toBeNull();
  });

  describe("a picture or a note saved before the firm's setup", () => {
    const stale = (fileType: string, kind: "image" | "audio", reason: string) => {
      const { versionId, documentId } = seed(fileType, kind === "image" ? IMAGE_BYTES : AUDIO_BYTES);
      tables.document_version_media!.push({ version_id: versionId, source_revision: REVISION, kind, status: kind === "image" ? "unread" : "untranscribed", reason, provider: null });
      tables.document_versions!.find((row) => row.id === versionId)!.version_number = 1;
      tables.documents!.find((row) => row.id === documentId)!.current_version_id = versionId;
      return { versionId, documentId };
    };
    const ask = (documentId: string, versionId: string, deps = {}) => getDocumentMedia(db.db, { documentId, userId: USER, userEmail: undefined, versionId, deps });

    it("an image left for «no Donna model» is outdated once a model that reads pictures resolves, and not before", async () => {
      const { versionId, documentId } = stale("jpg", "image", "no_donna_model");
      const none = { resolveRoute: vi.fn(async () => failure("conflict", "no model", "donna_model_required")) };
      expect(await ask(documentId, versionId, none)).toMatchObject({ ok: true, data: { reason: "no_donna_model" } });
      expect((await ask(documentId, versionId, none) as { data: Record<string, unknown> }).data.outdated).toBeUndefined();
      const reads = route("claude-sonnet-5-5");
      expect(await ask(documentId, versionId, reads)).toMatchObject({ ok: true, data: { reason: "no_donna_model", outdated: true } });
      // A model that does not read pictures does not make a new reading succeed: it is not outdated.
      const blind = route("gpt-3.5-turbo", "openai");
      expect(modelReadsImages("gpt-3.5-turbo")).toBe(false);
      expect((await ask(documentId, versionId, blind) as { data: Record<string, unknown> }).data.outdated).toBeUndefined();
    });

    it("a voice note left for «no key» is outdated once the firm has saved a key that transcribes", async () => {
      const { versionId, documentId } = stale("ogg", "audio", "no_transcription_key");
      expect((await ask(documentId, versionId, { firmKeys: vi.fn(async () => ({})) }) as { data: Record<string, unknown> }).data.outdated).toBeUndefined();
      const withKey = { firmKeys: vi.fn(async () => ({ openai: "sk-synthetic" })) };
      expect(await ask(documentId, versionId, withKey as never)).toMatchObject({ ok: true, data: { reason: "no_transcription_key", outdated: true } });
    });

    it("a reason that is not about the setup (too large, daily cap, held) is never outdated", async () => {
      const { versionId, documentId } = stale("jpg", "image", "too_large");
      const reads = route("claude-sonnet-5-5");
      expect((await ask(documentId, versionId, reads) as { data: Record<string, unknown> }).data.outdated).toBeUndefined();
      expect(reads.resolveRoute).not.toHaveBeenCalled();
    });

    it("says which firm's settings the reader can change only when they are an owner or admin of it", async () => {
      const { versionId, documentId } = stale("jpg", "image", "no_vision");
      tables.org_members = [{ org_id: ORG, user_id: USER, role: "member" }];
      expect((await ask(documentId, versionId) as { data: Record<string, unknown> }).data.settings_org_id).toBeUndefined();
      tables.org_members = [{ org_id: ORG, user_id: USER, role: "admin" }];
      expect(await ask(documentId, versionId)).toMatchObject({ ok: true, data: { settings_org_id: ORG } });
    });
  });
});
