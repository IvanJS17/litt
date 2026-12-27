import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Router } from "express";
import { requireMfaIfEnrolled } from "../../../middleware/auth";
import { requireMfaIfBodyCarries } from "../../../middleware/mfaIfBodyCarries";
import { routers, type Found } from "../../../__tests__/helpers/routeRegistry";
import { MCP_TOOLS } from "../mcp.catalog";
import { CHECK_NEXT_STEPS } from "../mcp.tools.documentChecks";
import { MATTER_BRIEF_NEXT_STEPS } from "../mcp.tools.matters";
import { MATTER_TIMELINE_NEXT_STEPS } from "../mcp.tools.matterTimeline";

describe("MCP catalog", () => {
    it("has unique names within Claude's 64-character limit", () => {
        const names = MCP_TOOLS.map((t) => t.name);
        expect(new Set(names).size).toBe(names.length);
        for (const name of names) expect(name.length).toBeLessThanOrEqual(64);
    });

    it("declares the tools that only add content as additive writes on the write lane, audited strictly", () => {
        for (const name of ["create_matter", "create_note_document", "update_note_document"]) {
            const tool = MCP_TOOLS.find((t) => t.name === name);
            expect(tool, name).toBeDefined();
            expect(tool).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        }
    });

    it("keeps every tool that writes on the write lane with a non-read scope", () => {
        for (const tool of MCP_TOOLS.filter((t) => !t.readOnly)) {
            expect(tool.lane, tool.name).toBe("write");
            expect(tool.scope, tool.name).not.toBe("litt.read");
        }
    });

    it("declares the five Donna tools as read-only reads, with both languages in the description", () => {
        for (const name of ["list_retainer_requests", "get_retainer_request", "get_client_profile", "get_deadline_radar", "get_retainer_report"]) {
            const tool = MCP_TOOLS.find((t) => t.name === name);
            expect(tool, name).toBeDefined();
            expect(tool).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true });
            expect(tool!.destructive ?? false).toBe(false);
            expect(tool!.description).toContain(" | ");
        }
        // The profile hands cited passages to the client's AI: its audit is strict.
        expect(MCP_TOOLS.find((t) => t.name === "get_client_profile")).toMatchObject({ audit: "strict" });
        // So do Donna's drafts on a request's card.
        expect(MCP_TOOLS.find((t) => t.name === "get_retainer_request")).toMatchObject({ audit: "strict" });
    });
    it("classifies the layer 2a tools: reads on litt.read, runs on litt.run, compare and convert on litt.write, none destructive, none in mode B", () => {
        const expected: Record<string, { scope: string; lane: string; readOnly: boolean; audit: string }> = {
            list_skills: { scope: "litt.read", lane: "read", readOnly: true, audit: "call" },
            // The skill's text goes to the client's AI: strict, like get_playbook.
            get_skill: { scope: "litt.read", lane: "read", readOnly: true, audit: "strict" },
            list_quick_actions: { scope: "litt.read", lane: "read", readOnly: true, audit: "call" },
            preview_document_conversion: { scope: "litt.read", lane: "read", readOnly: true, audit: "call" },
            run_skill: { scope: "litt.run", lane: "write", readOnly: false, audit: "strict" },
            run_quick_action: { scope: "litt.run", lane: "write", readOnly: false, audit: "strict" },
            compare_documents: { scope: "litt.write", lane: "write", readOnly: false, audit: "strict" },
            convert_document: { scope: "litt.write", lane: "write", readOnly: false, audit: "strict" },
        };
        for (const [name, want] of Object.entries(expected)) {
            const tool = MCP_TOOLS.find((t) => t.name === name);
            expect(tool, name).toBeDefined();
            expect(tool, name).toMatchObject(want);
            expect(tool!.destructive ?? false, name).toBe(false);
            // Mode A (LiTT's own engine) or no model at all: an apprentice may call every one.
            expect(tool!.mode ?? "A", name).toBe("A");
        }
    });

    it("classifies the layer 2b tools: the two states are reads, the three that send or create are litt.write on the write lane with a strict audit, none destructive, none in mode B", () => {
        const expected: Record<string, { scope: string; lane: string; readOnly: boolean; audit: string }> = {
            get_scan_reading_state: { scope: "litt.read", lane: "read", readOnly: true, audit: "call" },
            get_case_file_split_state: { scope: "litt.read", lane: "read", readOnly: true, audit: "call" },
            // They send pages or text to LandingAI with the person's key (read_scanned_document, propose_case_file_split) or create documents.
            read_scanned_document: { scope: "litt.write", lane: "write", readOnly: false, audit: "strict" },
            propose_case_file_split: { scope: "litt.write", lane: "write", readOnly: false, audit: "strict" },
            create_split_documents: { scope: "litt.write", lane: "write", readOnly: false, audit: "strict" },
        };
        for (const [name, want] of Object.entries(expected)) {
            const tool = MCP_TOOLS.find((t) => t.name === name);
            expect(tool, name).toBeDefined();
            expect(tool, name).toMatchObject(want);
            expect(tool!.destructive ?? false, name).toBe(false);
            expect(tool!.mode ?? "A", name).toBe("A");
        }
        // The two that send ask for the cost to be confirmed.
        for (const name of ["read_scanned_document", "propose_case_file_split"])
            expect(Object.keys(MCP_TOOLS.find((t) => t.name === name)!.inputSchema.shape), name).toContain("acknowledge_cost");
    });

    it("gives every tool a heavy-work class: a new tool cannot be added without one (design §9.4)", () => {
        // `sync`: the work is the call. `background`: it goes on after the call (mcp.heavy.ts).
        const heavy: Record<string, "sync" | "background"> = {
            run_playbook_review: "background",
            create_playbook_draft: "background", // LiTT's model writes the rules on a key: the attempt outlives the call
            import_playbook: "background",
            run_request_triage: "background",
            run_tabular_review: "background",
            start_chat: "background",
            send_chat_message: "background",
            start_project_chat: "background",
            send_project_chat_message: "background",
            send_tabular_chat_message: "background",
            run_skill: "background",
            run_quick_action: "background",
            read_scanned_document: "background",
            compare_documents: "sync",
            convert_document: "sync",
            propose_case_file_split: "sync",
            create_split_documents: "sync",
            apply_document_batch: "sync", // the engine once per document, up to 20 files stored and one transaction
            withdraw_document_batch: "sync", // the engine up to three times per document, the files stored and one transaction
            export_documents: "sync", // one call may open up to 25 Word files in the isolated process
        };
        // Every other tool that writes is light on purpose: it stores rows or a file, sets a grid up, or stops work.
        const lightWrites = new Set([
            "create_matter",
            "create_note_document",
            "update_note_document", // stores one version of one Markdown note
            "request_document_upload",
            "complete_document_upload", // extraction runs on the extraction worker (concurrency 3)
            "submit_playbook_review", // stores the findings the client's own AI wrote
            "create_tabular_review", // only sets the grid up; run_tabular_review is the heavy step
            "stop_chat_turn",
            "stop_tabular_chat_turn",
            "stop_tabular_run",
            "edit_document", // the same in-process engine as the chat's edit_document; writes one version
            "resolve_document_changes", // up to 20 changes of one Word file, as one version
            "withdraw_document_changes", // up to 100 of the connection's own changes of one Word file, as one version
            "set_document_version_label", // one column of one version row
            "create_folder", // one row, like the web's create-folder route
            "move_documents", // up to 20 document rows, through the web's move service
            "rename_document", // one name, through the web's rename service
            "apply_organization", // at most 200 moves and renames of rows, one after the other
            "undo_last_organization",
            "remove_document", // one row: marks a document as in the Papelera
            "restore_document", // one row: brings it back
            "share_matter", // gives or takes one firm member's access on one matter, through the web's own service
            "share_chat", // the same on one conversation
            "create_playbook", // one row, like POST /playbooks
            "update_playbook", // one playbook's content, like PUT /playbooks/:id
            "create_retainer_request", // one row; Donna's run after it is the web's own background run, under her caps
            "update_retainer_request", // one row, through the web's own service
            "decide_triage_item", // one decision row, and the request's type or complexity
            "add_matter_member", // one membership row
        ]);
        const actual: Record<string, "sync" | "background"> = {};
        for (const tool of MCP_TOOLS) {
            if (tool.heavy) actual[tool.name] = tool.heavy;
            else if (!tool.readOnly) expect(lightWrites.has(tool.name), `${tool.name} writes: classify it heavy or add it as a light write`).toBe(true);
            // A read never takes a slot.
            if (tool.readOnly) expect(tool.heavy, tool.name).toBeUndefined();
        }
        expect(actual).toEqual(heavy);
        for (const name of lightWrites) expect(MCP_TOOLS.some((t) => t.name === name), name).toBe(true);
    });

    it("offers 95 tools: 60 up to the tracked changes, the panel that shows a document's pending changes, the list of a document's Word comments, the outline of a Word document, the label of a version, the seven that organize a matter's files, the two that share, the export of chosen documents' files, the two that write a playbook, the two that start one with LiTT's model (questions, a document) the three of the Papelera, the six of a retainer's requests (one read with Donna's card, five writes), the update of a note, the withdrawal of a connection's own changes the three of a batch of edits over several documents (prepare, apply, withdraw) the brief of a matter, the check of what is left in its documents and the timeline of a matter", () => {
        expect(MCP_TOOLS).toHaveLength(95);
    });

    it("classifies the organize tools: the tree and the proposal only read, the others write, applying and undoing are destructive, none in mode B, none deletes", () => {
        const byName = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
        expect(byName("list_matter_tree")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true });
        expect(byName("propose_organization")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true });
        for (const name of ["create_folder", "move_documents", "rename_document"])
            expect(byName(name), name).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        for (const name of ["apply_organization", "undo_last_organization"])
            expect(byName(name), name).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: true, audit: "strict" });
        // Applying needs the token the proposal returned.
        expect(Object.keys(byName("apply_organization").inputSchema.shape)).toEqual(expect.arrayContaining(["operations", "confirm"]));
        for (const name of ["list_matter_tree", "create_folder", "move_documents", "rename_document", "propose_organization", "apply_organization", "undo_last_organization"])
            expect(byName(name).mode ?? "A", name).toBe("A");
        // A plan has no operation that deletes.
        const text = JSON.stringify(byName("propose_organization").inputSchema.shape.operations.toString());
        expect(text).not.toMatch(/delete|remove|trash/i);
    });

    it("classifies the tracked-changes tools: the edit adds a version (not destructive), listing is a strict read, accepting or rejecting is destructive and asks for a confirmation token, withdrawing one's own asks for none, none in mode B", () => {
        const byName = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
        expect(byName("edit_document")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        expect(byName("list_document_changes")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true, audit: "strict" });
        // The panel takes the same text out, to the person's application.
        expect(byName("review_document_changes")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true, audit: "strict" });
        expect(byName("resolve_document_changes")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: true, idempotent: true, audit: "strict" });
        // The decision cannot be applied without the token a first call returned.
        expect(Object.keys(byName("resolve_document_changes").inputSchema.shape)).toContain("confirm");
        // An edit names the version it was made on.
        expect(Object.keys(byName("edit_document").inputSchema.shape)).toContain("base_version_id");
        // Taking back one's own proposals is the one decision with no confirmation, of the server or of the client (owner's decision).
        expect(byName("withdraw_document_changes")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, idempotent: true, audit: "strict" });
        expect(Object.keys(byName("withdraw_document_changes").inputSchema.shape).sort()).toEqual(["all", "base_version_id", "document_id", "edit_ids"]);
        for (const name of ["edit_document", "list_document_changes", "review_document_changes", "resolve_document_changes", "withdraw_document_changes"])
            expect(byName(name).mode ?? "A", name).toBe("A");
    });

    it("classifies the batch tools: preparing is a strict read, applying is destructive and needs the documents and the confirmation token, withdrawing takes only the batch and asks for no confirmation, none in mode B", () => {
        const byName = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
        expect(byName("prepare_document_batch")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true, audit: "strict" });
        expect(byName("apply_document_batch")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: true, idempotent: true, audit: "strict", heavy: "sync" });
        expect(Object.keys(byName("prepare_document_batch").inputSchema.shape)).toEqual(["documents"]);
        const applying = byName("apply_document_batch").inputSchema.shape as Record<string, { isOptional(): boolean }>;
        expect(Object.keys(applying).sort()).toEqual(["confirm", "documents"]);
        expect(applying.confirm.isOptional()).toBe(false);
        // Taking the whole batch back is the connection's own withdrawal: no confirmation, one argument.
        expect(byName("withdraw_document_batch")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, idempotent: true, audit: "strict", heavy: "sync" });
        expect(Object.keys(byName("withdraw_document_batch").inputSchema.shape)).toEqual(["batch_id"]);
        for (const name of ["prepare_document_batch", "apply_document_batch", "withdraw_document_batch"]) expect(byName(name).mode ?? "A", name).toBe("A");
    });

    it("lets only three tools decide changes: the confirmed accept or reject, and a connection's withdrawal of its own, by document or by batch; a fourth is a new rule", () => {
        const dir = join(__dirname, "..");
        const sources = readdirSync(dir).filter((file) => file.endsWith(".ts")).map((file) => readFileSync(join(dir, file), "utf8"));
        // What decides a tracked change is one of these three services.
        const DECIDES = /\b(resolveChanges|resolveEdit|withdrawDocumentBatch)\(/g;
        const tools = sources.flatMap((source) => source.split("defineMcpTool(").slice(1))
            .filter((definition) => definition.match(DECIDES))
            .map((definition) => /name: "(\w+)"/.exec(definition)?.[1]);
        expect(tools.sort()).toEqual(["resolve_document_changes", "withdraw_document_batch", "withdraw_document_changes"]);
        // Nor from a helper outside a tool's definition: one call each, the ones above.
        expect(sources.flatMap((source) => source.match(DECIDES) ?? [])).toHaveLength(3);
    });

    it("names in the next steps of the matter brief, its timeline and the document check only tools it offers", () => {
        const names = MCP_TOOLS.map((t) => t.name);
        expect([...MATTER_BRIEF_NEXT_STEPS, ...MATTER_TIMELINE_NEXT_STEPS, ...CHECK_NEXT_STEPS].map((step) => step.tool).filter((tool) => !names.includes(tool))).toEqual([]);
        // Fragments of documents leave with it: its audit row comes first.
        expect(MCP_TOOLS.find((t) => t.name === "check_documents")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true, audit: "strict" });
    });

    it("offers no tool that deletes a document, a version or a folder, or that downloads in bulk; «remove» only moves to the Papelera", () => {
        const names = MCP_TOOLS.map((t) => t.name);
        // The only names with these words: each is checked below for what it does.
        expect(names.filter((n) => /(^|_)(delete|remove|trash|download|export|purge|empty)(_|$)/.test(n)).sort()).toEqual(["export_documents", "list_matter_trash", "remove_document"]);
    });

    it("classifies the Papelera tools: removing moves (destructive for the client, never a delete), restoring and listing never delete, nothing empties it", () => {
        const byName = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
        expect(byName("remove_document")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: true, audit: "strict" });
        expect(byName("restore_document")).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        expect(byName("list_matter_trash")).toMatchObject({ scope: "litt.read", lane: "read", readOnly: true });
        for (const name of ["remove_document", "restore_document", "list_matter_trash"]) expect(byName(name).mode ?? "A", name).toBe("A");
        // Each names the matter and the one document: there is no argument that takes many or all.
        expect(Object.keys(byName("remove_document").inputSchema.shape).sort()).toEqual(["document_id", "matter_id"]);
        expect(Object.keys(byName("restore_document").inputSchema.shape).sort()).toEqual(["document_id", "matter_id"]);
        // The description says it deletes nothing and who deletes for good.
        expect(byName("remove_document").description).toMatch(/NOTHING IS DELETED/);
        expect(byName("remove_document").description).toMatch(/Papelera/);
        // No tool may mention emptying or purging the Papelera as something it does.
        for (const tool of MCP_TOOLS) expect(tool.description, tool.name).not.toMatch(/empties the Papelera for you|permanently deletes|purges/i);
    });

    it("keeps every tool off the delete-for-good of a document and the Papelera's purge (a person does it in LiTT)", () => {
        const dir = join(__dirname, "..");
        const files = readdirSync(dir).filter((f) => /^mcp\..*\.ts$/.test(f) && !f.endsWith(".test.ts"));
        for (const file of files)
            expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/\b(deleteDocument|purgeMatterDocument|deleteDocumentAndVersionFiles)\b/);
    });

    it("the one export takes up to 25 chosen documents behind one confirmation, never a matter, a folder or an archive", () => {
        // Only one tool hands files out.
        expect(MCP_TOOLS.filter((t) => /(^|_)(export|download)(_|$)/.test(t.name)).map((t) => t.name)).toEqual(["export_documents"]);
        const exporter = MCP_TOOLS.find((t) => t.name === "export_documents")!;
        // The documents one by one, which variant, for whom, its token and which of them to send; nothing that names a matter or a folder.
        expect(Object.keys(exporter.inputSchema.shape).sort()).toEqual(["audience", "confirm", "documents", "only", "variant"]);
        const item = (exporter.inputSchema.shape as Record<string, any>).documents.element; // eslint-disable-line @typescript-eslint/no-explicit-any
        expect(Object.keys(item.shape).sort()).toEqual(["document_id", "filename", "version_id"]);
        const chosen = (n: number) => ({ documents: Array.from({ length: n }, (_, i) => ({ document_id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}` })) });
        expect(exporter.inputSchema.safeParse(chosen(25)).success).toBe(true);
        expect(exporter.inputSchema.safeParse(chosen(26)).success).toBe(false);
        for (const extra of ["matter_id", "folder_id"]) expect(exporter.inputSchema.safeParse({ ...chosen(1), [extra]: chosen(1).documents[0]!.document_id }).success, extra).toBe(false);
        // It leaves the system, so it is no read: write lane, strict audit, never destructive.
        expect(exporter).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        // No other tool speaks of an archive or of downloading everything.
        for (const tool of MCP_TOOLS) {
            if (tool.name === "export_documents") continue;
            expect(tool.description, tool.name).not.toMatch(/\bzip\b|download (the )?(whole|entire|all)/i);
        }
    });

    it("classifies the layer 2c tools: chats on litt.chat, the firm profile a strict read, all mode A, none destructive", () => {
        const expected: Record<string, { scope: string; lane: string; readOnly: boolean; audit: string }> = {
            // The matter's conversation and the review's: they spend the person's model budget and write a thread.
            start_project_chat: { scope: "litt.chat", lane: "write", readOnly: false, audit: "strict" },
            send_project_chat_message: { scope: "litt.chat", lane: "write", readOnly: false, audit: "strict" },
            send_tabular_chat_message: { scope: "litt.chat", lane: "write", readOnly: false, audit: "strict" },
            stop_tabular_chat_turn: { scope: "litt.chat", lane: "write", readOnly: false, audit: "strict" },
            get_tabular_chat_turn: { scope: "litt.chat", lane: "read", readOnly: true, audit: "call" },
            list_tabular_chats: { scope: "litt.chat", lane: "read", readOnly: true, audit: "call" },
            // The firm's own text goes to the client's AI.
            get_firm_profile: { scope: "litt.read", lane: "read", readOnly: true, audit: "strict" },
        };
        for (const [name, want] of Object.entries(expected)) {
            const tool = MCP_TOOLS.find((t) => t.name === name);
            expect(tool, name).toBeDefined();
            expect(tool, name).toMatchObject(want);
            expect(tool!.destructive ?? false, name).toBe(false);
            // LiTT's own assistant answers (mode A): an apprentice's turn goes through "Tu turno primero".
            expect(tool!.mode ?? "A", name).toBe("A");
        }
        // Each tool that starts or continues a turn takes the apprentice's own approach.
        for (const name of ["start_project_chat", "send_project_chat_message", "send_tabular_chat_message"])
            expect(Object.keys(MCP_TOOLS.find((t) => t.name === name)!.inputSchema.shape), name).toEqual(expect.arrayContaining(["attempt", "confidence"]));
    });

    it("reads every prompt and resource through a tool of the catalog (no second authorization path)", async () => {
        const { toolFor } = await import("../mcp.context.js");
        const names = new Set(MCP_TOOLS);
        for (const tool of Object.values(toolFor)) expect(names.has(tool), tool.name).toBe(true);
        expect(Object.values(toolFor).map((t) => t.name).sort()).toEqual(["get_client_profile", "get_firm_profile", "get_playbook", "get_skill"]);
        // Every one is a read that takes document or firm text out, so its audit is strict.
        for (const tool of Object.values(toolFor)) expect(tool, tool.name).toMatchObject({ readOnly: true, audit: "strict", scope: "litt.read" });
    });

    it("keeps prompts and resources off the code that reads or lists tables, and out of every other authorization path", async () => {
        const { readFileSync } = await import("node:fs");
        const { join } = await import("node:path");
        for (const file of ["mcp.context.ts", "mcp.prompts.ts", "mcp.resources.ts"]) {
            const source = readFileSync(join(__dirname, "..", file), "utf8");
            expect(source, file).not.toMatch(/\.from\(\s*["'`]/);
            expect(source, file).not.toMatch(/createServerSupabase|checkProjectAccess|ensureDocAccess|principal\.workspaces\.some/);
        }
    });

    // What a connected-application tool must not do, because the web asks the second factor for it and a tool
    // call cannot answer that prompt (design §6.3): change who can reach a matter, a conversation, a review, a
    // skill or a playbook, change visibility, mentors and pupils, or the firm's members, roles, invitations
    // and settings.
    //
    // (a) The routes the tools stand on: the set of routes that carry a guard is exactly this list.
    const GUARDED_ON_TOOL_ROUTES = [
        "POST /:chatId/access (chat/chat.routes.ts chatRouter): grants or changes who can open a conversation",
        "DELETE /:chatId/access/:email (chat/chat.routes.ts chatRouter): removes someone's access to a conversation",
        "POST /:reviewId/access (tabular/tabular.routes.ts tabularRouter): grants or changes who can open a review",
        "DELETE /:reviewId/access/:email (tabular/tabular.routes.ts tabularRouter): removes someone's access to a review",
        "PATCH /:reviewId (tabular/tabular.routes.ts tabularRouter): only when the body carries project_id, which moves a review into or out of a matter",
        "PATCH /:skillId (skills/skills.routes.ts skillsRouter): only when the body sets the skill's visibility",
        "DELETE /:skillId/shares/:shareId (skills/skills.routes.ts skillsRouter): unshares a skill",
        "POST /:skillId/share (skills/skills.routes.ts skillsRouter): shares a skill",
        // Permanent destruction of document bytes (AGENTS.md security rule 1): a connected application never deletes, it only moves to the Papelera.
        "DELETE /:documentId (documents/documents.routes.ts documentsRouter): deletes a document and its files for good; no tool stands on it",
        "DELETE /:documentId/versions/:versionId (documents/documents.routes.ts documentsRouter): deletes a version's file for good; no tool stands on it",
        "DELETE /:skillId (skills/skills.routes.ts skillsRouter): deletes a skill and the documents attached to it; no tool stands on it",
        "DELETE /:skillId/assets/:assetId (skills/skills.routes.ts skillsRouter): deletes a document attached to a skill; no tool stands on it",
    ];
    // (b) The service functions those guarded routes (and the other guarded sharing, membership, mentoring and settings routes) call.
    const GUARDED_SERVICE_FUNCTIONS = [
        // access to a matter, a conversation, a review
        "grantProjectAccess", "revokeProjectAccess", "grantChatAccess", "revokeChatAccess", "grantTabularReviewAccess", "revokeTabularReviewAccess",
        // moving a review into or out of a matter
        "updateTabularReview",
        // visibility and sharing of a matter or a skill
        "updateProject", "updateSkill", "shareSkill", "deleteSkillShare",
        // playbooks: sharing, saving, copying, state, sources
        "sharePlaybook", "revokePlaybookShare", "createPlaybook", "updatePlaybookContent", "queuePlaybookDraft", "queuePlaybookImport", "copyPlaybook", "setPlaybookState", "deletePlaybook",
        "decidePlaybookChange", "addPlaybookSourceFromDocument", "addPlaybookSourceFromUpload", "deletePlaybookSource",
        // mentors and pupils; who owns a matter
        "designateMentor", "removeMentor", "assignPupil", "releasePupil", "assignMatterOwner",
        // the firm: members, roles, invitations, settings
        "updateMember", "removeMember", "createInvitation", "cancelInvitation", "resendInvitation", "deleteInvitation", "updateOrg",
        "saveOrgFirmProfileBody", "saveOrgSplitClassesList", "setOrgMemberDataPolicy", "setOrgManagedAccounts", "setOrgPersonalApiKeysAllowed",
        "saveOrgApiKey", "setOrgApiKeyEnabled", "saveOrgRouterModels", "saveOrgLogo", "removeOrgLogo", "restoreOrganization",
        "resolveDepartureArchive", "resolveDepartureArchives",
        // a retainer's requests, Donna's triage and adding a person to a matter from one
        "createMatterRequest", "updateMatterRequest", "decideTriageItem", "runTriageNow", "addMatterMember",
        // a request's rounds, and how much each person can carry
        "linkRound", "unlinkRound", "setPersonCapacity",
        // permanent destruction of document bytes: a tool moves to the Papelera and never deletes for good
        "deleteDocument", "deleteVersion", "purgeMatterDocument", "deleteProject", "deleteProjectFolder", "deleteLibraryFolder", "bulkDeleteLibraryDocuments", "deleteSkill", "deleteSkillAsset",
        "deleteCollectionDocuments", "deleteDocumentAndVersionFiles", "deleteProjectsByIds",
    ];
    // The module's own consent screen asks the second factor of the person who authorizes an application; it is not a tool.
    const NOT_TOOLS = new Set(["mcp.routes.ts", "mcp.consent.ts"]);

    const toolRouteFiles = [
        "documents/documents.routes.ts",
        "skills/skills.routes.ts",
        "quick-actions/quickActions.routes.ts",
        "chat/chat.routes.ts",
        "tabular/tabular.routes.ts",
        "project-chat/projectChat.routes.ts",
    ];
    const asksSecondFactor = (handle: unknown) => handle === requireMfaIfEnrolled || (typeof handle === "function" && handle.toString().includes("requireMfaIfEnrolled"));
    /** The routes of the given router files that carry a second-factor guard, as method, path, file and router name. */
    function guardedRoutes(found: Found[]) {
        const labels: string[] = [];
        for (const { file, name, stack } of found)
            for (const { route } of stack) {
                if (!route) continue;
                if (!route.stack.some((s) => asksSecondFactor(s.handle))) continue;
                for (const path of [route.path].flat()) for (const method of Object.keys(route.methods)) labels.push(`${method.toUpperCase()} ${path} (${file} ${name})`);
            }
        return labels.sort();
    }
    const guardedList = GUARDED_ON_TOOL_ROUTES.map((entry) => entry.slice(0, entry.indexOf("):") + 1)).sort();

    it("lists exactly the routes of the files the tools stand on that ask for two-step verification (design §6.3)", async () => {
        const found = await routers(toolRouteFiles);
        expect(new Set(found.map((f) => f.file))).toEqual(new Set(toolRouteFiles));
        expect(guardedRoutes(found), "a route that now asks for the second factor in one of these files: decide whether a tool stands on it, then list it in GUARDED_ON_TOOL_ROUTES").toEqual(guardedList);
        for (const entry of GUARDED_ON_TOOL_ROUTES) expect(entry.slice(entry.indexOf("):") + 3).length, entry).toBeGreaterThan(10);
    });

    it("tells a route that asks for the second factor from one that does not", async () => {
        const router = Router();
        const noop = () => {};
        router.post("/a", requireMfaIfEnrolled, noop);
        router.post("/b", requireMfaIfBodyCarries("visibility"), noop);
        router.post("/c", noop);
        expect(guardedRoutes([{ file: "x/x.routes.ts", name: "xRouter", stack: router.stack as unknown as Found["stack"] }])).toEqual(["POST /a (x/x.routes.ts xRouter)", "POST /b (x/x.routes.ts xRouter)"]);
    });

    // The ONE exception to the rule above (Q6, option A of the plan «Claude como LiTT»): a tool whose web route asks the
    // second factor may call that route's service when the CONNECTION answers the factor instead (`mfa: "aal2"`, enforced
    // for every call by the tool runner before anything is audited or run: mcp.mfaGate.ts). The reason it is safe: the
    // consent screen requires `aal2` of a person who has a factor and the grant records it; a call on a connection made
    // without it is refused while the person has a factor. So the exception is narrow and listed twice, on purpose:
    // MCP_AAL2_ACTIONS (tool -> web routes it stands for, each checked against the live routers below) and the functions
    // each file may use here.
    const AAL2_TOOL_FILES: Record<string, readonly string[]> = {
        "mcp.tools.sharing.ts": ["grantProjectAccess", "revokeProjectAccess", "grantChatAccess", "revokeChatAccess"],
        "mcp.tools.playbookWrites.ts": ["createPlaybook", "updatePlaybookContent"],
        "mcp.tools.playbookDraft.ts": ["queuePlaybookDraft", "queuePlaybookImport"],
        "mcp.tools.requests.ts": ["createMatterRequest", "updateMatterRequest", "decideTriageItem", "runTriageNow", "addMatterMember"],
    };
    const AAL2_ROUTE_FILES = ["projects/projects.routes.ts", "chat/chat.routes.ts", "playbooks/playbooks.routes.ts", "requests/requests.routes.ts"];

    it("keeps every tool, toolkit, prompt and resource off the service functions the guarded routes call, except the tools that answer the second factor with the connection (design §6.3)", () => {
        const dir = join(__dirname, "..");
        const files = readdirSync(dir).filter((f) => /\.ts$/.test(f) && !NOT_TOOLS.has(f));
        expect(files.length).toBeGreaterThan(20);
        for (const file of files) {
            const allowed = new Set(AAL2_TOOL_FILES[file] ?? []);
            const names = new RegExp(`\\b(${GUARDED_SERVICE_FUNCTIONS.filter((fn) => !allowed.has(fn)).join("|")})\\b`);
            expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(names);
        }
        // What the exception allows is guarded service functions, and nothing outside the list the web guards.
        for (const fns of Object.values(AAL2_TOOL_FILES)) for (const fn of fns) expect(GUARDED_SERVICE_FUNCTIONS, fn).toContain(fn);
    });

    it("lets only tools that declare the second factor (mfa: aal2) call a guarded service, and only those listed for a guarded web route", async () => {
        const { MCP_AAL2_ACTIONS } = await import("../mcp.mfaGate.js");
        const declared = MCP_TOOLS.filter((t) => t.mfa === "aal2").map((t) => t.name).sort();
        expect(declared, "a tool that declares mfa: aal2 must be in MCP_AAL2_ACTIONS, and the reverse").toEqual(Object.keys(MCP_AAL2_ACTIONS).sort());
        // Every tool defined in a file that may call a guarded service is itself declared.
        for (const file of Object.keys(AAL2_TOOL_FILES)) {
            const names = [...readFileSync(join(__dirname, "..", file), "utf8").matchAll(/^\s{4}name: "([a-z_]+)",$/gm)].map((m) => m[1]);
            expect(names.length, file).toBeGreaterThan(0);
            for (const name of names) expect(declared, `${file}: ${name} calls a guarded service, so it must declare mfa: "aal2"`).toContain(name);
        }
        // Every web route a tool stands for exists and asks the second factor (the live guard, not a copy of it).
        const guarded = new Set(guardedRoutes(await routers(AAL2_ROUTE_FILES)));
        for (const [tool, routes] of Object.entries(MCP_AAL2_ACTIONS)) {
            expect(routes.length, tool).toBeGreaterThan(0);
            for (const route of routes) expect(guarded, `${tool} stands on ${route}, which no longer asks for the second factor`).toContain(route);
        }
        // Each tool's refusal is a write: never read-only, always behind the write scope.
        for (const tool of MCP_TOOLS.filter((t) => t.mfa)) expect(tool, tool.name).toMatchObject({ readOnly: false, lane: "write", scope: "litt.write", audit: "strict" });
    });

    it("keeps the firm profile's read route (the one get_firm_profile and its resource stand on) free of the guard, and its write route guarded", async () => {
        const orgs = readFileSync(join(__dirname, "..", "..", "orgs/orgs.routes.ts"), "utf8");
        const read = orgs.slice(orgs.indexOf('orgsRouter.get("/:orgId/profile"'), orgs.indexOf('orgsRouter.put(\n    "/:orgId/profile"'));
        expect(read.length).toBeGreaterThan(50);
        expect(read).not.toContain("requireMfaIfEnrolled");
        expect(read).not.toContain("requireOrgMutation");
        expect(orgs.slice(orgs.indexOf('orgsRouter.put(\n    "/:orgId/profile"'), orgs.indexOf('orgsRouter.put(\n    "/:orgId/profile"') + 200)).toContain("requireOrgMutation");
        // requireOrgMutation is [requireAuth, refusePersonalOrg, requireMfaIfEnrolled]; orgs.routes.stepUp.test.ts checks every write carries it.
    });

    it("makes every background tool register its hold: a tool that forgets would free its slot when the call ends (design §9.4)", () => {
        // Structural: where each background tool's work registers `call.heavy?.hold(...)`. Tools that
        // delegate (run_skill, run_quick_action) name the files that hold on their behalf.
        const holdsIn: Record<string, string[]> = {
            start_chat: ["mcp.tools.chat.ts"],
            send_chat_message: ["mcp.tools.chat.ts"],
            start_project_chat: ["mcp.tools.projectChats.ts"],
            send_project_chat_message: ["mcp.tools.projectChats.ts"],
            send_tabular_chat_message: ["mcp.tools.tabularChats.ts"],
            run_tabular_review: ["mcp.tools.tabular.ts"],
            run_request_triage: ["mcp.tools.requests.ts"],
            run_playbook_review: ["mcp.tools.playbooks.ts"],
            create_playbook_draft: ["mcp.tools.playbookDraft.ts"],
            import_playbook: ["mcp.tools.playbookDraft.ts"],
            read_scanned_document: ["mcp.tools.scans.ts"],
            run_skill: ["mcp.tools.chat.ts", "mcp.tools.tabular.ts"],
            run_quick_action: ["mcp.tools.chat.ts", "mcp.tools.tabular.ts"],
        };
        const background = MCP_TOOLS.filter((t) => t.heavy === "background").map((t) => t.name);
        // A new background tool must be listed here (and so must hold), not just classified.
        expect([...background].sort()).toEqual(Object.keys(holdsIn).sort());
        const dir = join(__dirname, "..");
        for (const [tool, files] of Object.entries(holdsIn))
            for (const file of files)
                expect(readFileSync(join(dir, file), "utf8"), `${tool}: ${file} must call call.heavy?.hold(...)`).toMatch(/\bheavy\??\.hold\(/);
    });
});
