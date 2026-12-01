import { describe, expect, it } from "vitest";
import { getOrgRole } from "../access";
import { scriptedDb } from "../../__tests__/helpers/scriptedDb";

describe("getOrgRole", () => {
    it("answers the role of a member", async () => {
        const fake = scriptedDb([{ table: "org_members", data: { role: "admin" } }]);
        await expect(getOrgRole("u1", "o1", fake.db)).resolves.toBe("admin");
        fake.done();
    });

    it("answers null when the person holds no role in that organization", async () => {
        const fake = scriptedDb([{ table: "org_members", data: null }]);
        await expect(getOrgRole("u1", "o1", fake.db)).resolves.toBeNull();
        fake.done();
    });

    it("answers null for an id that is not a uuid, as it names no organization", async () => {
        const fake = scriptedDb([
            { table: "org_members", error: { code: "22P02", message: "invalid input syntax for type uuid" } },
        ]);
        await expect(getOrgRole("u1", "not-a-uuid", fake.db)).resolves.toBeNull();
        fake.done();
    });

    it("fails when the read fails, keeping the database error as the cause", async () => {
        const dbError = { code: "57P01", message: "terminating connection" };
        const fake = scriptedDb([{ table: "org_members", error: dbError }]);
        const failure = await getOrgRole("u1", "o1", fake.db).catch((error) => error);
        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).cause).toBe(dbError);
        fake.done();
    });
});
