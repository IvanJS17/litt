// What the tools that take a list of documents share: the digests a confirmation
// token is bound to (the list as asked, and the versions the server read), and
// the way a refusal about one item of the list names it.

import { createHash } from "node:crypto";
import { McpToolError } from "./mcp.tools";

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** One written form of the validated arguments: the call's order, keys sorted, absent lists left out. */
export const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
};

/** What the server read of each document, in the call's order: its id and two facts that change when it does. */
export const basesHash = (bases: readonly (readonly [string, string | null, string | null])[]): string => sha256(JSON.stringify(bases));

/**
 * A refusal about one document, naming it, with the code a call about that one document would give. `index` is its
 * place in the call's `documents`. A call that carries no list (a batch taken back by its id) gives null: the id alone
 * says which document, and a place in a list the caller never wrote would point at another one.
 */
export async function named<T>(index: number | null, documentId: string, work: () => Promise<T>): Promise<T> {
    try {
        return await work();
    } catch (error) {
        if (!(error instanceof McpToolError)) throw error;
        const where = index === null ? `Document ${documentId}` : `documents[${index}] (${documentId})`;
        throw new McpToolError(error.code, `${where}: ${error.message}`, error.suggestedAction, error.retry);
    }
}
