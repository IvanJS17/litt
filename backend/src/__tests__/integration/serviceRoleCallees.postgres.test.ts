import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
// a literal (a constant, a ternary, a parameter) cannot be read as one name: for the files that do that, every quoted snake_case string
// that is the name of a public function counts as an RPC name too (it can over-report, it cannot miss a function named in that file).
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

        const literal = new Map<string, string>(); // rpc name -> first file that calls it
        const nonLiteralFiles: { file: string; text: string }[] = [];
        for (const source of sources) {
            for (const m of source.text.matchAll(/\brpc\s*(?:<[^()]*>)?\(\s*["'`]([A-Za-z0-9_]+)["'`]/g)) literal.has(m[1]) || literal.set(m[1], source.file);
            for (const m of source.text.matchAll(/\bcallRpc\(\s*\w+\s*,\s*["'`]([A-Za-z0-9_]+)["'`]/g)) literal.has(m[1]) || literal.set(m[1], source.file);
            if (/\brpc\s*(?:<[^()]*>)?\(\s*[^"'`\s)]/.test(source.text)) nonLiteralFiles.push(source);
        }

        const fns = JSON.parse(psql(`select coalesce(json_agg(json_build_object('name', p.proname, 'sig', p.oid::regprocedure::text,
                'can', has_function_privilege('service_role', p.oid, 'EXECUTE'))), '[]')
            from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)) as { name: string; sig: string; can: boolean }[];
        const byName = new Map<string, { sig: string; can: boolean }[]>();
        for (const f of fns) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);

        // Names that a file with a non-literal rpc(...) puts in quotes and that are public functions.
        const viaNonLiteral = new Map<string, string>();
        for (const source of nonLiteralFiles)
            for (const m of source.text.matchAll(/["'`]([a-z][a-z0-9]*(?:_[a-z0-9]+)+)["'`]/g))
                if (byName.has(m[1]) && !literal.has(m[1]) && !viaNonLiteral.has(m[1])) viaNonLiteral.set(m[1], source.file);

        const names = new Map([...viaNonLiteral, ...literal]);
        const missing = [...literal].filter(([name]) => !byName.has(name)).map(([name, file]) => `${name} (called in ${file}) does not exist in schema.sql`);
        const denied = [...names.keys()].flatMap((name) => (byName.get(name) ?? []).filter((f) => !f.can).map((f) => `${f.sig} is not executable by service_role (the backend calls it as an RPC: ${names.get(name)})`));
        // A guard that scans nothing proves nothing.
        expect(literal.size).toBeGreaterThan(100);
        expect(sources.length).toBeGreaterThan(200);
        expect([...literal.keys()].every((name) => !/__tests__/.test(literal.get(name)!))).toBe(true);
        expect(missing.sort()).toEqual([]);
        expect(denied.sort()).toEqual([]);
        console.info(`serviceRoleCallees: ${literal.size} literal RPC names + ${viaNonLiteral.size} named in non-literal call sites checked as service_role`);
    });
});
