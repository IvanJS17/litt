// The firm's skills as MCP skills (extension `io.modelcontextprotocol/skills`,
// SEP-2640), on the lawyers' endpoint only and only for the 2026-07-28 era.
//
// A client that understands the extension (Claude on the web and in Claude
// Code) lists the skills the connection can read and loads one when the work
// needs it. What it loads is a `SKILL.md` built, when it is asked for, from the
// skill as LiTT holds it. Nothing is copied to a disk and nothing is stored: a
// skill edited in LiTT has other bytes the next time it is read, so its digest
// changes and the client loads the new version.
//
// Why a `ServerExtension` of our own and not the SDK's `SkillsExtension`
// (`@modelcontextprotocol/server/ext/skills`): its `attach` serves the files
// through `McpServer.registerResource`, which installs the SDK's own
// `resources/list`, `resources/templates/list` and `resources/read` handlers,
// and those are the ones `mcp.resources.ts` already owns for the `litt://`
// resources. This file keeps the SDK's method names, its types and `skillEntry`
// (which parses the frontmatter, checks the rules of the spec and takes the
// digest and size of the exact bytes), and wires `skills/list` and `skills/get`
// itself, as `mcp.tasks.ts` does for Tasks. `resources/read` is wrapped, so a
// `skill://` uri is answered here and every other uri goes on to the handler
// that was there.
//
// There is no second authorization path. A skill is listed with `list_skills`
// (one call per workspace of the connection) and opened with `get_skill`, run
// through `runMcpTool` for this connection: its permission, the live workspace
// fence, the person's own access, the firm's visibility, the strict audit row
// that records that the text left LiTT. A skill the connection cannot read is
// not found, whatever the method.
//
// The name. `skill://<name>/SKILL.md`, with `<name>` = a readable part of the
// title, a dash and the skill's id without dashes:
//   - the title is lowered, its accents removed, every run of characters other
//     than a-z and 0-9 becomes one dash, the ends are trimmed, and it is cut to
//     27 characters (`skill` when nothing is left);
//   - the id (32 hex characters) is what makes the name unique and lets
//     `skills/get` find the skill without a listing, so two skills with the same
//     title never collide and no collision has to be resolved;
//   - the name is at most 60 characters and is also the folder segment, as the
//     spec asks. Renaming a skill gives it a new name (the old uri is then not
//     found); editing its text does not.
//
// The text. The skill's instructions are its author's: a person of the firm
// wrote them to be followed by an assistant, and the person who connected the
// app chose to give them to it, so the file carries them as they are, not
// fenced as data (that is what `get_skill` does for the model that reads them as
// information). They are bounded before anything scans them (AGENTS.md rule 4):
// at most `BODY_MAX_CHARS`, the window `get_skill` serves in one read, with a
// note when the skill is longer. The frontmatter carries only the name and a
// description of the skill (its description, or its title), quoted and cut to
// 1,000 characters; it never carries a key, an id of a person or a url with a
// token. A tabular skill carries its questions in the body.
//
// The three methods are refused for a person who has not accepted the current
// Terms, as the other data methods are (mcp.endpoint.ts).

import {
    INTERNAL_ERROR,
    INVALID_PARAMS,
    INVALID_REQUEST,
    ProtocolError,
    ResourceNotFoundError,
    type ServerExtension,
} from "@modelcontextprotocol/server";
import { SKILLS_EXTENSION_ID, SKILLS_GET_METHOD, SKILLS_LIST_METHOD, skillEntry, type Skill } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import { TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE } from "../../lib/termsGate";
import { UUID_PATTERN } from "../../lib/uuid";
import { readThroughTool, refusalError } from "./mcp.context";
import type { McpPrincipal } from "./mcp.principal";
import { getSkillTool, listSkillsTool } from "./mcp.tools.skills";
import { decodeCursor, encodeCursor, unwrapUntrusted } from "./mcp.toolkit";

export { SKILLS_EXTENSION_ID };
export const SKILLS_METHODS = [SKILLS_LIST_METHOD, SKILLS_GET_METHOD, "resources/read"] as const;

/** Skills in one `skills/list` page. */
export const SKILLS_PAGE = 20;
/** Skills a connection lists at most (the paging below it is the client's). */
const MAX_SKILLS = 500;
/** What one `SKILL.md` carries at most, in characters: the window `get_skill` serves in one read. */
export const BODY_MAX_CHARS = 60_000;
const TITLE_PART_CHARS = 27;
const DESCRIPTION_CHARS = 1_000;
const QUESTION_CHARS = 2_000;
const MAX_COLUMNS = 100;
const URI_PREFIX = "skill://";
const URI_SUFFIX = "/SKILL.md";
const MARKDOWN = "text/markdown";
/** The caching the skills methods ask for: nothing is kept, and what is kept is for this person only. */
const CACHE = { ttlMs: 0, cacheScope: "private" as const };

