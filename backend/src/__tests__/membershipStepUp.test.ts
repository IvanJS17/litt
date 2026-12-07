// Routes that change who belongs to a firm, what role they hold, who is
// invited, a firm's settings, or who can reach a matter, a conversation, a
// review, a workflow or a playbook (access, sharing, visibility, moving a
// review into or out of a matter), or who mentors whom, need the second factor
// when the acting account has one (`requireMfaIfEnrolled`).
//
// `modules/orgs/orgs.routes.stepUp.test.ts` walks every write of the
// organization router. This test covers the rest of the backend: it loads the
// router of every module, reads the registered routes (not a list kept by
// hand) and fails when a write whose path names members, roles, invitations,
// owners, settings, access, sharing, visibility, mentors or pupils has no
// `requireMfaIfEnrolled` ahead of its handler. A new route in any module is
// judged without anyone remembering to add it here.
//
// Scope: the test goes by the route's own path as registered in its router, not
// by the prefix the router is mounted under. Routes whose path does not name
// one of those things but whose body can change who can reach something (the
// visibility of a matter or a workflow, the matter of a review) carry a
// conditional guard (`requireMfaIfBodyCarries`); they are listed in
// CONDITIONAL below and checked one by one.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Router } from "express";
import { describe, expect, it } from "vitest";
import { requireMfaIfEnrolled } from "../middleware/auth";
import { MODULES, type Found, type Layer, routers } from "./helpers/routeRegistry";

// What makes a write a membership, role, invitation, settings, access, sharing, visibility or mentoring change.
const SENSITIVE_PATH = /(^|\/)(members?|roles?|invitations?|owners?|settings?|access|shares?|visibility|mentors?|pupils?)(\/|$|:)|\/(owner|retainer|drive-folder)(\/|$)/i;

// Routes that match but legitimately skip the second factor, with the reason.
// An entry is keyed by method, path, file and the exported router's name, and
// must match exactly one registered route. An entry is a reviewable decision:
// say why, in one line, and only what is true of that one route.
const ALLOWLIST: { label: string; reason: string }[] = [
    { label: "PATCH /settings (memory/memory.routes.ts userMemoryRouter)", reason: "a person's own memory preferences; no firm setting" },
    {
        label: "PATCH /settings (memory/memory.routes.ts projectMemoryRouter)",
        reason: "a matter's memory setting, changed by someone who manages that matter; not a firm-wide setting",
    },
    { label: "POST /invitations/:invitationId/accept (user/user.routes.ts userRouter)", reason: "the invited person answers their own invitation; it changes nothing for the firm's other members" },
    { label: "POST /invitations/:invitationId/decline (user/user.routes.ts userRouter)", reason: "the invited person answers their own invitation; it changes nothing for the firm's other members" },
    { label: "PUT /pupils/:userId/stages (training/training.routes.ts orgTrainingRouter)", reason: "sets a pupil's stage in one practice area; changes neither who mentors them nor who is a pupil" },
    { label: "PUT /pupils/:userId/stages/level (training/training.routes.ts orgTrainingRouter)", reason: "sets a pupil's level (1 or 2) in one practice area, like the stage; changes neither who mentors them nor who is a pupil, and only eases what a turn asks of them" },
    { label: "DELETE /pupils/:userId/stages (training/training.routes.ts orgTrainingRouter)", reason: "clears a pupil's stage in a practice area; changes neither who mentors them nor who is a pupil" },
];

// Routes that ask for the second factor only when the body carries the field that changes who can reach the item.
const CONDITIONAL: { method: string; path: string; file: string; field: string }[] = [
    { method: "patch", path: "/:projectId", file: "projects/projects.routes.ts", field: "visibility" },
    { method: "patch", path: "/:workflowId", file: "workflows/workflows.routes.ts", field: "visibility" },
    { method: "patch", path: "/:reviewId", file: "tabular/tabular.routes.ts", field: "project_id" },
    { method: "patch", path: "/:typeId", file: "requests/requests.routes.ts", field: "formative" },
];

/** Judges every non-read route whose path matches: which lack the guard, how many matched, and how often each allowlist entry matched. */
function judge(found: Found[], allowlist: { label: string }[] = ALLOWLIST) {
    const missing: string[] = [];
    const matches = new Map(allowlist.map((a) => [a.label, 0]));
    let sensitive = 0;
    for (const { file, name, stack } of found) {
        for (const { route } of stack) {
            if (!route) continue;
            const handlers = route.stack.map((s) => s.handle);
            // A route that answers 405 changes nothing.
            if ((handlers[handlers.length - 1] as { name: string }).name === "notSupported") continue;
            const guard = handlers.indexOf(requireMfaIfEnrolled);
            for (const path of [route.path].flat()) {
                for (const method of Object.keys(route.methods)) {
                    if (method === "get" || !SENSITIVE_PATH.test(path)) continue;
                    const label = `${method.toUpperCase()} ${path} (${file} ${name})`;
                    if (matches.has(label)) {
                        matches.set(label, (matches.get(label) ?? 0) + 1);
                        continue;
                    }
                    sensitive += 1;
                    if (guard < 0 || guard === handlers.length - 1) missing.push(label);
                }
            }
        }
    }
    return { missing, sensitive, matches };
}

