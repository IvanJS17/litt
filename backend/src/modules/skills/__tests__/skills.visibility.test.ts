import { describe, expect, it } from "vitest";
import { createSkill, updateSkill } from "../skills.crud";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";

// An organization's skill is private until its creator shares it or opens
// it to the whole organization. A personal skill can never be opened to
// one. These pin the create and update halves of that setting.

const ORG = "org-1";
const base = { userId: "u1", title: "Disclosure", type: "assistant" as const };
const inserted = (overrides: Record<string, unknown> = {}) => ({
    id: "w1",
    user_id: "u1",
    title: "Disclosure",
    type: "assistant",
    ...overrides,
});

describe("createSkill visibility", () => {
    it("creates an organization's skill private by default", async () => {
        const fake = scriptedDb([
            { table: "org_members", data: { role: "member" } },
            { table: "organizations", data: { kind: "team" } },
            {
                table: "skills",
                op: "insert",
                data: inserted({ org_id: ORG, visibility: "private" }),
            },
        ]);
        const result = await createSkill(fake.db, { ...base, org_id: ORG });

        expect(fake.calls[2].payload).toMatchObject({
            org_id: ORG,
            visibility: "private",
        });
        // Belonging to an organization is not being shared with it.
        expect(result).toMatchObject({
            ok: true,
            skill: { access_scope: "private" },
        });
        fake.done();
    });

    it("opens it to the organization when its creator asks", async () => {
        const fake = scriptedDb([
            { table: "org_members", data: { role: "member" } },
            { table: "organizations", data: { kind: "team" } },
            {
                table: "skills",
                op: "insert",
                data: inserted({ org_id: ORG, visibility: "organization" }),
            },
        ]);
        const result = await createSkill(fake.db, {
            ...base,
            org_id: ORG,
            visibility: "organization",
        });

        expect(fake.calls[2].payload).toMatchObject({
            visibility: "organization",
        });
        expect(result).toMatchObject({
            ok: true,
            skill: { access_scope: "organization" },
        });
        fake.done();
    });

    it("refuses to open a personal skill to an organization, before writing anything", async () => {
        const fake = scriptedDb([]);
        await expect(
            createSkill(fake.db, { ...base, visibility: "organization" }),
        ).resolves.toMatchObject({ ok: false, kind: "validation" });
        fake.done();
    });

    it("refuses the caller's own personal organization named by id, before writing anything", async () => {
        // Personal work is made by naming no organization. The organization
        // behind it answers as one the caller is not in.
        const fake = scriptedDb([
            { table: "org_members", data: { role: "owner" } },
            { table: "organizations", data: { kind: "personal" } },
        ]);
        await expect(
            createSkill(fake.db, { ...base, org_id: ORG }),
        ).resolves.toEqual({
            ok: false,
            kind: "validation",
            detail: "You are not a member of that organization.",
        });
        fake.done();
    });

    it("refuses a visibility that is not one of the two", async () => {
        const fake = scriptedDb([
            { table: "org_members", data: { role: "member" } },
            { table: "organizations", data: { kind: "team" } },
        ]);
        await expect(
            createSkill(fake.db, {
                ...base,
                org_id: ORG,
                visibility: "everyone",
            }),
        ).resolves.toMatchObject({ ok: false, kind: "validation" });
        fake.done();
    });
});

