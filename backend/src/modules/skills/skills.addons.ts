import { askRoomForBatch, createDocumentVersion } from "../documents/documents.service";
import { StorageQuotaExceededError } from "../../lib/storageQuota";
// Business logic + data access for the skill ADD-ON CATALOG — the
// read-only `mike_skills` rows (distribution = "addon") a user can browse
// and import into their own `skills` table.
//
// This is a topic file of the skills module: it takes an explicit `Db`,
// returns typed `ServiceResult`s, and never imports express or touches
// req/res. The thin handlers in skillAddons.routes.ts map the results onto
// status codes. Its functions are re-exported by name from
// skills.service.ts, the module facade.

import crypto from "crypto";
import { AppError } from "../../lib/appError";
import { resolveSkillWorkspace } from "./skills.crud";
import type { Db } from "../../lib/supabase";
import { downloadFile, headFile, storageKey, uploadFile } from "../../lib/storage";
import { enqueueStorageCleanup } from "../../lib/dbq/enqueue";
import { chunkArray } from "../../lib/arrays";
import {
  contentTypeForDocumentType,
  MAX_DOCUMENT_UPLOAD_BYTES,
  requiresLibreOfficeTextExtraction,
} from "../../lib/documentTypes";
import { contentSha256 } from "../../lib/documentVersions";
import { convertedPdfKey } from "../../lib/convert";
import {
  loadDocumentDisplay,
  prepareDocumentDisplay,
  type DocumentDisplayPayload,
} from "../../lib/documentDisplay";
import {
  failure,
  internalFailure,
  ok,
  type ServiceFailure,
  type ServiceResult,
} from "../../lib/serviceResult";

// The catalog columns the list endpoint projects. Kept as one string so the
// select list stays byte-identical to the pre-move query.
const ADDON_LIST_COLUMNS =
  "id, skill_key, pack_key, pack_title, pack_description, pack_version, version, title, description, type, contributors, language, practice, jurisdictions, active, updated_at";

// PostgREST filters travel in the query string (and PostgREST echoes them back
// in Content-Location), so an unbounded `in.(...)` list grows with the catalog
// until a proxy rejects the request or response. 50 UUIDs keep it under ~2 KB.
const ASSET_LOOKUP_BATCH_SIZE = 50;

type AddonAssetRow = {
  id: string;
  mike_skill_id: string;
  filename: string;
  file_type: string | null;
  size_bytes: number | null;
  created_at: string;
};

/** A catalog row as sent to the client: `skill_key` renamed to `addon_key`. */
export type SkillAddonSummary = Record<string, unknown>;

/**
 * List the active add-on catalog, optionally narrowed to one skill type,
 * with each assistant add-on's assets attached.
 */
export async function listSkillAddons(
  db: Db,
  params: { type: string | null },
): Promise<ServiceResult<SkillAddonSummary[]>> {
  let query = db
    .from("mike_skills")
    .select(ADDON_LIST_COLUMNS)
    .eq("distribution", "addon")
    .eq("active", true);
  if (params.type === "assistant" || params.type === "tabular")
    query = query.eq("type", params.type);
  const { data, error } = await query.order("title", { ascending: true });
  if (error) return internalFailure(error);
  const addons = (data ?? []) as Record<string, unknown>[];
  const assistantIds = addons
    .filter((addon) => addon.type === "assistant")
    .map((addon) => addon.id as string);
  // Each add-on's assets land in exactly one batch, so per-batch ordering by
  // created_at is enough to keep every add-on's asset list ordered.
  const assets: AddonAssetRow[] = [];
  for (const batch of chunkArray(assistantIds, ASSET_LOOKUP_BATCH_SIZE)) {
    const { data, error: assetsError } = await db
      .from("mike_skill_assets")
      .select("id, mike_skill_id, filename, file_type, size_bytes, created_at")
      .in("mike_skill_id", batch)
      .order("created_at", { ascending: true });
    if (assetsError) return internalFailure(assetsError);
    assets.push(...((data ?? []) as AddonAssetRow[]));
  }
  const assetsByAddon = new Map<string, AddonAssetRow[]>();
  for (const asset of assets) {
    const current = assetsByAddon.get(asset.mike_skill_id) ?? [];
    current.push(asset);
    assetsByAddon.set(asset.mike_skill_id, current);
  }
  return ok(
    addons.map(({ skill_key, ...addon }) => ({
      ...addon,
      addon_key: skill_key,
      assets: (assetsByAddon.get(addon.id as string) ?? []).map(
        ({ mike_skill_id: _skillId, ...asset }) => asset,
      ),
    })),
  );
}

/**
 * Resolve the display bytes for one asset of an assistant add-on. The caller
 * streams the payload; a missing add-on, asset, or object is a 404.
 */
