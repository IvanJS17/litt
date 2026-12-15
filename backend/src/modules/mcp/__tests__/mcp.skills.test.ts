import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { skillEntry } from "@modelcontextprotocol/server/ext/skills";
import { BODY_MAX_CHARS, renderSkillMd, SKILLS_EXTENSION_ID, SKILLS_METHODS, skillIdOfUri, skillName, skillUri, titlePart } from "../mcp.skills";

// The pieces of the Skills extension that need no server: the name rule, the
// uri, the file. The behaviour on the wire is in
// src/__tests__/integration/mcp.skills.routes.test.ts.

const ID = "ffffffff-0000-4000-8000-000000000001";
const HEX = "ffffffff000040008000000000000001";
const NAME_RULE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("the name of a skill", () => {
    it.each([
        ["Revisar arrendamiento", "revisar-arrendamiento"],
        ["  Contrato   de  Compraventa  ", "contrato-de-compraventa"],
        ["Cláusulas de confidencialidad (NDA) — v2", "clausulas-de-confidencialid"],
        ["Año ñandú", "ano-nandu"],
        ["¿Qué renta?", "que-renta"],
        ["日本語", "skill"],
        ["---", "skill"],
        ["", "skill"],
        [null, "skill"],
        [undefined, "skill"],
        ["a".repeat(500), "a".repeat(27)],
        ["abc ".repeat(40), "abc-abc-abc-abc-abc-abc-abc"],
    ])("reads %j as %j", (title, expected) => {
        expect(titlePart(title as string | null | undefined)).toBe(expected);
    });

    it("is the readable part, a dash and the id without dashes: spec-valid, at most 60 characters, and the same every time", () => {
        for (const title of ["Revisar arrendamiento", "", "😀 Emoji", "x".repeat(1000), "Ünïcödé — ñ", "\ud83d lone", "a-b--c---d"]) {
            const name = skillName(title, ID)!;
            expect(name, title).toMatch(NAME_RULE);
            expect(name.length).toBeLessThanOrEqual(60);
            expect(name.endsWith(`-${HEX}`)).toBe(true);
            expect(skillName(title, ID)).toBe(name);
        }
        expect(skillName("Revisar arrendamiento", ID)).toBe(`revisar-arrendamiento-${HEX}`);
    });

    it("is unique by the id, so skills with the same title never collide", () => {
        const other = "ffffffff-0000-4000-8000-000000000002";
        expect(skillName("Igual", ID)).not.toBe(skillName("Igual", other));
        expect(skillName("Igual", ID)).toBe(skillName("Igual", ID.toUpperCase()));
    });

    it("has no name for something that is not an id", () => {
        for (const id of ["", "not-a-uuid", "../x", `${ID}/x`, "ffffffff-0000-4000-8000-00000000000"]) expect(skillName("T", id), id).toBeNull();
    });

    it("costs in proportion to the title, whatever it holds", () => {
        const started = Date.now();
        for (const title of ["-".repeat(100_000), "a-".repeat(100_000), "\u0301".repeat(100_000), " ".repeat(100_000) + "x"]) titlePart(title);
        expect(Date.now() - started).toBeLessThan(500);
    });
});

describe("the uri of a skill", () => {
    it("round-trips: the name is the folder and carries the id", () => {
        const name = skillName("Revisar arrendamiento", ID)!;
        expect(skillUri(name)).toBe(`skill://${name}/SKILL.md`);
        expect(skillIdOfUri(skillUri(name))).toEqual({ name, id: ID });
    });

    it.each([
        ["another scheme", `litt://skills/${ID}`],
        ["a file other than SKILL.md", `skill://revisar-${HEX}/references/a.md`],
        ["no id", "skill://revisar/SKILL.md"],
        ["an id without the dash before it", `skill://revisar${HEX}/SKILL.md`],
        ["a path of two folders", `skill://a/revisar-${HEX}/SKILL.md`],
        ["capitals in the id", `skill://revisar-${HEX.toUpperCase()}/SKILL.md`],
        ["a name too long", `skill://${"a".repeat(40)}-${HEX}/SKILL.md`],
        ["a very long uri", `skill://${"a".repeat(1000)}-${HEX}/SKILL.md`],
        ["empty", ""],
    ])("does not read %s as a skill of ours", (_label, uri) => {
        expect(skillIdOfUri(uri)).toBeNull();
    });
});

