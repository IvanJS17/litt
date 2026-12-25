import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// LiTT's guards against upstream's workflows-to-skills migration
// (20261210_02_rename_workflows_to_skills.sql, #1032). That file re-creates 34
// functions from upstream's text; 11 LiTT guards live in nine of them.
// performance.skills-guards.sql holds the fixture and the checks, and runs in CI
// with the rest of the performance.*.sql loop; this suite runs the same file
// against a disposable container and proves, one guard at a time, that the
// schema needs 20261215_01_litt_skills_guards.sql to keep them:
//
//   - no firm is deleted by the purge;
//   - the text of a document in the papelera is not readable or searchable;
//   - a person in training is not handed a departing member's matter;
//   - a departing member's private matter is not an item to hand over, nor ownerless;
//   - a changed email cancels invitations and carries playbook shares;
//   - a catalog entry keeps its own source commit and approval provenance;
//   - only the storage-quota create_upload_session exists.
//
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<postgres container>; the suite owns
// a disposable database and never touches the application's.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_skills_guards_${process.pid}_${Date.now()}`;
const root = process.cwd();
const FILE = resolve(root, "src/__tests__/sql/performance.skills-guards.sql");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
// psql reads from stdin inside the container, so `\ir <path>` lines would not
// find the file: each one is replaced by the contents of that file.
function inlined(text: string): string {
    return text.replace(/^\\ir\s+(\S+)\s*$/gm, (_line, relative: string) => readFileSync(resolve(dirname(FILE), relative), "utf8"));
}
function sql(query: string) {
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
        input: query, encoding: "utf8", timeout: 180_000, stdio: ["pipe", "pipe", "pipe"],
    });
}
function sqlError(query: string): string {
    try {
        sql(query);
    } catch (error) {
        return String((error as { stderr?: string }).stderr ?? error);
    }
    return "";
}

describe.skipIf(!container)("LiTT guards after upstream's skills rename (PostgreSQL)", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        sql(`create schema if not exists auth;
            create table if not exists auth.users (id uuid primary key, email text,
                raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create or replace function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        sql(read("schema.sql"));
    }, 180_000);
    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("keeps every guard on the final schema, loses all of them under upstream's migration alone and gets them back from LiTT's", () => {
        sql(inlined(read("src/__tests__/sql/performance.skills-guards.sql")));
    }, 180_000);

    // The same checks, read one by one: what upstream's migration alone leaves.
    it("names each guard that upstream's migration alone loses", () => {
        const text = read("src/__tests__/sql/performance.skills-guards.sql");
        const functions = text.slice(0, text.indexOf("-- A. The schema as it is"));
        const upstream = read("migrations/20261210_02_rename_workflows_to_skills.sql");
        const failure = sqlError(`${functions}
            begin;
            select pg_temp.skills_fixture();
            drop function public.find_document_text(text,text,text,text,text,uuid,uuid,uuid,integer,integer,uuid[],uuid[]);
            ${upstream}
            do $$ begin raise exception 'LOST: %', array_to_string(pg_temp.skills_guards_broken(), ' | '); end $$;
            rollback;`);
        for (const guard of [
            "purge_expired_organizations",
            "document_text_access: the text of a trashed document",
            "find_document_text: a trashed document",
            "assign_org_departure_item: a person in training",
            "org_members_departure_items",
            "ownerless_org_item_ids",
            "handle_user_email_updated: a pending invitation",
            "handle_user_email_updated: playbook shares",
            "replace_mike_skills",
            "create_upload_session",
        ]) expect(failure, guard).toContain(guard);
    }, 180_000);
});
