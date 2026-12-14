// Every route of the client's namespace goes through ONE guard: `requireClientAccountsEnabled`
// (middleware/clientAccounts.ts, docs/client-accounts.md). With the firm's switch «Cuentas de cliente» OFF,
// the route answers as one that does not exist.
//
// The class, judged on the LIVE app: the test builds the real express app, walks its router stack recursively and, for
// every route whose full path (the mounts above it joined to its own path) is under one of CLIENT_ROUTE_PREFIXES, asserts
// the guard comes before its handler, either on the route itself or through a `use` of the guard mounted above it earlier.
// That catches a loose `app.get("/client/...")`, a mount written with an array of paths, and a router mounted under the
// prefix from inside another router. The mount path of each `use` is recorded as it is registered (the router keeps only a
// compiled matcher), by wrapping `Router.prototype.use` before the app is loaded. The prefixes are the portal's
// (`/client`) and the reserved one of the client's MCP endpoint (`/client-mcp`, a later slice): every client surface is
// one class, so that endpoint cannot be added unguarded.
//
// Not judged: a route whose first path segment is a parameter or a wildcard; an express sub-application mounted where
// it could hold client routes is reported instead, because its routes cannot be read.

import express, { Router, type Response } from "express";
import { describe, expect, it, vi } from "vitest";
import {
    CLIENT_MCP_ROUTE_PREFIX,
    CLIENT_ROUTE_PREFIX,
    CLIENT_ROUTE_PREFIXES,
    clientAccountsOnFor,
    requireClientAccountsEnabled,
} from "../middleware/clientAccounts";
import { memoryDb } from "./helpers/memoryDb";

