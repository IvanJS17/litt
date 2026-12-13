import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CLIENT_PORTAL_ROUTE_LIST, TERMS_GATE_ALLOW_LIST, isTermsGateExempt } from "../lib/termsGate";
import { CLIENT_SESSION_MARK } from "../middleware/clientSession";
import { routers } from "./helpers/routeRegistry";

vi.mock("../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({})) }));

const SRC = resolve(__dirname, "..");

describe("the Terms gate allow-list", () => {
    it("has exactly these entries (adding one changes this test)", () => {
        expect(TERMS_GATE_ALLOW_LIST.map((e) => `${e.method} ${e.path}`)).toEqual([
            "GET /auth/session",
            "GET /auth/mfa/factors",
            "GET /auth/mfa/assurance",
            "POST /auth/mfa/challenge",
            "POST /auth/mfa/verify",
            "POST /auth/mfa/challenge-and-verify",
            "PATCH /auth/password",
            "GET /user/profile",
            "POST /user/terms-acceptance",
            "DELETE /user/account",
            "POST /user/exports",
            "GET /user/exports/:id",
            "GET /user/exports/:id/download",
        ]);
        for (const entry of TERMS_GATE_ALLOW_LIST) expect(entry.reason.length).toBeGreaterThan(10);
    });

    it("matches the method and the whole path only", () => {
        expect(isTermsGateExempt("GET", "/user/profile?x=1")).toBe(true);
        expect(isTermsGateExempt("GET", "/user/profile/")).toBe(true);
        expect(isTermsGateExempt("PATCH", "/user/profile")).toBe(false);
        expect(isTermsGateExempt("GET", "/user/profile/extra")).toBe(false);
        expect(isTermsGateExempt("GET", "/user/exports/abc/download")).toBe(true);
        expect(isTermsGateExempt("GET", "/user/exports/a/b/download")).toBe(false);
    });
});

// Every router mounted in app.ts authenticates through requireAuth (so the one
// gate covers it), or is named here with the reason it does not.
const OTHER_AUTH: Record<string, string> = {
    mcpPublicRouter: "discovery and token endpoints; connected applications use their own bearer token, judged in mcp.endpoint.ts",
    clientPortalRouter: "a client is not a firm user: it has its own gate, requireClientSession, which asks for the CURRENT CLIENT terms; every route is listed in CLIENT_PORTAL_ROUTE_LIST and judged below, one by one",
    authRouter: "sign-in, sign-up and recovery are public; its signed-in routes use requireAuth (and are allow-listed where needed)",
};

describe("routers mounted in app.ts", () => {
    const app = readFileSync(join(SRC, "app.ts"), "utf8");
    const mounts = [...app.matchAll(/^app\.use\((?:"[^"]*",\s*)?(\w+Router)\)/gm)].map((m) => m[1]);
    const imports = new Map<string, string>();
    for (const m of app.matchAll(/import \{([^}]+)\} from "\.\/modules\/([^"]+)"/g))
        for (const name of m[1].split(",").map((s) => s.trim()))
            imports.set(name, `${m[2]}.ts`);

    it("finds the mounts", () => {
        expect(mounts.length).toBeGreaterThan(40);
    });

    it.each([...new Set(mounts)])("%s uses requireAuth or is named as authenticating another way", (name) => {
        if (name in OTHER_AUTH) return;
        const file = imports.get(name);
        expect(file, name).toBeDefined();
        const dir = file!.split("/")[0];
        const source = readdirSync(join(SRC, "modules", dir))
            .filter((f) => f.endsWith(".routes.ts"))
            .map((f) => readFileSync(join(SRC, "modules", dir, f), "utf8"))
            .join("\n");
        expect(source).toMatch(/requireAuth/);
    });
});

// The client's namespace is NOT exempt as a whole: each of its routes is listed with how it is judged (lib/termsGate.ts), and a
// route that is not listed, or a listed session route that does not pass requireClientSession (which enforces the client terms),
// fails here.
describe("the client's routes and the client terms", () => {
    const clientRoutes = async () => {
        const found = (await routers(["client-portal/client-portal.routes.ts"])).flatMap(({ stack }) => stack);
        return found.flatMap((layer) =>
            layer.route
                ? Object.keys(layer.route.methods).map((method) => ({
                      key: `${method.toUpperCase()} ${[layer.route!.path].flat()[0]}`,
                      session: layer.route!.stack.some((s) => (s.handle as Record<string, unknown>)[CLIENT_SESSION_MARK] === true),
                  }))
                : [],
        );
    };

    it("lists every route of the namespace, and every listed route exists (no route is exempt without a decision)", async () => {
        const routes = await clientRoutes();
        expect(routes.map((r) => r.key).sort()).toEqual(CLIENT_PORTAL_ROUTE_LIST.map((e) => `${e.method} ${e.path}`).sort());
        for (const entry of CLIENT_PORTAL_ROUTE_LIST) expect(entry.reason.length).toBeGreaterThan(10);
    });

    it("a session route passes requireClientSession, and a route that does not is public by design (a token or credentials in the request)", async () => {
        const routes = await clientRoutes();
        for (const entry of CLIENT_PORTAL_ROUTE_LIST) {
            const found = routes.find((r) => r.key === `${entry.method} ${entry.path}`)!;
            expect(found.session, `${entry.method} ${entry.path}`).toBe(entry.access === "client_session");
        }
    });

    it("only the routes that must run before the client terms are accepted say so: signing out and accepting", () => {
        expect(CLIENT_PORTAL_ROUTE_LIST.filter((e) => e.termsPending).map((e) => `${e.method} ${e.path}`)).toEqual(["DELETE /session", "POST /terms-acceptance"]);
    });

    it("the firm users' allow-list names no client route (a client never passes requireAuth)", () => {
        expect(TERMS_GATE_ALLOW_LIST.some((e) => e.path.startsWith("/client"))).toBe(false);
    });
});
