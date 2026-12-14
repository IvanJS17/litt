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

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router } from "express";
import { describe, expect, it } from "vitest";
import { requireMfaIfEnrolled } from "../middleware/auth";
import { MODULES, type Found, type Layer, routers } from "./helpers/routeRegistry";
import { destroyingFunctions, destroyingRoutes, sourceFiles, type FoundRoute } from "./helpers/destroysBytes";

// What makes a write a membership, role, invitation, settings, access, sharing, visibility or mentoring change.
const SENSITIVE_PATH = /(^|\/)(members?|team|roles?|invitations?|owners?|settings?|access|shares?|visibility|mentors?|pupils?)(\/|$|:)|\/(owner|retainer|drive-folder)(\/|$)/i;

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
    { label: "POST /invitations/:token/totp (client-portal/client-portal.routes.ts clientPortalRouter)", reason: "the invited client's person sets up their own second factor with the one-use token of their invitation; a client account is not a firm user and this changes nothing for the firm's members" },
    { label: "POST /invitations/:token/complete (client-portal/client-portal.routes.ts clientPortalRouter)", reason: "the invited client's person answers their own invitation (password, second factor, client terms); the lawyer's act of inviting is the one that asks the second factor (POST .../people/:personId/invite)" },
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
// The WhatsApp link (docs/whatsapp.md): linking a number, unlinking it and assigning a group to a
// matter decide what a firm's matters receive, so each write asks for the second factor. Their
// paths name none of the words above, so they are listed here and judged against the live router.
// ---------------------------------------------------------------------------

// Asking the worker to read the group list again changes nothing a matter receives and the page does it on
// opening, so it is the one write that does not ask (owners and admins only, throttled).
const WHATSAPP_NO_STEP_UP: [string, string][] = [["post", "/groups/refresh"]];
const WHATSAPP_WRITES: [string, string][] = [
    ["post", "/link"],
    ["delete", "/link"],
    ["put", "/groups/:groupId/matter"],
    ["delete", "/groups/:groupId/matter"],
];

describe("second factor on the WhatsApp link", () => {
    it.each(WHATSAPP_WRITES)("%s %s carries requireMfaIfEnrolled ahead of its handler", async (method, path) => {
        const matching = (await routers(["whatsapp/whatsapp.routes.ts"])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods[method]);
        expect(matching, "exactly one such route is registered").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        const guard = handlers.indexOf(requireMfaIfEnrolled);
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(handlers.length - 1);
    });

    it("no other write is registered in that router without being listed here", async () => {
        const writes = (await routers(["whatsapp/whatsapp.routes.ts"])).flatMap(({ stack }) => stack).flatMap(({ route }) => (route ? Object.keys(route.methods).filter((m) => m !== "get").map((m) => [m, [route.path].flat()[0]]) : []));
        expect(writes.sort()).toEqual([...WHATSAPP_WRITES, ...WHATSAPP_NO_STEP_UP].sort());
    });
});

// ---------------------------------------------------------------------------
// The client library (docs/client-library.md): marking a document version «para el cliente», removing
// the mark, and authorizing, removing or reconfirming a person of the client decide what the client
// (later through Donna) can reach and who may ask for it, so each write asks for the second factor. Their paths name none of the words above, so they are listed here and judged
// against the live router.
// ---------------------------------------------------------------------------

const CLIENT_LIBRARY_WRITES: [string, string][] = [
    ["put", "/documents/:documentId"],
    ["delete", "/documents/:documentId"],
    // The client's people authorized to ask the assistant: authorizing, removing and reconfirming decide who can reach the library.
    ["post", "/people"],
    ["delete", "/people/:personId"],
    ["post", "/people/:personId/reconfirm"],
    // Inviting an authorized person to the portal by email gives them a client account: a way to reach the matter's content.
    ["post", "/people/:personId/invite"],
    // «Donna responde en este grupo»: turning it on lets everyone in the matter's WhatsApp group reach the pieces marked for the client.
    ["put", "/whatsapp-switch"],
];
// Writes of the same router that deliberately do not ask for the second factor: the monthly cap of the assistant's answers changes
// how much Donna says, not who can reach anything (the pieces, the people and the switch above decide that).
const CLIENT_LIBRARY_NO_STEP_UP: [string, string][] = [["put", "/answer-cap"]];