const wrongEntries = (matches: Map<string, number>) =>
    [...matches].filter(([, count]) => count !== 1).map(([label, count]) => `${label} matches ${count} registered routes (it must match exactly one)`);

describe("second factor on membership, role, invitation, settings, access, sharing, visibility and mentoring writes", () => {
    it("every such write route carries requireMfaIfEnrolled ahead of its handler", async () => {
        const { missing, sensitive } = judge(await routers());
        expect(sensitive, "the path pattern should still find the firm's member, invitation, settings, access, sharing, visibility and mentoring routes").toBeGreaterThanOrEqual(20);
        expect(missing, "add requireMfaIfEnrolled before the handler of each route listed (or list it in ALLOWLIST with a reason)").toEqual([]);
    });

    it("every ALLOWLIST entry names exactly one registered route", async () => {
        const { matches } = judge(await routers());
        expect(wrongEntries(matches), "fix or remove each ALLOWLIST entry listed: one that matches no route is stale, one that matches several exempts more than its reason says").toEqual([]);
    });

    it.each(CONDITIONAL)("$method $path ($file) asks only when the body carries $field, ahead of its handler", async ({ method, path, file, field }) => {
        const matching = (await routers([file])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods[method]);
        expect(matching, "exactly one such route is registered in that file").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        const guard = handlers.findIndex((h) => typeof h === "function" && h !== requireMfaIfEnrolled && h.toString().includes("requireMfaIfEnrolled"));
        expect(guard, "a conditional second-factor guard before the handler").toBeGreaterThanOrEqual(0);
        expect(guard).toBeLessThan(handlers.length - 1);
        // It is the guard for this field: a body that carries it reaches the second-factor check (here, with no session, it answers 401 and never calls next); one that does not goes straight on.
        const run = async (body: unknown) => {
            const out: string[] = [];
            const res = { locals: {}, status: () => ({ json: () => out.push("answered") }) };
            await (handlers[guard] as (...a: unknown[]) => unknown)({ body, method: "PATCH", originalUrl: "/x" }, res, () => out.push("next"));
            return out;
        };
        expect(await run({ unrelated: 1 })).toEqual(["next"]);
        expect(await run({ [field]: "value" })).toEqual(["answered"]);
    });

    describe("the judgement itself", () => {
        const fake = (file: string, name: string, routes: [string, string][]): Found => {
            const router = Router();
            for (const [method, path] of routes) (router as unknown as Record<string, (p: string, h: () => void) => void>)[method](path, () => {});
            return { file, name, stack: router.stack as unknown as Layer[] };
        };
        const entry = [{ label: "PATCH /settings (a/a.routes.ts firstRouter)" }];

        it("exempts only the route the entry names, not another with the same method and path in the same file", () => {
            const { missing, matches } = judge([fake("a/a.routes.ts", "firstRouter", [["patch", "/settings"]]), fake("a/a.routes.ts", "secondRouter", [["patch", "/settings"]])], entry);
            expect(missing).toEqual(["PATCH /settings (a/a.routes.ts secondRouter)"]);
            expect(wrongEntries(matches)).toEqual([]);
        });

        it("reports an entry whose route no longer exists", () => {
            const { matches } = judge([fake("a/a.routes.ts", "secondRouter", [["patch", "/settings"]])], entry);
            expect(wrongEntries(matches)).toEqual(["PATCH /settings (a/a.routes.ts firstRouter) matches 0 registered routes (it must match exactly one)"]);
        });
    });
});

// ---------------------------------------------------------------------------
// The class «permanent destruction of document bytes» (AGENTS.md security rule 1
// and docs/matter-papelera.md): a route that ends with a document, one of its
// versions, or a container of documents gone for good asks the second factor.
// Moving to the Papelera and restoring destroy nothing and do not ask. Account
// erasure has its own flow (re-authentication, a delay and a recorded request).
// The route is judged by its own path as registered, like the rest of this file.
// ---------------------------------------------------------------------------
const DESTROYS_DOCUMENT_BYTES: { method: string; path: string; file: string; reason: string }[] = [
    { method: "delete", path: "/:projectId/trash/:documentId", file: "projects/projects.routes.ts", reason: "«Eliminar definitivamente» from a matter's Papelera" },
    { method: "delete", path: "/:documentId", file: "documents/documents.routes.ts", reason: "deletes a document and its files: a document outside a matter (no Papelera), or one in a matter's Papelera" },
    { method: "delete", path: "/:documentId/versions/:versionId", file: "documents/documents.routes.ts", reason: "deletes one version and its file" },
    { method: "delete", path: "/:projectId/folders/:folderId", file: "projects/projects.routes.ts", reason: "deletes a matter's folder with every document below it" },
    { method: "delete", path: "/:projectId", file: "projects/projects.routes.ts", reason: "deletes a whole matter with its documents" },
    { method: "delete", path: "/:kind/folders/:folderId", file: "library/library.routes.ts", reason: "deletes a library folder with every document below it" },
    { method: "delete", path: "/:workflowId", file: "workflows/workflows.routes.ts", reason: "deletes a workflow with the documents attached to it" },
    { method: "delete", path: "/:workflowId/assets/:assetId", file: "workflows/workflows.routes.ts", reason: "deletes a document attached to a workflow" },
    { method: "delete", path: "/:orgId/archives/:archiveId", file: "orgs/orgs.routes.ts", reason: "deletes a departed member's archived work for good (guarded by requireOrgMutation)" },
    { method: "post", path: "/:orgId/archives/delete", file: "orgs/orgs.routes.ts", reason: "deletes several archived items for good (guarded by requireOrgMutation)" },
];

