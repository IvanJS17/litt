// Every route of the client's namespace goes through ONE guard: `requireClientAccountsEnabled`
// (middleware/clientAccounts.ts, docs/client-accounts.md). With the firm's switch «Cuentas de cliente» OFF,
// the route answers as one that does not exist.
//
// The class, not a list: the test reads app.ts for every router mounted under CLIENT_ROUTE_PREFIX, and the
// registered routers for any route whose own path starts with that prefix, and fails when one of their routes
// has no guard ahead of its handler (either on the route or by a router-level `use` before it). A route added
// to the client namespace in any module is judged without anyone remembering to add it here.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Router, type Response } from "express";
import { describe, expect, it } from "vitest";
import { CLIENT_ROUTE_PREFIX, clientAccountsOnFor, requireClientAccountsEnabled } from "../middleware/clientAccounts";
import { type Found, type Layer, routers } from "./helpers/routeRegistry";

const APP = resolve(__dirname, "../app.ts");

/** The route labels of a router's stack that lack the guard. A `use` of the guard ahead of a route covers it. */
function unguarded(stack: Layer[]): string[] {
    const missing: string[] = [];
    let covered = false;
    for (const layer of stack) {
        if (!layer.route) {
            if (layer.handle === requireClientAccountsEnabled) covered = true;
            continue;
        }
        const handlers = layer.route.stack.map((s) => s.handle);
        const at = handlers.indexOf(requireClientAccountsEnabled);
        if ((covered || at >= 0) && at < handlers.length - 1) continue;
        for (const path of [layer.route.path].flat()) for (const method of Object.keys(layer.route.methods)) missing.push(`${method.toUpperCase()} ${path}`);
    }
    return missing;
}

/** Names the app mounts under the client prefix: `app.use("/client/...", name, ...)`, name being an imported router. */
export function clientMounts(source: string): string[] {
    const names: string[] = [];
    for (const match of source.matchAll(/app\.use\(\s*(["'`])(\/client(?:\/[^"'`]*)?)\1\s*,([^;]*?)\)\s*;/g)) {
        for (const name of match[3].split(",").map((part) => part.trim()).filter((part) => /^[A-Za-z_$][\w$]*$/.test(part))) names.push(name);
    }
    return names;
}

/** The routers of the registry that are in the client namespace: mounted by app.ts under the prefix, or with a route of their own under it. */
async function clientRouters(source: string): Promise<Found[]> {
    const mounted = new Set(clientMounts(source));
    const imports = new Map<string, string>();
    for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']\.\/modules\/([^"']+)["']/g))
        for (const part of m[1].split(",").map((p) => p.trim()).filter(Boolean)) imports.set(part.split(/\s+as\s+/).pop()!.trim(), m[2]);
    return (await routers()).filter((found) => {
        if (found.stack.some((layer) => layer.route && [layer.route.path].flat().some((p) => p === CLIENT_ROUTE_PREFIX || p.startsWith(`${CLIENT_ROUTE_PREFIX}/`)))) return true;
        return mounted.has(found.name) && imports.get(found.name) === found.file.replace(/\.ts$/, "");
    });
}

describe("the client namespace", () => {
    it(`every route under ${CLIENT_ROUTE_PREFIX} carries requireClientAccountsEnabled ahead of its handler`, async () => {
        const source = readFileSync(APP, "utf8");
        const found = await clientRouters(source);
        const missing = found.flatMap(({ file, name, stack }) => unguarded(stack).map((label) => `${label} (${file} ${name})`));
        expect(missing, "register requireClientAccountsEnabled before the handler of each route listed").toEqual([]);
    });

    it("nothing is mounted under the client prefix yet: no client route answers while there is no account to sign in", async () => {
        const source = readFileSync(APP, "utf8");
        expect(clientMounts(source)).toEqual([]);
        expect(await clientRouters(source)).toEqual([]);
    });

    describe("the judgement itself", () => {
        const router = (build: (r: Router) => void) => {
            const r = Router();
            build(r);
            return r.stack as unknown as Layer[];
        };
        const handler = () => {};

        it("passes a route that carries the guard before its handler, and a router that uses it first", () => {
            expect(unguarded(router((r) => r.get("/client/x", requireClientAccountsEnabled, handler)))).toEqual([]);
            expect(unguarded(router((r) => { r.use(requireClientAccountsEnabled); r.get("/x", handler); r.post("/y", handler); }))).toEqual([]);
        });

        it("fails a route with no guard, one whose guard is its last handler, and a route registered before the router-level use", () => {
            expect(unguarded(router((r) => r.get("/client/x", handler)))).toEqual(["GET /client/x"]);
            expect(unguarded(router((r) => r.get("/client/x", handler, requireClientAccountsEnabled)))).toEqual(["GET /client/x"]);
            expect(unguarded(router((r) => { r.get("/x", handler); r.use(requireClientAccountsEnabled); r.post("/y", handler); }))).toEqual(["GET /x"]);
        });

        it("finds the routers app.ts mounts under the client prefix, and ignores the firm's own", () => {
            const source = `app.use("/client", clientRouter);\napp.use("/client/portal", a, bRouter);\napp.use("/clients-list", other);\napp.use("/orgs", orgsRouter);`;
            expect(clientMounts(source)).toEqual(["clientRouter", "a", "bRouter"]);
        });
    });
});

describe("requireClientAccountsEnabled", () => {
    const run = async (locals: Record<string, unknown>) => {
        const out: { status?: number; body?: unknown; next: boolean } = { next: false };
        const res = {
            locals,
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
        const { memoryDb } = await import("./helpers/memoryDb");
        const off = memoryDb({ org_client_accounts_events: [{ organization_id: org, enabled: false, seq: 1 }] });
        const on = memoryDb({ org_client_accounts_events: [{ organization_id: org, enabled: false, seq: 1 }, { organization_id: org, enabled: true, seq: 2 }] });
        expect(await clientAccountsOnFor(org, off.db as never)).toBe(false);
        expect(await clientAccountsOnFor(org, on.db as never)).toBe(true);
        expect(await clientAccountsOnFor(org, { from: () => { throw new Error("down"); } } as never)).toBe(false);
        expect(await clientAccountsOnFor(undefined)).toBe(false);
    });
});