describe("second factor on the client library", () => {
    it.each(CLIENT_LIBRARY_WRITES)("%s %s carries requireMfaIfEnrolled ahead of its handler", async (method, path) => {
        const matching = (await routers(["client-library/client-library.routes.ts"])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods[method]);
        expect(matching, "exactly one such route is registered").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        const guard = handlers.indexOf(requireMfaIfEnrolled);
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(handlers.length - 1);
    });

    it("no other write is registered in that router without being listed here", async () => {
        const writes = (await routers(["client-library/client-library.routes.ts"])).flatMap(({ stack }) => stack).flatMap(({ route }) => (route ? Object.keys(route.methods).filter((m) => m !== "get").map((m) => [m, [route.path].flat()[0]]) : []));
        expect(writes.sort()).toEqual([...CLIENT_LIBRARY_WRITES, ...CLIENT_LIBRARY_NO_STEP_UP].sort());
    });
});

// ---------------------------------------------------------------------------
// The firm's switch «Cuentas de cliente» (docs/client-accounts.md): it decides whether a client's account can be reached at
// all, so changing it asks for the second factor. Its path names none of the words above, so it is listed here and judged
// against the live router.
// ---------------------------------------------------------------------------

describe("second factor on the firm's switch «Cuentas de cliente»", () => {
    it("PUT /:orgId/client-accounts carries requireMfaIfEnrolled ahead of its handler", async () => {
        const matching = (await routers(["orgs/orgs.routes.ts"])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes("/:orgId/client-accounts") && route.methods.put);
        expect(matching, "exactly one such route is registered").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        const guard = handlers.indexOf(requireMfaIfEnrolled);
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(handlers.length - 1);
    });

    it("no other write is registered on that path", async () => {
        const writes = (await routers(["orgs/orgs.routes.ts"])).flatMap(({ stack }) => stack).flatMap(({ route }) => (route && [route.path].flat().includes("/:orgId/client-accounts") ? Object.keys(route.methods).filter((m) => m !== "get") : []));
        expect(writes).toEqual(["put"]);
    });
});

// ---------------------------------------------------------------------------
// The lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»): approving an answer sends it to
// the client's group, sending it again repeats that, and removing an answer saved as a piece takes it out of what the client can reach,
// so each asks for the second factor. A draft reaches nobody and asks none. Judged against the live router.
// ---------------------------------------------------------------------------

const CLIENT_ANSWER_ROUTER = "client-library/client-library.answers.routes.ts";
const CLIENT_ANSWER_WRITES: [string, string][] = [
    ["post", "/requests/:requestId/answer/:answerId/approve"],
    ["post", "/requests/:requestId/answer/:answerId/send"],
    ["delete", "/answers/:answerId"],
];
const CLIENT_ANSWER_NO_STEP_UP: [string, string][] = [["put", "/requests/:requestId/answer/draft"]];

describe("second factor on the lawyer's answer to the client", () => {
    it.each(CLIENT_ANSWER_WRITES)("%s %s carries requireMfaIfEnrolled ahead of its handler", async (method, path) => {
        const matching = (await routers([CLIENT_ANSWER_ROUTER])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods[method]);
        expect(matching, "exactly one such route is registered").toHaveLength(1);
        const handlers = matching[0].route!.stack.map((s) => s.handle);
        const guard = handlers.indexOf(requireMfaIfEnrolled);
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(handlers.length - 1);
    });

    it("no other write is registered in that router without being listed here", async () => {
        const writes = (await routers([CLIENT_ANSWER_ROUTER])).flatMap(({ stack }) => stack).flatMap(({ route }) => (route ? Object.keys(route.methods).filter((m) => m !== "get").map((m) => [m, [route.path].flat()[0]]) : []));
        expect(writes.sort()).toEqual([...CLIENT_ANSWER_WRITES, ...CLIENT_ANSWER_NO_STEP_UP].sort());
    });
});