// Source files that call a primitive which destroys document bytes, and why none of them is an unguarded route.
const DESTROYING_SOURCES: Record<string, string> = {
    "documents/documents.access.ts": "deleteDocument: DELETE /single-documents/:documentId and the matter's Papelera delete (guarded above)",
    "documents/documents.versions.ts": "deleteVersion: DELETE /single-documents/:documentId/versions/:versionId (guarded above)",
    "documents/documents.shared.ts": "deleteDocumentAndVersionFiles: the helper behind the delete above and the two rollbacks below",
    "documents/documents.split.ts": "removes the document it just created when a split fails; the person's own document is untouched",
    "documents/documents.convert.ts": "removes the copy it just created when a conversion fails; the person's own document is untouched",
    "documents/documents.lifecycle.ts": "discards a version that never became current, best effort, as part of a failed edit; no route",
    "documents/documents.cleanup.ts": "deleteCollectionDocuments: the folder deletes below (guarded above)",
    "documents/documents.cleanupJobs.ts": "the cleanup that follows a delete; it chooses nothing",
    "documents/documents.service.ts": "re-exports",
    "projects/projects.crud.ts": "deleteProject: DELETE /projects/:projectId (guarded above)",
    "projects/projects.service.ts": "re-exports",
    "projects/projects.lifecycle.ts": "deleteProjectsByIds: DELETE /projects/:projectId (guarded above), the organization purge and account erasure",
    "projects/projects.shared.ts": "deleteProjectDocumentsAndVersionFiles: matter folder delete (guarded above)",
    "library/library.service.ts": "deleteLibraryFolder (guarded above)",
    "workflows/workflows.assets.ts": "deleteWorkflowAsset (guarded above)",
    "workflows/workflows.crud.ts": "deleteWorkflow (guarded above)",
    "orgs/orgs.dataCleanup.ts": "deleting an organization's content: its HTTP routes answer 405 (notSupported); reached only from the organization purge job",
    "orgs/orgs.retention.ts": "departure archives: both delete routes are guarded by requireOrgMutation (above)",
    "../application/accounts/dataCleanup.ts": "account erasure: its own flow (password re-authentication, a recorded request and a delay), not a per-document action",
};
const DESTROYING_CALL = /\b(deleteCollectionDocuments|deleteDocumentAndVersionFiles|captureInlineDocumentCleanup|deleteProjectsByIds)\b/;

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(full);
        return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : [];
    });
}

describe("second factor on permanently destroying document bytes", () => {
    it.each(DESTROYS_DOCUMENT_BYTES)("$method $path ($file) carries requireMfaIfEnrolled ahead of its handler: $reason", async ({ method, path, file }) => {
        const matching = (await routers([file])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods[method]);
        expect(matching, "exactly one such route is registered in that file").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        // requireOrgMutation is [requireAuth, refusePersonalOrg, requireMfaIfEnrolled], flattened into the route's stack.
        const guard = handlers.indexOf(requireMfaIfEnrolled);
        expect(guard, "requireMfaIfEnrolled on the route").toBeGreaterThanOrEqual(0);
        expect(guard).toBeLessThan(handlers.length - 1);
    });

    it("moving to the Papelera and restoring do not ask: they destroy nothing", async () => {
        for (const path of ["/:projectId/documents/:documentId/trash", "/:projectId/documents/:documentId/restore"]) {
            const matching = (await routers(["projects/projects.routes.ts"])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods.post);
            expect(matching, path).toHaveLength(1);
            expect(matching[0].route!.stack.map((s) => s.handle), path).not.toContain(requireMfaIfEnrolled);
        }
    });

    it("every source file that calls a primitive destroying document bytes is accounted for", () => {
        const root = join(MODULES, "..");
        const found = [MODULES, join(root, "application")]
            .flatMap(sources)
            .filter((f) => DESTROYING_CALL.test(readFileSync(f, "utf8")))
            .map((f) => relative(MODULES, f))
            .sort();
        expect(found, "a new file destroys document bytes: guard the route that reaches it with requireMfaIfEnrolled, add that route to DESTROYS_DOCUMENT_BYTES, and list the file in DESTROYING_SOURCES with why").toEqual(Object.keys(DESTROYING_SOURCES).sort());
    });
});