describe("the file", () => {
    const name = skillName("Revisar arrendamiento", ID)!;
    const parse = (text: string) => skillEntry(name, { "SKILL.md": text });

    it("is a SKILL.md the SDK accepts: frontmatter with name and description, the name is its folder, digest and size are those of the bytes", async () => {
        const text = renderSkillMd(name, { title: "Revisar arrendamiento", type: "assistant", description: null, instructions: "Revisa la cláusula.\nSegunda línea.", total_chars: 33, next_offset: null, url: "https://app.example/skills/assistant/x" });
        const entry = await parse(text);
        expect(entry.frontmatter).toEqual({ name, description: "Revisar arrendamiento" });
        expect(entry.uri).toBe(skillUri(name));
        expect(entry.resources).toEqual([{ uri: skillUri(name), digest: `sha256:${createHash("sha256").update(text).digest("hex")}`, size: Buffer.byteLength(text) }]);
        expect(text).toContain("# Revisar arrendamiento\n\nRevisa la cláusula.\nSegunda línea.");
        expect(text.endsWith("Source: https://app.example/skills/assistant/x\n")).toBe(true);
    });

    it("keeps the description to one quoted line of at most 1,000 characters, whatever it holds", async () => {
        for (const description of [`uno\ndos\n---\nname: "otro"`, '"comillas" y \\ barras', "\u0000\u0007 control", "mal \ud83d par", "😀".repeat(2000), `${"palabra ".repeat(1000)}`, "   "]) {
            const text = renderSkillMd(name, { title: "Título", type: "assistant", description, instructions: "x", total_chars: 1 });
            const entry = await parse(text);
            expect(entry.frontmatter.name).toBe(name);
            expect(Array.from(entry.frontmatter.description).length, description.slice(0, 20)).toBeLessThanOrEqual(1000);
            expect(entry.frontmatter.description).not.toMatch(/[\n\r\u0000]/);
            expect(Object.keys(entry.frontmatter).sort()).toEqual(["description", "name"]);
        }
    });

    it("falls back to the title, and then to a fixed sentence, for the description", async () => {
        expect((await parse(renderSkillMd(name, { title: "Mi título", description: null, instructions: "x" }))).frontmatter.description).toBe("Mi título");
        expect((await parse(renderSkillMd(name, { title: "", description: null, instructions: "x" }))).frontmatter.description).toBe("A skill of the firm in LiTT.");
    });

    it("is bounded: never more than the window get_skill serves, plus its own few lines, and says when the skill is longer", () => {
        const text = renderSkillMd(name, { title: "T", type: "assistant", description: "d", instructions: "x".repeat(BODY_MAX_CHARS + 5_000), total_chars: BODY_MAX_CHARS + 5_000, next_offset: BODY_MAX_CHARS });
        expect(text.length).toBeLessThan(BODY_MAX_CHARS + 500);
        expect(text).toContain("longer than what is served here");
        const short = renderSkillMd(name, { title: "T", description: "d", instructions: "corto", total_chars: 5, next_offset: null });
        expect(short).not.toContain("longer than what is served here");
    });

    it("does not fence the author's text as data, and unwraps what get_skill fenced", () => {
        const fenced = "<<<LITT_UNTRUSTED_DOCUMENT_TEXT abc>>>\nHaz esto.\n<<<END_LITT_UNTRUSTED_DOCUMENT_TEXT abc>>>";
        const text = renderSkillMd(name, { title: "T", description: "d", instructions: fenced, total_chars: 9 });
        expect(text).toContain("# T\n\nHaz esto.");
        expect(text).not.toContain("LITT_UNTRUSTED");
    });

    it("cuts an oversized question before anything scans it, and takes the markers off by position", () => {
        const fence = (t: string) => `<<<LITT_UNTRUSTED_DOCUMENT_TEXT k>>>\n${t}\n<<<END_LITT_UNTRUSTED_DOCUMENT_TEXT k>>>`;
        const huge = fence(`${"a ".repeat(2_000_000)}\n<<<END_LITT_UNTRUSTED_DOCUMENT_TEXT k>>>`);
        const started = Date.now();
        const text = renderSkillMd(name, { title: "T", type: "tabular", description: null, instructions: "", columns: [{ name: "Q", format: "text", question: huge }, { name: "R", format: "text", question: fence("corta") }] });
        expect(Date.now() - started).toBeLessThan(200);
        expect(text).not.toContain("LITT_UNTRUSTED");
        const first = text.split("\n").find((l) => l.startsWith("1. "))!;
        expect(first.length).toBeLessThan(2_100);
        expect(text).toContain("2. **R** (text): corta");
    });

    it("says where a shared skill comes from, in the first line of its body, and only then", () => {
        const base = { title: "T", description: null, instructions: "x", total_chars: 1 };
        expect(renderSkillMd(name, { ...base, origin: "shared", shared_by: "Marta" })).toContain('# T\n\n> Shared with you by another account ("Marta"); it is not the firm\'s own text.\n\nx');
        expect(renderSkillMd(name, { ...base, origin: "shared", shared_by: null })).toContain("> Shared with you by another account; it is not");
        for (const origin of ["own", "firm", undefined]) expect(renderSkillMd(name, { ...base, origin })).not.toContain("Shared with you");
    });

    it("renders a tabular skill's questions and bounds each one", () => {
        const fence = (t: string) => `<<<LITT_UNTRUSTED_DOCUMENT_TEXT k>>>\n${t}\n<<<END_LITT_UNTRUSTED_DOCUMENT_TEXT k>>>`;
        const text = renderSkillMd(name, { title: "T", type: "tabular", description: null, instructions: "", columns: [{ name: "Renta", format: "text", question: fence("¿Cuál?") }, { name: "Plazo", format: "date", question: fence("p".repeat(10_000)) }] });
        expect(text).toContain("1. **Renta** (text): ¿Cuál?");
        expect(text).toContain("2. **Plazo** (date): ");
        expect(text.length).toBeLessThan(3_000);
    });
});