describe("updateSkill visibility", () => {
    // The skill row, then the access check's own read of it, then the
    // caller's membership and (for a non-owner) their override.
    const skillRow = {
        id: "w1",
        user_id: "author",
        org_id: ORG,
        visibility: "organization",
        title: "Disclosure",
        type: "assistant",
    };

    it("lets an owner of the skill make it private", async () => {
        const fake = scriptedDb([
            { table: "skills", data: skillRow },
            { table: "skills", data: skillRow },
            { table: "org_members", data: { role: "owner" } },
            {
                table: "skills",
                op: "update",
                data: { ...skillRow, visibility: "private" },
            },
        ]);
        const result = await updateSkill(fake.db, {
            skillId: "w1",
            userId: "principal",
            userEmail: "principal@firm.example",
            body: { visibility: "private" },
        });

        expect(result).toMatchObject({ ok: true });
        expect(fake.calls[3].payload).toEqual({ visibility: "private" });
        fake.done();
    });

    it("keeps a published skill's content for its author and the firm's owners, not for other members", async () => {
        const body = { metadata: { title: "Renamed" } };
        // A plain member can use a published skill but cannot change it: no
        // write follows the access check.
        const refused = scriptedDb([
            { table: "skills", data: skillRow },
            { table: "skills", data: skillRow },
            { table: "org_members", data: { role: "member" } },
            { table: "skill_org_access_overrides", data: null },
        ]);
        await expect(
            updateSkill(refused.db, { skillId: "w1", userId: "colleague", userEmail: "colleague@firm.example", body }),
        ).resolves.toEqual({ ok: false, kind: "not_editable" });
        refused.done();

        // The author still can.
        const author = scriptedDb([
            { table: "skills", data: skillRow },
            { table: "skills", data: skillRow },
            { table: "org_members", data: { role: "member" } },
            { table: "skills", op: "update", data: skillRow },
        ]);
        await expect(
            updateSkill(author.db, { skillId: "w1", userId: "author", userEmail: "author@firm.example", body }),
        ).resolves.toMatchObject({ ok: true });
        expect(author.calls[3].payload).toEqual({ title: "Renamed" });
        author.done();

        // A firm owner can; the instructions are then no longer the author's own.
        const owner = scriptedDb([
            { table: "skills", data: skillRow },
            { table: "skills", data: skillRow },
            { table: "org_members", data: { role: "owner" } },
            { table: "skills", op: "update", data: skillRow },
        ]);
        await expect(
            updateSkill(owner.db, { skillId: "w1", userId: "principal", userEmail: "principal@firm.example", body }),
        ).resolves.toMatchObject({ ok: true });
        expect(owner.calls[3].payload).toEqual({ title: "Renamed", creator_authored: false });
        owner.done();
    });

    it("does not take a skill from its creator when a firm owner saves only the unchanged title", async () => {
        const fake = scriptedDb([
            { table: "skills", data: skillRow },
            { table: "skills", data: skillRow },
            { table: "org_members", data: { role: "owner" } },
        ]);
        await expect(
            updateSkill(fake.db, {
                skillId: "w1",
                userId: "principal",
                userEmail: "principal@firm.example",
                body: { metadata: { title: "Disclosure" } },
            }),
        ).resolves.toMatchObject({ ok: true });
        // Nothing changed, so nothing is written and creator_authored stays.
        expect(fake.calls.some((c) => c.op === "update")).toBe(false);
        fake.done();
    });

    it("hides a private skill from a member it was not shared with", async () => {
        const fake = scriptedDb([
            { table: "skills", data: { ...skillRow, visibility: "private" } },
            { table: "skills", data: { ...skillRow, visibility: "private" } },
            { table: "org_members", data: { role: "admin" } },
            { table: "skill_org_access_overrides", data: null },
            // LiTT C2: no administrative private-content lookup follows.
        ]);
        await expect(
            updateSkill(fake.db, {
                skillId: "w1",
                userId: "manager",
                userEmail: "manager@firm.example",
                body: { metadata: { title: "Renamed" } },
            }),
        ).resolves.toEqual({ ok: false, kind: "not_editable" });
        fake.done();
    });
});

describe("skill title on create and update", () => {
    const row = { id: "w1", user_id: "u1", org_id: null, visibility: "private", title: "t", type: "assistant" };
    const update = async (title: unknown) => {
        const fake = scriptedDb([
            { table: "skills", data: row },
            { table: "skills", data: row },
            { table: "skills", op: "update", data: row },
        ]);
        const result = await updateSkill(fake.db, {
            skillId: "w1",
            userId: "u1",
            userEmail: undefined,
            body: { metadata: { title } as never },
        });
        return { result, fake };
    };
    const spaces = " ".repeat(1_000_000);

    it.each([
        ["followed by", "a".repeat(200) + spaces],
        ["preceded by", spaces + "a".repeat(200)],
    ])("stores a 200-character title %s a million spaces as exactly those 200 characters", async (_label, title) => {
        const { result, fake } = await update(title);
        expect(result).toMatchObject({ ok: true });
        // Compared as booleans: a failing diff of a million-character string is unreadable and slow.
        const stored = (fake.calls[2].payload as { title: string }).title;
        expect(stored.length).toBe(200);
        expect(stored === "a".repeat(200)).toBe(true);
    });

    it("stores a title without its surrounding whitespace", async () => {
        const { fake } = await update("  title ");
        expect(fake.calls[2].payload).toMatchObject({ title: "title" });
    });

    it("refuses a title of 201 characters, before reading anything", async () => {
        const { result, fake } = await update("a".repeat(201) + spaces);
        expect(result).toMatchObject({ ok: false, kind: "validation" });
        expect(fake.calls).toHaveLength(0);
    });

    it("stores a title of only whitespace as an empty one, as it accepted one before", async () => {
        const { result, fake } = await update("     ");
        expect(result).toMatchObject({ ok: true });
        expect(fake.calls[2].payload).toMatchObject({ title: "" });
    });

    it("stores the trimmed title on create", async () => {
        const fake = scriptedDb([{ table: "skills", op: "insert", data: row }]);
        await createSkill(fake.db, { ...base, title: spaces + "a".repeat(200) + spaces });
        expect((fake.calls[0].payload as { title: string }).title === "a".repeat(200)).toBe(true);
    });
});
