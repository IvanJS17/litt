import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "../mcp.catalog";
import { decodeTaskId, encodeTaskId, READERS, TASK_FOLLOWS, TASK_METHODS, TASKS_EXTENSION, type TaskRef } from "../mcp.tasks";

// The pieces of the Tasks extension that need no server: which tools hand out
// a task, which tool follows each, and the id. The behaviour on the wire is in
// src/__tests__/integration/mcp.tasks.routes.test.ts (and the two route files
// that start playbook and tabular work).

const CHAT = "ffffffff-0000-4000-8000-000000000001";
const TURN = "f0000000-0000-4000-8000-000000000002";
const REVIEW = "99999999-0000-4000-8000-000000000001";
const answers = { chat: { chat_id: CHAT, turn_id: TURN, status: "generating" }, run: { review_id: REVIEW, status: "running" } };

describe("which tools hand out a task", () => {
    it("every tool that starts background work says how it is followed, and nothing else does", () => {
        const background = MCP_TOOLS.filter((t) => t.heavy === "background").map((t) => t.name).sort();
        expect(Object.keys(TASK_FOLLOWS).sort()).toEqual(background);
    });

    it("follows each with a tool that only reads, on the read lane, that is not offered unless it is a get_ tool of the catalog", () => {
        const offered = new Set(MCP_TOOLS.map((t) => t.name));
        for (const [name, reader] of Object.entries(READERS)) {
            expect(reader.tool.readOnly, name).toBe(true);
            expect(reader.tool.lane, name).toBe("read");
            expect(reader.tool.scope, name).toBe(reader.tool.name === "get_chat_turn" || reader.tool.name === "get_tabular_chat_turn" ? "litt.chat" : "litt.read");
            expect(reader.tool.heavy, name).toBeUndefined();
            // Only the reader of a draft or an import is a tool of its own; it is never listed.
            expect(offered.has(reader.tool.name), name).toBe(reader.tool.name !== "task_read_playbook_import");
        }
    });

    it("maps what each start tool answers to the tool that reads it, and only while the work goes on", () => {
        const chatFollow = { reader: "chat_turn", args: { chat_id: CHAT, turn_id: TURN } };
        for (const tool of ["start_chat", "send_chat_message", "start_project_chat", "send_project_chat_message", "run_quick_action"])
            expect(TASK_FOLLOWS[tool](answers.chat, {}), tool).toMatchObject(chatFollow);
        expect(TASK_FOLLOWS.run_skill({ kind: "assistant", ...answers.chat }, {})).toMatchObject(chatFollow);
        expect(TASK_FOLLOWS.run_skill({ kind: "tabular", review_id: REVIEW, run: answers.run }, {})).toMatchObject({ reader: "tabular_run", args: { review_id: REVIEW } });
        expect(TASK_FOLLOWS.run_tabular_review({ ...answers.run, generation_id: "g" }, {})).toMatchObject({ reader: "tabular_run", args: { review_id: REVIEW } });
        expect(TASK_FOLLOWS.send_tabular_chat_message({ review_id: REVIEW, chat_id: CHAT, turn_id: TURN, status: "generating" }, {})).toMatchObject({
            reader: "tabular_chat_turn",
            args: { review_id: REVIEW, chat_id: CHAT, turn_id: TURN },
        });
        expect(TASK_FOLLOWS.run_playbook_review({ run_id: "r1", status: "running" }, {})).toMatchObject({ reader: "playbook_run", args: { run_id: "r1" } });
        expect(TASK_FOLLOWS.run_request_triage({ matter_id: "m1", request_id: "q1", pending: true }, {})).toMatchObject({ reader: "request_triage", args: { matter_id: "m1", request_id: "q1" } });
        expect(TASK_FOLLOWS.read_scanned_document({ document_id: "d1", status: "processing" }, {})).toMatchObject({ reader: "scan_reading", args: { document_id: "d1" } });
        expect(TASK_FOLLOWS.create_playbook_draft({ import_id: "i1", status: "running" }, { workspace: "w1" })).toMatchObject({ reader: "playbook_import", args: { import_id: "i1", workspace: "w1" } });
        expect(TASK_FOLLOWS.create_playbook_draft({ import_id: "i1", status: "running" }, {})).toMatchObject({ reader: "playbook_import", args: { import_id: "i1" } });
        expect(TASK_FOLLOWS.import_playbook({ import_id: "i2", status: "running" }, { document_id: "d9" })).toMatchObject({ reader: "playbook_import", args: { import_id: "i2", document_id: "d9" } });

        // Working, in the words of the tool that reads: the same words the start tool answered with.
        const working = (tool: string, answer: Record<string, unknown>, args = {}) => {
            const follow = TASK_FOLLOWS[tool](answer, args)!;
            return READERS[follow.reader].working(follow.answer);
        };
        expect(working("start_chat", { ...answers.chat, status: "generating" })).toBe(true);
        for (const status of ["completed", "needs_input", "stopped", "failed", "interrupted"]) expect(working("start_chat", { ...answers.chat, status }), status).toBe(false);
        expect(working("run_tabular_review", { review_id: REVIEW, status: "running" })).toBe(true);
        expect(working("run_tabular_review", { review_id: REVIEW, status: "completed" })).toBe(false);
        expect(working("run_skill", { kind: "tabular", review_id: REVIEW, run: { status: "running" } })).toBe(true);
        expect(working("run_skill", { kind: "tabular", review_id: REVIEW, run: { status: "completed" } })).toBe(false);
        expect(working("run_playbook_review", { run_id: "r", status: "running" })).toBe(true);
        expect(working("run_playbook_review", { run_id: "r", status: "failed" })).toBe(false);
        expect(working("read_scanned_document", { document_id: "d", status: "processing" })).toBe(true);
        expect(working("read_scanned_document", { document_id: "d", status: "ready" })).toBe(false);
        expect(working("create_playbook_draft", { import_id: "i", status: "running" })).toBe(true);
        expect(working("create_playbook_draft", { import_id: "i", status: "completed" })).toBe(false);
    });

    it("finds nothing to follow in an answer that carries no id", () => {
        for (const tool of Object.keys(TASK_FOLLOWS)) expect(TASK_FOLLOWS[tool]({ status: "running" }, {}), tool).toBeNull();
    });
});

