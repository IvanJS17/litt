import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { SEARCH_WAIT_MS } from "../../documents/documents.textSearch";
import type { McpCall } from "../mcp.tools";
import { searchDocuments } from "../mcp.tools.documents";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("says search is busy, and that it can be tried again, when no place frees up in time", async () => {
    const waiting: (() => void)[] = [];
    const db = {
        rpc: () => new Promise((resolve) => waiting.push(() => resolve({ data: { matches: [], next_offset: null, coverage: {} }, error: null }))),
    } as unknown as Db;
    const call = { db, principal: { userId: "person-a" }, workspace: "personal", userEmail: async () => "a@firm.test" } as unknown as McpCall;
    const search = () => searchDocuments.handler({ queries: ["Alfa"], scope: "library" }, call);
    const running = [search(), search()];
    const late = expect(search()).rejects.toMatchObject({ name: "McpToolError", code: "unavailable", suggestedAction: "Try again in a moment." });
    await vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS);
    await late;
    waiting.forEach((end) => end());
    await Promise.all(running);
});
