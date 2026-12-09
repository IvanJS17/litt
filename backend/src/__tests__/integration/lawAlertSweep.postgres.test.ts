import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The rules of «Cambios de ley» that live in SQL (20261209_11_litt_law_alert_sweep.sql):
// constraints, triggers, row-level security, a migration run twice. A test of the
// database itself, so it writes the rows it tests with SQL in a disposable database
// (docs/safe-local-testing.md); the application's own path is lawAlertSweep.supabase.test.ts.
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; the database is dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_law_alert_sweep_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const psql = (query: string) =>
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"], {
        input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};
const asUser = (user: number, statement: string) =>
    psql(`begin; set local role authenticated;
        select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
        ${statement};
        commit;`).split("\n").pop()!;
const denied = (user: number, statement: string) =>
    failure(`begin; set local role authenticated;
        select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
        ${statement}; commit;`);

const OWNER = 1;
const VIEWER = 2;
const LEFT_FIRM = 3;
const OUTSIDER = 4;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const OTHER_WORKSPACE = 21;
const MATTER = 30;
const MATTER_2 = 31;
const PLAIN_MATTER = 32;
const OTHER_MATTER = 33;
const NOTICE = 40;
const OTHER_NOTICE = 41;

const setting = (matter: number, over: { org?: number; enabled?: boolean; titular?: number | null; since?: string | null } = {}) => {
    const enabled = over.enabled ?? true;
    const titular = over.titular === undefined ? OWNER : over.titular;
    return `insert into public.matter_law_alert_settings(matter_id, org_id, enabled, titular_user_id, enabled_at, since_date)
        values (${q(matter)}, ${q(over.org ?? ORG)}, ${enabled}, ${titular === null ? "null" : q(titular)}, ${enabled ? "now()" : "null"}, ${over.since === null ? "null" : `'${over.since ?? "2026-12-09"}'`})`;
};
const notice = (id: number, org: number, key: string, extra = "") =>
    `insert into public.law_alert_notices(id, org_id, event_key, title, published_at, status${extra ? ", " + extra.split("|")[0] : ""})
        values (${q(id)}, ${q(org)}, '${key}', 'Decreto ${key}', '2026-12-09', 'detected'${extra ? ", " + extra.split("|")[1] : ""})`;
const alert = (id: number, noticeId: number, matter: number, org = ORG, classification = "tal_vez") =>
    `insert into public.law_alerts(id, org_id, notice_id, matter_id, classification)
        values (${q(id)}, ${q(org)}, ${q(noticeId)}, ${q(matter)}, '${classification}')`;

