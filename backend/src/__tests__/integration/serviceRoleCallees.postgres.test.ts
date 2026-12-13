import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dynamicNames, scanRpcNames } from "../helpers/rpcNames";

// Class guard. A function that is NOT security definer runs its body as the caller. The backend calls RPCs as service_role, so every
// public function such a body calls must be executable by service_role too, or the RPC fails with "permission denied for function"
// (found in production: resolve_org_departure_archive -> assign_org_departure_item -> matter_member_in_training, which was revoked from
// public, anon and authenticated and never granted to service_role). The database is built from schema.sql ONLY: no default
// privileges are added, because production's service_role has no default EXECUTE on the functions schema.sql creates.
//
// "Calls" is a text match on the body (comments and string literals removed): the callee's name followed by "(". It can over-report
// (an overload that is not the one called); it cannot miss a plain call. Dynamic SQL built from strings is not seen.
//
// First link of the chain (second test): the RPCs the backend itself calls. If EXECUTE on one of them is revoked from service_role the
// first test stays green (it only walks callees of functions service_role can already run), yet production fails with "permission
// denied for function". So the second test reads backend/src (production code only, no tests) for every rpc("name") / callRpc(c, "name")
// literal, and asserts each name exists in the schema and that service_role can execute every overload of it. An rpc whose name is not
// a literal cannot always be read as one name, so the scanner (helpers/rpcNames.ts, unit-tested on fixtures in rpcNames.test.ts) also
// follows a name written as a template or concatenation with a static part (`prefix_${x}`: every public function that fits counts), a
// name held in a constant of ANY file (`const NAME = "..."`, an array of literals, a frozen object) and callRpc(c, X) with a non-literal
// X. For the files with a call it still cannot read (a parameter, a call, a ternary), every quoted snake_case string and every value of a
// constant the file names that is the name of a public function counts as an RPC name too (it can over-report, it cannot miss a
// function named in that file). A name assembled at run time from data is not seen.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_service_role_callees_${process.pid}_${Date.now()}`;
const psql = (query: string): string =>
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"], {
        input: `${query}\n\\q\n`, encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"],
    }).trim();

type Fn = { oid: number; sig: string; definer: boolean; trigger: boolean; can: boolean };
type Edge = { caller: number; callee: number };

describe.skipIf(!container)("functions an invoker function calls, as service_role", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        psql(`create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
            create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());`);
        psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
    }, 120_000);
    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("lets service_role execute every public function that a function running as the caller calls", () => {
        const fns = JSON.parse(psql(`select coalesce(json_agg(json_build_object('oid', p.oid::int, 'sig', p.oid::regprocedure::text,
                'definer', p.prosecdef, 'trigger', p.prorettype = 'trigger'::regtype,
                'can', has_function_privilege('service_role', p.oid, 'EXECUTE'))), '[]')
            from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)) as Fn[];
        const edges = JSON.parse(psql(`with f as (
              select p.oid, lower(p.proname) as name,
                     regexp_replace(regexp_replace(regexp_replace(lower(p.prosrc), '/\\*.*?\\*/', '', 'g'), '--[^\\n]*', '', 'g'), '''[^'']*''', '', 'g') as src
              from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'))
            select coalesce(json_agg(json_build_object('caller', c.oid::int, 'callee', e.oid::int)), '[]')
            from f c join f e on e.oid <> c.oid and c.src ~ ('\\m' || e.name || '\\s*\\(')`)) as Edge[];

        const byOid = new Map(fns.map((f) => [f.oid, f]));
        // Where a body runs as service_role: a non-definer function it can execute, or any non-definer trigger function (fired by the
        // statement, whose EXECUTE is not checked, but whose body runs as the session user).
        const roots = fns.filter((f) => !f.definer && (f.can || f.trigger));
        const callees = new Map<number, number[]>();
        for (const e of edges) callees.set(e.caller, [...(callees.get(e.caller) ?? []), e.callee]);

        // Walk from every root through non-definer bodies only (a definer body runs as its owner).
        const from = new Map<number, number>(); // callee -> the caller it was reached from
        const reached = new Set<number>(roots.map((r) => r.oid));
        const queue = roots.map((r) => r.oid);
        const violations = new Map<number, number>(); // denied callee -> caller
        while (queue.length) {
            const current = queue.shift()!;
            for (const next of callees.get(current) ?? []) {
                const callee = byOid.get(next)!;
                if (!callee.can && !violations.has(next)) violations.set(next, current);
                if (!from.has(next)) from.set(next, current);
                if (!reached.has(next) && !callee.definer) {
                    reached.add(next);
                    queue.push(next);
                }
            }
        }
        const chain = (oid: number): string => {
            const path = [oid];
            let at = oid;
            while (from.has(at) && path.length < 12) {
                at = from.get(at)!;
                if (path.includes(at)) break;
                path.push(at);
            }
            return path.reverse().map((o) => byOid.get(o)!.sig + (byOid.get(o)!.trigger ? " [trigger]" : "")).join(" -> ");
        };
        const report = [...violations.keys()].map((oid) => `${byOid.get(oid)!.sig} is not executable by service_role; reached as ${chain(oid)}`).sort();
        // A guard that scans nothing proves nothing.
        expect(roots.length).toBeGreaterThan(50);
        expect(edges.length).toBeGreaterThan(50);
        expect(report).toEqual([]);
    });

    it("lets service_role execute every RPC the backend calls, and every one exists", () => {
        const sources: { file: string; text: string }[] = [];
        const walk = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(path);
                } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
                    sources.push({ file: path, text: readFileSync(path, "utf8") });
                }
            }
        };
        walk(resolve(process.cwd(), "src"));

        const scan = scanRpcNames(sources);
        const { literal, viaConstant } = scan;

        const fns = JSON.parse(psql(`select coalesce(json_agg(json_build_object('name', p.proname, 'sig', p.oid::regprocedure::text,
                'can', has_function_privilege('service_role', p.oid, 'EXECUTE'))), '[]')
            from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)) as { name: string; sig: string; can: boolean }[];
        const byName = new Map<string, { sig: string; can: boolean }[]>();
        for (const f of fns) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);

        const { viaPattern, viaNonLiteral } = dynamicNames(scan, [...byName.keys()], (name) => byName.has(name));
        // Written names come first, then the ones reached through a constant, a pattern or a file the scanner cannot read.
        const exact = new Map([...viaConstant, ...literal]);
        const names = new Map([...viaNonLiteral, ...viaPattern, ...exact]);
        const missing = [...exact].filter(([name]) => !byName.has(name)).map(([name, file]) => `${name} (called in ${file}) does not exist in schema.sql`);
        const denied = [...names.keys()].flatMap((name) => (byName.get(name) ?? []).filter((f) => !f.can).map((f) => `${f.sig} is not executable by service_role (the backend calls it as an RPC: ${names.get(name)})`));
        // A guard that scans nothing proves nothing.
        expect(literal.size).toBeGreaterThan(100);
        expect(sources.length).toBeGreaterThan(200);
        expect([...literal.keys()].every((name) => !/__tests__/.test(literal.get(name)!))).toBe(true);
        expect(missing.sort()).toEqual([]);
        expect(denied.sort()).toEqual([]);
        console.info(
            `serviceRoleCallees: ${literal.size} literal RPC names + ${[...viaConstant.keys()].filter((n) => !literal.has(n)).length} through constants + ${viaPattern.size} matching ${scan.patterns.length} prefix/template call sites + ${viaNonLiteral.size} named in non-literal call sites checked as service_role (${names.size} names in all, ${scan.dynamicFiles.length} files with a call the scanner cannot read as a name)`,
        );
    });
});
