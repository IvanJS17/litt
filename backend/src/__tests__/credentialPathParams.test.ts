// A route whose path carries a credential as a parameter (a token, a secret, a code, a nonce, a signature) puts that
// credential in `req.originalUrl`, which the internal-error log and reports write through `safeRequestPath`
// (lib/safeRequestPath.ts). The class, judged on the routers as they are registered: every such route is listed here with
// the full path it answers on, and `safeRequestPath` must not let the credential through. A new route with a credential
// parameter fails until it is listed and its path is masked.

import { describe, expect, it, vi } from "vitest";
import { safeRequestPath } from "../lib/safeRequestPath";
import { routers } from "./helpers/routeRegistry";

vi.mock("../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({})) }));

const CREDENTIAL_PARAM = /:(token|secret|code|nonce|signature)\b/i;

/** `file:path as registered` -> the full path the route answers on, with `:param` where the credential goes. */
const CREDENTIAL_ROUTES: Record<string, string> = {
    "downloads/downloads.routes.ts:/:token": "/download/:token",
    "client-portal/client-portal.routes.ts:/invitations/:token": "/client/invitations/:token",
    "client-portal/client-portal.routes.ts:/invitations/:token/totp": "/client/invitations/:token/totp",
    "client-portal/client-portal.routes.ts:/invitations/:token/complete": "/client/invitations/:token/complete",
};

describe("credential path parameters", () => {
    it("every route with a credential parameter is listed, and its credential never reaches a log", async () => {
        const found: string[] = [];
        for (const router of await routers()) {
            for (const layer of router.stack) {
                const paths = layer.route ? (Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path]) : [];
                for (const path of paths) if (typeof path === "string" && CREDENTIAL_PARAM.test(path)) found.push(`${router.file}:${path}`);
            }
        }
        expect([...new Set(found)].sort()).toEqual(Object.keys(CREDENTIAL_ROUTES).sort());
        const secret = "S3cr3t-credential-value-0123456789abcdefABCDEF";
        for (const full of Object.values(CREDENTIAL_ROUTES)) {
            const url = full.replace(/:[A-Za-z_]+/g, secret);
            expect(safeRequestPath(url), full).not.toContain(secret);
            expect(safeRequestPath(`${url}?q=1`), full).not.toContain(secret);
        }
    }, 120_000);
});
