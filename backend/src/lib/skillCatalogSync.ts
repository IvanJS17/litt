import { readFile } from "fs/promises";
import { contentTypeForDocumentType } from "./documentTypes";
import { MX_CIVIL_COMMERCIAL_SYNC_ENTRY } from "./recovery/workflows/mxCivilCommercialPlaybook";
import { storageEnabled, uploadFile } from "./storage";
import {
  prepareSkillCatalog,
  removePreparedSkillCatalog,
  validateSkillCatalogDocument,
  type SkillCatalogSourceOptions,
  type SkillCatalogSourceSkill,
} from "./skillCatalogSource";
import type { Db } from "./supabase";

export type SkillCatalogSyncResult = {
  skills: number;
  assets: number;
  /** Upstream import commit; owned entries retain their own source commits. */
  sourceCommit: string;
};

function metadataWithoutTemporaryAssets(
  skill: SkillCatalogSourceSkill,
  assets: Array<{
    filename: string;
    file_type: string;
    storage_path: string;
    size_bytes: number;
    content_hash: string;
  }>,
) {
  const { assets: _assets, ...metadata } = skill;
  return { ...metadata, assets };
}

/**
 * The import's provenance for every upstream entry: where the catalog content
 * came from and what review it has passed. `mike_skills` is the only
 * seeded catalog, so each row states its own source instead of relying on the
 * batch commit alone, and LiTT-audience content is never presented as legally
 * validated when it is not.
 */
function upstreamProvenance(document: {
  source_repository: string;
  source_commit: string;
}) {
  return {
    source: `https://github.com/${document.source_repository}/tree/${document.source_commit}`,
    approval_provenance: "Upstream catalog import; LiTT legal validation pending",
  };
}

export async function syncSkillCatalog(
  db: Db,
  options: SkillCatalogSourceOptions = {},
): Promise<SkillCatalogSyncResult> {
  const prepared = await prepareSkillCatalog(options);
  try {
    const document = validateSkillCatalogDocument(
      JSON.parse(await readFile(prepared.catalogPath, "utf8")) as unknown,
    );
    // The MX playbook is owned content with its own source commit. A catalog
    // that also declares its key would be replaced by the seed on every sync,
    // so the collision fails instead of silently changing which content wins.
    if (
      document.skills.some(
        (skill) =>
          skill.skill_key === MX_CIVIL_COMMERCIAL_SYNC_ENTRY.skill_key,
      )
    ) {
      throw new Error(
        `Upstream catalog collides with reserved skill key '${MX_CIVIL_COMMERCIAL_SYNC_ENTRY.skill_key}'`,
      );
    }
    let assetCount = 0;
    const databaseSkills = [];
    const hasAssets = document.skills.some(
      (skill) => skill.assets.length > 0,
    );
    if (hasAssets && !storageEnabled) {
      throw new Error(
        "Skill assets require configured S3-compatible storage",
      );
    }

    for (const skill of document.skills) {
      const databaseAssets = [];
      for (const asset of skill.assets) {
        if (storageEnabled) {
          const storagePath =
            `mike-workflows/${skill.skill_key}/` +
            `${asset.content_hash}/${asset.filename}`;
          const bytes = await readFile(asset.temporary_path);
          await uploadFile(
            storagePath,
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer,
            contentTypeForDocumentType(asset.file_type),
          );
          databaseAssets.push({
            filename: asset.filename,
            file_type: asset.file_type,
            storage_path: storagePath,
            size_bytes: asset.size_bytes,
            content_hash: asset.content_hash,
          });
          assetCount += 1;
        }
      }
      databaseSkills.push({
        ...metadataWithoutTemporaryAssets(skill, databaseAssets),
        ...upstreamProvenance(document),
      });
    }
    databaseSkills.push(MX_CIVIL_COMMERCIAL_SYNC_ENTRY);

    const { error } = await db.rpc("replace_mike_skills", {
      p_source_commit: document.source_commit,
      p_skills: databaseSkills,
    });
    if (error) throw error;

    return {
      skills: databaseSkills.length,
      assets: assetCount,
      sourceCommit: document.source_commit,
    };
  } finally {
    await removePreparedSkillCatalog(prepared);
  }
}