export async function loadSkillAddonAssetDisplay(
  db: Db,
  params: { addonId: string; assetId: string; signal?: AbortSignal },
): Promise<ServiceResult<DocumentDisplayPayload>> {
  const { data: addon, error: addonError } = await db
    .from("mike_skills")
    .select("id, type")
    .eq("id", params.addonId)
    .eq("distribution", "addon")
    .eq("active", true)
    .maybeSingle();
  if (addonError) return internalFailure(addonError);
  if (!addon || addon.type !== "assistant") {
    return failure("not_found", "Add-on not found");
  }

  const { data: asset, error: assetError } = await db
    .from("mike_skill_assets")
    .select("id, filename, file_type, storage_path")
    .eq("id", params.assetId)
    .eq("mike_skill_id", addon.id)
    .maybeSingle();
  if (assetError) return internalFailure(assetError);
  if (!asset) {
    return failure("not_found", "Asset not found");
  }

  try {
    const display = await loadDocumentDisplay({
      filename: asset.filename,
      fileType: asset.file_type,
      storagePath: asset.storage_path,
      signal: params.signal,
    });
    if (!display) {
      return failure("not_found", "Asset not found in storage");
    }
    return ok(display);
  } catch (error) {
    return internalFailure(error);
  }
}

/** One catalog row in full, with its assistant assets attached. */
export async function getSkillAddon(
  db: Db,
  params: { addonId: string },
): Promise<ServiceResult<Record<string, unknown>>> {
  const { data, error } = await db
    .from("mike_skills")
    .select("*")
    .eq("id", params.addonId)
    .eq("distribution", "addon")
    .eq("active", true)
    .maybeSingle();
  if (error || !data) {
    return failure("not_found", "Add-on not found");
  }
  let assets = null;
  if (data.type === "assistant") {
    const { data: assistantAssets, error: assetsError } = await db
      .from("mike_skill_assets")
      .select("id, filename, file_type, size_bytes, created_at")
      .eq("mike_skill_id", data.id)
      .order("created_at", { ascending: true });
    if (assetsError) {
      return internalFailure(assetsError);
    }
    assets = assistantAssets;
  }
  const { skill_key, ...addon } = data;
  return ok({
    ...addon,
    addon_key: skill_key,
    assets: assets ?? [],
  });
}

/** The skill payload returned to the client after a successful import. */
// The freshly inserted `skills` row, handed back RAW. Serializing it is the
// route's job, through the same withDatabaseSkill the skills facade uses
// for GET /skills/:id — rebuilding the shape here is what let it drift.
export type ImportedSkill = Record<string, unknown> & {
  id: string;
  user_id: string | null;
};

// Copying the add-on's assets can fail after the skill row exists. That
// path is its own failure kind because it answers 500 with a SPECIFIC detail
// ("Failed to copy add-on assets") rather than the opaque internal-error body
// `sendServiceFailure` produces for kind "error".
export type SkillAddonImportFailure =
  | ServiceFailure
  // The assets would not fit in the space the person's documents fill.
  | { ok: false; kind: "storage_quota_exceeded" }
  | {
      ok: false;
      kind: "assets_copy_failed";
      detail: string;
      /** What went wrong, for the route's report; never for the response. */
      error: AppError;
    };

export type ImportSkillAddonResult =
  | { ok: true; data: ImportedSkill }
  | SkillAddonImportFailure;

/**
 * Copy a catalog add-on into the caller's own skills, duplicating any
 * assistant assets into their document library.
 */
