import { describe, expect, it } from "vitest";
import {
    buildUserAccountExport,
    buildUserChatsExport,
    buildUserTabularReviewsExport,
} from "../buildJsonExport";
import { makeExportDb, type Row } from "./exportDb.fixture";

const userId = "departed-user";
const email = "departed@example.test";
const resource = (id: string, fields: Row = {}): Row => ({
    id,
    user_id: userId,
    project_id: null,
    org_id: null,
    archived_at: null,
    ...fields,
});
const ids = (rows: Row[]) => rows.map((row) => row.id);

function fixtures(): Record<string, Row[]> {
    const scopes = ["personal", "current", "departed", "denied", "archived"];
    const scoped = (kind: string) => scopes.map((scope) => resource(`${kind}-${scope}`, {
        org_id: scope === "personal" ? null : scope === "departed" ? "old-org" : "current-org",
        archived_at: scope === "archived" ? "2026-10-13T00:00:00Z" : null,
        ...(scope === "denied" ? { project_id: "project-denied" } : {}),
    }));
    const projects: Row[] = scoped("project").map((row) => ({
        ...row,
        project_id: undefined,
        user_id: row.id === "project-denied" ? "colleague" : userId,
        visibility: "organization",
    }));
    const reviews = scoped("review");
    const chats = scoped("chat");
    const documents = [
        ...scoped("document"),
        resource("document-departed-project", { project_id: "project-departed", org_id: "old-org" }),
        resource("document-departed-skill", { skill_id: "skill-departed", org_id: "old-org" }),
        resource("document-current-project", { project_id: "project-current", org_id: "current-org", user_id: "colleague" }),
    ];
    return {
        organizations: [{ id: "old-org", kind: "team" }, { id: "current-org", kind: "team" }],
        org_members: [{ org_id: "current-org", user_id: userId, role: "member" }],
        project_org_access_overrides: [{ project_id: "project-denied", org_id: "current-org", user_id: userId, role: "deny" }],
        projects,
        project_subfolders: projects.map((row) => ({ id: `folder-${row.id}`, project_id: row.id })),
        skills: [
            resource("skill-personal"),
            resource("skill-current", { org_id: "current-org" }),
            resource("skill-departed", { org_id: "old-org" }),
            resource("skill-archived", { org_id: "current-org", archived_at: "2026-10-13T00:00:00Z" }),
        ],
        documents,
        document_versions: documents.map((row) => ({ id: `version-${row.id}`, document_id: row.id })),
        document_edits: documents.map((row) => ({ id: `edit-${row.id}`, document_id: row.id })),
        chats,
        chat_messages: chats.map((row) => ({ id: `message-${row.id}`, chat_id: row.id })),
        tabular_reviews: reviews,
        // A review row is fed by one document and a cell belongs to that row:
        // the export narrows cells to rows whose documents the caller reads.
        tabular_review_rows: reviews.map((row) => ({
            id: `row-${row.id}`,
            review_id: row.id,
            document_id: `document-${String(row.id).replace("review-", "")}`,
            sort_index: 0,
        })),
        tabular_cells: reviews.map((row) => ({
            id: `cell-${row.id}`,
            review_id: row.id,
            row_id: `row-${row.id}`,
        })),
        tabular_review_chats: [
            ...reviews.map((row) => resource(`thread-${row.id}`, { review_id: row.id })),
            resource("orphan-thread", { review_id: "missing-review" }),
        ],
        // Explicit empty provenance: these turns were not derived from any
        // document. A missing/null set means "unknown" and is withheld.
        tabular_review_chat_messages: reviews.map((row) => ({
            id: `message-${row.id}`,
            chat_id: `thread-${row.id}`,
            source_document_ids: [],
        })),
    };
}

