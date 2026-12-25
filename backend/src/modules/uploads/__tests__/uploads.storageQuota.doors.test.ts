import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Two things refuse by the storage quota: opening an upload session, and a
// copy of stored bytes into a space (a document copied into a project, a
// version taken from another document, a copy into skill assets, the
// assistant's copies of a document, the import of a skill add-on). A copy
// asks only through modules/documents/documents.copyFiles.ts. An upload
// session is checked in the database; a
// session that creates documents is checked against the limit; one that adds a
// new version to an existing document (the web editor's save of a Word
// document, an uploaded new version, a replaced version, the add-in's version
// upload) is checked against the limit plus the margin, so saving an edit keeps
// working when the space is full (uploadSessions.routes.test.ts and
// uploads.storageQuota.sql exercise both). The other server writers (generated
// documents, the assistant's edits, the Markdown save, derived documents, the
// edit resolution, the review's edited version, the approved review report, a
// batch of edits over several documents and its withdrawal) ask through `requireStorageRoom`
// before they store, with the same margin; downloads and deletions never ask. Two reads, a person's own
// personal space and a firm's space (owners and administrators), only report
// the usage and refuse nothing. This pins which files may know about the quota.
const SRC = path.resolve(__dirname, "../../..");

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory())
      return name === "__tests__" ? [] : sources(full);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join("/");

describe("who asks the storage quota", () => {
  const files = sources(SRC);

  it("is the upload session opening, the copy door, the routes that answer its refusal and the two usage reads, nothing that writes versions directly, downloads or deletes", () => {
    const askers = files
      .filter((file) =>
        /storageQuota(?!Fill)|storage_space_usage|target_quota_/.test(
          readFileSync(file, "utf8"),
        ),
      )
      .map(relative)
      .sort();
    expect(askers).toEqual([
      "lib/recovery/persistence/approvedArtifactPersistence.ts",
      "lib/runtimeConfig.ts",
      "lib/storageQuota.ts",
      "modules/ai-recovery/ai-recovery.reports.ts",
      "modules/ai-recovery/ai-recovery.routes.ts",
      "modules/chat/engine/tools/documentOps.ts",
      "modules/chat/engine/tools/toolDispatcher.ts",
      "modules/documents/documents.batchCommit.ts",
      "modules/documents/documents.batchWithdrawal.ts",
      "modules/documents/documents.convert.ts",
      "modules/documents/documents.copyFiles.ts",
      "modules/documents/documents.editBatch.ts",
      "modules/documents/documents.edits.ts",
      "modules/documents/documents.markdown.ts",
      "modules/documents/documents.reviewPublication.ts",
      "modules/documents/documents.routes.ts",
      "modules/documents/documents.trackedEdits.ts",
      "modules/documents/documents.versions.ts",
      "modules/documents/documents.whatsapp.ts",
      "modules/orgs/orgs.storageUsage.ts",
      "modules/playbooks/playbooks.operations.ts",
      "modules/projects/projects.documents.ts",
      "modules/projects/projects.routes.ts",
      "modules/skills/skillAddons.routes.ts",
      "modules/skills/skills.addons.ts",
      "modules/skills/skills.assets.ts",
      "modules/skills/skills.routes.ts",
      "modules/uploads/uploads.open.ts",
      "modules/uploads/uploads.sessions.ts",
      "modules/user/user.storageUsage.ts",
    ]);
  });

  it("reads the usage of a space for a copy only in the shared copy helper", () => {
    // The two usage reads (a firm's, a person's) only report the usage; the
    // copy door is the one place that compares it with a size to refuse.
    const readers = files
      .filter((file) => /\bstorageSpaceUsage\(/.test(readFileSync(file, "utf8")))
      .map(relative)
      .sort();
    expect(readers).toEqual([
      "lib/storageQuota.ts",
      "modules/documents/documents.copyFiles.ts",
      "modules/orgs/orgs.storageUsage.ts",
      "modules/user/user.storageUsage.ts",
    ]);
  });

  it("names the database's usage function only where the usage is read, and compares with a size only in the copy helper", () => {
    const naming = files
      .filter((file) => readFileSync(file, "utf8").includes("storage_space_usage"))
      .map(relative)
      .sort();
    expect(naming).toEqual(["lib/storageQuota.ts"]);
    const comparing = files
      .filter((file) => /\bfitsInSpace\(/.test(readFileSync(file, "utf8")))
      .map(relative)
      .sort();
    expect(comparing).toEqual([
      "lib/storageQuota.ts",
      "modules/documents/documents.copyFiles.ts",
    ]);
  });

  it("calls the copy helper only from the three copy flows, and lets a copy ask nothing only for a move inside one space", () => {
    const callers = files
      .filter((file) => /\bcopyDocumentVersionFiles\(\{/.test(readFileSync(file, "utf8")))
      .map(relative)
      .sort();
    expect(callers).toEqual([
      "modules/documents/documents.versions.ts",
      "modules/projects/projects.documents.ts",
      "modules/skills/skills.assets.ts",
    ]);
    // A copy that asks nothing (`room: null`, also as one branch of a
    // condition) belongs only to the version flow, whose move inside one
    // space deletes its source right after.
    const askingNothing = callers.filter((file) =>
      /\broom:\s*(?:null\b|[\w.]+\s*\?\s*null\b)/.test(readFileSync(path.join(SRC, file), "utf8")),
    );
    expect(askingNothing).toEqual(["modules/documents/documents.versions.ts"]);
    expect(readFileSync(path.join(SRC, "modules/documents/documents.versions.ts"), "utf8")).toMatch(
      /room:\s*staysInOneSpace\s*\?\s*null\b/,
    );
  });

  it("lets only the server writers that add stored bytes call the shared room check", () => {
    const callers = files
      .filter((file) => /\brequireStorageRoom\(/.test(readFileSync(file, "utf8")))
      .map(relative)
      .sort();
    expect(callers).toEqual([
      "lib/recovery/persistence/approvedArtifactPersistence.ts",
      "lib/storageQuota.ts",
      "modules/chat/engine/tools/documentOps.ts",
      "modules/documents/documents.batchWithdrawal.ts",
      "modules/documents/documents.convert.ts",
      "modules/documents/documents.editBatch.ts",
      "modules/documents/documents.edits.ts",
      "modules/documents/documents.markdown.ts",
      "modules/documents/documents.reviewPublication.ts",
      "modules/documents/documents.trackedEdits.ts",
      "modules/documents/documents.whatsapp.ts",
    ]);
  });

  it("opens sessions through one function only", () => {
    const callers = files
      .filter((file) => readFileSync(file, "utf8").includes('"create_upload_session"'))
      .map(relative);
    expect(callers).toEqual(["modules/uploads/uploads.sessions.ts"]);
  });
});