describe("the task id", () => {
    const ref: TaskRef = { g: "grant-1", r: "chat_turn", a: { chat_id: CHAT, turn_id: TURN }, c: 1_786_000_000_000 };

    it("round-trips and names the connection that made it", () => {
        const id = encodeTaskId(ref);
        expect(id.startsWith("litt1.")).toBe(true);
        expect(decodeTaskId(id)).toEqual(ref);
        expect(id).not.toMatch(/[+/=]/);
    });

    it.each([
        ["not LiTT's", "786512e2-9e0d-44bd-8f29-789f320fe840"],
        ["empty", "litt1."],
        ["not JSON", `litt1.${Buffer.from("nope").toString("base64url")}`],
        ["an unknown reader", `litt1.${Buffer.from(JSON.stringify({ ...ref, r: "get_everything" })).toString("base64url")}`],
        ["a value that is not text", `litt1.${Buffer.from(JSON.stringify({ ...ref, a: { chat_id: { nested: 1 } } })).toString("base64url")}`],
        ["no connection", `litt1.${Buffer.from(JSON.stringify({ r: ref.r, a: ref.a, c: ref.c })).toString("base64url")}`],
        ["too long", `litt1.${"A".repeat(3000)}`],
    ])("refuses an id that is %s", (_label, id) => {
        expect(decodeTaskId(id)).toBeNull();
    });
});

describe("where the extension lives", () => {
    const dir = join(__dirname, "..");
    const source = (file: string) => readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

    it("is installed on the lawyers' endpoint only: the client's own MCP never mentions it", () => {
        expect(TASKS_EXTENSION).toBe("io.modelcontextprotocol/tasks");
        expect(source("mcp.endpoint.ts")).toMatch(/extensions: \[tasksExtension\(principal\), skillsExtension\(principal\)\]/);
        for (const file of ["mcp.client.endpoint.ts", "mcp.client.toolkit.ts", "mcp.client.tools.ts", "mcp.client.principal.ts"]) {
            expect(source(file), file).not.toMatch(/mcp\.tasks|tasksExtension|modelcontextprotocol\/tasks/);
        }
    });

    it("refuses its three methods for a person who has not accepted the Terms, as the other data methods are", () => {
        expect([...TASK_METHODS]).toEqual(["tasks/get", "tasks/update", "tasks/cancel"]);
        const tasks = source("mcp.tasks.ts");
        expect((tasks.match(/refuseUntilTermsAccepted\(\);/g) ?? []).length).toBe(TASK_METHODS.length);
    });

    it("reads a task only through the toolkit's runner, never through a service of its own", () => {
        const tasks = source("mcp.tasks.ts");
        expect(tasks).toMatch(/runMcpTool\(reader\.tool, principal, ref\.a\)/);
        expect(tasks).not.toMatch(/createServerSupabase|\bdb\.from\(|keepReadableDerived/);
    });
});