describe("exports enforce current read access", () => {
    it("authorizes a project's chats with one project verdict, not one per chat", async () => {
        const tables = fixtures();
        tables.projects.push(resource("project-busy", { org_id: "current-org", user_id: "colleague", visibility: "organization" }));
        const busy = Array.from({ length: 30 }, (_, i) =>
            resource(`chat-busy-${i}`, { project_id: "project-busy", org_id: "current-org" }));
        tables.chats.push(...busy);
        const { db } = makeExportDb(tables);
        const projectReads: string[] = [];
        const counting = { ...db, from: (table: string) => (table === "projects" && projectReads.push(table), db.from(table)) };
        const exported = await buildUserChatsExport(counting as never, userId, email, "current-org");
        expect(ids(exported.assistant_chats.chats).filter((id) => String(id).startsWith("chat-busy-"))).toHaveLength(30);
        // One verdict per distinct project, independent of how many chats it holds.
        expect(projectReads.length).toBeLessThan(5);
    });

    it("excludes departed, denied and archived content and its descendants from account exports", async () => {
        const { db } = makeExportDb(fixtures());
        const personal = await buildUserAccountExport(db, userId, email, null);

        expect(personal.workspace).toEqual({ personal: true });
        expect(ids(personal.projects)).toEqual(["project-personal"]);
        expect(ids(personal.project_subfolders)).toEqual(["folder-project-personal"]);
        expect(ids(personal.skills)).toEqual(["skill-personal"]);
        expect(ids(personal.documents)).toEqual(["document-personal"]);
        expect(ids(personal.document_versions)).toEqual(["version-document-personal"]);
        expect(ids(personal.document_edits)).toEqual(["edit-document-personal"]);
        expect(ids(personal.chats.chats)).toEqual(["chat-personal"]);
        expect(ids(personal.chats.messages)).toEqual(["message-chat-personal"]);
        expect(ids(personal.tabular_reviews)).toEqual(["review-personal"]);
        expect(ids(personal.tabular_cells)).toEqual(["cell-review-personal"]);
        expect(ids(personal.tabular_review_chats.chats)).toEqual(["thread-review-personal"]);
        expect(ids(personal.tabular_review_chats.messages)).toEqual(["message-review-personal"]);

        const firm = await buildUserAccountExport(db, userId, email, "current-org");

        expect(firm.workspace).toEqual({ organization_id: "current-org" });
        expect(ids(firm.projects)).toEqual(["project-current"]);
        expect(ids(firm.project_subfolders)).toEqual(["folder-project-current"]);
        expect(ids(firm.skills)).toEqual(["skill-current"]);
        expect(ids(firm.documents)).toEqual(["document-current", "document-current-project"]);
        expect(ids(firm.document_versions)).toEqual(["version-document-current", "version-document-current-project"]);
        expect(ids(firm.document_edits)).toEqual(["edit-document-current", "edit-document-current-project"]);
        expect(ids(firm.chats.chats)).toEqual(["chat-current"]);
        expect(ids(firm.chats.messages)).toEqual(["message-chat-current"]);
        expect(ids(firm.tabular_reviews)).toEqual(["review-current"]);
        expect(ids(firm.tabular_cells)).toEqual(["cell-review-current"]);
        expect(ids(firm.tabular_review_chats.chats)).toEqual(["thread-review-current"]);
        expect(ids(firm.tabular_review_chats.messages)).toEqual(["message-review-current"]);
    });

    it("leaves the account itself to the Personal export", async () => {
        const { db } = makeExportDb({
            ...fixtures(),
            user_profiles: [{ id: "profile", user_id: userId, ui_locale: "es-MX" }],
            quick_actions: [{ id: "quick-action", user_id: userId }],
        });
        const personal = await buildUserAccountExport(db, userId, email, null);
        const firm = await buildUserAccountExport(db, userId, email, "current-org");

        expect(ids(personal.profile!)).toEqual(["profile"]);
        // The whole profile row is exported, interface language included.
        expect(personal.profile![0]).toMatchObject({ ui_locale: "es-MX" });
        expect(ids(personal.quick_actions!)).toEqual(["quick-action"]);
        expect(personal.org_members).toMatchObject([{ org_id: "current-org", user_id: userId, role: "member" }]);
        for (const key of ["profile", "api_keys", "router_models", "organizations", "org_members", "org_invitations", "quick_actions", "hidden_skills"])
            expect(firm).not.toHaveProperty(key);
    });

    it("exports the memory of the workspace it covers, not whichever file comes first", async () => {
        const { db } = makeExportDb({
            memory_files: [
                { id: "firm-memory", scope: "user", user_id: userId, org_id: "current-org", enabled: true, epoch: 1, revision: 1, content: "# Firm", status: "idle" },
                { id: "personal-memory", scope: "user", user_id: userId, org_id: null, enabled: true, epoch: 1, revision: 1, content: "# Personal", status: "idle" },
            ],
        });

        expect((await buildUserAccountExport(db, userId, email, null)).memory.markdown).toBe("# Personal");
        expect((await buildUserAccountExport(db, userId, email, "current-org")).memory.markdown).toBe("# Firm");
    });

    it("applies the same rules to chat-only and review-only exports", async () => {
        const { db } = makeExportDb(fixtures());
        const chats = await buildUserChatsExport(db, userId, email, null);
        const reviews = await buildUserTabularReviewsExport(db, userId, email, null);

        expect(ids(chats.assistant_chats.chats)).toEqual(["chat-personal"]);
        expect(ids(chats.assistant_chats.messages)).toEqual(["message-chat-personal"]);
        expect(ids(chats.tabular_review_chats.chats)).toEqual(["thread-review-personal"]);
        expect(ids(chats.tabular_review_chats.messages)).toEqual(["message-review-personal"]);
        expect(ids(reviews.tabular_reviews)).toEqual(["review-personal"]);
        expect(ids(reviews.tabular_cells)).toEqual(["cell-review-personal"]);
        expect(ids(reviews.tabular_review_chats.chats)).toEqual(["thread-review-personal"]);
        expect(ids(reviews.tabular_review_chats.messages)).toEqual(["message-review-personal"]);

        const firmChats = await buildUserChatsExport(db, userId, email, "current-org");
        const firmReviews = await buildUserTabularReviewsExport(db, userId, email, "current-org");

        expect(ids(firmChats.assistant_chats.chats)).toEqual(["chat-current"]);
        expect(ids(firmChats.tabular_review_chats.chats)).toEqual(["thread-review-current"]);
        expect(ids(firmReviews.tabular_reviews)).toEqual(["review-current"]);
        expect(ids(firmReviews.tabular_review_chats.chats)).toEqual(["thread-review-current"]);
    });

    it("keeps accessible shared review transcripts and excludes them after membership or sharing is revoked", async () => {
        const tables: Record<string, Row[]> = {
            organizations: [{ id: "org", kind: "team" }],
            org_members: [{ org_id: "org", user_id: userId, role: "member" }],
            tabular_reviews: [resource("shared-review", { user_id: "colleague", org_id: "org" })],
            tabular_review_access_grants: [{ tabular_review_id: "shared-review", email, role: "viewer" }],
            tabular_review_chats: [resource("thread", { review_id: "shared-review" })],
            tabular_review_chat_messages: [
                {
                    id: "message",
                    chat_id: "thread",
                    content: "Retained team discussion",
                    source_document_ids: [],
                },
            ],
        };
        const { db } = makeExportDb(tables);
        const before = await buildUserChatsExport(db, userId, email, "org");
        expect(ids(before.tabular_review_chats.messages)).toEqual(["message"]);
        // A colleague's review in the organization is not Personal's.
        expect((await buildUserChatsExport(db, userId, email, null)).tabular_review_chats).toEqual({ chats: [], messages: [] });

        tables.org_members = [];
        tables.tabular_review_chat_messages.push({
            id: "after-removal",
            chat_id: "thread",
            content: "Written after removal",
            source_document_ids: [],
        });
        const after = await buildUserChatsExport(db, userId, email, "org");
        const account = await buildUserAccountExport(db, userId, email, "org");
        expect(after.tabular_review_chats).toEqual({ chats: [], messages: [] });
        expect(account.tabular_review_chats).toEqual({ chats: [], messages: [] });
        expect(account.shared_access.tabular_reviews).toEqual([]);

        tables.org_members = [{ org_id: "org", user_id: userId, role: "member" }];
        tables.tabular_review_access_grants = [];
        expect((await buildUserChatsExport(db, userId, email, "org")).tabular_review_chats).toEqual({ chats: [], messages: [] });
    });

    // TD-023: review access is not document access. A review can be built from
    // another project's documents, and its cells hold text extracted from them.
    // The export reads through the service role, so it must apply the same
    // readable-row rule the review screen and its chat apply.
    it("exports only the cells of rows whose source documents the caller can read", async () => {
        const tables: Record<string, Row[]> = {
            tabular_reviews: [resource("review-own")],
            tabular_review_rows: [
                {
                    id: "row-readable",
                    review_id: "review-own",
                    document_id: "document-personal",
                    sort_index: 0,
                },
                {
                    id: "row-elsewhere",
                    review_id: "review-own",
                    document_id: "document-elsewhere",
                    sort_index: 1,
                },
            ],
            tabular_cells: [
                { id: "cell-readable", review_id: "review-own", row_id: "row-readable" },
                { id: "cell-elsewhere", review_id: "review-own", row_id: "row-elsewhere" },
            ],
            documents: [
                resource("document-personal"),
                resource("document-elsewhere", {
                    user_id: "colleague",
                    org_id: "other-org",
                }),
            ],
            organizations: [{ id: "other-org", kind: "team" }],
        };
        const { db } = makeExportDb(tables);
        const result = await buildUserTabularReviewsExport(db, userId, email, null);

        expect(ids(result.tabular_reviews)).toEqual(["review-own"]);
        expect(ids(result.tabular_cells)).toEqual(["cell-readable"]);
    });

    it("account export carries only the cells of rows whose source documents the holder can read", async () => {
        const tables: Record<string, Row[]> = {
            tabular_reviews: [resource("review-own")],
            tabular_review_rows: [
                { id: "row-readable", review_id: "review-own", document_id: "document-personal", sort_index: 0 },
                { id: "row-elsewhere", review_id: "review-own", document_id: "document-elsewhere", sort_index: 1 },
                // Fed by two documents, one of them no longer readable.
                { id: "row-mixed", review_id: "review-own", document_id: "document-personal", sort_index: 2 },
            ],
            tabular_review_row_sources: [
                { row_id: "row-mixed", document_id: "document-personal", sort_index: 0 },
                { row_id: "row-mixed", document_id: "document-elsewhere", sort_index: 1 },
            ],
            tabular_cells: [
                { id: "cell-readable", review_id: "review-own", row_id: "row-readable" },
                { id: "cell-elsewhere", review_id: "review-own", row_id: "row-elsewhere" },
                { id: "cell-mixed", review_id: "review-own", row_id: "row-mixed" },
            ],
            documents: [
                resource("document-personal"),
                resource("document-elsewhere", { user_id: "colleague", org_id: "other-org" }),
            ],
            organizations: [{ id: "other-org", kind: "team" }],
        };
        const { db } = makeExportDb(tables);
        const account = await buildUserAccountExport(db, userId, email, null);
        expect(ids(account.tabular_reviews)).toEqual(["review-own"]);
        expect(ids(account.tabular_cells)).toEqual(["cell-readable"]);

        // Access to the source returns the cells: nothing else changed.
        tables.documents = [resource("document-personal"), resource("document-elsewhere")];
        const restored = await buildUserAccountExport(db, userId, email, null);
        expect(ids(restored.tabular_cells).sort()).toEqual(["cell-elsewhere", "cell-mixed", "cell-readable"]);
    });

    it("account export names no page of a file without pages in a stored cell", async () => {
        const marked = JSON.stringify({ summary: "Diez mil [[document:document-personal||page:1||quote:renta mensual]]", reasoning: "[[page:1||quote:primera]]" });
        const tables: Record<string, Row[]> = {
            tabular_reviews: [resource("review-own")],
            tabular_review_rows: [{ id: "row-own", review_id: "review-own", document_id: "document-personal", sort_index: 0 }],
            tabular_cells: [{ id: "cell-own", review_id: "review-own", row_id: "row-own", content: marked }],
            documents: [resource("document-personal", { current_version_id: "version-own" })],
            document_versions: [{ id: "version-own", document_id: "document-personal", filename: "contrato.docx", file_type: "docx" }],
        };
        const content = async () =>
            (await buildUserAccountExport(makeExportDb(tables).db, userId, email, null)).tabular_cells[0].content as string;

        expect(JSON.parse(await content())).toEqual({ summary: "Diez mil [[document:document-personal||quote:renta mensual]]", reasoning: "[[quote:primera]]" });

        tables.document_versions[0].file_type = "pdf";
        expect(await content()).toBe(marked);
    });

    it("does not treat stale direct project grants as organization membership", async () => {
        const { db } = makeExportDb({
            projects: [resource("team-project", { user_id: "colleague", org_id: "departed-org", visibility: "organization" })],
            project_access_grants: [{ project_id: "team-project", email, role: "owner" }],
        });
        expect((await buildUserAccountExport(db, userId, email, "departed-org")).shared_access.projects).toEqual([]);
    });

    it("keeps personal data without an email, including Word transcripts", async () => {
        const { db } = makeExportDb({
            chats: [resource("personal-chat")],
            chat_messages: [{ id: "personal-message", chat_id: "personal-chat" }],
            word_documents: [resource("word-doc")],
            word_chats: [resource("word-chat", { word_document_id: "word-doc" })],
            word_chat_messages: [{ id: "word-message", chat_id: "word-chat" }],
        });
        const result = await buildUserChatsExport(db, userId, undefined, null);
        expect(ids(result.assistant_chats.messages)).toEqual(["personal-message"]);
        expect(ids(result.word_addin_chats.messages)).toEqual(["word-message"]);
        // Nothing of the Personal Word chat reaches an organization's export.
        const firm = await buildUserChatsExport(db, userId, undefined, "current-org");
        expect(firm.word_addin_chats).toEqual({ documents: [], chats: [], messages: [] });
    });

    it("exports each Word chat with its own workspace", async () => {
        const { db } = makeExportDb({
            word_documents: [resource("word-doc"), resource("word-doc-personal-only")],
            word_chats: [
                resource("word-personal", { word_document_id: "word-doc" }),
                resource("word-firm", { word_document_id: "word-doc", org_id: "current-org" }),
            ],
            word_chat_messages: [
                { id: "message-personal", chat_id: "word-personal" },
                { id: "message-firm", chat_id: "word-firm" },
            ],
        });
        const personal = await buildUserChatsExport(db, userId, email, null);
        expect(ids(personal.word_addin_chats.chats)).toEqual(["word-personal"]);
        expect(ids(personal.word_addin_chats.messages)).toEqual(["message-personal"]);
        expect(ids(personal.word_addin_chats.documents)).toEqual([
            "word-doc",
            "word-doc-personal-only",
        ]);
        const firm = await buildUserChatsExport(db, userId, email, "current-org");
        expect(ids(firm.word_addin_chats.chats)).toEqual(["word-firm"]);
        expect(ids(firm.word_addin_chats.messages)).toEqual(["message-firm"]);
        expect(ids(firm.word_addin_chats.documents)).toEqual(["word-doc"]);
    });

    it("exports the user's own readable playbooks, their runs and imports, and nobody else's", async () => {
        const playbook = (id: string, fields: Row = {}): Row => ({
            id,
            user_id: userId,
            org_id: null,
            visibility: "private",
            content_json: { name: id },
            ...fields,
        });
        const { db } = makeExportDb({
            org_members: [{ org_id: "current-org", user_id: userId, role: "member" }],
            playbooks: [
                playbook("playbook-personal"),
                playbook("playbook-current", { org_id: "current-org", visibility: "organization" }),
                // The user left this organization: its policy stays there.
                playbook("playbook-departed", { org_id: "old-org", visibility: "organization" }),
                playbook("playbook-colleague-public", { user_id: "colleague", org_id: "current-org", visibility: "organization" }),
                playbook("playbook-colleague-private", { user_id: "colleague", org_id: "current-org" }),
                playbook("playbook-stranger", { user_id: "stranger" }),
            ],
            playbook_sources: [
                { id: "source-personal", playbook_id: "playbook-personal", filename: "policy.pdf", extracted_text: "secret" },
                { id: "source-colleague", playbook_id: "playbook-colleague-public", filename: "theirs.pdf" },
            ],
            // LiTT: proposed changes leave with their playbook.
            playbook_changes: [
                { id: "change-personal", playbook_id: "playbook-personal", created_at: "2026-11-07" },
                { id: "change-current", playbook_id: "playbook-current", created_at: "2026-11-07" },
                { id: "change-colleague", playbook_id: "playbook-colleague-public", created_at: "2026-11-07" },
                { id: "change-departed", playbook_id: "playbook-departed", created_at: "2026-11-07" },
            ],
            playbook_runs: [
                { id: "run-personal", playbook_id: "playbook-personal", user_id: userId, findings_json: [] },
                { id: "run-departed", playbook_id: "playbook-departed", user_id: userId },
                { id: "run-colleague-public", playbook_id: "playbook-colleague-public", user_id: userId },
                { id: "run-colleague-private", playbook_id: "playbook-colleague-private", user_id: userId },
                { id: "run-by-colleague", playbook_id: "playbook-personal", user_id: "colleague" },
            ],
            playbook_imports: [
                { id: "import-personal", user_id: userId, org_id: null },
                { id: "import-departed", user_id: userId, org_id: "old-org" },
                { id: "import-colleague", user_id: "colleague", org_id: null },
            ],
        });

        const result = await buildUserAccountExport(db, userId, email, null);

        expect(ids(result.playbooks)).toEqual(["playbook-personal"]);
        expect(result.playbooks[0].content_json).toEqual({ name: "playbook-personal" });
        expect(ids(result.playbook_sources)).toEqual(["source-personal"]);
        expect(ids(result.playbook_changes)).toEqual(["change-personal"]);
        expect(ids(result.playbook_runs)).toEqual(["run-personal"]);
        expect(ids(result.playbook_imports)).toEqual(["import-personal"]);

        const firm = await buildUserAccountExport(db, userId, email, "current-org");

        expect(ids(firm.playbooks)).toEqual(["playbook-current"]);
        expect(ids(firm.playbook_sources)).toEqual([]);
        expect(ids(firm.playbook_changes)).toEqual(["change-current"]);
        expect(ids(firm.playbook_runs)).toEqual(["run-colleague-public"]);
        expect(ids(firm.playbook_imports)).toEqual([]);
    });

    it("fails closed when organization membership or scope cannot be read", async () => {
        const tables = fixtures();
        const membershipFailure = makeExportDb(tables, { org_members: { message: "unavailable" } });
        await expect(buildUserChatsExport(membershipFailure.db, userId, email, "current-org")).rejects.toThrow("Failed to read the organization role");

        const scopeFailure = makeExportDb(tables, { organizations: { message: "unavailable" } });
        await expect(buildUserChatsExport(scopeFailure.db, userId, email, "current-org")).rejects.toThrow("Failed to read the organization's kind");
    });
});