// ---------------------------------------------------------------------------
// The name and the uri
// ---------------------------------------------------------------------------

const isDigit = (code: number) => code >= 48 && code <= 57;
const isLower = (code: number) => code >= 97 && code <= 122;

/** The readable part of a name: a-z, 0-9 and single dashes, at most `TITLE_PART_CHARS`. Linear in its input, which is cut first. */
export function titlePart(title: string | null | undefined): string {
    const folded = (title ?? "").slice(0, 200).normalize("NFKD").toLowerCase();
    let out = "";
    let pendingDash = false;
    for (const char of folded) {
        const code = char.charCodeAt(0);
        if (char.length === 1 && (isDigit(code) || isLower(code))) {
            if (pendingDash && out) out += "-";
            pendingDash = false;
            out += char;
        } else if (code < 0x300 || code > 0x36f) {
            // A combining accent (U+0300-036F) is dropped; any other character separates words.
            pendingDash = true;
        }
    }
    let part = out.slice(0, TITLE_PART_CHARS);
    while (part.endsWith("-")) part = part.slice(0, -1);
    return part || "skill";
}

/** The name (and folder) of a skill: `<readable part>-<id without dashes>`; null for an id that is not a uuid. */
export function skillName(title: string | null | undefined, id: string): string | null {
    if (!UUID_PATTERN.test(id)) return null;
    return `${titlePart(title)}-${id.toLowerCase().split("-").join("")}`;
}

export const skillUri = (name: string) => `${URI_PREFIX}${name}${URI_SUFFIX}`;

/** The id a `skill://<name>/SKILL.md` uri names, or null for any other uri. */
export function skillIdOfUri(uri: string): { name: string; id: string } | null {
    if (uri.length > 200 || !uri.startsWith(URI_PREFIX) || !uri.endsWith(URI_SUFFIX)) return null;
    const name = uri.slice(URI_PREFIX.length, uri.length - URI_SUFFIX.length);
    if (name.length < 34 || name.length > 64 || name.includes("/")) return null;
    const hex = name.slice(-32);
    if (name[name.length - 33] !== "-" || !/^[0-9a-f]{32}$/.test(hex)) return null;
    return { name, id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` };
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/** One line of text of a bounded length, whitespace collapsed (its input is cut before it is scanned). */
function oneLine(text: unknown, max: number): string {
    if (typeof text !== "string") return "";
    const words: string[] = [];
    let word = "";
    for (const char of text.slice(0, max * 2)) {
        // A lone surrogate (half of a pair) cannot be written as UTF-8: it separates words like a space does.
        const lone = char.length === 1 && char >= "\ud800" && char <= "\udfff";
        if (lone || char.trim() === "" || char < " ") {
            if (word) words.push(word);
            word = "";
        } else word += char;
    }
    if (word) words.push(word);
    return Array.from(words.join(" ")).slice(0, max).join("").trim();
}

type SkillAnswer = Record<string, unknown>;

function questionsOf(answer: SkillAnswer): string {
    const columns = Array.isArray(answer.columns) ? (answer.columns as Record<string, unknown>[]).slice(0, MAX_COLUMNS) : [];
    const lines = columns.map((column, index) => {
        const name = oneLine(column.name, 200) || `Column ${index + 1}`;
        const format = oneLine(column.format, 40);
        const question = typeof column.question === "string" ? unwrapUntrusted(column.question).slice(0, QUESTION_CHARS) : "";
        return `${index + 1}. **${name}**${format ? ` (${format})` : ""}: ${question.trim()}`;
    });
    return `This skill reviews each document with the following questions:\n\n${lines.join("\n")}`;
}

/** The `SKILL.md` of a skill, from what `get_skill` answered. Frontmatter strings are JSON strings, which are YAML double-quoted strings. */
export function renderSkillMd(name: string, answer: SkillAnswer): string {
    const title = oneLine(answer.title, 200);
    const description = oneLine(answer.description, DESCRIPTION_CHARS) || title || "A skill of the firm in LiTT.";
    const instructions = typeof answer.instructions === "string" ? unwrapUntrusted(answer.instructions) : "";
    const total = typeof answer.total_chars === "number" ? answer.total_chars : instructions.length;
    const body = answer.type === "tabular" ? questionsOf(answer) : instructions.trim();
    const cut = total > BODY_MAX_CHARS || typeof answer.next_offset === "number";
    const url = typeof answer.url === "string" ? oneLine(answer.url, 300) : "";
    const parts = [
        `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n`,
        `# ${title || "Skill"}\n`,
        body.slice(0, BODY_MAX_CHARS),
        ...(cut ? [`\n(This skill is longer than what is served here; the rest is in LiTT.)`] : []),
        ...(url ? [`\nSource: ${url}`] : []),
    ];
    return `${parts.join("\n")}\n`;
}

type Built = { entry: Skill; text: string };

