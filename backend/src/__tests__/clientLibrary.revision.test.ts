import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The client library trusts one fact of the database (docs/client-library.md): a version's
// `text_revision` changes whenever its stored file, content hash, file type or deletion changes, by
// whichever code path, and a write that changes none of them cannot move it. This pins that fact in
// the schema the library relies on, so changing the trigger cannot silently let an in-place file
// replacement keep a mark. The behaviour itself (an update changes the value) runs against PostgreSQL in
// clientLibrary.postgres.test.ts when a container is given.
const schema = readFileSync(resolve(process.cwd(), "schema.sql"), "utf8");

function functionBody(name: string): string {
    const start = schema.lastIndexOf(`create or replace function public.${name}(`);
    expect(start, `${name} is defined in schema.sql`).toBeGreaterThan(-1);
    return schema.slice(start, schema.indexOf("$$;", schema.indexOf("$$", start) + 2));
}

describe("what a mark of the client library rests on", () => {
    it("document_text_revision_changed renews text_revision for each change of the bytes, and only then", () => {
        const body = functionBody("document_text_revision_changed");
        for (const column of ["storage_path", "content_sha256", "file_type", "deleted_at"])
            expect(body).toContain(`new.${column} is distinct from old.${column}`);
        expect(body).toContain("new.text_revision := gen_random_uuid()");
        expect(body).toContain("new.text_revision := old.text_revision");
    });

    it("the trigger runs on every update of a version", () => {
        expect(schema).toMatch(/create trigger document_text_revision_changed before update on public\.document_versions\s+for each row/);
    });

    it("a mark records the revision (client_library_events.version_revision) and the reader policy mirrors the API", () => {
        expect(schema).toMatch(/alter table public\.client_library_events\s+add column if not exists version_revision uuid/);
        const policy = schema.slice(schema.lastIndexOf("create policy client_library_events_select_member"));
        expect(policy.slice(0, 200)).toContain("public.client_library_reader(matter_id)");
        const reader = functionBody("client_library_reader");
        expect(reader).toContain("public.matter_member_in_training(");
        expect(reader).toContain("security definer");
        expect(reader).toContain("set search_path = public");
    });

    it("the records of the library are insert-only against TRUNCATE too, in the schema as in the migration", () => {
        const migration = readFileSync(resolve(process.cwd(), "migrations/20261212_05_litt_client_library_no_truncate.sql"), "utf8");
        for (const table of ["client_library_events", "client_authorized_events"]) {
            const trigger = new RegExp(`create trigger ${table}_no_truncate_trigger\\s+before truncate on public\\.${table}\\s+for each statement execute function public\\.${table}_guard\\(\\)`);
            expect(schema).toMatch(trigger);
            expect(migration).toMatch(trigger);
        }
    });

    it("the assistant's record is in the schema as in its migration: insert-only (also against TRUNCATE), no browser grant, no question text", () => {
        const migration = readFileSync(resolve(process.cwd(), "migrations/20261212_06_litt_client_assistant_events.sql"), "utf8");
        const table = migration.slice(migration.indexOf("create table if not exists public.client_assistant_events"));
        expect(schema).toContain(table.trim());
        expect(table).toMatch(/before truncate on public\.client_assistant_events\s+for each statement execute function public\.client_assistant_events_guard\(\)/);
        expect(table).toMatch(/revoke all on public\.client_assistant_events from public, anon, authenticated/);
        expect(table).toMatch(/grant select, insert on public\.client_assistant_events to service_role/);
        expect(table).not.toMatch(/\b(question|answer|question_text)\s+text\b/);
    });
});
