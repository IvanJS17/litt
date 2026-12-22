import { describe, expect, it } from "vitest";

import { buildUserAccountExport } from "../buildJsonExport";

import { makeExportDb as makeDb, type Row } from "./exportDb.fixture";

describe("account export: shared projects", () => {
    const tables = {
        projects: [
            { id: "own-p", user_id: "u1", name: "Mine", created_at: "1" },
            {
                id: "granted-p",
                user_id: "u2",
                name: "Granted",
                created_at: "2",
            },
            {
                id: "unshared-p",
                user_id: "u2",
                name: "Unshared",
                created_at: "3",
            },
        ],
        project_access_grants: [
            { project_id: "granted-p", email: "u1@example.com", role: "viewer" },
        ],
        tabular_reviews: [],
        chats: [],
        audit_events: [],
        documents: [],
        user_profiles: [],
    };

    it("lists exactly the grant-reachable projects", async () => {
        const { db, reads } = makeDb(tables);
        const exported = await buildUserAccountExport(db, "u1", "u1@example.com", null);
        const shared = (exported as any).shared_access.projects as Row[];
        expect(shared.map((p) => p.id)).toEqual(["granted-p"]);
        expect(reads.filter((r) => r.startsWith("projects."))).toEqual([]);
    });
});

describe("memory exports", () => {
    const markdown = "# Memory\n\n- Prefers concise drafts.\n";
    const hash =
        "6adb5e098c8e2d456cd117d73fbdb23cdf1b50f3bebb5f96e2e02acde6d24c83";

    it("includes the app memory file's Markdown body", async () => {
        const { db } = makeDb({
            memory_files: [
                {
                    id: "memory-user",
                    scope: "user",
                    user_id: "u1",
                    enabled: true,
                    epoch: 2,
                    revision: 1,
                    content: markdown,
                    content_sha256: hash,
                    size_bytes: new TextEncoder().encode(markdown).byteLength,
                    last_source: "manual",
                    updated_by: "u1",
                    status: "idle",
                    created_at: "2026-09-05T00:00:00Z",
                    updated_at: "2026-09-05T00:01:00Z",
                },
            ],
        });

        const exported = await buildUserAccountExport(
            db,
            "u1",
            "u1@example.com",
            null,
        );

        expect(exported.memory).toMatchObject({
            enabled: true,
            revision: 1,
            markdown,
            content_sha256: hash,
            source: "manual",
            updated_by: "u1",
        });
    });

    it("refuses to export a body that does not match its digest", async () => {
        const { db } = makeDb({
            memory_files: [
                {
                    id: "memory-user",
                    scope: "user",
                    user_id: "u1",
                    enabled: true,
                    epoch: 0,
                    revision: 1,
                    content: "# Tampered",
                    content_sha256: hash,
                    size_bytes: 10,
                    status: "idle",
                },
            ],
        });

        await expect(
            buildUserAccountExport(db, "u1", "u1@example.com", null),
        ).rejects.toThrow(/checksum mismatch/i);
    });
});

// PR #608 regression: the export listed which providers had keys but not the
// non-secret region/endpoint/location/base URL saved with them, nor whether
// the provider was switched off — both are the user's data.
describe("account export: API keys", () => {
    it("includes each key's non-secret settings and enabled flag, never the key", async () => {
        const { db } = makeDb({
            user_api_keys: [
                {
                    user_id: "u1",
                    provider: "bedrock",
                    encrypted_key: "ciphertext",
                    iv: "iv",
                    auth_tag: "tag",
                    settings: { region: "eu-west-2" },
                    enabled: false,
                    created_at: "1",
                    updated_at: "2",
                },
            ],
        });
        const exported = (await buildUserAccountExport(db, "u1", undefined, null)) as any;
        expect(exported.api_keys).toEqual([
            {
                provider: "bedrock",
                has_key: true,
                enabled: false,
                settings: { region: "eu-west-2" },
                created_at: "1",
                updated_at: "2",
            },
        ]);
        expect(JSON.stringify(exported.api_keys)).not.toMatch(/ciphertext|auth_tag|"iv"/);
    });
});

describe("account export: the use of AI keys", () => {
    const usageRow = (over: Record<string, unknown>) => ({
        id: 1,
        user_id: "u1",
        org_id: null,
        day: "2026-12-02",
        model: "claude-sonnet-5-5",
        provider: "claude",
        key_source: "user",
        surface: "chat",
        requests: 3,
        input_tokens: 100,
        output_tokens: 20,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        ...over,
    });

    it("carries the holder's own totals in the workspace asked for, and no one else's", async () => {
        const { db } = makeDb({
            api_key_usage_daily: [
                usageRow({ id: 1 }),
                usageRow({ id: 2, user_id: "u2" }),
                usageRow({ id: 3, org_id: "org-1" }),
            ],
        });
        const exported = await buildUserAccountExport(db, "u1", "u1@example.com", null);
        expect((exported as any).api_key_usage).toEqual([
            expect.objectContaining({ day: "2026-12-02", requests: 3, org_id: null }),
        ]);
        expect((exported as any).api_key_usage[0]).not.toHaveProperty("id");
        expect((exported as any).api_key_usage[0]).not.toHaveProperty("user_id");
    });
});
