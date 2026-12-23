import type { Db } from "../../lib/supabase";

/**
 * A scripted database whose document is there and not in the Papelera: the read a text job makes when it runs
 * (modules/documents/documents.jobStanding.ts) is answered outside the script. That read has its own tests in
 * documents.jobStanding.test.ts.
 */
export function withLiveDocument<T extends { db: Db }>(fake: T): T {
    const scripted = fake.db as unknown as { from: (table: string) => unknown };
    const from = scripted.from;
    const answer = {
        select: () => answer,
        eq: () => answer,
        maybeSingle: async () => ({ data: { trashed_at: null }, error: null }),
    };
    scripted.from = (table) => (table === "documents" ? answer : from(table));
    return fake;
}