/** Reads the skill through `get_skill` for this connection; null when the connection cannot read it. */
async function buildSkill(principal: McpPrincipal, id: string, expectedName?: string): Promise<Built | null> {
    const read = await readThroughTool(getSkillTool, principal, { skill_id: id, limit_chars: BODY_MAX_CHARS });
    if (!read.ok) {
        const error = refusalError(read.code, "resource");
        if (error.message.endsWith("was not found.")) return null;
        throw error;
    }
    const name = skillName(typeof read.data.title === "string" ? read.data.title : null, id);
    if (!name || (expectedName !== undefined && name !== expectedName)) return null;
    const text = renderSkillMd(name, read.data);
    try {
        return { entry: await skillEntry(name, { "SKILL.md": text }), text };
    } catch {
        throw new ProtocolError(INTERNAL_ERROR, "LiTT could not prepare that skill. Try again in a moment.");
    }
}

// ---------------------------------------------------------------------------
// Which skills the connection can read: list_skills, workspace by workspace
// ---------------------------------------------------------------------------

type Listed = { id: string; name: string };

async function listedSkills(principal: McpPrincipal): Promise<Listed[]> {
    const found = new Map<string, Listed>();
    for (const workspace of principal.workspaces) {
        let cursor: string | undefined;
        for (let page = 0; page < 20; page++) {
            const read = await readThroughTool(listSkillsTool, principal, { workspace: workspace.id, limit: 50, ...(cursor ? { cursor } : {}) });
            if (!read.ok) throw refusalError(read.code, "resource");
            const rows = Array.isArray(read.data.skills) ? (read.data.skills as Record<string, unknown>[]) : [];
            for (const row of rows) {
                const id = typeof row.skill_id === "string" ? row.skill_id.toLowerCase() : "";
                const name = skillName(typeof row.title === "string" ? row.title : null, id);
                if (name && !found.has(id) && found.size < MAX_SKILLS) found.set(id, { id, name });
            }
            cursor = typeof read.data.next_cursor === "string" ? read.data.next_cursor : undefined;
            if (!cursor) break;
        }
    }
    return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function pageOffset(cursor: string | undefined): number {
    try {
        return decodeCursor(cursor);
    } catch {
        throw new ProtocolError(INVALID_PARAMS, "That page cursor is not valid.");
    }
}

// ---------------------------------------------------------------------------
// The extension
// ---------------------------------------------------------------------------

/**
 * The extension for one request's connection. Advertised as
 * `capabilities.extensions["io.modelcontextprotocol/skills"]` in `server/discover`
 * (no `directoryRead`: a skill is one file).
 */
export function skillsExtension(principal: McpPrincipal): ServerExtension {
    const refuseUntilTermsAccepted = () => {
        if (!principal.termsAccepted) throw new ProtocolError(INVALID_REQUEST, TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE);
    };
    const listParams = z.object({ cursor: z.string().max(200).optional() });
    const getParams = z.object({ uri: z.string().min(1).max(2000) });
    return {
        id: SKILLS_EXTENSION_ID,
        setup(ctx) {
            ctx.setRequestHandler(SKILLS_LIST_METHOD, { params: listParams }, async ({ cursor }) => {
                refuseUntilTermsAccepted();
                const offset = pageOffset(cursor);
                const all = await listedSkills(principal);
                const skills: Skill[] = [];
                for (const listed of all.slice(offset, offset + SKILLS_PAGE)) {
                    // Gone, or no longer readable, between the listing and the read: it is not in the page.
                    const built = await buildSkill(principal, listed.id, listed.name);
                    if (built) skills.push(built.entry);
                }
                return {
                    resultType: "complete",
                    ...CACHE,
                    skills,
                    ...(all.length > offset + SKILLS_PAGE ? { nextCursor: encodeCursor(offset + SKILLS_PAGE) } : {}),
                };
            });
            ctx.setRequestHandler(SKILLS_GET_METHOD, { params: getParams }, async ({ uri }) => {
                refuseUntilTermsAccepted();
                const target = skillIdOfUri(uri);
                const built = target ? await buildSkill(principal, target.id, target.name) : null;
                if (!built) throw new ProtocolError(INVALID_PARAMS, "That skill was not found.");
                return { resultType: "complete", ...CACHE, skill: built.entry };
            });
            // A `skill://` uri is answered here, through the same reader; any other uri goes to the handler that serves it.
            ctx.use("resources/read", async (request, context, next) => {
                const uri = (request.params as { uri?: unknown } | undefined)?.uri;
                if (typeof uri !== "string" || !uri.startsWith(URI_PREFIX)) return next(request, context);
                refuseUntilTermsAccepted();
                const target = skillIdOfUri(uri);
                const built = target ? await buildSkill(principal, target.id, target.name) : null;
                if (!built) throw new ResourceNotFoundError(uri, "That skill was not found.");
                return { resultType: "complete", ...CACHE, contents: [{ uri, mimeType: MARKDOWN, text: built.text }] };
            });
        },
    };
}