// ---------------------------------------------------------------------------
// The class «permanent destruction of document bytes» (AGENTS.md security rule 1
// and docs/matter-papelera.md): a route that ends with a document, one of its
// versions, or a container of documents gone for good asks the second factor.
// Moving to the Papelera and restoring destroy nothing and do not ask. Account
// erasure has its own flow (re-authentication, a delay and a recorded request).
//
// Routes are found by what their handler REACHES, for any verb and any path
// (`helpers/destroysBytes.ts`): the library's bulk delete is a POST whose path
// names nothing. A route whose handler calls, directly or through other
// functions, a primitive that deletes documents and their files is judged
// below against the live router.
// ---------------------------------------------------------------------------

// Functions that only discard what their own operation has just made (a copy that failed, a staged upload),
// so reaching a primitive through them is not a person destroying a document. They are not followed.
const ROLLBACK_ONLY: Record<string, string> = {
    storeDerivedDocument: "removes the derived document it has just created when storing it fails",
    createSplitDocuments: "removes the documents it has just created when the split fails",
    convertDocument: "removes the copy it has just created when the conversion fails",
    assignOrCopyDocument: "removes the copy it has just made when the copy fails",
    copyDocumentsToWorkflowAssets: "removes the rows and objects it has just copied when the copy fails",
    runToolCalls: "removes the documents rows a tool has just replicated when recording their versions fails",
    addPlaybookSourceBytes: "removes the staged upload of a source that could not be added",
    queuePlaybookDraft: "removes the staged uploads once the draft has taken them",
    queuePlaybookProposals: "removes the staged uploads once the proposals have taken them",
};

// Routes that reach a primitive and legitimately skip the second factor, with the reason.
const NOT_GUARDED: { method: string; path: string; file: string; reason: string }[] = [
    { method: "post", path: "/:documentId/versions/from-document", file: "documents/documents.routes.ts", reason: "moves a document's content into another as a new version: the bytes are copied into the version first, so nothing is destroyed" },
];

// What the scan must find: the routes the owner's decision names. It guards against a scan that has gone blind.
const MUST_FIND: [string, string, string][] = [
    ["delete", "/:projectId/trash/:documentId", "projects/projects.routes.ts"],
    ["delete", "/:documentId", "documents/documents.routes.ts"],
    ["delete", "/:documentId/versions/:versionId", "documents/documents.routes.ts"],
    ["delete", "/:projectId/folders/:folderId", "projects/projects.routes.ts"],
    ["delete", "/:projectId", "projects/projects.routes.ts"],
    ["delete", "/:kind/folders/:folderId", "library/library.routes.ts"],
    ["post", "/:kind/documents/bulk-delete", "library/library.routes.ts"],
    ["delete", "/:workflowId", "workflows/workflows.routes.ts"],
    ["delete", "/:workflowId/assets/:assetId", "workflows/workflows.routes.ts"],
    ["delete", "/projects", "user/user.routes.ts"],
    ["post", "/:orgId/archives/delete", "orgs/orgs.routes.ts"],
    // Guarded although they only erase the account or a staged upload: they stay watched, so removing the guard fails.
    ["delete", "/account", "user/user.routes.ts"],
    ["post", "/import", "playbooks/playbooks.routes.ts"],
];

type Live = Pick<Found, "file" | "stack">;
const key = (r: { file: string; method: string; path: string }) => `${r.method.toUpperCase()} ${r.path} (${r.file})`;