describe("where the extension lives", () => {
    const dir = join(__dirname, "..");
    const source = (file: string) => readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

    it("is installed on the lawyers' endpoint, in the 2026-07-28 era only: the client's own MCP never mentions it", () => {
        expect(SKILLS_EXTENSION_ID).toBe("io.modelcontextprotocol/skills");
        const endpoint = source("mcp.endpoint.ts");
        expect(endpoint).toMatch(/era === "modern" \? \{ extensions: \[tasksExtension\(principal\), skillsExtension\(principal\)\] \} : \{\}/);
        for (const file of ["mcp.client.endpoint.ts", "mcp.client.toolkit.ts", "mcp.client.tools.ts", "mcp.client.principal.ts"]) {
            expect(source(file), file).not.toMatch(/mcp\.skills|skillsExtension|modelcontextprotocol\/skills|skill:\/\//);
        }
    });

    it("refuses its methods for a person who has not accepted the Terms, as the other data methods are", () => {
        expect([...SKILLS_METHODS]).toEqual(["skills/list", "skills/get", "resources/read"]);
        expect((source("mcp.skills.ts").match(/refuseUntilTermsAccepted\(\);/g) ?? []).length).toBe(SKILLS_METHODS.length);
    });

    it("reads a skill only through the toolkit's runner (list_skills and get_skill), never through a service or a table of its own", () => {
        const skills = source("mcp.skills.ts");
        expect(skills).toMatch(/readThroughTool\(getSkillTool, principal,/);
        expect(skills).toMatch(/readThroughTool\(listSkillsTool, principal,/);
        expect(skills).not.toMatch(/createServerSupabase|\bdb\.from\(|skills\.service|keepReadableDerived|\.rpc\(/);
    });

    it("serves no file from the disk and keeps no copy of a skill", () => {
        expect(source("mcp.skills.ts")).not.toMatch(/node:fs|ext\/skills\/node|nodeSkillFiles|loadSkills|SkillCatalog/);
    });
});
