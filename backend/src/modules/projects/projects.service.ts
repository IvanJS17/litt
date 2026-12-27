// Business logic + data-access for the projects module.
//
// These functions are the service layer behind projects.routes.ts. They take
// an explicit Supabase client (`db`) plus request-derived primitives, perform
// the project / document / folder orchestration, and RETURN values or typed
// error results. They never touch req/res — the thin route handlers map the
// results onto HTTP status codes, headers, and response bodies.
//
// The implementation is split by concern across sibling files; this module is
// the aggregate surface the routes (and tests) import from:
//
//   projects.shared.ts     — shared types + helpers (Db, normalisers, …)
//   projects.crud.ts       — overview, create, detail, people, update,
//                            delete, export manifest
//   projects.access.ts     — direct grants + organization access overrides
//   projects.documents.ts  — list, assign/copy, rename
//   projects.folders.ts    — subfolders + moving documents between them
//   projects.chats.ts      — list a project's chats

export { normalizeOptionalString } from "./projects.shared";

export {
  getProjectsOverview,
  getProjectSummaries,
  searchProjectDirectory,
  getProjectFilterOptions,
  listProjectIds,
  createProject,
  getProjectDetail,
  getProjectPeople,
  updateProject,
  deleteProject,
  exportProjectManifest,
} from "./projects.crud";

export {
  listProjectAccess,
  grantProjectAccess,
  revokeProjectAccess,
  type ProjectAccessFailure,
} from "./projects.access";

export {
  getProjectCarrierOptions,
  changeProjectCarrier,
} from "./projects.carrier";

export {
  listProjectDocuments,
  getProjectDirectoryLevel,
  assignOrCopyDocument,
  renameProjectDocument,
} from "./projects.documents";

export {
  createProjectFolder,
  updateProjectFolder,
  deleteProjectFolder,
  moveProjectDocument,
  resolveProjectFolderPath,
  expandProjectFolders,
  type ProjectFolderFilter,
} from "./projects.folders";

export {
  getMatterBrief,
  parseBriefSince,
  type BriefSince,
  type BriefTotals,
  type MatterBrief,
} from "./projects.brief";

export {
  getMatterTimeline,
  timelineWindow,
  type MatterTimeline,
  type OwnOutputs,
  type TimelineKind,
  type TimelineWindow,
} from "./projects.timeline";

export {
  MATTER_DOCUMENTS_PAGE,
  listedDocuments,
  getMatterTree,
  getMatterDocumentSummary,
  proposeOrganization,
  applyOrganization,
  organizeDirectly,
  undoLastOrganization,
  refreshMatterIndex,
  createOrganizedFolder,
  ensureUnclassifiedFolder,
  landingFolderForUpload,
  PLAN_STALE_CODE,
  PLAN_CHANGED_CODE,
  type OrganizeSource,
  type ProposedPlan,
} from "./projects.organize";
export { MAX_PLAN_OPS, operationsSchema as organizeOperationsSchema, type Op as OrganizeOp } from "./projects.organizePlan";

export {
  trashMatterDocument,
  restoreMatterDocument,
  listMatterTrash,
  purgeMatterDocument,
} from "./projects.trash";

export { listProjectChats } from "./projects.chats";

export { deleteProjectsByIds } from "./projects.lifecycle";
export { buildProjectExportManifest, projectManifestFilename } from "./projects.export";