vi.mock("../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({})) }));

type AnyLayer = {
    handle: unknown & { stack?: AnyLayer[]; name?: string };
    route?: { path: unknown; methods: Record<string, boolean>; stack: { handle: unknown }[] };
    __mount?: unknown;
};

// Record the path of every `use` as it is registered (installed once, before the app is imported).
const proto = (Router as unknown as { prototype: { use: (...args: unknown[]) => unknown; __mountsRecorded?: boolean } }).prototype;
if (!proto.__mountsRecorded) {
    const original = proto.use;
    proto.use = function (this: { stack: AnyLayer[] }, ...args: unknown[]) {
        const before = this.stack.length;
        const result = original.apply(this, args);
        let first: unknown = args[0];
        while (Array.isArray(first) && first.length > 0) first = first[0];
        const path = typeof first === "function" ? "/" : args[0];
        for (const layer of this.stack.slice(before)) layer.__mount = path;
        return result;
    };
    proto.__mountsRecorded = true;
}

const GUARD = requireClientAccountsEnabled;
const SUBAPP = "mounted_app";

const under = (full: string, prefixes: readonly string[]) => prefixes.some((prefix) => full === prefix || full.startsWith(`${prefix}/`));
const mountPaths = (mount: unknown): string[] => (Array.isArray(mount) ? mount.flatMap(mountPaths) : typeof mount === "string" ? [mount] : mount instanceof RegExp ? [String(mount)] : ["/"]);
const join = (base: string, path: string) => {
    const piece = path === "/" ? "" : path.startsWith("/") ? path : `/${path}`;
    return `${base}${piece}`.replace(/\/+$/, "");
};
const reachesClient = (path: unknown, prefixes: readonly string[]) =>
    path instanceof RegExp && prefixes.some((prefix) => path.test(prefix) || path.test(`${prefix}/x`));

/** The routes under a client prefix that have no guard ahead of their handler, as «METHOD /full/path»; and sub-apps that cannot be read. */
export function findUnguarded(stack: AnyLayer[], prefixes: readonly string[] = CLIENT_ROUTE_PREFIXES, base = "", inherited: string[] = []): string[] {
    const missing: string[] = [];
    const scopes = [...inherited];
    for (const layer of stack) {
        if (layer.route) {
            const handlers = layer.route.stack.map((s) => s.handle);
            const own = handlers.indexOf(GUARD);
            for (const path of [layer.route.path].flat()) {
                const full = path instanceof RegExp ? String(path) : join(base, String(path));
                if (!(path instanceof RegExp ? reachesClient(path, prefixes) || under(base, prefixes) : under(full, prefixes))) continue;
                const covered = scopes.some((scope) => scope === "" || full === scope || full.startsWith(`${scope}/`));
                if (covered || (own >= 0 && own < handlers.length - 1)) continue;
                for (const method of Object.keys(layer.route.methods)) missing.push(`${method.toUpperCase()} ${full}`);
            }
            continue;
        }
        for (const mount of mountPaths(layer.__mount)) {
            const at = join(base, mount);
            if (layer.handle === GUARD) scopes.push(at);
            else if (Array.isArray(layer.handle.stack)) missing.push(...findUnguarded(layer.handle.stack, prefixes, at, scopes));
            else if (layer.handle.name === SUBAPP && (at === "" || under(at, prefixes))) missing.push(`sub-application mounted at ${at || "/"}`);
        }
    }
    return missing;
}

/** Every route under a client prefix, guarded or not (the same walk), to show the walk sees what the app registers. */
export function clientRoutes(stack: AnyLayer[], prefixes: readonly string[] = CLIENT_ROUTE_PREFIXES, base = ""): string[] {
    const found: string[] = [];
    for (const layer of stack) {
        if (layer.route) {
            for (const path of [layer.route.path].flat()) {
                const full = join(base, String(path));
                if (under(full, prefixes)) for (const method of Object.keys(layer.route.methods)) found.push(`${method.toUpperCase()} ${full}`);
            }
        } else for (const mount of mountPaths(layer.__mount)) if (Array.isArray(layer.handle.stack)) found.push(...clientRoutes(layer.handle.stack, prefixes, join(base, mount)));
    }
    return found;
}

/** The client routes the app registers today. A new one is a decision: it changes this list and carries the guard. */
const EXPECTED_CLIENT_ROUTES: string[] = [
    // The client's own MCP endpoint (C7-6): ALL methods, the guard on the route itself after the token gate.
    "_ALL /client-mcp",
    "GET /client/invitations/:token",
    "POST /client/invitations/:token/totp",
    "POST /client/invitations/:token/complete",
    "POST /client/session",
    "DELETE /client/session",
    "GET /client/me",
    "POST /client/terms-acceptance",
    "POST /client/questions",
    "GET /client/questions",
    "GET /client/requests",
    "GET /client/pieces",
    "GET /client/pieces/:pieceId",
    "GET /client/connect/authorizations/:requestId",
    "POST /client/connect/authorizations/:requestId/decision",
    "GET /client/connections",
    "DELETE /client/connections/:grantId",
];

const handler = () => {};
const stackOf = (app: { router: { stack: unknown[] } }) => app.router.stack as AnyLayer[];

describe("the client namespace", () => {
    it("the prefixes are the portal's and the reserved one of the client's MCP endpoint", () => {
        expect([...CLIENT_ROUTE_PREFIXES]).toEqual([CLIENT_ROUTE_PREFIX, CLIENT_MCP_ROUTE_PREFIX]);
        expect([CLIENT_ROUTE_PREFIX, CLIENT_MCP_ROUTE_PREFIX]).toEqual(["/client", "/client-mcp"]);
    });

    it("every route of the live app under a client prefix carries requireClientAccountsEnabled ahead of its handler", async () => {
        const { app } = await import("../app.js");
        expect(findUnguarded(stackOf(app as never)), "register requireClientAccountsEnabled before the handler of each route listed").toEqual([]);
    });

    it("the walk sees the client routes the app has (a new one changes the list), and under the MCP prefix only the endpoint itself", async () => {
        const { app } = await import("../app.js");
        const found = clientRoutes(stackOf(app as never));
        expect(found).toEqual(EXPECTED_CLIENT_ROUTES);
        expect(found.filter((route) => route.includes(CLIENT_MCP_ROUTE_PREFIX))).toEqual([`_ALL ${CLIENT_MCP_ROUTE_PREFIX}`]);
    });

    describe("the judgement itself: each blind spot has a fixture that fails", () => {
        it("passes a route that carries the guard before its handler, and a router that uses it first", () => {
            const a = express();
            a.get("/client/x", requireClientAccountsEnabled, handler);
            expect(findUnguarded(stackOf(a))).toEqual([]);
            const r = Router();
            r.use(requireClientAccountsEnabled);
            r.get("/x", handler);
            r.post("/y", handler);
            const b = express();
            b.use("/client", r);
            expect(findUnguarded(stackOf(b))).toEqual([]);
            const c = express();
            c.use("/client", requireClientAccountsEnabled);
            c.use("/client", Router().get("/z", handler));
            expect(findUnguarded(stackOf(c))).toEqual([]);
        });

        it("fails a route with no guard, one whose guard is its last handler, and one registered before the router-level use", () => {
            const a = express();
            a.get("/client/x", handler);
            expect(findUnguarded(stackOf(a))).toEqual(["GET /client/x"]);
            const b = express();
            b.get("/client/x", handler, requireClientAccountsEnabled);
            expect(findUnguarded(stackOf(b))).toEqual(["GET /client/x"]);
            const r = Router();
            r.get("/x", handler);
            r.use(requireClientAccountsEnabled);
            r.post("/y", handler);
            const c = express();
            c.use("/client", r);
            expect(findUnguarded(stackOf(c))).toEqual(["GET /client/x"]);
        });

        it("fails a loose route written on the app, any method, with a parameter, and under the MCP prefix", () => {
            const app = express();
            app.get("/client/loose", handler);
            app.post("/client/:id/more", handler);
            app.put("/client-mcp", handler);
            app.get("/client-mcp/tools", handler);
            app.get("/client", handler);
            expect(findUnguarded(stackOf(app)).sort()).toEqual(["GET /client", "GET /client-mcp/tools", "GET /client/loose", "POST /client/:id/more", "PUT /client-mcp"]);
        });

        it("fails a router mounted with an array of paths, one of which is the client prefix", () => {
            const r = Router();
            r.get("/x", handler);
            const app = express();
            app.use(["/orgs-other", "/client"], r);
            expect(findUnguarded(stackOf(app))).toEqual(["GET /client/x"]);
            const ok = express();
            ok.use(["/orgs-other", "/client-mcp"], requireClientAccountsEnabled);
            ok.use(["/orgs-other", "/client-mcp"], r);
            expect(findUnguarded(stackOf(ok))).toEqual([]);
        });

        it("fails a router mounted under the client prefix from inside another router, however deep", () => {
            const inner = Router();
            inner.get("/deep", handler);
            const middle = Router();
            middle.use("/client", inner);
            const outer = Router();
            outer.use("/", middle);
            const app = express();
            app.use(outer);
            expect(findUnguarded(stackOf(app))).toEqual(["GET /client/deep"]);

            const nested = Router();
            nested.get("/x", handler);
            const portal = Router();
            portal.use("/portal", nested);
            const app2 = express();
            app2.use("/client", portal);
            expect(findUnguarded(stackOf(app2))).toEqual(["GET /client/portal/x"]);

            const guarded = Router();
            guarded.get("/x", requireClientAccountsEnabled, handler);
            const outer2 = Router();
            outer2.use("/client/portal", guarded);
            const app3 = express();
            app3.use(outer2);
            expect(findUnguarded(stackOf(app3))).toEqual([]);
        });

        it("fails a regular-expression route that reaches the prefix, and reports a sub-application it cannot read", () => {
            const app = express();
            app.get(/^\/client\/.*$/, handler);
            expect(findUnguarded(stackOf(app))).toEqual(["GET /^\\/client\\/.*$/"]);
            const sub = express();
            sub.get("/anything", handler);
            const host = express();
            host.use("/client", sub);
            expect(findUnguarded(stackOf(host))).toEqual(["sub-application mounted at /client"]);
        });

        it("ignores the firm's own routes, including ones that only share the word", () => {
            const r = Router();
            r.get("/x", handler);
            const app = express();
            app.use("/client-library", r);
            app.use("/projects/:projectId/client-library", r);
            app.use("/clients", r);
            app.get("/clientele", handler);
            expect(findUnguarded(stackOf(app))).toEqual([]);
        });
    });
});

describe("requireClientAccountsEnabled", () => {
    const run = async (locals: Record<string, unknown>) => {
        const out: { status?: number; body?: unknown; next: boolean } = { next: false };
        const res = {
            locals,
            setHeader: () => undefined,
            status(code: number) {
                out.status = code;
                return { json: (body: unknown) => void (out.body = body) };
            },
        } as unknown as Response;
        await requireClientAccountsEnabled({} as never, res, () => void (out.next = true));
        return out;
    };

    it("answers 404, as a route that does not exist, when no firm is known", async () => {
        expect(await run({})).toEqual({ status: 404, body: { detail: "Not found" }, next: false });
        expect(await run({ clientOrgId: "not-a-uuid" })).toMatchObject({ status: 404, next: false });
    });

    it("answers 404 when the firm's switch is off or cannot be read, and goes on only when it is on", async () => {
        const org = "00000000-0000-4000-8000-000000000100";
        const off = memoryDb({ org_client_accounts_events: [{ organization_id: org, enabled: false, seq: 1 }] });
        const on = memoryDb({ org_client_accounts_events: [{ organization_id: org, enabled: false, seq: 1 }, { organization_id: org, enabled: true, seq: 2 }] });
        expect(await clientAccountsOnFor(org, off.db as never)).toBe(false);
        expect(await clientAccountsOnFor(org, on.db as never)).toBe(true);
        expect(await clientAccountsOnFor(org, { from: () => { throw new Error("down"); } } as never)).toBe(false);
        expect(await clientAccountsOnFor(undefined)).toBe(false);
    });
});