/** The destroying routes that carry no second-factor guard ahead of their handler, and are not listed as exempt. */
function unguardedDestroying(found: FoundRoute[], live: Live[], exempt = NOT_GUARDED) {
    const missing: string[] = [];
    for (const route of found) {
        if (exempt.some((e) => e.method === route.method && e.path === route.path && e.file === route.file)) continue;
        const layers = live.filter((l) => l.file === route.file).flatMap((l) => l.stack).filter((l) => l.route && [l.route.path].flat().includes(route.path) && l.route.methods[route.method]);
        if (layers.length === 0) {
            missing.push(`${key(route)}: not registered in a router`);
            continue;
        }
        for (const { route: r } of layers) {
            const handlers = r!.stack.map((x) => x.handle);
            const guard = handlers.indexOf(requireMfaIfEnrolled);
            if (guard < 0 || guard === handlers.length - 1) missing.push(`${key(route)} reaches ${route.reaches.join(", ")}`);
        }
    }
    return missing;
}

describe("second factor on permanently destroying document bytes", () => {
    const destroying = destroyingFunctions(undefined, undefined, new Set(Object.keys(ROLLBACK_ONLY)));
    const found = destroyingRoutes(MODULES, destroying);

    it("every route, of any verb, whose handler reaches a function that destroys documents carries requireMfaIfEnrolled ahead of its handler", async () => {
        expect(unguardedDestroying(found, await routers()), "guard each route listed (or list it in NOT_GUARDED with a reason)").toEqual([]);
    });

    it.each(MUST_FIND)("the scan finds %s %s (%s)", (method, path, file) => {
        expect(found.some((r) => r.method === method && r.path === path && r.file === file)).toBe(true);
    });

    it("every NOT_GUARDED and ROLLBACK_ONLY entry is still true of the source", () => {
        for (const e of NOT_GUARDED) expect(found.some((r) => r.method === e.method && r.path === e.path && r.file === e.file), `stale: ${key(e)}`).toBe(true);
        // A function that no longer reaches a primitive needs no entry.
        const all = destroyingFunctions();
        for (const name of Object.keys(ROLLBACK_ONLY)) expect(all.has(name), `stale: ${name}`).toBe(true);
    });

    it("moving to the Papelera and restoring do not ask: they destroy nothing, and the scan does not find them", async () => {
        for (const path of ["/:projectId/documents/:documentId/trash", "/:projectId/documents/:documentId/restore"]) {
            expect(found.some((r) => r.path === path)).toBe(false);
            const matching = (await routers(["projects/projects.routes.ts"])).flatMap(({ stack }) => stack).filter(({ route }) => route && [route.path].flat().includes(path) && route.methods.post);
            expect(matching, path).toHaveLength(1);
            expect(matching[0].route!.stack.map((s) => s.handle), path).not.toContain(requireMfaIfEnrolled);
        }
    });

    describe("the judgement itself (mutation check)", () => {
        const fake = (guarded: boolean): Live => {
            const router = Router();
            const handlers = guarded ? [requireMfaIfEnrolled, () => {}] : [() => {}];
            (router as unknown as { post: (p: string, ...h: unknown[]) => void }).post("/:kind/documents/bulk-delete", ...handlers);
            return { file: "library/library.routes.ts", stack: router.stack as unknown as Layer[] };
        };
        const bulk: FoundRoute = { file: "library/library.routes.ts", method: "post", path: "/:kind/documents/bulk-delete", reaches: ["bulkDeleteLibraryDocuments"] };

        it("reports the library's bulk delete when its guard is removed", () => {
            expect(unguardedDestroying([bulk], [fake(false)])).toEqual(["POST /:kind/documents/bulk-delete (library/library.routes.ts) reaches bulkDeleteLibraryDocuments"]);
        });

        // The scan itself: a throwaway modules dir with the forms the scan once could not see.
        const scan = (files: Record<string, string>) => {
            const dir = mkdtempSync(join(tmpdir(), "destroys-"));
            try {
                for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
                return destroyingRoutes(dir, destroyingFunctions(sourceFiles(dir))).map((r) => `${r.method} ${r.path}`);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        };
        const lib = "export async function purge(id) { await deleteCollectionDocuments(id); }\n";

        it("sees a route that reaches a primitive through an aliased import, through a re-export chain, and through a helper declared in the routes file", () => {
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge as wipe } from "./lib";\nr.post("/x", (q, s) => wipe(1));\n' })).toEqual(["post /x"]);
            expect(scan({ "lib.ts": lib, "mid.ts": 'export { purge as clear } from "./lib";\n', "a.routes.ts": 'import { clear as gone } from "./mid";\nr.patch("/y", () => gone(1));\n' })).toEqual(["patch /y"]);
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge } from "./lib";\nasync function helper(id) { await purge(id); }\nr.put("/z", () => helper(1));\nr.get("/ok", () => 1);\n' })).toEqual(["put /z"]);
        });

        it("sees a local re-export without `from`, a handler passed by reference, and asyncRoute(named)", () => {
            const wrap = 'export { purge as clear };\n';
            expect(scan({ "lib.ts": lib, "mid.ts": 'import { purge } from "./lib";\n' + wrap, "a.routes.ts": 'import { clear } from "./mid";\nr.post("/x", () => clear(1));\n' })).toEqual(["post /x"]);
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge } from "./lib";\nasync function named(q, s) { await purge(1); }\nr.post("/x", named);\n' })).toEqual(["post /x"]);
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge } from "./lib";\nconst named = asyncRoute(async (q, s) => { await purge(1); });\nr.delete("/x", requireAuth, asyncRoute(named));\nr.get("/ok", asyncRoute(other));\n' })).toEqual(["delete /x"]);
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge as wipe } from "./lib";\nr.put("/x", wipe);\n' })).toEqual(["put /x"]);
        });

        it("sees every path of an array route, and each verb of a linear .route() chain", () => {
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { purge } from "./lib";\nr.delete(["/a", "/b/:id"], (q) => purge(1));\nr.get(["/c"], () => 1);\n' })).toEqual(["delete /a", "delete /b/:id"]);
            expect(
                scan({
                    "lib.ts": lib,
                    "a.routes.ts": 'import { purge } from "./lib";\nr.route("/m")\n  .get((q, s) => s.json(1))\n  .post(requireAuth, (q) => purge(1))\n  .delete(asyncRoute(async (q) => { await purge(2); }));\n',
                }),
            ).toEqual(["post /m", "delete /m"]);
        });

        it("scopes an alias to the file that declares it", () => {
            // `purge` is renamed to something harmless in one file only: it is still the destroying `purge` in the other.
            expect(
                scan({
                    "lib.ts": lib,
                    "other.ts": "export function harmless() {}\n",
                    "a.routes.ts": 'import { harmless as purge } from "./other";\nr.post("/safe", () => purge());\n',
                    "b.routes.ts": 'import { purge } from "./lib";\nr.post("/x", () => purge(1));\n',
                }),
            ).toEqual(["post /x"]);
            // and a local function of the same name as an alias elsewhere is not renamed by it
            expect(
                scan({
                    "lib.ts": lib,
                    "other.ts": "export function harmless() {}\n",
                    "a.ts": 'import { harmless as purge } from "./other";\nexport const x = purge;\n',
                    "b.routes.ts": 'async function purge(id) { await deleteCollectionDocuments(id); }\nr.post("/y", () => purge(1));\n',
                }),
            ).toEqual(["post /y"]);
        });

        it("does not flag what reaches nothing", () => {
            expect(scan({ "lib.ts": lib, "a.routes.ts": 'import { other as wipe } from "./lib";\nfunction helper() { return 1; }\nr.post("/x", () => wipe(helper()));\n' })).toEqual([]);
        });

        it("accepts it with the guard, and reports a route that is no longer registered", () => {
            expect(unguardedDestroying([bulk], [fake(true)])).toEqual([]);
            expect(unguardedDestroying([bulk], [])).toEqual(["POST /:kind/documents/bulk-delete (library/library.routes.ts): not registered in a router"]);
        });
    });
});
