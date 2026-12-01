import { describe, expect, it, vi } from "vitest";
import type { Db } from "../supabase";
import {
    FIRM_KEY_LIMIT_CODE,
    FIRM_KEY_LIMIT_DETAIL,
    firmOfCredentialRef,
    reserveFirmKeyJob,
} from "../firmKeyJobs";

const job = { orgId: "org-1", userId: "user-1", kind: "chat", jobRef: "job-1" } as const;

function dbAnswering(answer: { data?: unknown; error?: unknown }) {
    const rpc = vi.fn(async () => ({ data: answer.data ?? null, error: answer.error ?? null }));
    return { db: { rpc } as unknown as Db, rpc };
}

describe("reserveFirmKeyJob", () => {
    it("asks the database once, with the month of Mexico City the limit counts in", async () => {
        const { db, rpc } = dbAnswering({ data: "ok" });
        const result = await reserveFirmKeyJob(db, job, new Date("2026-12-15T12:00:00Z"));
        expect(result).toEqual({ ok: true });
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith("reserve_firm_key_job", {
            p_org_id: "org-1",
            p_user_id: "user-1",
            p_kind: "chat",
            p_job_ref: "job-1",
            p_month_start: "2026-12-01T06:00:00.000Z",
            p_month_end: "2027-01-01T06:00:00.000Z",
        });
    });

    it("refuses with the code and the sentence when the month's limit is reached", async () => {
        const { db } = dbAnswering({ data: "limit" });
        await expect(reserveFirmKeyJob(db, job)).resolves.toEqual({
            ok: false,
            status: 409,
            code: FIRM_KEY_LIMIT_CODE,
            detail: FIRM_KEY_LIMIT_DETAIL,
        });
        expect(FIRM_KEY_LIMIT_CODE).toBe("firm_key_monthly_limit");
        expect(FIRM_KEY_LIMIT_DETAIL).toMatch(/límite mensual.*llave del despacho.*día 1.*administrador/);
    });

    it("fails closed: a database failure or an unknown answer is an error, never ok", async () => {
        await expect(
            reserveFirmKeyJob(dbAnswering({ error: { message: "down" } }).db, job),
        ).rejects.toBeDefined();
        await expect(reserveFirmKeyJob(dbAnswering({ data: "maybe" }).db, job)).rejects.toThrow();
        await expect(reserveFirmKeyJob(dbAnswering({ data: null }).db, job)).rejects.toThrow();
    });
});

describe("firmOfCredentialRef", () => {
    it("names the firm only for the firm's own key", () => {
        expect(firmOfCredentialRef("org:org-1:claude:v2")).toBe("org-1");
        expect(firmOfCredentialRef("user:user-1:claude:v2")).toBeNull();
        expect(firmOfCredentialRef("env:claude")).toBeNull();
        expect(firmOfCredentialRef("operator:ollama")).toBeNull();
        expect(firmOfCredentialRef(null)).toBeNull();
    });

    it("answers a person who is no longer a member with a clear refusal (403), not an error", async () => {
        const { db } = dbAnswering({ error: { code: "42501", message: "not a member of this firm" } });
        await expect(reserveFirmKeyJob(db, job)).resolves.toMatchObject({ ok: false, status: 403 });
        const refused = await reserveFirmKeyJob(db, job);
        expect(refused).not.toHaveProperty("code");
        expect((refused as { detail: string }).detail).toMatch(/no longer a member/);
    });

    it("keeps any other database failure an error", async () => {
        const other = dbAnswering({ error: { code: "42501", message: "permission denied for table x" } });
        await expect(reserveFirmKeyJob(other.db, job)).rejects.toMatchObject({ code: "42501" });
        const down = dbAnswering({ error: { code: "08006", message: "connection failure" } });
        await expect(reserveFirmKeyJob(down.db, job)).rejects.toMatchObject({ code: "08006" });
    });
});
