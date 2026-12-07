// The second factor on a person's own provider keys, their connectors and the
// writes of the playbook router (create, edit, share, revoke a share, add or
// remove a source, delete). LiTT asks for it on every one of these; the
// playbook share and delete routes are also covered by the named rules of
// `membershipStepUp.test.ts`. This test reads the registered routes, like that
// one, and fails when a write of these groups reaches its handler without
// `requireMfaIfEnrolled` ahead of it, so a change taken from upstream that
// narrows where the code is asked cannot land unnoticed.

import { describe, expect, it } from "vitest";
import { requireMfaIfEnrolled } from "../middleware/auth";
import { routers } from "./helpers/routeRegistry";

const OWN_KEYS_AND_CONNECTORS = /(^|\/)(api-keys|mcp-connectors|integrations)(\/|$)/;

// The two writes of the playbook router that do not ask today: running a
// playbook on a document (it spends the person's model, changes nobody's
// access) and deleting one's own run record.
const NOT_ASKED = ["DELETE /runs/:runId", "POST /:playbookId/review"];

async function unguarded(file: string, pathFilter: RegExp, exempt: string[] = []) {
    const missing: string[] = [];
    let writes = 0;
    for (const { name, stack } of await routers([file])) {
        for (const { route } of stack) {
            if (!route) continue;
            const handlers = route.stack.map((s) => s.handle);
            const guard = handlers.indexOf(requireMfaIfEnrolled);
            for (const path of [route.path].flat()) {
                if (!pathFilter.test(path)) continue;
                for (const method of Object.keys(route.methods)) {
                    if (method === "get") continue;
                    if (exempt.includes(`${method.toUpperCase()} ${path}`)) continue;
                    writes += 1;
                    if (guard < 0 || guard === handlers.length - 1) missing.push(`${method.toUpperCase()} ${path} (${file} ${name})`);
                }
            }
        }
    }
    return { missing, writes };
}

describe("second factor on own provider keys, connectors and playbook writes", () => {
    it("every write of a person's provider keys and connectors carries requireMfaIfEnrolled", async () => {
        const { missing, writes } = await unguarded("user/user.routes.ts", OWN_KEYS_AND_CONNECTORS);
        expect(writes, "the path pattern should still find the key and connector writes").toBeGreaterThanOrEqual(20);
        expect(missing).toEqual([]);
    });

    it("every write of the playbook router, but the two listed, carries requireMfaIfEnrolled", async () => {
        const { missing, writes } = await unguarded("playbooks/playbooks.routes.ts", /./, NOT_ASKED);
        expect(writes, "the router should still be found").toBeGreaterThanOrEqual(10);
        expect(missing).toEqual([]);
    });
});