describe.skipIf(!container)("law-alert sweep tables in PostgreSQL", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        psql(`create schema auth;
            create table auth.users (id uuid primary key, email text,
                raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
        // Re-running the migration over the final shape must be a no-op.
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261209_11_litt_law_alert_sweep.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    beforeEach(() => {
        psql(`set session_replication_role = replica;
            truncate public.matter_law_alert_settings, public.law_alerts, public.law_alert_notices, public.law_alert_sweeps cascade;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 4) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(VIEWER)}, 'member'), (${q(OTHER_ORG)}, ${q(OUTSIDER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W'), (${q(OTHER_WORKSPACE)}, ${q(OTHER_ORG)}, 'W2');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(MATTER_2)}, ${q(WORKSPACE)}, 'Iguala 2', true),
              (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false), (${q(OTHER_MATTER)}, ${q(OTHER_WORKSPACE)}, 'Otra', true);
            insert into public.matter_memberships(matter_id, user_id, role, status) values
              (${q(MATTER)}, ${q(OWNER)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(VIEWER)}, 'viewer', 'active'),
              (${q(MATTER)}, ${q(LEFT_FIRM)}, 'editor', 'active');`);
    });

    describe("the switch of an iguala", () => {
        it("takes a row only for a private retainer matter of its own firm, and is changed in place", () => {
            expect(failure(setting(PLAIN_MATTER))).toContain("private retainer matter");
            expect(failure(setting(OTHER_MATTER))).toContain("private retainer matter of its firm");
            expect(failure(setting(MATTER, { org: OTHER_ORG }))).toContain("private retainer matter of its firm");
            psql(setting(MATTER));
            psql(`update public.matter_law_alert_settings set enabled = false`);
            expect(psql("select enabled::text from public.matter_law_alert_settings")).toBe("false");
            expect(failure(`delete from public.matter_law_alert_settings`)).toContain("never deleted");
            expect(failure(`update public.matter_law_alert_settings set matter_id = ${q(MATTER_2)}`)).toContain("do not change");
            expect(failure(`update public.matter_law_alert_settings set org_id = ${q(OTHER_ORG)}`)).toContain("do not change");
            psql(`update public.matters set visibility = 'public' where id = ${q(MATTER)}`);
            expect(failure(`update public.matter_law_alert_settings set enabled = true`)).toContain("private retainer matter");
        });

        it("an enabled switch always has its titular, its day and its start", () => {
            expect(failure(setting(MATTER, { titular: null }))).toContain("enabled_has_titular");
            expect(failure(setting(MATTER, { since: null }))).toContain("enabled_has_titular");
            psql(setting(MATTER, { enabled: false, titular: null, since: null }));
        });

        it("is read by the active roster only, and no browser writes", () => {
            psql(setting(MATTER));
            const count = (user: number) => asUser(user, "select count(*) from public.matter_law_alert_settings");
            expect(count(OWNER)).toBe("1");
            expect(count(VIEWER)).toBe("1");
            expect(count(LEFT_FIRM)).toBe("0"); // on the matter, but left the firm
            expect(count(OUTSIDER)).toBe("0");
            expect(denied(OWNER, `update public.matter_law_alert_settings set enabled = false`)).toContain("permission denied");
            expect(denied(OWNER, `insert into public.matter_law_alert_settings(matter_id, org_id) values (${q(MATTER_2)}, ${q(ORG)})`)).toContain("permission denied");
        });
    });

    describe("the record of a sweep", () => {
        const sweep = (outcome: string, code: string | null) =>
            `insert into public.law_alert_sweeps(org_id, user_id, sweep_day, started_at, finished_at, query_since, outcome, failure_code)
             values (${q(ORG)}, ${q(OWNER)}, '2026-12-10', now(), now(), '2026-12-09', '${outcome}', ${code ? `'${code}'` : "null"})`;
        it("is ok without a code or failed with one of the known codes", () => {
            psql(sweep("ok", null));
            psql(sweep("failed", "quota"));
            psql(sweep("failed", "too_many_notices"));
            expect(failure(sweep("ok", "quota"))).toContain("outcome_code");
            expect(failure(sweep("failed", null))).toContain("outcome_code");
            expect(failure(sweep("failed", "mystery"))).toContain("failure_code");
        });
        it("is insert-only and the browser sees none of it", () => {
            psql(sweep("ok", null));
            expect(failure(`update public.law_alert_sweeps set pages = 3`)).toContain("insert-only");
            expect(failure(`delete from public.law_alert_sweeps`)).toContain("insert-only");
            expect(denied(OWNER, "select count(*) from public.law_alert_sweeps")).toContain("permission denied");
        });
    });

    describe("the notices of a firm", () => {
        it("are stored once per firm and event key, per firm", () => {
            psql(notice(NOTICE, ORG, "dof:1"));
            expect(failure(notice(OTHER_NOTICE, ORG, "dof:1"))).toContain("law_alert_notices_org_event");
            psql(notice(OTHER_NOTICE, OTHER_ORG, "dof:1"));
            // The service's own way of storing: do nothing on a duplicate.
            psql(`insert into public.law_alert_notices(org_id, event_key, title, published_at, status)
                values (${q(ORG)}, 'dof:1', 'otra vez', '2026-12-09', 'detected') on conflict (org_id, event_key) do nothing`);
            expect(psql(`select count(*) from public.law_alert_notices where org_id = ${q(ORG)}`)).toBe("1");
        });
        it("hold a title of 1 to 500 characters and no law text; only an https link is official", () => {
            expect(failure(`insert into public.law_alert_notices(org_id, event_key, title, published_at, status)
                values (${q(ORG)}, 'k', '${"t".repeat(501)}', '2026-12-09', 'detected')`)).toContain("title");
            psql(`insert into public.law_alert_notices(org_id, event_key, title, published_at, status)
                values (${q(ORG)}, 'k', '${"t".repeat(500)}', '2026-12-09', 'detected')`);
            expect(failure(notice(NOTICE, ORG, "x", "official, notice_url|true, 'http://dof.test/x'"))).toContain("official_is_https");
            expect(failure(notice(NOTICE, ORG, "x", "official|true"))).toContain("official_is_https");
            psql(notice(NOTICE, ORG, "y", "official, notice_url|true, 'https://dof.test/y'"));
            psql(notice(OTHER_NOTICE, ORG, "z", "official, notice_url|false, 'http://dof.test/z'"));
            expect(psql(`select column_name from information_schema.columns where table_name = 'law_alert_notices' and column_name in ('body', 'text', 'content')`)).toBe("");
        });
        it("are insert-only and backend-only", () => {
            psql(notice(NOTICE, ORG, "dof:1"));
            expect(failure(`update public.law_alert_notices set title = 'x'`)).toContain("insert-only");
            expect(failure(`delete from public.law_alert_notices`)).toContain("insert-only");
            expect(denied(OWNER, "select count(*) from public.law_alert_notices")).toContain("permission denied");
        });
    });

    describe("the alert of a notice for an iguala", () => {
        beforeEach(() => {
            psql(notice(NOTICE, ORG, "dof:1"));
            psql(notice(OTHER_NOTICE, OTHER_ORG, "dof:9"));
        });

        it("is one per notice and iguala, joined only within one firm", () => {
            psql(alert(50, NOTICE, MATTER));
            expect(failure(alert(51, NOTICE, MATTER))).toContain("law_alerts_notice_matter");
            psql(alert(51, NOTICE, MATTER_2, ORG, "no"));
            expect(failure(alert(52, NOTICE, PLAIN_MATTER))).toContain("private retainer matter of the same firm");
            expect(failure(alert(53, NOTICE, OTHER_MATTER))).toContain("same firm");
            expect(failure(alert(54, OTHER_NOTICE, MATTER))).toContain("same firm");
            expect(failure(alert(55, NOTICE, OTHER_MATTER, OTHER_ORG))).toContain("same firm");
        });

        it("keeps the notices the filter class «no» or put outside the materias", () => {
            psql(`insert into public.law_alerts(org_id, notice_id, matter_id, classification, materia, outside_materias)
                values (${q(ORG)}, ${q(NOTICE)}, ${q(MATTER)}, 'no', 'penal', true)`);
            expect(psql("select classification || ' ' || outside_materias::text from public.law_alerts")).toBe("no true");
            expect(failure(`delete from public.law_alerts`)).toContain("never deleted");
        });

        it("holds only Jev's three answers or unclassified, and the closed list of materias", () => {
            expect(failure(alert(50, NOTICE, MATTER, ORG, "seguro"))).toContain("classification");
            psql(alert(50, NOTICE, MATTER, ORG, "unclassified"));
            expect(failure(`insert into public.law_alerts(org_id, notice_id, matter_id, classification, materia)
                values (${q(ORG)}, ${q(NOTICE)}, ${q(MATTER_2)}, 'no', 'agrario')`)).toContain("materia");
        });

        it("starts pending and moves one way, once: pending to accepted or dismissed", () => {
            psql(alert(50, NOTICE, MATTER));
            expect(failure(`update public.law_alerts set status = 'dismissed', decided_by = ${q(OWNER)}, decided_at = now()`)).toContain("decision_shape");
            expect(failure(`update public.law_alerts set status = 'dismissed', decided_by = ${q(OWNER)}, decided_at = now(), decision_reason = '  '`)).toContain("decision_shape");
            expect(failure(`update public.law_alerts set status = 'dismissed', decided_by = ${q(OWNER)}, decided_at = now(), decision_reason = '${"r".repeat(501)}'`)).toContain("decision_shape");
            psql(`update public.law_alerts set status = 'dismissed', decided_by = ${q(OWNER)}, decided_at = now(), decision_reason = 'no aplica'`);
            expect(failure(`update public.law_alerts set status = 'accepted'`)).toContain("pending to accepted or dismissed");
            expect(failure(`update public.law_alerts set status = 'pending', decided_by = null, decided_at = null, decision_reason = null`)).toContain("pending to accepted or dismissed");
            psql(alert(51, NOTICE, MATTER_2));
            psql(`update public.law_alerts set status = 'accepted', decided_by = ${q(OWNER)}, decided_at = now() where id = ${q(51)}`);
            expect(failure(`update public.law_alerts set status = 'dismissed', decision_reason = 'x' where id = ${q(51)}`)).toContain("pending to accepted or dismissed");
            expect(failure(`insert into public.law_alerts(org_id, notice_id, matter_id, classification, status, decided_by, decided_at)
                values (${q(ORG)}, ${q(NOTICE)}, ${q(MATTER)}, 'no', 'accepted', ${q(OWNER)}, now())`)).toContain("starts pending");
        });

        it("never changes what it is: the notice, the iguala, the tag or Jev's answer", () => {
            psql(alert(50, NOTICE, MATTER));
            for (const change of [
                `classification = 'no'`,
                `matter_id = ${q(MATTER_2)}`,
                `notice_id = ${q(OTHER_NOTICE)}`,
                `materia = 'civil'`,
                `outside_materias = true`,
                `org_id = ${q(OTHER_ORG)}`,
            ])
                expect(failure(`update public.law_alerts set ${change}`), change).toContain("only the decision of a law alert changes");
        });

        it("is read by the iguala's team only, and no browser writes", () => {
            psql(alert(50, NOTICE, MATTER));
            const count = (user: number) => asUser(user, "select count(*) from public.law_alerts");
            expect(count(OWNER)).toBe("1");
            expect(count(VIEWER)).toBe("1");
            expect(count(LEFT_FIRM)).toBe("0");
            expect(count(OUTSIDER)).toBe("0");
            expect(denied(OWNER, `update public.law_alerts set status = 'accepted'`)).toContain("permission denied");
            expect(denied(OWNER, `delete from public.law_alerts`)).toContain("permission denied");
        });
    });
});