export async function importSkillAddon(
  db: Db,
  params: { addonId: string; userId: string; orgId?: unknown },
): Promise<ImportSkillAddonResult> {
  const { userId } = params;
  const { data: addon, error: addonError } = await db
    .from("mike_skills")
    .select("*")
    .eq("id", params.addonId)
    .eq("distribution", "addon")
    .eq("active", true)
    .maybeSingle();
  // A failed lookup is not the same as a missing add-on; reporting 404 for both
  // told the user to stop retrying a request that might well succeed.
  if (addonError) return internalFailure(addonError);
  if (!addon) return failure("not_found", "Add-on not found");

  // Same workspace rule as creating a skill; the import is private there
  // until someone shares it (PATCH, with step-up).
  const workspace = await resolveSkillWorkspace(db, userId, params.orgId);
  if (!workspace.ok) return failure("validation", workspace.detail);

  const { data: skill, error } = await db
    .from("skills")
    .insert({
      user_id: userId,
      title: addon.title,
      type: addon.type,
      prompt_md: addon.prompt_md,
      columns_config: addon.columns_config,
      // Catalog rows may omit these; fall back to the skills
      // column defaults rather than inserting explicit nulls.
      language: addon.language ?? "English",
      practice: addon.practice ?? "General Transactions",
      jurisdictions: addon.jurisdictions ?? ["General"],
      org_id: workspace.orgId,
      visibility: "private",
    })
    .select("*")
    .single();
  if (error || !skill) {
    return internalFailure(
      error ?? new Error("Skill add-on import returned no data"),
    );
  }

  const createdStoragePaths: string[] = [];
  try {
    const { data: assets, error: assetsError } =
      addon.type === "assistant"
        ? await db
            .from("mike_skill_assets")
            .select("filename, file_type, storage_path, size_bytes")
            .eq("mike_skill_id", addon.id)
            .order("created_at", { ascending: true })
        : { data: [], error: null };
    if (assetsError) throw assetsError;
    // The assets belong to the skill, in its workspace (as copying documents
    // into a skill does): their space is asked once, for every asset, before
    // the first object is written.
    await askRoomForBatch(
      { db, userId, purpose: "document_create", destination: { scope: "skill", skill_id: skill.id } },
      (assets ?? []).map((asset) => ({
        storage_path: asset.storage_path,
        size_bytes: asset.size_bytes,
      })),
    );
    for (const asset of assets ?? []) {
      // The store's own size first: an asset larger than the upload
      // maximum, or one whose size the store does not state, is not read.
      const head = await headFile(asset.storage_path);
      const bytes =
        head && head.sizeStated !== false && head.size <= MAX_DOCUMENT_UPLOAD_BYTES
          ? await downloadFile(asset.storage_path)
          : null;
      if (!bytes) throw new Error(`Asset '${asset.filename}' is unavailable`);
      const documentId = crypto.randomUUID();
      const versionId = crypto.randomUUID();
      const contentHash = contentSha256(bytes);
      const sourcePath = storageKey(userId, documentId, asset.filename);
      await uploadFile(
        sourcePath,
        bytes,
        contentTypeForDocumentType(asset.file_type),
      );
      createdStoragePaths.push(sourcePath);
      let pdfStoragePath: string | null = null;
      if (requiresLibreOfficeTextExtraction(asset.file_type)) {
        const display = await prepareDocumentDisplay({
          filename: asset.filename,
          fileType: asset.file_type,
          sourceBytes: bytes,
        });
        pdfStoragePath = convertedPdfKey(userId, documentId);
        await uploadFile(
          pdfStoragePath,
          display.bytes.buffer.slice(
            display.bytes.byteOffset,
            display.bytes.byteOffset + display.bytes.byteLength,
          ) as ArrayBuffer,
          display.contentType,
        );
        createdStoragePaths.push(pdfStoragePath);
      }
      const { error: documentError } = await db.from("documents").insert({
        id: documentId,
        skill_id: skill.id,
        // Without a project the database stamps no organization: the skill's.
        org_id: skill.org_id ?? null,
        user_id: userId,
        status: "processing",
        library_kind: "skill_asset",
      });
      if (documentError) throw documentError;
      const { error: versionError } = await createDocumentVersion(db, {
          // Catalog material is nobody's draft: never sealed.
          authorship: { kind: "catalog" },
          id: versionId,
          document_id: documentId,
          storage_path: sourcePath,
          pdf_storage_path: pdfStoragePath,
          source: "upload",
          version_number: 1,
          filename: asset.filename,
          file_type: asset.file_type,
          size_bytes: asset.size_bytes ?? bytes.byteLength,
          content_sha256: contentHash,
        });
      if (versionError) throw versionError;
      const { error: readyError } = await db
        .from("documents")
        .update({
          status: "ready",
          updated_at: new Date().toISOString(),
        })
        .eq("id", documentId);
      if (readyError) throw readyError;
    }
  } catch (error) {
    // Rollback order matters: drop the skill row first, so nothing can
    // reference the half-made copies, then hand the object deletes to the
    // durable storage.cleanup job. A Promise.all of best-effort
    // deletes died with the request — a restart mid-loop, or a single
    // storage error, leaked every copy made so far with no row left
    // pointing at them. The job retries until they are actually gone.
    await db
      .from("skills")
      .delete()
      .eq("id", skill.id)
      .eq("user_id", userId);
    await enqueueStorageCleanup(db, createdStoragePaths);
    if (error instanceof StorageQuotaExceededError)
      return { ok: false, kind: "storage_quota_exceeded" };
    // The storage or database failure is the cause: its code reaches
    // the report as failure_code, where the bare detail string said nothing.
    return {
      ok: false,
      kind: "assets_copy_failed",
      detail: "Failed to copy add-on assets",
      error: new AppError(
        "skills.addon_failed",
        "Skill add-on assets could not be copied",
        { cause: error },
      ),
    };
  }

  return ok(skill as ImportedSkill);
}
