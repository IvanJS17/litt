import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Upstream's workflows-to-skills migration enters LiTT's tree with one change: its
// `update public.audit_events` block is gone, because audit_events is insert-only
// (audit_events_insert_only_trigger, 20261023_11) and the update would abort the
// migration on any database that holds audit rows. Taking upstream's file again
// (a weekly merge) brings the block back; this test fails when that happens.
const FILE = "migrations/20261210_02_rename_workflows_to_skills.sql";
const sql = readFileSync(resolve(process.cwd(), FILE), "utf8");

describe("20261210_02_rename_workflows_to_skills.sql stays adapted for LiTT", () => {
    const message =
        "20261210_02_rename_workflows_to_skills.sql must not update public.audit_events (insert-only in LiTT). " +
        "Remove the block again and keep LiTT's comment in its place; see docs/UPSTREAM_COMPATIBILITY_LEDGER.md §43.";

    it("does not update audit_events", () => {
        const code = sql.replace(/--[^\n]*/g, "");
        expect(/update\s+public\.audit_events/i.test(code), message).toBe(false);
        expect(/update\s+audit_events/i.test(code), message).toBe(false);
    });

    it("is the adapted file, byte for byte (sha256 pin)", () => {
        // Change this pin only with the migration, and say why in ledger §43.
        const digest = createHash("sha256").update(sql).digest("hex");
        expect(digest, `${FILE} changed. If this is a new upstream copy, re-apply LiTT's adaptation first (ledger §43).`).toBe(
            "896010cb9ed0860e92460d44baf8309b18fa2a2e81b0ebc8619c1940a366cfe0",
        );
    });
});
